import 'server-only';
import { POINTS, type BacklogDraft, type DraftItem, type ExtractedRequirement, type RequirementType } from '~/lib/ai-schemas';
import { pdfPagesText } from '~/server/modules/specs/pdf';
import { similarity } from '~/lib/spec-diff';
import { fakeRisks, fakeTestCases } from './fake-drafts';
import type { AiProvider, BacklogInput } from './types';

/**
 * `AI_PROVIDER=fake`: deterministic, offline, free. It reads the PDF's text
 * and picks up requirements written as `F-10 Title` lines, under numbered
 * headings (`3. Token economy`). Good enough for demos, UI work and tests;
 * the real thing is Claude.
 */
const CODE_LINE = /^((?:[A-Z]{1,4})-\d+(?:\.\d+)*)\s*[:.\-–—]?\s+(.+)$/;
const HEADING = /^(\d+(?:\.\d+)*)\.?\s+([A-Z][^.]{2,60})$/;

const TYPE_BY_PREFIX: Record<string, RequirementType> = {
  F: 'FEATURE',
  US: 'FEATURE',
  RG: 'BUSINESS_RULE',
  BR: 'BUSINESS_RULE',
  SCR: 'SCREEN',
  NF: 'NON_FUNCTIONAL',
  NFR: 'NON_FUNCTIONAL',
  C: 'CONSTRAINT',
  OOS: 'OUT_OF_SCOPE',
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const STEP_MS = Number(process.env.FAKE_AI_STEP_MS ?? 600);

function parseRequirements(pages: string[][], range: { from: number; to: number } | null): ExtractedRequirement[] {
  const out: ExtractedRequirement[] = [];
  let section = 'General';
  let current: ExtractedRequirement | null = null;
  pages.forEach((lines, index) => {
    const page = index + 1;
    const inRange = !range || (page >= range.from && page <= range.to);
    for (const line of lines) {
      if (/^\d{1,3}$/.test(line.trim())) continue; // page numbers
      const heading = line.match(HEADING);
      const code = line.match(CODE_LINE);
      if (code) {
        current = null;
        if (!inRange) continue;
        const prefix = code[1]!.split('-')[0]!;
        const [title, ...rest] = code[2]!.split(/\s[:–—-]\s|:\s/);
        current = {
          code: code[1]!,
          type: TYPE_BY_PREFIX[prefix] ?? 'FEATURE',
          title: title!.trim().slice(0, 80),
          text: rest.join(' ').trim(),
          module: section,
          sourcePages: [page],
          parentCode: null,
        };
        out.push(current);
      } else if (heading && !/^\d{4}/.test(line)) {
        section = heading[2]!.trim();
        current = null;
      } else if (current && line.trim()) {
        const c: ExtractedRequirement = current;
        c.text = `${c.text} ${line}`.trim();
        if (!c.sourcePages.includes(page)) c.sourcePages.push(page);
      }
    }
  });
  for (const r of out) {
    if (!r.text) r.text = r.title;
    // RG-10.1 details F-10.
    const parent = r.code?.match(/^[A-Z]+-(\d+)\./)?.[1];
    if (parent && r.type !== 'FEATURE') r.parentCode = out.find((x) => x.type === 'FEATURE' && x.code?.endsWith(`-${parent}`))?.code ?? null;
  }
  return out;
}

/** No codes in the document: one requirement per substantial paragraph. */
function paragraphs(pages: string[][], range: { from: number; to: number } | null): ExtractedRequirement[] {
  const out: ExtractedRequirement[] = [];
  pages.forEach((lines, index) => {
    const page = index + 1;
    if (range && (page < range.from || page > range.to)) return;
    for (const line of lines) {
      if (line.length < 60 || out.length >= 60) continue;
      out.push({ code: null, type: 'FEATURE', title: line.split(/[.,:;]/)[0]!.slice(0, 60), text: line, module: 'General', sourcePages: [page], parentCode: null });
    }
  });
  return out;
}

const pointsFor = (text: string) => (text.length <= 70 ? 2 : text.length <= 150 ? 3 : text.length <= 260 ? 5 : 8);

function roleFor(type: string, text: string, roles: string[]) {
  const has = (r: string) => roles.find((x) => x.toLowerCase().includes(r));
  if (/\b(app|mobile|ios|android|phone)\b/i.test(text) && has('mobile')) return has('mobile')!;
  if (type === 'SCREEN') return has('front') ?? has('mobile') ?? roles[0]!;
  if (type === 'NON_FUNCTIONAL') return has('back') ?? has('devops') ?? roles[0]!;
  return has('back') ?? roles[0]!;
}

function draftFor({ module, requirements, project, existingItems }: BacklogInput): BacklogDraft {
  const items: DraftItem[] = [];
  const alsoCovers: BacklogDraft['alsoCovers'] = [];
  const features = requirements.filter((r) => r.type !== 'OUT_OF_SCOPE');
  features.forEach((r, n) => {
    if (r.type === 'CONSTRAINT' || r.type === 'NON_FUNCTIONAL') {
      // Constraints join the existing item that looks most like them, when one does.
      const best = existingItems.map((i) => ({ i, sim: similarity(i.title, r.title) })).sort((a, b) => b.sim - a.sim)[0];
      if (best && best.sim >= 0.3) {
        alsoCovers.push({ item: best.i.title, covers: [r.code] });
        return;
      }
    }
    if (r.type === 'BUSINESS_RULE') {
      // Rules join the item of their feature (RG-10.1 → F-10) when there is one.
      const num = r.code.match(/-(\d+)/)?.[1];
      const owner = items.find((i) => i.covers.some((c) => num && c.endsWith(`-${num}`)));
      if (owner) {
        owner.covers.push(r.code);
        owner.acceptanceCriteria.push(r.title);
        return;
      }
    }
    const story = r.type === 'FEATURE' || r.type === 'SCREEN';
    const points = Math.min(pointsFor(r.text), 8);
    items.push({
      type: story ? 'STORY' : 'TASK',
      title: r.title,
      description: r.text,
      acceptanceCriteria: [`${r.title} works as described in ${r.code}`, 'Errors are shown in plain words'],
      points,
      pointsRationale: points >= 5 ? 'Several rules and screens involved.' : 'Small, well-defined change.',
      role: roleFor(r.type, r.text, project.roles),
      priority: n < Math.ceil(features.length / 2) ? 'MUST' : n < Math.ceil((features.length * 5) / 6) ? 'SHOULD' : 'COULD',
      covers: [r.code],
      dependsOn: items.length ? [items[0]!.title] : [],
    });
  });
  return { epic: { title: module, description: `Everything the spec asks for in “${module}”.` }, items, alsoCovers };
}

export const fakeProvider: AiProvider = {
  name: 'fake',

  async extractRequirements(input) {
    await sleep(STEP_MS * 2);
    const pages = await pdfPagesText(input.spec.data);
    const found = parseRequirements(pages, input.pages);
    const anyCodes = pages.flat().some((l) => CODE_LINE.test(l));
    return { requirements: anyCodes ? found : paragraphs(pages, input.pages) };
  },

  async draftBacklog(input) {
    await sleep(STEP_MS);
    return draftFor(input);
  },

  async nameSprints(input) {
    await sleep(STEP_MS / 2);
    return {
      sprints: input.sprints.map((s) => {
        const epics = s.items.map((i) => i.epic);
        const main = epics.sort((a, b) => epics.filter((e) => e === b).length - epics.filter((e) => e === a).length)[0] ?? 'Delivery';
        return {
          index: s.index,
          name: s.index === 0 ? 'Foundations' : main,
          goal: s.items.length ? `${s.items.slice(0, 2).map((i) => i.title).join(' and ')} ${s.items.length > 2 ? `(+${s.items.length - 2} more)` : ''} work end to end.`.replace(/\s+/g, ' ').trim() : 'Buffer sprint.',
        };
      }),
    };
  },

  async estimate(input) {
    await sleep(STEP_MS / 2);
    const text = [input.item.description, ...input.requirements.map((r) => r.text)].join(' ');
    const points = POINTS.find((p) => p >= pointsFor(text)) ?? 8;
    return { points, rationale: `Re-estimated from ${input.requirements.length} requirement${input.requirements.length === 1 ? '' : 's'}.` };
  },

  async sprintSummary(input) {
    await sleep(STEP_MS / 2);
    const fr = input.language === 'fr';
    const stories = input.delivered.filter((i) => i.type !== 'TASK');
    const main = stories[0]?.epic ?? input.delivered[0]?.epic ?? input.project.name;
    return {
      headline: fr ? `${main} : ce sprint a livré ${input.delivered.length} éléments` : `${main}: this sprint delivered ${input.delivered.length} items`,
      summary: fr
        ? `Le sprint ${input.sprint.number} a avancé sur ${[...new Set(input.delivered.map((i) => i.epic))].slice(0, 3).join(', ')}. ${input.carried.length ? `${input.carried.length} élément(s) passent au sprint suivant.` : 'Tout ce qui était prévu a été livré.'}`
        : `Sprint ${input.sprint.number} moved ${[...new Set(input.delivered.map((i) => i.epic))].slice(0, 3).join(', ')} forward. ${input.carried.length ? `${input.carried.length} item(s) move to the next sprint.` : 'Everything planned was delivered.'}`,
      highlights: (stories.length ? stories : input.delivered).slice(0, 4).map((i) => i.title),
    };
  },

  /** Test-plan spec §6.3: the drafters are pure (fake-drafts.ts); only the wait lives here. */
  async draftTestCases(input) {
    await sleep(STEP_MS);
    return fakeTestCases(input);
  },

  async draftRisks(input) {
    await sleep(STEP_MS);
    return fakeRisks(input);
  },
};
