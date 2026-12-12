import { describe, expect, it } from 'vitest';
import { riskCsvFileName, risksCsv, type CsvRisk, type RiskCsvOptions } from './risk-csv';
import { copilLabel, formatOwner, formatRiskDate } from './risk-labels';

const risk = (code: string, over: Partial<CsvRisk> = {}): CsvRisk => ({
  code,
  source: 'AI',
  category: 'INTEGRATION',
  title: 'Payment sandbox not available',
  cause: 'The payment API sandbox is undocumented',
  consequence: 'Integration may slip',
  evidence: '',
  probability: 3,
  impact: 3,
  residualProbability: 2,
  residualImpact: 2,
  strategy: 'REDUCE',
  contingency: 'Ship with bank transfer only',
  owner: 'backend',
  ownerName: 'Karim B.',
  indicator: 'No sandbox credentials by sprint 2',
  status: 'OPEN',
  clientVisible: true,
  relatedCodes: ['F-20', 'F-21'],
  relatedItemIds: ['i1', 'gone'],
  reviewedAt: '2027-01-12T09:30:00.000Z',
  actions: [
    { text: 'Call the sandbox', kind: 'SPIKE', dueDate: '2027-01-15', done: true },
    { text: 'Get credentials from the client', kind: 'DECISION', dueDate: null, done: false },
  ],
  ...over,
});

const options = (over: Partial<RiskCsvOptions> = {}): RiskCsvOptions => ({
  language: 'fr',
  drafts: false,
  trend: { 'R-01': 'UP' },
  itemTitles: new Map([['i1', 'Pay by card']]),
  ...over,
});

/** Splits a CSV made of quoted or bare fields and CRLF rows. */
function parse(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i]!;
    if (quoted && c === '"' && csv[i + 1] === '"') {
      field += '"';
      i++;
    } else if (c === '"') {
      quoted = !quoted;
    } else if (!quoted && c === ',') {
      row.push(field);
      field = '';
    } else if (!quoted && c === '\r' && csv[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else {
      field += c;
    }
  }
  return rows;
}

describe('risksCsv', () => {
  it('writes French headers and values, never a raw enum', () => {
    const [header, row] = parse(risksCsv([risk('R-01')], options()));
    expect(header).toEqual([
      'Code',
      'Titre',
      'Catégorie',
      'Source',
      'Statut',
      'Cause',
      'Conséquence',
      'Constat',
      'Probabilité',
      'Impact',
      'Criticité',
      'Niveau',
      'Stratégie',
      'Actions',
      'Plan de repli',
      'Porteur',
      "Signal d'alerte",
      'Probabilité résiduelle',
      'Impact résiduel',
      'Niveau résiduel',
      'Visible par le client',
      'Exigences liées',
      'Tickets liés',
      'Dernière revue',
      'Tendance',
    ]);
    const cell = (name: string) => row![header!.indexOf(name)];
    expect(cell('Catégorie')).toBe('Intégrations');
    expect(cell('Source')).toBe('Claude');
    expect(cell('Statut')).toBe('Ouvert');
    expect(cell('Probabilité')).toBe('3 · Probable');
    expect(cell('Impact')).toBe('3 · Majeur');
    expect(cell('Criticité')).toBe('9');
    expect(cell('Niveau')).toBe('Élevé');
    expect(cell('Stratégie')).toBe('Réduire');
    expect(cell('Porteur')).toBe('Développeur back-end (Karim B.)');
    expect(cell('Niveau résiduel')).toBe('Modéré');
    expect(cell('Visible par le client')).toBe('Oui');
    expect(cell('Exigences liées')).toBe('F-20, F-21');
    expect(cell('Tickets liés')).toBe('Pay by card');
    expect(cell('Dernière revue')).toBe('12/01/2027');
    expect(cell('Tendance')).toBe('En hausse');
    for (const raw of ['INTEGRATION', 'OPEN', 'REDUCE', 'SPIKE', 'DECISION', 'backend', 'AI'])
      expect(row).not.toContain(raw);
  });

  it('writes English headers and values', () => {
    const [header, row] = parse(
      risksCsv(
        [risk('R-01', { owner: 'project-lead', ownerName: '', clientVisible: false })],
        options({ language: 'en' }),
      ),
    );
    const cell = (name: string) => row![header!.indexOf(name)];
    expect(header![0]).toBe('Code');
    expect(cell('Category')).toBe('Integrations');
    expect(cell('Status')).toBe('Open');
    expect(cell('Probability')).toBe('3 · Likely');
    expect(cell('Level')).toBe('High');
    expect(cell('Owner')).toBe('Project lead');
    expect(cell('Client-visible')).toBe('No');
    expect(cell('Last reviewed')).toBe('12 Jan 2027');
    expect(cell('Trend')).toBe('Up');
  });

  it('puts every action in one cell, one per line', () => {
    const [header, row] = parse(risksCsv([risk('R-01')], options()));
    expect(row![header!.indexOf('Actions')]).toBe(
      'Étude technique (spike) : Call the sandbox (échéance 15/01/2027, réalisée)\nDécision à prendre : Get credentials from the client',
    );
    const [enHeader, enRow] = parse(risksCsv([risk('R-01')], options({ language: 'en' })));
    expect(enRow![enHeader!.indexOf('Actions')]).toBe(
      'Spike: Call the sandbox (due 15 Jan 2027, done)\nDecision needed: Get credentials from the client',
    );
  });

  it('computes criticality and level, sorts like the register, and leaves residual cells empty when unset', () => {
    const csv = risksCsv(
      [
        risk('R-01', { probability: 1, impact: 4, residualProbability: null, residualImpact: null }),
        risk('R-02', { probability: 4, impact: 4 }),
        risk('R-03', { probability: 2, impact: 2 }),
      ],
      options({ language: 'en' }),
    );
    const [header, ...rows] = parse(csv);
    expect(rows.map((r) => [r[0], r[header!.indexOf('Criticality')], r[header!.indexOf('Level')]])).toEqual([
      ['R-02', '16', 'Critical'],
      ['R-01', '4', 'High'],
      ['R-03', '4', 'Moderate'],
    ]);
    expect(rows[1]![header!.indexOf('Residual level')]).toBe('');
    expect(rows[1]![header!.indexOf('Trend')]).toBe('Up');
    expect(rows[0]![header!.indexOf('Trend')]).toBe('');
  });

  it('includes internal risks, and drafts only with the flag', () => {
    const risks = [risk('R-01', { clientVisible: false }), risk('R-02', { status: 'DRAFT' })];
    expect(parse(risksCsv(risks, options())).map((r) => r[0])).toEqual(['Code', 'R-01']);
    const withDrafts = parse(risksCsv(risks, options({ drafts: true })));
    expect(withDrafts.map((r) => r[0])).toEqual(['Code', 'R-01', 'R-02']);
    expect(withDrafts[2]).toContain('Brouillon');
  });

  it('defuses formula injection and quotes separators', () => {
    const csv = risksCsv(
      [
        risk('R-01', {
          title: '=HYPERLINK("http://x")',
          cause: '+1',
          consequence: '-2',
          contingency: '@SUM(A1)',
          indicator: 'a, "b"',
        }),
      ],
      options(),
    );
    const [header, row] = parse(csv);
    const cell = (name: string) => row![header!.indexOf(name)];
    expect(cell('Titre')).toBe(`'=HYPERLINK("http://x")`);
    expect(cell('Cause')).toBe(`'+1`);
    expect(cell('Conséquence')).toBe(`'-2`);
    expect(cell('Plan de repli')).toBe(`'@SUM(A1)`);
    expect(cell("Signal d'alerte")).toBe('a, "b"');
    expect(csv.endsWith('\r\n')).toBe(true);
  });

  it('names the file in the export language', () => {
    expect(riskCsvFileName('Atlas Clinic', 'fr')).toBe('atlas-clinic-registre-des-risques.csv');
    expect(riskCsvFileName('Atlas Clinic', 'en')).toBe('atlas-clinic-risk-register.csv');
  });
});

describe('risk labels', () => {
  it('formats the porteur, with the role id as typed when unknown', () => {
    expect(formatOwner('qa', '', 'fr')).toBe('Testeur QA');
    expect(formatOwner('client', '  ', 'en')).toBe('Client');
    expect(formatOwner('data engineer', 'Lina', 'fr')).toBe('data engineer (Lina)');
    expect(formatOwner('constructor', '', 'en')).toBe('constructor');
  });

  it('formats dates and COPIL labels in both languages', () => {
    expect(formatRiskDate('2027-01-12', 'fr')).toBe('12/01/2027');
    expect(formatRiskDate('2027-01-02T23:00:00.000Z', 'en')).toBe('2 Jan 2027');
    expect(copilLabel('2027-01-12', 'fr')).toBe('COPIL du 12/01/2027');
    expect(copilLabel('2027-01-12', 'en')).toBe('Steering committee, 12 Jan 2027');
  });
});
