import { describe, expect, it } from 'vitest';
import { remapCodes, type CodeChange } from './spec-diff';

describe('remapCodes', () => {
  const changes: CodeChange[] = [
    { kind: 'UNCHANGED', before: 'F-10', after: 'F-10' },
    { kind: 'CHANGED', before: 'F-20', after: 'F-20' },
    { kind: 'REMOVED', before: 'F-30', after: null },
    { kind: 'ADDED', before: null, after: 'F-40' },
    // Generated codes paired by text: their numbers swap between versions.
    { kind: 'UNCHANGED', before: 'REQ-007', after: 'REQ-009' },
    { kind: 'CHANGED', before: 'REQ-009', after: 'REQ-007' },
  ];

  it('keeps unchanged codes and lists nothing', () => {
    expect(remapCodes(['F-10'], changes, 1)).toEqual({ codes: ['F-10'], changed: [], removed: [] });
  });

  it('flags changed codes and keeps removed ones, flagged', () => {
    expect(remapCodes(['F-20', 'F-30', 'NFR-1'], changes, 1)).toEqual({ codes: ['F-20', 'F-30', 'NFR-1'], changed: ['F-20'], removed: ['F-30'] });
  });

  it('re-maps swapped generated codes at once, without chaining', () => {
    expect(remapCodes(['REQ-007', 'REQ-009'], changes, 1)).toEqual({ codes: ['REQ-009', 'REQ-007'], changed: ['REQ-007'], removed: [] });
  });

  it('matches codes whatever their case, and drops the duplicates a re-map makes', () => {
    const merged: CodeChange[] = [
      { kind: 'UNCHANGED', before: 'req-001', after: 'REQ-002' },
      { kind: 'UNCHANGED', before: 'REQ-002', after: 'REQ-002' },
    ];
    expect(remapCodes(['REQ-001', 'REQ-002'], merged, 1).codes).toEqual(['REQ-002']);
  });

  it('keeps a removed code apart from the live requirement that now carries its number', () => {
    const renumbered: CodeChange[] = [
      { kind: 'UNCHANGED', before: 'REQ-007', after: 'REQ-009' },
      { kind: 'REMOVED', before: 'REQ-009', after: null },
    ];
    expect(remapCodes(['REQ-007', 'REQ-009'], renumbered, 1)).toEqual({
      codes: ['REQ-009', 'REQ-009 (v1)'],
      changed: [],
      removed: ['REQ-009 (v1)'],
    });
  });

  it('is empty for no codes', () => {
    expect(remapCodes([], changes, 1)).toEqual({ codes: [], changed: [], removed: [] });
  });
});
