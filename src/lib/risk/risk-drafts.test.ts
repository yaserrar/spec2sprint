import { describe, expect, it } from 'vitest';
import type { DraftRisk } from '~/lib/ai-schemas';
import { clipRiskDrafts, clipText, DRAFT_LIMITS, MAX_DRAFT_ACTIONS, MAX_DRAFT_RISKS } from './risk-drafts';

const draft = (over: Partial<DraftRisk> = {}): DraftRisk => ({
  category: 'INTEGRATION',
  title: 'Payment provider sandbox not available',
  cause: 'Because the payment API sandbox is undocumented',
  consequence: 'the integration may slip by two weeks',
  probability: 3,
  impact: 3,
  strategy: 'REDUCE',
  owner: 'backend',
  indicator: 'No sandbox credentials by sprint 2',
  contingency: 'Ship card payment after go-live',
  actions: [{ text: 'Call the sandbox', kind: 'SPIKE' }],
  relatedCodes: ['F-20', 'F-21'],
  ...over,
});

const allowed = {
  owners: new Set(['backend', 'frontend', 'project-lead', 'client']),
  codes: new Set(['F-20', 'F-21', 'NFR-1']),
};

describe('clipRiskDrafts', () => {
  it('keeps a valid draft as it is', () => {
    expect(clipRiskDrafts([draft()], allowed)).toEqual([
      {
        category: 'INTEGRATION',
        title: 'Payment provider sandbox not available',
        cause: 'Because the payment API sandbox is undocumented',
        consequence: 'the integration may slip by two weeks',
        probability: 3,
        impact: 3,
        strategy: 'REDUCE',
        owner: 'backend',
        indicator: 'No sandbox credentials by sprint 2',
        contingency: 'Ship card payment after go-live',
        relatedCodes: ['F-20', 'F-21'],
        actions: [{ text: 'Call the sandbox', kind: 'SPIKE' }],
      },
    ]);
  });

  it('clamps probability and impact to 1–4 instead of refusing them', () => {
    const [risk] = clipRiskDrafts([draft({ probability: 5, impact: 0 })], allowed);
    expect(risk).toMatchObject({ probability: 4, impact: 1 });
  });

  it('keeps at most 12 risks and 3 actions each, and drops empty ones', () => {
    const actions = Array.from({ length: 5 }, (_, i) => ({ text: `Action ${i}`, kind: 'TASK' as const }));
    const risks = clipRiskDrafts(
      [
        draft({ title: '  ' }),
        ...Array.from({ length: 14 }, (_, i) =>
          draft({ title: `Risk ${i}`, actions: [{ text: ' ', kind: 'TASK' }, ...actions] }),
        ),
      ],
      allowed,
    );
    expect(risks).toHaveLength(MAX_DRAFT_RISKS);
    expect(risks[0]!.title).toBe('Risk 0');
    expect(risks[0]!.actions.map((a) => a.text)).toEqual(['Action 0', 'Action 1', 'Action 2']);
    expect(risks.every((r) => r.actions.length === MAX_DRAFT_ACTIONS)).toBe(true);
  });

  it('falls back to the project lead for an owner that is not allowed', () => {
    expect(clipRiskDrafts([draft({ owner: 'mobile' })], allowed)[0]!.owner).toBe('project-lead');
    expect(clipRiskDrafts([draft({ owner: 'client' })], allowed)[0]!.owner).toBe('client');
  });

  it('keeps only known related codes, once each', () => {
    expect(
      clipRiskDrafts([draft({ relatedCodes: ['F-21', 'X-9', 'F-21', 'NFR-1'] })], allowed)[0]!.relatedCodes,
    ).toEqual(['F-21', 'NFR-1']);
  });

  it('clips long fields to the register form’s limits', () => {
    const [risk] = clipRiskDrafts(
      [
        draft({
          title: 'x'.repeat(300),
          cause: 'y'.repeat(1200),
          actions: [{ text: 'z'.repeat(600), kind: 'TASK' }],
        }),
      ],
      allowed,
    );
    expect(risk!.title).toHaveLength(DRAFT_LIMITS.title);
    expect(risk!.title.endsWith('…')).toBe(true);
    expect(risk!.cause).toHaveLength(DRAFT_LIMITS.text);
    expect(risk!.actions[0]!.text).toHaveLength(DRAFT_LIMITS.action);
  });

  it('leaves out a draft that repeats a risk the register keeps (same category, alike title)', () => {
    const kept = [{ category: 'INTEGRATION' as const, title: 'Payment provider sandbox not available' }];
    expect(clipRiskDrafts([draft()], allowed, kept)).toEqual([]);
    expect(clipRiskDrafts([draft({ category: 'TECHNICAL' })], allowed, kept)).toHaveLength(1);
    expect(clipRiskDrafts([draft({ title: 'SMS provider quota exceeded' })], allowed, kept)).toHaveLength(1);
  });

  it('gives the same output for the same input', () => {
    const input = [draft(), draft({ title: 'Patient data hosting', category: 'REGULATORY', owner: 'qa' })];
    expect(clipRiskDrafts(input, allowed)).toEqual(clipRiskDrafts(input, allowed));
  });
});

describe('clipText', () => {
  it('trims, and cuts with an ellipsis only past the limit', () => {
    expect(clipText('  short  ', 10)).toBe('short');
    expect(clipText('exactly10!', 10)).toBe('exactly10!');
    expect(clipText('eleven chars', 10)).toBe('eleven ch…');
  });
});
