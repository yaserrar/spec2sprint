import { describe, expect, it } from 'vitest';
import { PRIORITY_VALUES, TEST_KINDS, type TestKind } from '~/lib/ai-schemas';
import {
  CASE_LIMITS,
  clipCases,
  criteriaWithoutCase,
  defaultPriority,
  formatCodes,
  isVerifiable,
  relinkCriteria,
  RELINK_NOTES,
  tiedRiskLevel,
  withoutTakenMains,
  type RelinkCase,
} from './test-cases';

describe('formatCodes', () => {
  it('pads to the width and counts from the first number', () => {
    expect(formatCodes('TC', 41, 5, 3)).toEqual(['TC-041', 'TC-042', 'TC-043', 'TC-044', 'TC-045']);
    expect(formatCodes('R', 1, 2, 2)).toEqual(['R-01', 'R-02']);
    expect(formatCodes('TC', 1, 0, 3)).toEqual([]);
  });

  it('grows past 999 instead of wrapping', () => {
    expect(formatCodes('TC', 998, 4, 3)).toEqual(['TC-998', 'TC-999', 'TC-1000', 'TC-1001']);
  });
});

describe('defaultPriority', () => {
  const expected = {
    MUST: { itemWide: 'HIGH', extra: 'MEDIUM' },
    SHOULD: { itemWide: 'MEDIUM', extra: 'LOW' },
    COULD: { itemWide: 'LOW', extra: 'LOW' },
  } as const;
  const isExtra = (kind: TestKind) => kind === 'EDGE' || kind === 'ERROR';

  it('follows the item priority, edge and error cases one step lower', () => {
    for (const priority of PRIORITY_VALUES) {
      for (const kind of TEST_KINDS) {
        const want = isExtra(kind) ? expected[priority].extra : expected[priority].itemWide;
        expect(defaultPriority(priority, kind, null), `${priority} ${kind}`).toBe(want);
        expect(defaultPriority(priority, kind, 'LOW'), `${priority} ${kind} low risk`).toBe(want);
        expect(defaultPriority(priority, kind, 'MODERATE'), `${priority} ${kind} moderate risk`).toBe(want);
      }
    }
  });

  it('raises the cases of an item tied to a High or Critical risk', () => {
    for (const level of ['HIGH', 'CRITICAL'] as const) {
      for (const priority of PRIORITY_VALUES) {
        for (const kind of TEST_KINDS) {
          const want = isExtra(kind)
            ? expected[priority].extra === 'LOW'
              ? 'MEDIUM'
              : expected[priority].extra
            : 'HIGH';
          expect(defaultPriority(priority, kind, level), `${priority} ${kind} ${level}`).toBe(want);
        }
      }
    }
    expect(defaultPriority('COULD', 'EDGE', 'CRITICAL')).toBe('MEDIUM');
    expect(defaultPriority('MUST', 'ERROR', 'HIGH')).toBe('MEDIUM');
  });

  it('takes the highest level among open risks only', () => {
    expect(tiedRiskLevel([])).toBeNull();
    expect(
      tiedRiskLevel([
        { status: 'CLOSED', level: 'CRITICAL' },
        { status: 'DRAFT', level: 'CRITICAL' },
        { status: 'OCCURRED', level: 'CRITICAL' },
      ]),
    ).toBeNull();
    expect(
      tiedRiskLevel([
        { status: 'OPEN', level: 'MODERATE' },
        { status: 'MITIGATING', level: 'HIGH' },
        { status: 'CLOSED', level: 'CRITICAL' },
      ]),
    ).toBe('HIGH');
  });
});

describe('clipCases', () => {
  it('keeps every MAIN of a 12-criteria item and clips only the extras, in output order', () => {
    const cases: { kind: TestKind; n: number }[] = [];
    let n = 0;
    for (let i = 0; i < 12; i++) {
      cases.push({ kind: 'MAIN', n: n++ });
      cases.push({ kind: i % 2 ? 'EDGE' : 'ERROR', n: n++ });
    }
    for (let i = 0; i < 4; i++)
      cases.push({ kind: 'PERMISSION', n: n++ }, { kind: 'NON_FUNCTIONAL', n: n++ });

    const kept = clipCases(cases);
    const of = (kinds: TestKind[]) => kept.filter((c) => kinds.includes(c.kind));
    expect(of(['MAIN'])).toHaveLength(12);
    expect(of(['EDGE', 'ERROR']).map((c) => c.n)).toEqual([1, 3, 5]);
    expect(of(['PERMISSION']).map((c) => c.n)).toEqual([24, 26]);
    expect(of(['NON_FUNCTIONAL']).map((c) => c.n)).toEqual([25, 27]);
    expect(kept).toHaveLength(
      12 + CASE_LIMITS.edgeOrError + CASE_LIMITS.permission + CASE_LIMITS.nonFunctional,
    );
    expect(kept.map((c) => c.n)).toEqual([...kept.map((c) => c.n)].sort((a, b) => a - b));
  });

  it('leaves an item within its cap untouched', () => {
    const cases = [{ kind: 'MAIN' as const }, { kind: 'EDGE' as const }, { kind: 'PERMISSION' as const }];
    expect(clipCases(cases)).toEqual(cases);
  });
});

describe('criteriaWithoutCase', () => {
  it('lists the criteria no case checks', () => {
    expect(
      criteriaWithoutCase(4, [{ criterionIndex: 0 }, { criterionIndex: 2 }, { criterionIndex: null }]),
    ).toEqual([1, 3]);
    expect(criteriaWithoutCase(0, [])).toEqual([]);
  });
});

describe('relinkCriteria', () => {
  const before = [
    'A patient can book a free slot',
    'A slot in the past is refused',
    'The patient can cancel up to 24 hours before',
    'A receipt is emailed after payment',
  ];
  const linked = (id: string, index: number, text = before[index]!): RelinkCase => ({
    id,
    criterionIndex: index,
    criterionText: text,
  });

  it('changes nothing when the criteria are the same', () => {
    expect(relinkCriteria(before, [...before], [linked('a', 0), linked('b', 3)])).toEqual([]);
  });

  it('follows a reordered criterion by its text, without flagging it', () => {
    const after = [before[3]!, before[0]!, before[1]!, before[2]!];
    expect(relinkCriteria(before, after, [linked('a', 0), linked('b', 3), linked('c', 1)])).toEqual([
      { id: 'a', criterionIndex: 1, criterionText: before[0], reviewNote: null },
      { id: 'b', criterionIndex: 0, criterionText: before[3], reviewNote: null },
      { id: 'c', criterionIndex: 2, criterionText: before[1], reviewNote: null },
    ]);
  });

  it('re-attaches a reworded criterion and flags the case', () => {
    const after = [before[0]!, before[1]!, 'The patient can cancel up to 48 hours before', before[3]!];
    expect(relinkCriteria(before, after, [linked('a', 2), linked('b', 0)])).toEqual([
      { id: 'a', criterionIndex: 2, criterionText: after[2], reviewNote: RELINK_NOTES.reworded },
    ]);
  });

  it('unlinks and flags a case whose criterion was removed, and deletes nothing', () => {
    const after = [before[0]!, before[1]!, before[2]!];
    const [change] = relinkCriteria(before, after, [linked('a', 3)]);
    expect(change).toEqual({
      id: 'a',
      criterionIndex: null,
      criterionText: '',
      reviewNote: `${RELINK_NOTES.removed}: "${before[3]}"`,
    });
  });

  it('leaves item-wide cases alone and falls back on the old criterion when no text was stored', () => {
    const after = [before[1]!, before[0]!];
    expect(
      relinkCriteria(before, after, [
        { id: 'p', criterionIndex: null, criterionText: '' },
        linked('a', 0, ''),
      ]),
    ).toEqual([{ id: 'a', criterionIndex: 1, criterionText: before[0], reviewNote: null }]);
  });

  it('keeps cases on a repeated criterion at their own index', () => {
    const twice = ['Shows the total', 'Shows the total'];
    expect(relinkCriteria(twice, twice, [linked('a', 1, 'Shows the total')])).toEqual([]);
  });

  it('re-links the cases of merged items over the combined criteria cut at 12', () => {
    const kept = [
      'Kept criterion one about invoices',
      'Kept criterion two about exports',
      'Kept criterion three about filters',
    ];
    const merged = [
      'Doctors see their weekly agenda',
      'Reminders go out by SMS',
      'Late arrivals are marked',
      'Holidays block whole days',
      'Rooms have a capacity',
      'Prices include taxes',
      'Refunds need approval',
      'Admins export statistics monthly',
      'Patients rate each visit',
      'Archived records stay readable',
      'Logs keep ninety days',
    ];
    const combined = [...kept, ...merged];
    const after = combined.slice(0, 12);
    const cases = [
      linked('k', 2, kept[2]),
      linked('m0', 0, merged[0]),
      linked('m8', 8, merged[8]),
      linked('m9', 9, merged[9]),
      linked('m10', 10, merged[10]),
    ];
    const changes = relinkCriteria(combined, after, cases);
    expect(changes.find((c) => c.id === 'k')).toBeUndefined();
    expect(changes.find((c) => c.id === 'm0')).toEqual({
      id: 'm0',
      criterionIndex: 3,
      criterionText: merged[0],
      reviewNote: null,
    });
    expect(changes.find((c) => c.id === 'm8')).toEqual({
      id: 'm8',
      criterionIndex: 11,
      criterionText: merged[8],
      reviewNote: null,
    });
    for (const id of ['m9', 'm10']) {
      expect(changes.find((c) => c.id === id)).toMatchObject({
        criterionIndex: null,
        criterionText: '',
        reviewNote: expect.stringContaining(RELINK_NOTES.removed),
      });
    }
  });

  it('unlinks a merged case whose criterion was cut, even when a kept criterion looks like it', () => {
    const kept = Array.from({ length: 11 }, (_, i) => `Kept rule number ${i + 1} about invoices`);
    const keep = [...kept, 'User can cancel a booking up to 24h before'];
    const merged = ['User can cancel a booking up to 48h before'];
    const combined = [...keep, ...merged];
    const changes = relinkCriteria(combined, combined.slice(0, 12), [linked('tc31', 12, merged[0])], combined.slice(12));
    expect(changes).toEqual([
      { id: 'tc31', criterionIndex: null, criterionText: '', reviewNote: `${RELINK_NOTES.removed}: "${merged[0]}"` },
    ]);
  });

  it('keeps a merged case linked when its cut criterion also stayed in the list', () => {
    const keep = Array.from({ length: 12 }, (_, i) => `Kept rule number ${i + 1} about invoices`);
    const combined = [...keep, keep[3]!];
    expect(relinkCriteria(combined, keep, [linked('a', 12, keep[3])], [keep[3]!])).toEqual([
      { id: 'a', criterionIndex: 3, criterionText: keep[3], reviewNote: null },
    ]);
  });
});

describe('withoutTakenMains', () => {
  const row = (itemId: string, kind: TestKind, criterionIndex: number | null) => ({ itemId, kind, criterionIndex });

  it('drops new MAIN cases whose criterion got a MAIN since the job started, and keeps the rest', () => {
    const rows = [row('i1', 'MAIN', 0), row('i1', 'MAIN', 1), row('i1', 'EDGE', 0), row('i2', 'MAIN', 0), row('i1', 'PERMISSION', null)];
    expect(withoutTakenMains(rows, [{ itemId: 'i1', criterionIndex: 0 }, { itemId: 'i3', criterionIndex: 1 }, { itemId: 'i2', criterionIndex: null }])).toEqual([
      row('i1', 'MAIN', 1),
      row('i1', 'EDGE', 0),
      row('i2', 'MAIN', 0),
      row('i1', 'PERMISSION', null),
    ]);
  });
});

describe('isVerifiable', () => {
  it('refuses vague expected results in English and French', () => {
    for (const vague of [
      'The booking works correctly',
      'Everything behaves as expected',
      'The page works as expected.',
      'La réservation fonctionne correctement',
      'Le paiement se déroule comme prévu',
      'Comme attendu par le client',
    ]) {
      expect(isVerifiable(vague), vague).toBe(false);
    }
  });

  it('refuses texts under 12 characters', () => {
    expect(isVerifiable('It works')).toBe(false);
    expect(isVerifiable('   Saved.      ')).toBe(false);
  });

  it('accepts observable results', () => {
    expect(isVerifiable('The slot is refused with "Choose a future date"')).toBe(true);
    expect(isVerifiable('La réponse est un statut 403')).toBe(true);
    expect(isVerifiable('The API answers 201 Created')).toBe(true);
  });
});
