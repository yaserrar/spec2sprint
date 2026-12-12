'use client';

import * as React from 'react';
import { IMPACT_ANCHORS, PROBABILITY_ANCHORS } from '~/lib/risk/risk-matrix';
import { cn } from '~/lib/utils';
import { RISK_LEVEL_LABEL, RISK_LEVELS } from '~/schemas/risks';
import type { RiskScore } from '~/schemas/risks';
import type { HeatCell, RiskDto } from '~/types';
import { LEVEL_TONE } from './risk-ui';

export type HeatView = 'current' | 'residual';

/** The register filter a cell sets: the cell, not its codes, so it follows the register as risks move. */
export type CellFilter = { view: HeatView; probability: RiskScore; impact: RiskScore };

/** The filter the register applies now: the cell's name and its current risk codes. */
export type CellCodes = { label: string; codes: string[] };

const MAX_CODES = 4;
const COLUMNS = 4;

const cellKey = (view: HeatView, cell: { probability: RiskScore; impact: RiskScore }) => `${view}:${cell.probability}:${cell.impact}`;

/** The filtered cell's current codes, from the heat map as it is now. */
export function cellCodes(cells: { current: HeatCell[]; residual: HeatCell[] }, filter: CellFilter): CellCodes {
  const cell = cells[filter.view].find((c) => c.probability === filter.probability && c.impact === filter.impact);
  return { label: `P${filter.probability} · I${filter.impact}${filter.view === 'residual' ? ' (residual)' : ''}`, codes: cell?.codes ?? [] };
}

/**
 * The 4 × 4 heat map (test-plan spec §3.6, §8.2): probability up, impact to the
 * right, red in the top-right corner. A real table with row and column headers;
 * each cell is a button that filters the register to its risks. One Tab stop:
 * the arrow keys, Home and End move between cells.
 */
export function HeatMap({
  cells,
  view,
  onViewChange,
  filter,
  onFilter,
  occurred,
  onOpen,
}: {
  cells: { current: HeatCell[]; residual: HeatCell[] };
  view: HeatView;
  onViewChange: (view: HeatView) => void;
  filter: CellFilter | null;
  onFilter: (filter: CellFilter | null) => void;
  occurred: RiskDto[];
  onOpen: (risk: RiskDto) => void;
}) {
  const grid = cells[view];
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const [focus, setFocus] = React.useState(0);
  const live = grid.reduce((n, c) => n + c.codes.length, 0);

  const move = (event: React.KeyboardEvent, index: number) => {
    const row = Math.floor(index / COLUMNS);
    const next: Record<string, number> = {
      ArrowRight: Math.min(index + 1, row * COLUMNS + COLUMNS - 1),
      ArrowLeft: Math.max(index - 1, row * COLUMNS),
      ArrowUp: index - COLUMNS >= 0 ? index - COLUMNS : index,
      ArrowDown: index + COLUMNS < grid.length ? index + COLUMNS : index,
      Home: row * COLUMNS,
      End: row * COLUMNS + COLUMNS - 1,
    };
    const target = next[event.key];
    if (target === undefined) return;
    event.preventDefault();
    setFocus(target);
    refs.current[target]?.focus();
  };

  const filterKey = filter ? cellKey(filter.view, filter) : null;
  const select = (cell: HeatCell) => {
    if (!cell.codes.length) return;
    onFilter(filterKey === cellKey(view, cell) ? null : { view, probability: cell.probability, impact: cell.impact });
  };

  return (
    <section aria-labelledby="heat-map-title" className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-fill-faint p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col">
          <h2 id="heat-map-title" className="text-[14.5px] font-medium tracking-tight text-foreground">
            Heat map
          </h2>
          <p className="text-xs text-subtle-foreground">{live ? `${live} open ${live === 1 ? 'risk' : 'risks'}: pick a cell to filter the register` : 'Open and mitigating risks show here'}</p>
        </div>
        <div role="group" aria-label="Position" className="flex rounded-lg border bg-fill p-0.5">
          {(['current', 'residual'] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => {
                onViewChange(v);
                if (filter) onFilter(null);
              }}
              className={cn('rounded-md px-2.5 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50', view === v ? 'bg-fill-raised text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')}
            >
              {v === 'current' ? 'Current' : 'Residual'}
            </button>
          ))}
        </div>
      </div>

      <div className="relative flex min-w-0 gap-2">
        <span aria-hidden className="flex w-4 shrink-0 items-center justify-center text-[11px] text-subtle-foreground [writing-mode:vertical-rl] rotate-180">
          Probability →
        </span>
        <table className="w-full min-w-0 table-fixed border-separate border-spacing-1">
          <caption className="sr-only">
            {view === 'current' ? 'Current' : 'Residual'} position of the open risks: probability by impact. Each cell gives its level and its risk codes.
          </caption>
          {/* First in the DOM so screen readers get the column headers; shown under the grid, where the axis reads best. */}
          <thead className="table-footer-group">
            <tr>
              <td />
              {([1, 2, 3, 4] as const).map((i) => (
                <th key={i} scope="col" className="pt-0.5 text-center font-normal">
                  <span className="sr-only">Impact </span>
                  <span className="block font-mono text-xs text-foreground">{i}</span>
                  <span className="hidden truncate text-[10.5px] text-subtle-foreground sm:block">{IMPACT_ANCHORS.en[i].label}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[0, 1, 2, 3].map((row) => {
              const p = grid[row * COLUMNS]!.probability;
              return (
                <tr key={p}>
                  <th scope="row" className="w-6 pr-1 text-right align-middle font-normal sm:w-16">
                    <span className="sr-only">Probability </span>
                    <span className="block font-mono text-xs text-foreground">{p}</span>
                    <span className="hidden truncate text-[10.5px] text-subtle-foreground sm:block">{PROBABILITY_ANCHORS.en[p].label}</span>
                  </th>
                  {grid.slice(row * COLUMNS, row * COLUMNS + COLUMNS).map((cell, col) => {
                    const index = row * COLUMNS + col;
                    const key = cellKey(view, cell);
                    const pressed = filterKey === key;
                    const shown = cell.codes.slice(0, MAX_CODES);
                    const more = cell.codes.length - shown.length;
                    return (
                      <td key={key} className="p-0">
                        <button
                          ref={(el) => {
                            refs.current[index] = el;
                          }}
                          type="button"
                          tabIndex={index === focus ? 0 : -1}
                          aria-pressed={pressed}
                          aria-disabled={!cell.codes.length || undefined}
                          aria-label={`Probability ${cell.probability}, impact ${cell.impact}: ${RISK_LEVEL_LABEL[cell.level]}, ${cell.codes.length ? `${cell.codes.length} ${cell.codes.length === 1 ? 'risk' : 'risks'}: ${cell.codes.join(', ')}` : 'no risk'}`}
                          onFocus={() => setFocus(index)}
                          onKeyDown={(e) => move(e, index)}
                          onClick={() => select(cell)}
                          className={cn(
                            'flex min-h-[70px] w-full flex-col items-start gap-1 rounded-lg border border-transparent p-1 text-left sm:p-1.5 transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/60 sm:min-h-20',
                            LEVEL_TONE[cell.level].cell,
                            pressed && 'border-foreground/60',
                            !cell.codes.length && 'cursor-default',
                          )}
                        >
                          <span className="@container flex w-full min-w-0 items-center gap-1 text-[10px] leading-none text-muted-foreground">
                            {/* The cell's colour already says it: in a narrow cell the dot gives its room to the level's name. */}
                            <span aria-hidden className={cn('hidden size-1.5 shrink-0 rounded-full @min-[3.5rem]:block', LEVEL_TONE[cell.level].swatch)} />
                            <span className="truncate">{RISK_LEVEL_LABEL[cell.level]}</span>
                          </span>
                          <span aria-hidden className="flex flex-wrap gap-0.5">
                            {shown.map((code) => (
                              <span key={code} className="rounded bg-background/80 px-1 font-mono text-[10.5px] leading-4 text-foreground">
                                {code}
                              </span>
                            ))}
                            {more > 0 ? <span className="rounded px-1 font-mono text-[10.5px] leading-4 text-foreground">+{more}</span> : null}
                          </span>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p aria-hidden className="-mt-2 text-center text-[11px] text-subtle-foreground">Impact →</p>

      <ul aria-label="Levels" className="flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground">
        {RISK_LEVELS.map((level) => (
          <li key={level} className="flex items-center gap-1.5">
            <span aria-hidden className={cn('size-2.5 rounded-sm', LEVEL_TONE[level].swatch)} />
            {RISK_LEVEL_LABEL[level]}
          </li>
        ))}
      </ul>

      {occurred.length ? (
        <div className="flex flex-col gap-1.5 border-t pt-3">
          <h3 className="text-xs font-medium text-foreground">Risks that occurred</h3>
          <ul className="flex flex-col gap-1">
            {occurred.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => onOpen(r)} className="flex w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-left text-[13px] outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring/50">
                  <span className="shrink-0 font-mono text-xs text-danger-muted">{r.code}</span>
                  <span className="truncate text-foreground">{r.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
