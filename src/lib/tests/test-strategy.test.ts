import { describe, expect, it } from 'vitest';
import { DEFAULT_DOD } from './dod';
import { testStrategy, type StrategyInput } from './test-strategy';

const input: StrategyInput = {
  projectName: 'Atlas Clinic',
  items: [
    { id: 'a', status: 'ACTIVE' },
    { id: 'b', status: 'ACTIVE' },
    { id: 'c', status: 'ACTIVE' },
    { id: 'old', status: 'DESCOPED' },
  ],
  cases: [
    { itemId: 'a', level: 'UNIT', mode: 'AUTOMATED', status: 'REVIEWED' },
    { itemId: 'a', level: 'API', mode: 'AUTOMATED', status: 'REVIEWED' },
    { itemId: 'a', level: 'API', mode: 'AUTOMATED', status: 'DRAFT' },
    { itemId: 'b', level: 'E2E', mode: 'MANUAL', status: 'REVIEWED' },
    { itemId: 'b', level: 'E2E', mode: 'AUTOMATED', status: 'REVIEWED' },
    { itemId: 'old', level: 'E2E', mode: 'MANUAL', status: 'REVIEWED' },
  ],
  dod: DEFAULT_DOD.map((e) => e.text),
};

describe('testStrategy', () => {
  it('counts the scope, levels and modes over active items (en)', () => {
    const md = testStrategy(input, 'en');
    expect(md.startsWith('# Test strategy: Atlas Clinic\n')).toBe(true);
    expect(md).toContain('- 2 of 3 active items have test cases.');
    expect(md).toContain('- 5 test cases, 4 reviewed.');
    expect(md).toContain('| Level | Automated | Manual | Total |');
    expect(md).toContain('| Unit | 1 | 0 | 1 |');
    expect(md).toContain('| API | 2 | 0 | 2 |');
    expect(md).toContain('| End to end | 1 | 1 | 2 |');
    expect(md).toContain('| Total | 4 | 1 | 5 |');
    expect(md).toContain('- 4 automated cases: the team, in continuous integration (CI), on every merge.');
    expect(md).toContain(
      '- 1 manual case: QA and the client, during acceptance testing, from the test case sheet.',
    );
  });

  it('counts the scope, levels and modes in French', () => {
    const md = testStrategy(input, 'fr');
    expect(md.startsWith('# Stratégie de test : Atlas Clinic\n')).toBe(true);
    expect(md).toContain('- 2 tickets sur 3 tickets actifs ont des cas de test.');
    expect(md).toContain('- 5 cas de test, dont 4 relus.');
    expect(md).toContain('| Niveau | Automatisé | Manuel | Total |');
    expect(md).toContain('| Bout en bout | 1 | 1 | 2 |');
    expect(md).toContain(
      "- 4 cas automatisés : l'équipe, dans l'intégration continue (CI), à chaque fusion.",
    );
    expect(md).toContain(
      '- 1 cas manuel : QA et le client, pendant la recette, à partir du cahier de recette.',
    );
  });

  it('lists the exit criteria and the defect severities in both languages', () => {
    const en = testStrategy(input, 'en');
    expect(en).toContain('## Acceptance exit criteria');
    for (const line of [
      '- Every high-priority case run',
      '- No high-priority case failed',
      '- At most 2 cases blocked',
      '- Cases written for every criterion of MUST items',
    ]) {
      expect(en).toContain(line);
    }
    expect(en).toContain(
      '- **Blocking**: a main journey or acceptance testing is blocked, with no workaround.',
    );
    expect(en).toContain('- **Major**: a main feature is degraded, a workaround exists.');
    expect(en).toContain('- **Minor**: cosmetic or secondary.');

    const fr = testStrategy(input, 'fr');
    expect(fr).toContain('## Critères de sortie de recette');
    for (const line of [
      '- Tous les cas de priorité haute exécutés',
      '- Aucun cas de priorité haute en échec',
      '- Au plus 2 cas bloqués',
      '- Cas rédigés pour chaque critère des tickets MUST',
    ]) {
      expect(fr).toContain(line);
    }
    expect(fr).toContain(
      '- **Bloquante** : un parcours principal ou la recette est bloqué, sans contournement.',
    );
    expect(fr).toContain('- **Majeure** : une fonction principale est dégradée, un contournement existe.');
    expect(fr).toContain('- **Mineure** : cosmétique ou secondaire.');
  });

  it('ends with the Definition of Done, numbered', () => {
    const md = testStrategy({ ...input, dod: ['Code reviewed', 'Deployed | live\non staging'] }, 'en');
    expect(md.endsWith('## Definition of Done\n\n1. Code reviewed\n2. Deployed \\| live on staging\n')).toBe(
      true,
    );
  });

  it('reads well with no case at all', () => {
    const md = testStrategy({ ...input, cases: [] }, 'en');
    expect(md).toContain('- 0 of 3 active items have test cases.');
    expect(md).toContain('| Total | 0 | 0 | 0 |');
  });

  it('is the same text for the same input', () => {
    expect(testStrategy(input, 'fr')).toBe(testStrategy(structuredClone(input), 'fr'));
  });
});
