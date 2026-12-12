import 'server-only';
import { z } from 'zod';
import { prisma } from '~/server/config/prisma';
import { notFound, notReady } from '~/server/http/errors';
import { parseJson, presentRisk, riskInclude, snapshotRisks } from '~/server/presenters';
import { projectsService } from '~/server/modules/projects/projects.service';
import { documentAssets } from '~/server/modules/reports/assets';
import { brandingService } from '~/server/modules/reports/branding';
import { htmlToPdf } from '~/server/modules/reports/pdf';
import { toIso } from '~/lib/planner/dates';
import { accentOf } from '~/lib/report/report-data';
import { buildRiskDoc, renderRiskMapHtml, riskDocFileName, riskDocKey, riskDocLabel, type RiskDocData, type RiskDocRisk } from '~/lib/risk/risk-html';
import { snapshotLabel } from '~/lib/risk/risk-labels';
import { levelOf } from '~/lib/risk/risk-matrix';
import { hasLaterSnapshot, isKickoffFrozen, sortSnapshots, toSnapshotRisk } from '~/lib/risk/trend';
import { riskDocModeSchema, snapshotKindSchema, type RiskDocMode } from '~/schemas/risks';
import { languageSchema, type Language } from '~/schemas/tests';
import { saveSnapshot } from './risks.service';

/**
 * The risk map's client document (test-plan spec §3.8): previewed live,
 * generated as a PDF that is stored with its `KICKOFF` or `COPIL` snapshot
 * (`docJson`), and printed again from that snapshot on demand.
 */

const KICKOFF_FROZEN = 'The kickoff baseline is frozen: download it from Documents, or make a COPIL document';

/** The frozen document of a KICKOFF or COPIL snapshot. */
const docSchema = z.object({
  language: languageSchema,
  mode: riskDocModeSchema,
  data: z.custom<RiskDocData>((v) => Boolean(v && typeof v === 'object' && 'risks' in v && 'project' in v)),
});

const today = () => toIso(Date.now());

/** The register out of draft as the document freezes it, and every snapshot, for one project. */
async function gather(projectId: string, language: Language, mode: RiskDocMode, date: string): Promise<RiskDocData> {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw notFound('Project');
  const [rows, snapshots] = await Promise.all([
    prisma.risk.findMany({ where: { projectId, status: { not: 'DRAFT' } }, include: riskInclude }),
    prisma.riskSnapshot.findMany({ where: { projectId }, select: { kind: true, key: true, date: true, risksJson: true } }),
  ]);
  const bare = { levelOf, itemIds: new Set<string>(), sprintOf: () => null, coveringCases: 0 };
  const risks = rows.map((row): RiskDocRisk => {
    const dto = presentRisk(row, bare);
    return { ...toSnapshotRisk(dto), cause: dto.cause, consequence: dto.consequence, strategy: dto.strategy };
  });
  return buildRiskDoc({
    language,
    mode,
    date,
    project: { name: project.name, client: project.clientName, accent: accentOf(project.accentColor) },
    risks,
    snapshots: snapshots.map((s) => ({ kind: snapshotKindSchema.catch('SPRINT').parse(s.kind), key: s.key, date: s.date, risks: snapshotRisks(s.risksJson) })),
    generatedAt: new Date().toISOString(),
  });
}

async function render(projectId: string, data: RiskDocData) {
  return renderRiskMapHtml(data, await documentAssets(await brandingService.logo(projectId)));
}

/** A kickoff is dated today; a COPIL on the date picked (default today). */
const dateOf = (mode: RiskDocMode, date: string | undefined) => (mode === 'kickoff' ? today() : (date ?? today()));

export const riskDocumentService = {
  /** The document as it would be generated now: not stored. */
  async previewHtml(projectId: string, input: { lang: Language; mode: RiskDocMode; date?: string }) {
    return render(projectId, await gather(projectId, input.lang, input.mode, dateOf(input.mode, input.date)));
  },

  /**
   * Prints the document, then writes its snapshot with the frozen document.
   * Refused when it would rewrite history: a kickoff once a sprint or COPIL
   * snapshot exists, a COPIL dated before a later snapshot.
   */
  async generatePdf(projectId: string, input: { lang: Language; mode: RiskDocMode; date?: string }) {
    const date = dateOf(input.mode, input.date);
    const key = riskDocKey(input.mode, date);
    const refs = (await prisma.riskSnapshot.findMany({ where: { projectId }, select: { kind: true, key: true, date: true } })).map((s) => ({
      ...s,
      kind: snapshotKindSchema.catch('SPRINT').parse(s.kind),
    }));
    if (input.mode === 'kickoff' && isKickoffFrozen(refs)) throw notReady(KICKOFF_FROZEN);
    if (hasLaterSnapshot(refs, key, date)) {
      const latest = sortSnapshots(refs).at(-1)!;
      throw notReady(`A later snapshot exists (${snapshotLabel(latest, 'en')}, ${latest.date}): date the COPIL on or after it.`);
    }

    const data = await gather(projectId, input.lang, input.mode, date);
    const pdf = await htmlToPdf(await render(projectId, data));
    const label = riskDocLabel(input.mode, date, input.lang);
    const saved = await prisma.$transaction((tx) =>
      saveSnapshot(tx, {
        projectId,
        kind: input.mode === 'kickoff' ? 'KICKOFF' : 'COPIL',
        key,
        sprintIndex: null,
        date,
        label,
        docJson: JSON.stringify({ language: input.lang, mode: input.mode, data }),
      }),
    );
    // A snapshot written meanwhile (a sprint report generated while this one printed).
    if (!saved) throw notReady('A later snapshot was written meanwhile: generate the document again.');
    void projectsService.touch(projectId);
    return { pdf, fileName: riskDocFileName(data.project.name, input.mode, date, input.lang) };
  },

  /** A kickoff or COPIL document printed again, exactly as it was generated. */
  async snapshotPdf(snapshotId: string) {
    const row = await prisma.riskSnapshot.findUnique({ where: { id: snapshotId } });
    const doc = row && row.kind !== 'SPRINT' ? parseJson(row.docJson, docSchema.nullable(), null) : null;
    if (!row || !doc) throw notFound('Document');
    const pdf = await htmlToPdf(await render(row.projectId, doc.data));
    return { pdf, fileName: riskDocFileName(doc.data.project.name, doc.mode, doc.data.date, doc.language) };
  },
};
