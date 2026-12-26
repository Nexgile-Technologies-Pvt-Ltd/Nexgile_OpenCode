/** RUL-8: the limits a rule sets, and what its test cases still lack. */
import { describe, expect, test } from 'bun:test';
import { casesMissing, limitKey, ruleLimits, rulesNumber } from '../rule-limits.ts';

const limits = (text: string) => ruleLimits(text).map((l) => l.written);

describe('the limits of a rule', () => {
  const found: Array<[string, string[]]> = [
    ['REQ-BIL-014: An order holds at most 5 pieces of one article.', ['5']],
    ['Orders from 50 EUR ship for free.', ['50 EUR']],
    ['An account is locked after five wrong passwords.', ['five']],
    ['The parcel weighs between 10 and 20 kg.', ['10', '20']],
    ['A link is valid for 24 hours or less.', ['24 hours']],
    ['If the total exceeds €1,000 a manager approves.', ['€1,000']],
    ['Orders of 100 EUR or more need approval, up to 500 EUR by the team lead.', ['100 EUR', '500 EUR']],
    ['An order may be cancelled within 30 minutes.', ['30 minutes']],
    ['Orders before 1 May 2024 keep the old price.', ['1 May 2024']],
    // German
    ['Eine Bestellung hat höchstens 5 Stück.', ['5']],
    ['Ab 50 € ist der Versand frei.', ['50 €']],
    ['Mehr als 3 Mahnungen sperren das Konto.', ['3']],
    // a decomposed umlaut, as macOS writes it
    ['Ho\u0308chstens 7 Artikel passen in den Korb.', ['7']],
  ];
  for (const [text, want] of found) test(text, () => expect(limits(text)).toEqual(want));

  // an amount is no limit: nothing lies on either side of it
  for (const text of ['A discount of 7 % is given on books.', 'VAT is 19 percent.', 'Two addresses are kept for each customer.', 'Prices are rounded to 2 decimals.', 'Seen since 2024-01-15 only.', 'The confirmation goes to the address of the account.', '']) {
    test(`none: ${text}`, () => expect(limits(text)).toEqual([]));
  }

  test('a rule of 4,000 characters is read at once', () => {
    const text = `${'more than the allowed '.repeat(180)}5 pieces`;
    const from = performance.now();
    expect(limits(text)).toEqual(['5']);
    expect(performance.now() - from).toBeLessThan(500);
  });
});

describe('a limit as a case names it', () => {
  const rule = 'Orders from 50 EUR ship for free.';
  test('in any way the number is written, with its unit or without', () => {
    for (const written of ['50 EUR', 'EUR 50', '50.00 €', '50']) expect([written, rulesNumber(rule, written)]).toEqual([written, true]);
    expect(limitKey('50.00 €')).toBe(limitKey('50 EUR'));
  });
  test('a limit below zero keeps its sign', () => {
    const rule = 'A temperature from -40 to 85 °C, at least -5 EUR.';
    expect(limits(rule)).toEqual(['-40', '85', '-5 EUR']);
    expect(['-40', '−40', 'minus 40', '-5'].map((w) => rulesNumber(rule, w))).toEqual([true, true, true, true]);
    expect(['40', '5'].map((w) => rulesNumber(rule, w))).toEqual([false, false]);
  });

  test('another number, another unit or no number is none of the rule', () => {
    for (const written of ['5', '51 EUR', '50 days', 'fifty-ish', '']) expect([written, rulesNumber(rule, written)]).toEqual([written, false]);
    expect(limitKey('no number')).toBeNull();
  });
});

describe('what the cases of the rules lack', () => {
  const rules = [
    { id: 'ship', text: 'Orders from 50 EUR ship for free.' },
    { id: 'tax', text: 'VAT is 19 percent.' },
    { id: 'mail', text: 'The confirmation goes to the address of the account.' },
  ];
  test('every rule a case, every limit three', () => {
    expect(casesMissing(rules, [])).toEqual({ rules: ['ship', 'tax', 'mail'], limits: [{ ruleId: 'ship', limit: '50 EUR', sides: ['below', 'at', 'above'] }] });
    expect(casesMissing(rules, [{ ruleId: 'ship' }, { ruleId: 'tax' }, { ruleId: 'mail' }])).toEqual({ rules: [], limits: [{ ruleId: 'ship', limit: '50 EUR', sides: ['below', 'at', 'above'] }] });
  });
  test('sides count however the limit is written; a side of another limit does not', () => {
    const sided = [
      { ruleId: 'ship', limit: '50', side: 'at' as const },
      { ruleId: 'ship', limit: 'EUR 50', side: 'below' as const },
      { ruleId: 'mail', limit: '50 EUR', side: 'above' as const },
    ];
    expect(casesMissing(rules.slice(0, 1), sided)).toEqual({ rules: [], limits: [{ ruleId: 'ship', limit: '50 EUR', sides: ['above'] }] });
    // what a case named before the rule changed says nothing about the number it has now
    expect(casesMissing([{ id: 'ship', text: 'Orders from 80 EUR ship for free.' }], sided)).toEqual({ rules: [], limits: [{ ruleId: 'ship', limit: '80 EUR', sides: ['below', 'at', 'above'] }] });
  });
  test('an amount that a case calls a limit is one from then on', () => {
    expect(casesMissing(rules.slice(1, 2), [{ ruleId: 'tax', limit: '19 %', side: 'at' }])).toEqual({ rules: [], limits: [{ ruleId: 'tax', limit: '19 %', sides: ['below', 'above'] }] });
  });
});
