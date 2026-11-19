import { normalize, similarity } from './spec-diff';

/**
 * Pure helpers for drafting the backlog (spec §3.2), kept out of the service
 * so they can be tested.
 */

type Req = { module: string; type: string };

/**
 * A module with no feature and no screen (assumptions, tech stack,
 * non-functional requirements…) constrains how other work is built more than
 * it adds work of its own.
 */
export function isContextModule(requirements: { type: string }[]): boolean {
  return !requirements.some((r) => r.type === 'FEATURE' || r.type === 'SCREEN');
}

/**
 * The order to draft modules in: modules with features first (in spec order),
 * then context modules, so these can link their requirements to items that
 * already exist instead of drafting the same work again.
 */
export function draftOrder(modules: string[], requirements: Req[]): string[] {
  const context = (m: string) => isContextModule(requirements.filter((r) => r.module === m));
  return [...modules.filter((m) => !context(m)), ...modules.filter(context)];
}

/** The candidate with this title: exact (case and punctuation aside), else the most similar one (≥ 0.75). */
export function matchTitle<T extends { title: string }>(title: string, candidates: T[]): T | undefined {
  const key = normalize(title);
  const exact = candidates.find((c) => normalize(c.title) === key);
  if (exact) return exact;
  return candidates
    .map((c) => ({ c, sim: similarity(c.title, title) }))
    .filter((o) => o.sim >= 0.75)
    .sort((a, b) => b.sim - a.sim)[0]?.c;
}
