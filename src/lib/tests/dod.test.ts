import { describe, expect, it } from 'vitest';
import { applyDodEdit, DEFAULT_DOD, dodOrDefaults } from './dod';

describe('Definition of Done', () => {
  it('uses the defaults while the project has none', () => {
    const list = dodOrDefaults(null);
    expect(list).toEqual(DEFAULT_DOD);
    expect(list).toHaveLength(9);
    expect(new Set(list.map((e) => e.id)).size).toBe(9);
    list[0]!.text = 'Changed';
    expect(DEFAULT_DOD[0]!.text).toBe('Code reviewed and merged');
  });

  it("keeps the project's own list", () => {
    const own = [
      { id: 'dod-1', text: 'Reviewed' },
      { id: 'dod-4', text: 'Shipped' },
    ];
    expect(dodOrDefaults(own)).toBe(own);
  });

  it('keeps ids on rename and reorder', () => {
    const current = dodOrDefaults(null);
    const edited = applyDodEdit(current, [
      { id: 'dod-3', text: '  E2E tests updated  ' },
      { id: 'dod-1', text: 'Code reviewed by two people' },
    ]);
    expect(edited).toEqual([
      { id: 'dod-3', text: 'E2E tests updated' },
      { id: 'dod-1', text: 'Code reviewed by two people' },
    ]);
  });

  it('gives new entries the next id, and never two entries the same id', () => {
    const current = dodOrDefaults(null);
    const edited = applyDodEdit(current, [
      { id: 'dod-2', text: 'Tests green' },
      { text: 'Load test passed' },
      { id: 'dod-2', text: 'A copy' },
      { id: 'made-up', text: 'Unknown id' },
    ]);
    expect(edited?.map((e) => e.id)).toEqual(['dod-2', 'dod-10', 'dod-11', 'dod-12']);
  });

  it('counts new ids from the current list, including removed defaults', () => {
    const current = [
      { id: 'dod-1', text: 'Reviewed' },
      { id: 'dod-14', text: 'Demo recorded' },
    ];
    expect(applyDodEdit(current, [{ id: 'dod-1', text: 'Reviewed' }, { text: 'New' }])).toEqual([
      { id: 'dod-1', text: 'Reviewed' },
      { id: 'dod-15', text: 'New' },
    ]);
  });

  it('resets to the defaults with null', () => {
    expect(applyDodEdit(dodOrDefaults(null), null)).toBeNull();
  });
});
