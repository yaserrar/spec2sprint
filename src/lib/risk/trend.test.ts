import { describe, expect, it } from 'vitest';
import type { RiskScore } from '~/schemas/risks';
import type { SnapshotRisk } from '~/types';
import {
  compareSnapshots,
  hasLaterSnapshot,
  isKickoffFrozen,
  movesOf,
  previousSnapshot,
  snapshotFigures,
  toSnapshotRisk,
  type SnapshotRef,
} from './trend';

const risk = (code: string, p: RiskScore, i: RiskScore, over: Partial<SnapshotRisk> = {}): SnapshotRisk => ({
  code,
  title: `Risk ${code}`,
  category: 'SCHEDULE',
  probability: p,
  impact: i,
  residualProbability: null,
  residualImpact: null,
  status: 'OPEN',
  owner: 'project-lead',
  ownerName: '',
  clientVisible: true,
  reviewedAt: null,
  actions: [],
  ...over,
});

describe('compareSnapshots', () => {
  it('finds new, up, down, stable, closed and occurred risks', () => {
    const before = [
      risk('R-01', 2, 2),
      risk('R-02', 3, 3),
      risk('R-03', 2, 2),
      risk('R-04', 3, 3),
      risk('R-05', 3, 3),
      risk('R-06', 2, 2, { status: 'DRAFT' }),
      risk('R-07', 2, 2, { status: 'CLOSED' }),
      risk('R-08', 2, 3),
    ];
    const after = [
      risk('R-01', 3, 3), // Moderate → High
      risk('R-02', 2, 2), // High → Moderate
      risk('R-03', 2, 2, { status: 'MITIGATING' }),
      risk('R-04', 3, 3, { status: 'CLOSED' }),
      risk('R-05', 3, 3, { status: 'OCCURRED' }),
      risk('R-06', 2, 2), // reviewed since the last snapshot
      risk('R-07', 2, 2), // reopened
      risk('R-08', 3, 2), // same level and criticality, moved within the grid
      risk('R-09', 1, 1),
    ];
    expect(compareSnapshots(before, after, '2027-02-01').trend).toEqual({
      'R-01': 'UP',
      'R-02': 'DOWN',
      'R-03': 'STABLE',
      'R-04': 'CLOSED',
      'R-05': 'OCCURRED',
      'R-06': 'NEW',
      'R-07': 'NEW',
      'R-08': 'STABLE',
      'R-09': 'NEW',
    });
  });

  it('compares by level first, then criticality', () => {
    // P2 × I4 (High, 8) → P3 × I3 (High, 9): same level, higher criticality.
    expect(compareSnapshots([risk('R-01', 2, 4)], [risk('R-01', 3, 3)], '2027-02-01').trend['R-01']).toBe(
      'UP',
    );
    // P4 × I1 (Moderate, 4) → P1 × I4 (High, 4): level up even though P × I is the same.
    expect(compareSnapshots([risk('R-01', 4, 1)], [risk('R-01', 1, 4)], '2027-02-01').trend['R-01']).toBe(
      'UP',
    );
  });

  it('leaves out drafts and risks closed before anyone saw them open; keeps closed risks stable', () => {
    const trend = compareSnapshots(
      [risk('R-02', 2, 2, { status: 'CLOSED' })],
      [
        risk('R-01', 2, 2, { status: 'DRAFT' }),
        risk('R-02', 2, 2, { status: 'CLOSED' }),
        risk('R-03', 2, 2, { status: 'CLOSED' }),
      ],
      '2027-02-01',
    ).trend;
    expect(trend).toEqual({ 'R-02': 'STABLE' });
  });

  it('lists the actions done since and the actions late', () => {
    const before = [
      risk('R-01', 3, 3, {
        actions: [
          { text: 'Spike on payments', kind: 'SPIKE', dueDate: '2027-01-15', done: false },
          { text: 'Name a backup', kind: 'TASK', dueDate: null, done: true },
        ],
      }),
    ];
    const after = [
      risk('R-01', 3, 3, {
        actions: [
          { text: 'Spike on payments', kind: 'SPIKE', dueDate: '2027-01-15', done: true },
          { text: 'Name a backup', kind: 'TASK', dueDate: null, done: true },
          { text: 'Sign the change request', kind: 'CONTRACT', dueDate: '2027-01-31', done: false },
          { text: 'Due on the day', kind: 'TASK', dueDate: '2027-02-01', done: false },
        ],
      }),
      risk('R-02', 2, 2, {
        status: 'CLOSED',
        actions: [{ text: 'Old', kind: 'TASK', dueDate: '2027-01-02', done: false }],
      }),
      risk('R-03', 2, 2, { actions: [{ text: 'Added done', kind: 'DECISION', dueDate: null, done: true }] }),
    ];
    const { actionsDone, actionsLate } = compareSnapshots(before, after, '2027-02-01');
    expect(actionsDone.map((a) => [a.code, a.text])).toEqual([
      ['R-01', 'Spike on payments'],
      ['R-03', 'Added done'],
    ]);
    expect(actionsLate).toEqual([
      {
        code: 'R-01',
        riskTitle: 'Risk R-01',
        text: 'Sign the change request',
        kind: 'CONTRACT',
        dueDate: '2027-01-31',
      },
    ]);
  });
});

describe('movesOf and snapshotFigures', () => {
  it('groups codes per move', () => {
    expect(
      movesOf({
        'R-10': 'NEW',
        'R-02': 'NEW',
        'R-03': 'UP',
        'R-04': 'STABLE',
        'R-05': 'CLOSED',
        'R-06': 'DOWN',
      }),
    ).toEqual({
      new: ['R-02', 'R-10'],
      closed: ['R-05'],
      up: ['R-03'],
      down: ['R-06'],
    });
  });

  it('gives the first snapshot no trend, then counts moves against the one before', () => {
    const figures = snapshotFigures([
      { date: '2027-01-04', risks: [risk('R-01', 2, 2), risk('R-02', 4, 4)] },
      {
        date: '2027-01-15',
        risks: [risk('R-01', 3, 3), risk('R-02', 4, 4, { status: 'OCCURRED' }), risk('R-03', 1, 1)],
      },
    ]);
    expect(figures[0]).toEqual({
      levelCounts: { LOW: 0, MODERATE: 1, HIGH: 0, CRITICAL: 1 },
      occurred: 0,
      moves: null,
    });
    expect(figures[1]).toEqual({
      levelCounts: { LOW: 1, MODERATE: 0, HIGH: 1, CRITICAL: 0 },
      occurred: 1,
      moves: { new: 1, closed: 0, up: 1, down: 0 },
    });
  });
});

describe('previousSnapshot', () => {
  const snapshots: SnapshotRef[] = [
    { kind: 'COPIL', key: 'COPIL:2027-01-20', date: '2027-01-20' },
    { kind: 'SPRINT', key: 'SPRINT:1', date: '2027-01-29' },
    { kind: 'KICKOFF', key: 'KICKOFF', date: '2027-01-04' },
    { kind: 'SPRINT', key: 'SPRINT:0', date: '2027-01-15' },
    { kind: 'COPIL', key: 'COPIL:2027-02-17', date: '2027-02-17' },
  ];

  it('a sprint compares with the latest snapshot before its end, never itself', () => {
    expect(previousSnapshot(snapshots, '2027-01-29', 'SPRINT')?.key).toBe('COPIL:2027-01-20');
    expect(previousSnapshot(snapshots, '2027-01-15', 'SPRINT')?.key).toBe('KICKOFF');
    expect(previousSnapshot(snapshots, '2027-01-04', 'SPRINT')).toBeNull();
  });

  it('a COPIL compares with the previous COPIL, not the sprint snapshots, else the kickoff', () => {
    expect(previousSnapshot(snapshots, '2027-02-17', 'COPIL')?.key).toBe('COPIL:2027-01-20');
    expect(previousSnapshot(snapshots, '2027-01-20', 'COPIL')?.key).toBe('KICKOFF');
    expect(
      previousSnapshot(
        snapshots.filter((s) => s.kind !== 'KICKOFF'),
        '2027-01-20',
        'COPIL',
      ),
    ).toBeNull();
  });

  it('a kickoff compares with nothing', () => {
    expect(previousSnapshot(snapshots, '2027-03-01', 'KICKOFF')).toBeNull();
  });

  it('a snapshot is kept once a later one exists; the kickoff once any other exists', () => {
    expect(hasLaterSnapshot(snapshots, 'SPRINT:0', '2027-01-15')).toBe(true);
    expect(hasLaterSnapshot(snapshots, 'COPIL:2027-02-17', '2027-02-17')).toBe(false);
    expect(isKickoffFrozen(snapshots)).toBe(true);
    expect(isKickoffFrozen([{ kind: 'KICKOFF', key: 'KICKOFF', date: '2027-01-04' }])).toBe(false);
  });
});

describe('toSnapshotRisk', () => {
  it('keeps the stored fields only, with the review date as an ISO string', () => {
    const snap = toSnapshotRisk({
      ...risk('R-01', 3, 3),
      reviewedAt: new Date('2027-01-05T10:00:00Z'),
      actions: [{ text: 'Spike', kind: 'SPIKE', dueDate: null, done: false }],
    });
    expect(snap.reviewedAt).toBe('2027-01-05T10:00:00.000Z');
    expect(Object.keys(snap).sort()).toEqual(
      [
        'code',
        'title',
        'category',
        'probability',
        'impact',
        'residualProbability',
        'residualImpact',
        'status',
        'owner',
        'ownerName',
        'clientVisible',
        'reviewedAt',
        'actions',
      ].sort(),
    );
  });
});
