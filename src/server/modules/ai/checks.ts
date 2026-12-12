import type { BacklogDraft, RiskCategory, RiskDraft, TestCaseDraft } from '~/lib/ai-schemas';
import { CLIENT_OWNER, PROJECT_LEAD } from '~/lib/risk/risk-labels';
import { similarity } from '~/lib/spec-diff';
import { isVerifiable, MAX_E2E_PER_ITEM } from '~/lib/tests/test-cases';
import type { BacklogInput, RisksInput, TestCasesInput } from './types';

/**
 * What a backlog draft's schema can't check: codes that exist, sizes, the
 * team's roles. A message here is sent back to Claude for one retry.
 */
export function checkDraft(value: BacklogDraft, input: BacklogInput): string | null {
  const codes = new Set(input.requirements.map((r) => r.code));
  const used = [...value.items.flatMap((i) => i.covers), ...value.alsoCovers.flatMap((l) => l.covers)];
  const unknown = [...new Set(used.filter((c) => !codes.has(c)))];
  if (unknown.length) return `these codes don't exist: ${unknown.join(', ')}. Use only the codes listed.`;
  const tooBig = value.items.filter((i) => i.points > 13).map((i) => i.title);
  if (tooBig.length) return `split these items, they're over 13 points: ${tooBig.join(', ')}.`;
  const roles = new Set(input.project.roles);
  const wrongRole = value.items.filter((i) => !roles.has(i.role)).map((i) => `${i.title} (${i.role})`);
  if (wrongRole.length) return `role must be one of ${input.project.roles.join(', ')}; wrong for ${wrongRole.join(', ')}.`;
  return null;
}

/** Steps per case (test-plan spec §3.1). */
export const MAX_STEPS = 8;

/** Risks per answer; titles this similar are the same risk (test-plan spec §6.2). */
export const MAX_AI_RISKS = 12;
const DUPLICATE_TITLE = 0.8;
/** A risk this similar to a computed signal of the same category repeats it. */
export const REPEATS_SIGNAL = 0.6;

/** Risk categories that must name the requirements they come from. */
export const CITING_CATEGORIES: readonly RiskCategory[] = ['SCOPE', 'INTEGRATION', 'SECURITY', 'REGULATORY', 'PERFORMANCE'];

const MAX_NAMED = 4;
const named = (list: string[]) => (list.length > MAX_NAMED ? `${list.slice(0, MAX_NAMED).join(', ')} and ${list.length - MAX_NAMED} more` : list.join(', '));

/**
 * What a test-case draft's schema can't check (test-plan spec §6.2), before
 * clipping: refs, criterion numbers, one `MAIN` per criterion, requirement
 * codes, `E2E` count, steps and verifiable expected results. Too many extra
 * cases are clipped by the job, not refused. A message here is sent back to
 * Claude for one retry.
 */
export function checkTestCases(value: TestCaseDraft, input: TestCasesInput): string | null {
  const items = new Map(input.items.map((i) => [i.ref, i]));
  const seen = new Set<string>();
  const unknown: string[] = [];
  const repeated: string[] = [];
  for (const entry of value.items) {
    if (!items.has(entry.ref)) unknown.push(entry.ref);
    else if (seen.has(entry.ref)) repeated.push(entry.ref);
    seen.add(entry.ref);
  }
  if (unknown.length) return `these refs don't exist: ${named(unknown)}. Use only the refs listed (${input.items.map((i) => i.ref).join(', ')}).`;
  if (repeated.length) return `each ref must appear once; repeated: ${named(repeated)}. Put all of an item's cases under one entry.`;
  const missing = input.items.filter((i) => !value.items.some((e) => e.ref === i.ref && e.cases.length)).map((i) => i.ref);
  if (missing.length) return `every item needs its cases; none for ${named(missing)}.`;

  const problems: string[] = [];
  for (const entry of value.items) {
    const item = items.get(entry.ref)!;
    const count = item.acceptanceCriteria.length;
    const badCriterion = entry.cases.filter((c) => c.criterion !== null && (c.criterion < 1 || c.criterion > count));
    if (badCriterion.length) problems.push(`${entry.ref}: criterion must be from 1 to ${count} or null (wrong for "${badCriterion[0]!.title}")`);
    const mainless = entry.cases.filter((c) => c.kind === 'MAIN' && c.criterion === null);
    if (mainless.length) problems.push(`${entry.ref}: a MAIN case checks one criterion, so its criterion can't be null ("${mainless[0]!.title}")`);
    for (let n = 1; n <= count; n++) {
      const mains = entry.cases.filter((c) => c.kind === 'MAIN' && c.criterion === n).length;
      if (mains !== 1) problems.push(`${entry.ref}: criterion ${n} needs exactly one MAIN case (has ${mains})`);
    }
    const covered = new Set(item.requirements.map((r) => r.code));
    const citing = entry.cases.filter((c) => c.kind !== 'NON_FUNCTIONAL' && c.requirementCodes.length);
    if (citing.length) problems.push(`${entry.ref}: only NON_FUNCTIONAL cases cite requirementCodes ("${citing[0]!.title}" is ${citing[0]!.kind})`);
    const foreign = [...new Set(entry.cases.flatMap((c) => c.requirementCodes).filter((code) => !covered.has(code)))];
    if (foreign.length) problems.push(`${entry.ref}: cites codes it doesn't cover (${named(foreign)}); use ${[...covered].join(', ') || 'none'}`);
    const e2e = entry.cases.filter((c) => c.level === 'E2E').length;
    if (e2e > MAX_E2E_PER_ITEM) problems.push(`${entry.ref}: at most ${MAX_E2E_PER_ITEM} E2E cases (has ${e2e}); use API or UNIT for the others`);
    const badSteps = entry.cases.filter((c) => c.steps.length < 1 || c.steps.length > MAX_STEPS);
    if (badSteps.length) problems.push(`${entry.ref}: 1 to ${MAX_STEPS} steps per case (wrong for "${badSteps[0]!.title}")`);
    const vague = entry.cases.filter((c) => !isVerifiable(c.expected));
    if (vague.length) problems.push(`${entry.ref}: expected results must be observable (a message, a status code, a stored value, a screen), not "${vague[0]!.expected}"`);
  }
  if (!problems.length) return null;
  const shown = problems.slice(0, 6).join('; ');
  return `${shown}${problems.length > 6 ? `; and ${problems.length - 6} more problems` : ''}.`;
}

/**
 * What a risk draft's schema can't check (test-plan spec §6.2): codes that
 * exist, citations, owners, the count, duplicates, and risks code already
 * computed. Probability and impact are never refused: the job clamps them
 * to 1–4 (`clampScore`), so a stray 5 doesn't cost the one retry.
 */
export function checkRisks(value: RiskDraft, input: RisksInput): string | null {
  if (value.risks.length > MAX_AI_RISKS) return `at most ${MAX_AI_RISKS} risks (got ${value.risks.length}): keep the most important ones.`;
  const codes = new Set(input.requirements.map((r) => r.code));
  const unknown = [...new Set(value.risks.flatMap((r) => r.relatedCodes).filter((c) => !codes.has(c)))];
  if (unknown.length) return `these codes don't exist: ${named(unknown)}. Use only the requirement codes listed.`;
  const uncited = value.risks.filter((r) => CITING_CATEGORIES.includes(r.category) && !r.relatedCodes.length).map((r) => r.title);
  if (uncited.length) return `${CITING_CATEGORIES.join(', ')} risks must cite at least one requirement code in relatedCodes; none for ${named(uncited)}.`;
  const owners = [...input.project.roles, PROJECT_LEAD, CLIENT_OWNER];
  const wrongOwner = value.risks.filter((r) => !owners.includes(r.owner)).map((r) => `${r.title} (${r.owner})`);
  if (wrongOwner.length) return `owner must be one of ${owners.join(', ')}; wrong for ${named(wrongOwner)}.`;
  for (let i = 0; i < value.risks.length; i++) {
    for (let j = i + 1; j < value.risks.length; j++) {
      const [a, b] = [value.risks[i]!, value.risks[j]!];
      if (similarity(a.title, b.title) >= DUPLICATE_TITLE) return `"${a.title}" and "${b.title}" are the same risk: merge them.`;
    }
  }
  for (const risk of value.risks) {
    const signal = input.signals.find((s) => s.category === risk.category && similarity(s.title, risk.title) >= REPEATS_SIGNAL);
    if (signal) return `"${risk.title}" repeats a risk code already found ("${signal.title}"): leave it out.`;
  }
  return null;
}
