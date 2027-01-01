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
    ['Ein Kunde meldet sich spätestens nach vierzehn Tagen; das Mindestalter beträgt 18 Jahre.', ['vierzehn Tagen', '18 Jahre']],
    // French
    ['Une commande compte au plus 5 articles, et la livraison est gratuite à partir de 50 €.', ['5', '50 €']],
    ['Le mot de passe compte de 8 à 64 caractères.', ['8', '64']],
    // #2231: a range without a word before it, and a limit that is named like a field
    ['A password has 8 to 64 characters.', ['8', '64']],
    ['The storeroom is kept at 20–25 °C.', ['20', '25']],
    ['The hotline answers between 9:00 and 17:00.', ['9:00', '17:00']],
    ['The parcel weighs between 1.5 and 2.5 kg.', ['1.5', '2.5']],
    ['Minimum order value: €20. Retries: max. 3.', ['€20', '3']],
    ['Orders with 10+ items go by van.', ['10']],
    // the word that multiplies belongs to the number, and so does a number in words
    ['An import has not more than 1 million rows, or 5 Mio. € in all.', ['1 million']],
    ['Delivery costs nothing above fifty euros.', ['fifty euros']],
    // a decomposed umlaut, as macOS writes it
    ['Ho\u0308chstens 7 Artikel passen in den Korb.', ['7']],
  ];
  for (const [text, want] of found) test(text, () => expect(limits(text)).toEqual(want));

  // an amount is no limit: nothing lies on either side of it
  for (const text of ['A discount of 7 % is given on books.', 'VAT is 19 percent.', 'Two addresses are kept for each customer.', 'Prices are rounded to 2 decimals.', 'Seen since 2024-01-15 only.', 'The confirmation goes to the address of the account.', 'Under § 14 the customer may cancel.', 'After step 3 the order is shown.', 'Nach Absatz 2 gilt das auch für Firmen.', 'The call centre is open 24/7, its number is 555-1234.', '']) {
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
    for (const written of ['50 EUR', 'EUR 50', '50.00 €', '50', 'fifty euros', 'fifty']) expect([written, rulesNumber(rule, written)]).toEqual([written, true]);
    expect(limitKey('50.00 €')).toBe(limitKey('50 EUR'));
  });
  test('a limit below zero keeps its sign', () => {
    const rule = 'A temperature from -40 to 85 °C, at least -5 EUR.';
    expect(limits(rule)).toEqual(['-40', '85', '-5 EUR']);
    expect(['-40', '−40', 'minus 40', '-5'].map((w) => rulesNumber(rule, w))).toEqual([true, true, true, true]);
    expect(['40', '5'].map((w) => rulesNumber(rule, w))).toEqual([false, false]);
  });

  test('another number, another unit or no number is none of the rule', () => {
    for (const written of ['5', '51 EUR', '50 days', 'fifty days', 'some euros', '']) expect([written, rulesNumber(rule, written)]).toEqual([written, false]);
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
  test('#2231: a limit in words, or with a word that multiplies, is the one that a case names in digits', () => {
    const million = { id: 'rows', text: 'An import has not more than 1 million rows.' };
    expect(casesMissing([million], [{ ruleId: 'rows', limit: '1,000,000', side: 'at' }])).toEqual({ rules: [], limits: [{ ruleId: 'rows', limit: '1 million', sides: ['below', 'above'] }] });
    expect(casesMissing([million], [{ ruleId: 'rows', limit: '1', side: 'at' }]).limits).toEqual([{ ruleId: 'rows', limit: '1 million', sides: ['below', 'at', 'above'] }]);
    const days = { id: 'back', text: 'Goods come back within thirty days.' };
    expect(casesMissing([days], [{ ruleId: 'back', limit: '30', side: 'at' }, { ruleId: 'back', limit: '30 days', side: 'above' }]).limits).toEqual([{ ruleId: 'back', limit: 'thirty days', sides: ['below'] }]);
  });
  test('an amount that a case calls a limit is one from then on', () => {
    expect(casesMissing(rules.slice(1, 2), [{ ruleId: 'tax', limit: '19 %', side: 'at' }])).toEqual({ rules: [], limits: [{ ruleId: 'tax', limit: '19 %', sides: ['below', 'above'] }] });
  });
});
