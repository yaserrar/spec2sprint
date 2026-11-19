import { describe, expect, it } from 'vitest';
import type { ExtractedRequirement } from './ai-schemas';
import { mergeExtracted } from './merge-extracted';

const r = (over: Partial<ExtractedRequirement>): ExtractedRequirement => ({
  code: null,
  type: 'FEATURE',
  title: 'Title',
  text: 'Text',
  module: 'Core',
  sourcePages: [1],
  parentCode: null,
  ...over,
});

describe('mergeExtracted', () => {
  it('keeps one requirement per code, with every page and the longest text', () => {
    const merged = mergeExtracted(
      [[r({ code: 'F-10', text: 'Short.', sourcePages: [25] })], [r({ code: 'f-10', text: 'The longer text of F-10.', sourcePages: [26, 99] })]],
      30,
    );
    expect(merged).toEqual([expect.objectContaining({ code: 'F-10', text: 'The longer text of F-10.', sourcePages: [25, 26] })]);
  });

  it('folds near-identical requirements without a code, then numbers them', () => {
    const merged = mergeExtracted(
      [
        [r({ title: 'Export invoices', text: 'The admin exports all invoices as PDF files.' }), r({ code: 'REQ-001', title: 'Taken', text: 'Already numbered by the spec.' })],
        [r({ title: 'Export invoices', text: 'The admin exports all invoices as PDF files.', sourcePages: [2] }), r({ title: 'Pay by card', text: 'Patients pay deposits by card.' })],
      ],
      10,
    );
    expect(merged.map((m) => [m.code, m.title, m.sourcePages])).toEqual([
      ['REQ-002', 'Export invoices', [1, 2]],
      ['REQ-001', 'Taken', [1]],
      ['REQ-003', 'Pay by card', [1]],
    ]);
  });

  it('cleans module names and drops pages outside the document', () => {
    const [m] = mergeExtracted([[r({ code: 'F-1', module: '3.2 Payments', sourcePages: [0, 4, 12] })]], 10);
    expect(m).toMatchObject({ module: 'Payments', sourcePages: [4] });
  });
});
