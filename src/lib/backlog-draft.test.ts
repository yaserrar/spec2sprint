import { describe, expect, it } from 'vitest';
import { draftOrder, isContextModule, matchTitle } from './backlog-draft';

describe('drafting order', () => {
  const reqs = [
    { module: 'Assumptions', type: 'CONSTRAINT' },
    { module: 'Accounts', type: 'FEATURE' },
    { module: 'Accounts', type: 'BUSINESS_RULE' },
    { module: 'Tech stack', type: 'NON_FUNCTIONAL' },
    { module: 'Payments', type: 'BUSINESS_RULE' },
    { module: 'Payments', type: 'SCREEN' },
  ];

  it('tells modules that only constrain from modules with features or screens', () => {
    expect(isContextModule(reqs.filter((r) => r.module === 'Assumptions'))).toBe(true);
    expect(isContextModule(reqs.filter((r) => r.module === 'Payments'))).toBe(false);
  });

  it('drafts feature modules first, each group in spec order', () => {
    expect(draftOrder(['Assumptions', 'Accounts', 'Tech stack', 'Payments'], reqs)).toEqual(['Accounts', 'Payments', 'Assumptions', 'Tech stack']);
  });
});

describe('matchTitle', () => {
  const items = [
    { id: 'a', title: 'Webhook Stripe de crédit idempotent' },
    { id: 'b', title: 'Débit à l’acceptation et mise sous séquestre' },
  ];

  it('finds a title despite case and punctuation, or a very close one', () => {
    expect(matchTitle('webhook stripe de crédit idempotent.', items)?.id).toBe('a');
    expect(matchTitle('Débit à l’acceptation et mise sous séquestre des tokens', items)?.id).toBe('b');
  });

  it('finds nothing for another title', () => {
    expect(matchTitle('Notifications in-app', items)).toBeUndefined();
  });
});
