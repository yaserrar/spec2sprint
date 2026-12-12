import { plural } from '~/lib/format';
import type { RegenerateLoss } from '~/schemas/backlog';

/**
 * What regenerating the backlog would delete (test-plan spec §3.1): reviewed
 * and hand-written test cases, recorded results, and mitigation items linked
 * to risk actions. Pure: the backlog service counts, this decides and words it.
 */
export function hasLoss(loss: RegenerateLoss): boolean {
  return loss.reviewedCases > 0 || loss.manualCases > 0 || loss.casesWithResult > 0 || loss.linkedActions > 0;
}

/** "12 reviewed test cases, 3 results and 2 mitigation items will be deleted." Null when nothing would be. */
export function lossMessage(loss: RegenerateLoss): string | null {
  const parts = [
    loss.reviewedCases ? plural(loss.reviewedCases, 'reviewed test case') : null,
    loss.manualCases ? plural(loss.manualCases, 'test case written by hand', 'test cases written by hand') : null,
    loss.casesWithResult ? plural(loss.casesWithResult, 'result') : null,
    loss.linkedActions ? plural(loss.linkedActions, 'mitigation item') : null,
  ].filter((part): part is string => part !== null);
  if (!parts.length) return null;
  const list = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)!}`;
  return `${list} will be deleted.`;
}

/**
 * Whether more would be deleted now than when the regenerate was asked for
 * (`confirmed`, all zeros when there was nothing to confirm): work done while
 * the backlog was being drafted is never deleted without asking again.
 */
export function lossGrew(confirmed: RegenerateLoss, now: RegenerateLoss): boolean {
  return (Object.keys(now) as (keyof RegenerateLoss)[]).some((key) => now[key] > confirmed[key]);
}
