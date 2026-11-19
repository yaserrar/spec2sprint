import type { BacklogDraft } from '~/lib/ai-schemas';
import type { BacklogInput } from './types';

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
