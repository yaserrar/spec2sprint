import { describe, expect, it } from 'vitest';
import type { RiskScore, RiskStatus } from '~/schemas/risks';
import {
  clampScore,
  criticalityOf,
  heatMap,
  IMPACT_ANCHORS,
  impactOfDelay,
  levelCounts,
  levelOf,
  occurredRisks,
  PROBABILITY_ANCHORS,
  sortRisks,
  type MatrixRisk,
} from './risk-matrix';

const risk = (code: string, p: RiskScore, i: RiskScore, over: Partial<MatrixRisk> = {}): MatrixRisk => ({
  code,
  probability: p,
  impact: i,
  residualProbability: null,
  residualImpact: null,
  status: 'OPEN',
  ...over,
});

describe('levelOf', () => {
  it('reads every one of the 16 cells from the lookup', () => {
    const grid = ([4, 3, 2, 1] as const).map((p) => ([1, 2, 3, 4] as const).map((i) => levelOf(p, i)));
    expect(grid).toEqual([
      ['MODERATE', 'HIGH', 'CRITICAL', 'CRITICAL'],
      ['LOW', 'MODERATE', 'HIGH', 'CRITICAL'],
      ['LOW', 'MODERATE', 'MODERATE', 'HIGH'],
      ['LOW', 'LOW', 'LOW', 'HIGH'],
    ]);
  });

  it('never shows an impact-4 risk below High, even when rare', () => {
    expect(levelOf(1, 4)).toBe('HIGH');
    expect(criticalityOf(1, 4)).toBe(4);
  });
});

describe('impactOfDelay', () => {
  it.each([
    [0, 1],
    [2, 1],
    [3, 2],
    [10, 2],
    [11, 3],
    [20, 3],
    [21, 4],
    [60, 4],
  ])('%i working days late → impact %i', (days, impact) => {
    expect(impactOfDelay(days)).toBe(impact);
  });
});

describe('clampScore', () => {
  it('clamps a stray score to 1–4 instead of refusing it', () => {
    expect([clampScore(5), clampScore(0), clampScore(2.6), clampScore(Number.NaN)]).toEqual([4, 1, 3, 1]);
  });
});

describe('anchors', () => {
  it('has four anchors per scale in both languages, impact 4 not named like a level', () => {
    for (const language of ['fr', 'en'] as const) {
      expect(Object.keys(PROBABILITY_ANCHORS[language])).toEqual(['1', '2', '3', '4']);
      expect(Object.keys(IMPACT_ANCHORS[language])).toEqual(['1', '2', '3', '4']);
    }
    expect(IMPACT_ANCHORS.fr[4].label).toBe('Grave');
    expect(IMPACT_ANCHORS.en[4].label).toBe('Severe');
    expect(PROBABILITY_ANCHORS.fr[3].label).toBe('Probable');
  });
});

describe('heatMap', () => {
  const risks = [
    risk('R-01', 3, 3),
    risk('R-02', 4, 4, { residualProbability: 2, residualImpact: 2 }),
    risk('R-03', 3, 3, { residualProbability: 1, residualImpact: 3 }),
    risk('R-04', 2, 2),
    risk('R-05', 4, 4, { status: 'DRAFT' }),
    risk('R-06', 4, 4, { status: 'CLOSED' }),
    risk('R-07', 4, 4, { status: 'OCCURRED' }),
    risk('R-08', 1, 1, { status: 'MITIGATING' }),
  ];
  const at = (cells: ReturnType<typeof heatMap>, p: number, i: number) =>
    cells.find((c) => c.probability === p && c.impact === i)!;

  it('gives 16 cells, probability 4 on the top row, impact 4 on the right', () => {
    const cells = heatMap(risks, 'current');
    expect(cells).toHaveLength(16);
    expect(cells.slice(0, 4).map((c) => [c.probability, c.impact])).toEqual([
      [4, 1],
      [4, 2],
      [4, 3],
      [4, 4],
    ]);
    expect(cells[3]!.level).toBe('CRITICAL');
    expect(cells.at(-1)).toMatchObject({ probability: 1, impact: 4, level: 'HIGH' });
  });

  it('places live risks at their current position, leaving drafts, closed and occurred ones out', () => {
    const cells = heatMap(risks, 'current');
    expect(at(cells, 4, 4).codes).toEqual(['R-02']);
    expect(at(cells, 3, 3).codes).toEqual(['R-01', 'R-03']);
    expect(at(cells, 1, 1).codes).toEqual(['R-08']);
    expect(cells.flatMap((c) => c.codes).sort()).toEqual(['R-01', 'R-02', 'R-03', 'R-04', 'R-08']);
  });

  it('uses the residual position when set, else the current one', () => {
    const cells = heatMap(risks, 'residual');
    expect(at(cells, 4, 4).codes).toEqual([]);
    expect(at(cells, 2, 2).codes).toEqual(['R-02', 'R-04']);
    expect(at(cells, 1, 3).codes).toEqual(['R-03']);
    expect(at(cells, 3, 3).codes).toEqual(['R-01']);
  });
});

describe('sortRisks', () => {
  it('orders by criticality, then impact, then code (numerically)', () => {
    const sorted = sortRisks([
      risk('R-10', 2, 2),
      risk('R-03', 4, 1),
      risk('R-02', 1, 4),
      risk('R-100', 3, 3),
      risk('R-99', 3, 3),
      risk('R-01', 2, 2),
    ]);
    expect(sorted.map((r) => r.code)).toEqual(['R-99', 'R-100', 'R-02', 'R-01', 'R-10', 'R-03']);
  });
});

describe('levelCounts and occurred risks', () => {
  it('counts open and mitigating risks per level only', () => {
    const statuses: RiskStatus[] = ['OPEN', 'MITIGATING', 'DRAFT', 'CLOSED', 'OCCURRED'];
    const risks = statuses.map((status, n) => risk(`R-0${n + 1}`, 4, 4, { status }));
    expect(levelCounts([...risks, risk('R-09', 1, 1), risk('R-08', 2, 3)])).toEqual({
      LOW: 1,
      MODERATE: 1,
      HIGH: 0,
      CRITICAL: 2,
    });
    expect(levelCounts([])).toEqual({ LOW: 0, MODERATE: 0, HIGH: 0, CRITICAL: 0 });
  });

  it('lists the risks that occurred apart, sorted like the register', () => {
    const list = occurredRisks([
      risk('R-01', 2, 2, { status: 'OCCURRED' }),
      risk('R-02', 3, 3),
      risk('R-03', 4, 3, { status: 'OCCURRED' }),
    ]);
    expect(list.map((r) => r.code)).toEqual(['R-03', 'R-01']);
  });
});
