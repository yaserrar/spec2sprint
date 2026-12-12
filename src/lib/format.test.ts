import { describe, expect, it } from 'vitest';
import { compareCodes, fileSlug } from './format';

describe('compareCodes', () => {
  it('orders numbers as numbers, past the padding width', () => {
    expect(['TC-1000', 'TC-010', 'TC-999', 'TC-002'].sort(compareCodes)).toEqual([
      'TC-002',
      'TC-010',
      'TC-999',
      'TC-1000',
    ]);
    expect(['R-100', 'R-99', 'R-01'].sort(compareCodes)).toEqual(['R-01', 'R-99', 'R-100']);
  });

  it('orders requirement codes by prefix, then number', () => {
    expect(['RG-10.1', 'F-10', 'NFR-1', 'F-2'].sort(compareCodes)).toEqual([
      'F-2',
      'F-10',
      'NFR-1',
      'RG-10.1',
    ]);
  });
});

describe('fileSlug', () => {
  it('keeps letters and digits, drops accents and punctuation', () => {
    expect(fileSlug('Atlas Clinic')).toBe('atlas-clinic');
    expect(fileSlug(' Café & Co. ')).toBe('cafe-co');
    expect(fileSlug('Réservation_2027')).toBe('reservation-2027');
  });

  it('falls back to "project" when nothing is left', () => {
    expect(fileSlug('***')).toBe('project');
    expect(fileSlug('')).toBe('project');
  });
});
