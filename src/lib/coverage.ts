/**
 * Coverage (spec §3.6): every requirement must be covered by at least one
 * active item, or marked out of scope with a reason. Items that cover
 * nothing are flagged too. Uncovered requirements block the export until
 * the user confirms them as intentionally left out.
 */
export type CoverageRequirement = {
  id: string;
  code: string;
  title: string;
  type: string;
  module: string;
  status: string; // NEW | REVIEWED | OUT_OF_SCOPE
  outOfScopeReason: string | null;
};

export type CoverageItem = { id: string; title: string; status: string; requirementIds: string[] };

export type CoverageStatus = 'COVERED' | 'UNCOVERED' | 'OUT_OF_SCOPE';

export type CoverageRow = { requirementId: string; status: CoverageStatus; itemIds: string[] };

export type Coverage = {
  rows: CoverageRow[];
  /** Active items that cover no requirement ("is this item needed?"). Template items are expected here. */
  orphanItemIds: string[];
  counts: Record<CoverageStatus, number>;
  /** Share of in-scope requirements that are covered (1 when there are none). */
  ratio: number;
};

export function computeCoverage(requirements: CoverageRequirement[], items: CoverageItem[]): Coverage {
  const active = items.filter((i) => i.status !== 'DESCOPED');
  const coveredBy = new Map<string, string[]>();
  for (const item of active) {
    for (const r of item.requirementIds) coveredBy.set(r, [...(coveredBy.get(r) ?? []), item.id]);
  }
  const rows: CoverageRow[] = requirements.map((r) => {
    const itemIds = coveredBy.get(r.id) ?? [];
    const status: CoverageStatus =
      r.status === 'OUT_OF_SCOPE' || r.type === 'OUT_OF_SCOPE' ? 'OUT_OF_SCOPE' : itemIds.length ? 'COVERED' : 'UNCOVERED';
    return { requirementId: r.id, status, itemIds };
  });
  const counts: Record<CoverageStatus, number> = { COVERED: 0, UNCOVERED: 0, OUT_OF_SCOPE: 0 };
  for (const row of rows) counts[row.status]++;
  const inScope = counts.COVERED + counts.UNCOVERED;
  const known = new Set(requirements.map((r) => r.id));
  return {
    rows,
    orphanItemIds: active.filter((i) => !i.requirementIds.some((r) => known.has(r))).map((i) => i.id),
    counts,
    ratio: inScope ? counts.COVERED / inScope : 1,
  };
}

/** One CSV field: quoted when needed, formula-looking values defused for spreadsheets. */
export function csvField(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function coverageCsv(
  requirements: CoverageRequirement[],
  items: { id: string; title: string }[],
  coverage: Coverage,
  pages: Map<string, number[]>,
): string {
  const titles = new Map(items.map((i) => [i.id, i.title]));
  const byId = new Map(requirements.map((r) => [r.id, r]));
  const lines = [['Code', 'Type', 'Module', 'Requirement', 'Pages', 'Status', 'Covered by', 'Reason out of scope'].join(',')];
  for (const row of coverage.rows) {
    const r = byId.get(row.requirementId)!;
    lines.push(
      [
        r.code,
        r.type,
        r.module,
        r.title,
        (pages.get(r.id) ?? []).join(' '),
        row.status === 'COVERED' ? 'Covered' : row.status === 'UNCOVERED' ? 'Not covered' : 'Out of scope',
        row.itemIds.map((id) => titles.get(id)).join(' | '),
        r.outOfScopeReason ?? '',
      ]
        .map(csvField)
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}
