import 'server-only';
import { z } from 'zod';
import { prisma } from '~/server/config/prisma';
import { decrypt, encrypt } from '~/server/config/secrets';
import { HttpError, notFound, notReady } from '~/server/http/errors';
import { dodSchema, parseJson, presentRisk, presentTestCase, riskInclude, snapshotRisks, stringList } from '~/server/presenters';
import { getAi } from '~/server/modules/ai';
import { jiraService } from '~/server/modules/jira/jira.service';
import { jobsService } from '~/server/modules/jobs/jobs.service';
import { planService } from '~/server/modules/plan/plan.service';
import { projectRoles } from '~/server/modules/projects/projects.service';
import { saveSnapshot } from '~/server/modules/risks/risks.service';
import { prioritySchema } from '~/lib/ai-schemas';
import { fileSlug } from '~/lib/format';
import { toIso } from '~/lib/planner/dates';
import { accentOf, type ReportData, type ReportItem, type StoredReportData } from '~/lib/report/report-data';
import { renderReportHtml } from '~/lib/report/report-html';
import { reportRisks } from '~/lib/report/report-risks';
import { snapshotLabel } from '~/lib/risk/risk-labels';
import { levelOf } from '~/lib/risk/risk-matrix';
import { previousSnapshot, toSnapshotRisk } from '~/lib/risk/trend';
import { dodOrDefaults } from '~/lib/tests/dod';
import { exitCriteria } from '~/lib/tests/exit-criteria';
import { itemTestStats, sprintTestStats } from '~/lib/tests/test-stats';
import { snapshotKindSchema } from '~/schemas/risks';
import type { ReportInput } from '~/schemas/report';
import type { ReportBrandingDto, ReportsOverviewDto, SnapshotRisk, SprintReportDto, SprintState, TestCaseDto } from '~/types';
import { reportAssets } from './assets';
import { brandingService } from './branding';
import { htmlToPdf } from './pdf';

/**
 * Sprint reports: at the end of a sprint (or once all its items are done in
 * Jira), a branded report for the client. The team adds what only it knows
 * (demo, pre-production, test accounts, notes), Claude drafts the words,
 * code lays out the rest. Generating freezes the data in a snapshot.
 */
const accountsSchema = z.array(z.object({ label: z.string(), login: z.string(), password: z.string(), note: z.string() }));
const linksSchema = z.array(z.object({ label: z.string(), url: z.string() }));
const doneSchema = z.record(z.string(), z.boolean());
const summarySchema = z.object({ headline: z.string(), summary: z.string(), highlights: z.array(z.string()) });

type SprintView = { index: number; name: string; goal: string; start: string; end: string; itemIds: string[] };

const stateOf = (start: string, end: string, today = toIso(Date.now())): SprintState => (today < start ? 'upcoming' : today > end ? 'ended' : 'active');

/** The plan, the items and what's done (Jira when pushed, else by hand). */
async function contextOf(projectId: string) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw notFound('Project');
  const plan = await planService.plan(projectId);
  const epics = await prisma.epic.findMany({
    where: { projectId },
    orderBy: { position: 'asc' },
    include: {
      items: {
        where: { status: 'ACTIVE' },
        orderBy: { position: 'asc' },
        include: { requirements: { include: { requirement: { select: { code: true } } } }, riskAction: { select: { id: true } } },
      },
    },
  });
  const jira = await jiraService.doneState(projectId);
  const items = new Map(
    epics.flatMap((e) =>
      e.items.map((i) => [
        i.id,
        {
          id: i.id,
          title: i.title,
          epic: e.title,
          type: i.type === 'TASK' ? ('TASK' as const) : ('STORY' as const),
          points: i.points,
          description: i.description,
          codes: [...new Set(i.requirements.map((l) => l.requirement.code))].sort(),
          jiraKey: jira.keys.get(i.id) ?? null,
          // For the recette exit criteria (test-plan spec §3.2).
          priority: prioritySchema.catch('SHOULD').parse(i.priority),
          isTemplate: i.isTemplate,
          isMitigation: i.riskAction !== null,
          criteriaCount: parseJson(i.acceptanceCriteria, stringList, []).length,
        },
      ]),
    ),
  );
  const sprints: SprintView[] =
    plan.state === 'ok'
      ? plan.plan.sprints.map((s) => ({ index: s.index, name: plan.names[s.index]?.name ?? '', goal: plan.names[s.index]?.goal ?? '', start: s.start, end: s.end, itemIds: s.itemIds.filter((id) => items.has(id)) }))
      : [];
  const planIssue = plan.state === 'ok' ? null : plan.state === 'not-ready' ? plan.reason : 'The plan has errors: fix them on the Plan page.';
  const branding: ReportBrandingDto = {
    name: project.name,
    logoUrl: project.logoFile ? `/api/projects/${projectId}/branding/logo?v=${project.updatedAt.getTime()}` : null,
    accentColor: accentOf(project.accentColor),
  };
  return { project, items, sprints, planIssue, jira, branding, useJira: jira.connected && !jira.error };
}

type Context = Awaited<ReturnType<typeof contextOf>>;

/** Done for an item of a sprint: Jira's status when pushed, else the hand tick (all done by default once the sprint ended). */
function isDone(ctx: Context, sprint: SprintView, itemId: string, manual: Record<string, boolean>): boolean {
  if (ctx.useJira && ctx.jira.keys.has(itemId)) return ctx.jira.done.has(itemId);
  return manual[itemId] ?? stateOf(sprint.start, sprint.end) === 'ended';
}

function sprintOf(ctx: Context, index: number): SprintView {
  const sprint = ctx.sprints[index];
  if (!sprint) throw notReady(ctx.planIssue ?? 'That sprint isn’t in the plan.');
  return sprint;
}

const reportRow = (projectId: string, index: number) => prisma.sprintReport.findUnique({ where: { projectId_sprintIndex: { projectId, sprintIndex: index } } });
type ReportRow = NonNullable<Awaited<ReturnType<typeof reportRow>>>;

function fieldsOf(row: ReportRow | null) {
  return {
    language: row?.language === 'en' ? ('en' as const) : ('fr' as const),
    demoUrl: row?.demoUrl ?? '',
    stagingUrl: row?.stagingUrl ?? '',
    accounts: row?.accounts ? parseJson(decrypt(row.accounts), accountsSchema, []) : [],
    links: parseJson(row?.links, linksSchema, []),
    notes: row?.notes ?? '',
    knownIssues: row?.knownIssues ?? '',
    done: parseJson(row?.doneJson, doneSchema, {}),
    summary: parseJson(row?.summary, summarySchema.nullable(), null),
  };
}

/**
 * What the report shows of the test plan and the risk map (test-plan spec
 * §3.5, §3.8): the cases of active items, the Definition of Done, the
 * register out of draft and the snapshots trends are measured from.
 */
async function outputsOf(projectId: string) {
  const [cases, risks, snapshots] = await Promise.all([
    prisma.testCase.findMany({ where: { projectId, item: { status: 'ACTIVE' } } }),
    prisma.risk.findMany({ where: { projectId, status: { not: 'DRAFT' } }, include: riskInclude }),
    prisma.riskSnapshot.findMany({ where: { projectId }, select: { kind: true, key: true, date: true, risksJson: true } }),
  ]);
  const bare = { levelOf, itemIds: new Set<string>(), sprintOf: () => null, coveringCases: 0 };
  const byItem = new Map<string, TestCaseDto[]>();
  for (const c of cases.map(presentTestCase)) byItem.set(c.itemId, [...(byItem.get(c.itemId) ?? []), c]);
  return {
    casesOf: (itemId: string) => byItem.get(itemId) ?? [],
    risks: risks.map((row): SnapshotRisk => toSnapshotRisk(presentRisk(row, bare))),
    snapshots: snapshots.map((row) => ({ kind: snapshotKindSchema.catch('SPRINT').parse(row.kind), key: row.key, date: row.date, risksJson: row.risksJson })),
  };
}

type Outputs = Awaited<ReturnType<typeof outputsOf>>;

/** The report's data as it stands now (the preview), or frozen by `generate`. */
function dataOf(ctx: Context, index: number, row: ReportRow | null, out: Outputs): ReportData {
  const sprint = sprintOf(ctx, index);
  const f = fieldsOf(row);
  const toItem = (id: string): ReportItem => {
    const i = ctx.items.get(id)!;
    return { title: i.title, type: i.type, points: i.points, epic: i.epic, codes: i.codes, description: i.description, jiraKey: i.jiraKey, tests: itemTestStats(out.casesOf(id)) };
  };
  const delivered = sprint.itemIds.filter((id) => isDone(ctx, sprint, id, f.done));
  const carried = sprint.itemIds.filter((id) => !isDone(ctx, sprint, id, f.done));
  const next = ctx.sprints[index + 1] ?? null;
  const points = (ids: string[]) => ids.reduce((n, id) => n + (ctx.items.get(id)?.points ?? 0), 0);
  const allPlanned = ctx.sprints.flatMap((s) => s.itemIds);
  // Done across the project: Jira's statuses, else every earlier sprint plus what this one delivered.
  const projectDone = ctx.useJira
    ? allPlanned.filter((id) => ctx.jira.done.has(id))
    : [...ctx.sprints.slice(0, index).flatMap((s) => s.itemIds), ...delivered];
  // A failed test doesn't undo "done": it shows (test-plan spec §3.5).
  const sprintCases = sprint.itemIds.flatMap((id) => out.casesOf(id));
  const tested = sprintTestStats(delivered, sprintCases);
  const previous = previousSnapshot(out.snapshots, sprint.end, 'SPRINT');
  return {
    language: f.language,
    project: { name: ctx.project.name, client: ctx.project.clientName, accent: accentOf(ctx.project.accentColor) },
    sprint: { number: index + 1, total: ctx.sprints.length, name: sprint.name, goal: sprint.goal, start: sprint.start, end: sprint.end },
    summary: f.summary,
    delivered: delivered.map(toItem),
    carried: carried.map(toItem),
    next: next ? { number: next.index + 1, name: next.name, goal: next.goal, start: next.start, end: next.end, items: next.itemIds.map(toItem) } : null,
    stats: {
      deliveredPoints: points(delivered),
      deliveredItems: delivered.length,
      plannedItems: sprint.itemIds.length,
      projectPoints: points(allPlanned),
      projectDonePoints: points(projectDone),
    },
    access: {
      demoUrl: f.demoUrl || null,
      stagingUrl: f.stagingUrl || null,
      accounts: f.accounts,
      links: f.links.filter((l) => l.url),
    },
    notes: f.notes,
    knownIssues: f.knownIssues,
    source: ctx.useJira ? 'jira' : 'manual',
    generatedAt: new Date().toISOString(),
    tested,
    exit: tested
      ? exitCriteria({
          items: sprint.itemIds.map((id) => {
            const i = ctx.items.get(id)!;
            return { id, priority: i.priority, status: 'ACTIVE', isTemplate: i.isTemplate, isMitigation: i.isMitigation, criteriaCount: i.criteriaCount };
          }),
          cases: sprintCases,
        })
      : null,
    dod: tested ? dodOrDefaults(parseJson(ctx.project.dodJson, dodSchema.nullable(), null)).map((d) => d.text) : null,
    risks: reportRisks({
      include: row?.includeRisks ?? null,
      risks: out.risks,
      previous: previous ? { label: snapshotLabel(previous, f.language), risks: snapshotRisks(previous.risksJson) } : null,
      date: sprint.end,
      language: f.language,
    }),
  };
}

/** A frozen report; one from before the test plan and the risk map lacks their fields (the renderer defaults them). */
const snapshotSchema = z.custom<StoredReportData>((v) => Boolean(v && typeof v === 'object' && 'sprint' in (v as object)));

async function render(projectId: string, data: StoredReportData) {
  const assets = await reportAssets({ logo: await brandingService.logo(projectId), demoUrl: data.access.demoUrl, stagingUrl: data.access.stagingUrl });
  return renderReportHtml(data, assets);
}

/** At most `max` characters, cut at a word with an ellipsis. */
const clip = (s: string, max: number) => {
  const text = s.trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max / 2)).replace(/[\s,;:.]+$/, '')}…`;
};

export const reportsService = {
  async overview(projectId: string): Promise<ReportsOverviewDto> {
    const ctx = await contextOf(projectId);
    const rows = await prisma.sprintReport.findMany({ where: { projectId } });
    const byIndex = new Map(rows.map((r) => [r.sprintIndex, r]));
    return {
      branding: ctx.branding,
      source: ctx.useJira ? 'jira' : 'manual',
      jiraError: ctx.jira.error,
      planIssue: ctx.planIssue,
      sprints: ctx.sprints.map((s) => {
        const state = stateOf(s.start, s.end);
        const inJira = ctx.useJira ? s.itemIds.filter((id) => ctx.jira.keys.has(id)) : [];
        const doneItems = ctx.useJira && inJira.length ? inJira.filter((id) => ctx.jira.done.has(id)).length : null;
        const row = byIndex.get(s.index);
        return {
          index: s.index,
          number: s.index + 1,
          name: s.name,
          goal: s.goal,
          start: s.start,
          end: s.end,
          state,
          items: s.itemIds.length,
          points: s.itemIds.reduce((n, id) => n + (ctx.items.get(id)?.points ?? 0), 0),
          doneItems,
          ready: state === 'ended' || (doneItems !== null && doneItems === inJira.length && inJira.length === s.itemIds.length && s.itemIds.length > 0),
          report: row ? { generatedAt: row.generatedAt?.toISOString() ?? null, updatedAt: row.updatedAt.toISOString() } : null,
        };
      }),
    };
  },

  async get(projectId: string, index: number): Promise<SprintReportDto> {
    const ctx = await contextOf(projectId);
    const sprint = sprintOf(ctx, index);
    const row = await reportRow(projectId, index);
    const f = fieldsOf(row);
    return {
      index,
      number: index + 1,
      total: ctx.sprints.length,
      name: sprint.name,
      goal: sprint.goal,
      start: sprint.start,
      end: sprint.end,
      state: stateOf(sprint.start, sprint.end),
      source: ctx.useJira ? 'jira' : 'manual',
      jiraError: ctx.jira.error,
      branding: ctx.branding,
      language: f.language,
      demoUrl: f.demoUrl,
      stagingUrl: f.stagingUrl,
      accounts: f.accounts,
      links: f.links,
      notes: f.notes,
      knownIssues: f.knownIssues,
      summary: f.summary,
      includeRisks: row?.includeRisks ?? null,
      items: sprint.itemIds.map((id) => {
        const i = ctx.items.get(id)!;
        return { id, title: i.title, epic: i.epic, type: i.type, points: i.points, jiraKey: i.jiraKey, done: isDone(ctx, sprint, id, f.done) };
      }),
      saved: Boolean(row),
      generatedAt: row?.generatedAt?.toISOString() ?? null,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  },

  async save(projectId: string, index: number, input: ReportInput): Promise<SprintReportDto> {
    const ctx = await contextOf(projectId);
    sprintOf(ctx, index);
    const data = {
      language: input.language,
      demoUrl: input.demoUrl || null,
      stagingUrl: input.stagingUrl || null,
      accounts: encrypt(JSON.stringify(input.accounts.filter((a) => a.label || a.login || a.password))),
      links: JSON.stringify(input.links.filter((l) => l.url)),
      notes: input.notes,
      knownIssues: input.knownIssues,
      doneJson: JSON.stringify(input.done),
      summary: input.summary ? JSON.stringify({ ...input.summary, highlights: input.summary.highlights.filter(Boolean) }) : null,
      // The risk page (test-plan spec §3.8): left out = unchanged.
      ...(input.includeRisks !== undefined ? { includeRisks: input.includeRisks } : {}),
    };
    await prisma.sprintReport.upsert({
      where: { projectId_sprintIndex: { projectId, sprintIndex: index } },
      create: { projectId, sprintIndex: index, ...data },
      update: data,
    });
    return this.get(projectId, index);
  },

  /** Claude drafts the headline, summary and highlights from what was delivered (a background job). */
  async summarize(projectId: string, index: number) {
    const ctx = await contextOf(projectId);
    sprintOf(ctx, index);
    try {
      await getAi();
    } catch (error) {
      throw new HttpError(409, error instanceof Error ? error.message : 'The AI isn’t set up.', 'AI_NOT_CONFIGURED');
    }
    return jobsService.start({ projectId, kind: 'REPORT_SUMMARY', targetId: String(index) }, async ({ progress }) => {
      await progress('Writing the summary', 0, 1);
      const row = await reportRow(projectId, index);
      const data = dataOf(ctx, index, row, await outputsOf(projectId));
      const summary = await (await getAi()).sprintSummary({
        project: { name: ctx.project.name, clientName: ctx.project.clientName, context: ctx.project.context, roles: projectRoles(ctx.project.rolesJson) },
        language: data.language,
        sprint: { number: data.sprint.number, total: data.sprint.total, name: data.sprint.name, goal: data.sprint.goal },
        delivered: data.delivered.map((i) => ({ title: i.title, epic: i.epic, type: i.type, description: i.description })),
        carried: data.carried.map((i) => i.title),
        nextGoal: data.next?.goal || null,
        notes: data.notes,
      });
      const clean = { headline: clip(summary.headline, 200), summary: clip(summary.summary, 2000), highlights: summary.highlights.slice(0, 8).map((h) => clip(h, 200)) };
      await prisma.sprintReport.upsert({
        where: { projectId_sprintIndex: { projectId, sprintIndex: index } },
        create: { projectId, sprintIndex: index, summary: JSON.stringify(clean) },
        update: { summary: JSON.stringify(clean) },
      });
    });
  },

  /** The preview: the report as it would be generated now. */
  async previewHtml(projectId: string, index: number) {
    const ctx = await contextOf(projectId);
    return render(projectId, dataOf(ctx, index, await reportRow(projectId, index), await outputsOf(projectId)));
  },

  /**
   * Freezes the data and prints the PDF. The register's `SPRINT` snapshot is
   * written in the same transaction, dated the sprint's end, unless a later
   * snapshot exists (test-plan spec §3.8): regenerating an old report never
   * rewrites history.
   */
  async generatePdf(projectId: string, index: number) {
    const ctx = await contextOf(projectId);
    const row = await reportRow(projectId, index);
    const out = await outputsOf(projectId);
    const data = dataOf(ctx, index, row, out);
    const pdf = await htmlToPdf(await render(projectId, data));
    await prisma.$transaction(async (tx) => {
      await tx.sprintReport.upsert({
        where: { projectId_sprintIndex: { projectId, sprintIndex: index } },
        create: { projectId, sprintIndex: index, snapshot: JSON.stringify(data), generatedAt: new Date() },
        update: { snapshot: JSON.stringify(data), generatedAt: new Date() },
      });
      // Only once the register has a reviewed risk: an empty snapshot would freeze the kickoff baseline of a project that doesn't use the risk map.
      if (out.risks.length) {
        await saveSnapshot(tx, { projectId, kind: 'SPRINT', key: `SPRINT:${index}`, sprintIndex: index, date: data.sprint.end, label: `Sprint ${index + 1}`, docJson: null });
      }
    });
    return { pdf, fileName: `${fileSlug(ctx.project.name)}-sprint-${index + 1}-report.pdf` };
  },

  /** The last generated report, exactly as it was sent. */
  async lastPdf(projectId: string, index: number) {
    const row = await reportRow(projectId, index);
    const data = parseJson(row?.snapshot, snapshotSchema.nullable(), null);
    if (!row || !data) throw notReady('This report hasn’t been generated yet.');
    const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    return { pdf: await htmlToPdf(await render(projectId, data)), fileName: `${fileSlug(project.name)}-sprint-${index + 1}-report.pdf` };
  },
};
