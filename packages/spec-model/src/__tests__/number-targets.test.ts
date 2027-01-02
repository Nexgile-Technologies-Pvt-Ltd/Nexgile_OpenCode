/** USE-5: what a requirement wants of a number of the company map, read out of its sentence. */
import { describe, expect, test } from 'bun:test';
import { amountOf, isReached, isSameUnit, numberTargetAt, periodOfTarget } from '../number-targets.ts';

const read = (text: string, name: string) => { const from = text.indexOf(name); return numberTargetAt(text, from, from + name.length); };
const short = (text: string, name = 'returns paid on time') => { const target = read(text, name); return target && [target.is, target.value, target.unit, target.text]; };

describe('a target in a sentence', () => {
  test.each([
    ['WHEN a customer sends back an order THEN THE shop SHALL pay back within 5 days, and the number returns paid on time SHALL stay above 95 %.', ['above', 95, '%', 'above 95 %']],
    ['The number returns paid on time SHALL be at least 95%', ['at_least', 95, '%', 'at least 95%']],
    ['returns paid on time SHALL not fall below 95 percent.', ['at_least', 95, 'percent', 'not fall below 95 percent']],
    ['returns paid on time SHALL NEVER be more than 1,200 orders a day', ['at_most', 1200, 'orders', 'NEVER be more than 1,200 orders a day']],
    ['returns paid on time stays under 2.5 days. Everything above 90 is fine.', ['below', 2.5, 'days', 'under 2.5 days']],
    ['returns paid on time >= 0.95', ['at_least', 0.95, null, '>= 0.95']],
    ['returns paid on time SHALL be up to 30 and the shop is glad', ['at_most', 30, null, 'up to 30']],
  ])('%s', (text, target) => expect(short(text)).toEqual(target as never));
  test.each([
    ['Die Zahl pünktlich bezahlte Retouren MUSS über 95 % bleiben.', 'pünktlich bezahlte Retouren', ['above', 95, '%', 'über 95 %']],
    ['Der Umsatz darf nicht unter 1.234.000,50 EUR fallen.', 'Umsatz', ['at_least', 1_234_000.5, 'EUR', 'nicht unter 1.234.000,50 EUR']],
    ['Die Lieferzeit beträgt höchstens 2,5 Tage.', 'Lieferzeit', ['at_most', 2.5, 'Tage', 'höchstens 2,5 Tage']],
    ['Le délai de livraison ne dépasse pas 3 jours.', 'délai de livraison', ['at_most', 3, 'jours', 'ne dépasse pas 3 jours']],
    ['Le chiffre d’affaires reste au-dessus de 1 200 000 €.', 'chiffre d’affaires', ['above', 1_200_000, '€', 'au-dessus de 1 200 000 €']],
  ])('%s', (text, name, target) => expect(short(text, name)).toEqual(target as never));
  test.each([
    'The shop shows returns paid on time to everybody.',
    'The number returns paid on time SHALL get better.',
    'The number returns paid on time SHALL stay above 95 % and below 99 %.',
    'The number returns paid on time SHALL stay above the one of last year.',
    'The report says returns paid on time. It opens with more than 20 rows.',
    'Der Bericht zeigt returns paid on time; über 1.200 Zeilen',
    'above 95 % is what returns paid on time has to be',
  ])('no target: %s', (text) => expect(short(text)).toBeNull());
});

describe('a sentence of every day', () => {
  /** The name stands in curly brackets. */
  const of = (sentence: string) => { const from = sentence.indexOf('{'); const text = sentence.replace(/[{}]/g, ''); const target = numberTargetAt(text, from, from + sentence.indexOf('}') - from - 1); return target && [target.is, target.value, target.unit, target.text, periodOfTarget(target)]; };
  test.each([
    ['THE SYSTEM SHALL keep the number of {open claims} below 50.', ['below', 50, null, 'below 50', null]],
    ['{Open claims} (all teams) shall fall under 50 by the end of 2027.', ['below', 50, null, 'under 50', null]],
    ['WHILE the shop is open, {open claims} SHALL NOT exceed 50 at any time.', ['at_most', 50, null, 'NOT exceed 50', null]],
    ['THE SYSTEM SHALL make sure that {open claims} are at most 50.', ['at_most', 50, null, 'at most 50', null]],
    ['| {Open claims} | below 50 |', ['below', 50, null, 'below 50', null]],
    ['**{Revenue}** SHALL be **at least €50,000** per month', ['at_least', 50_000, '€', 'at least €50,000 per month', 'month']],
    ['Each week, the {revenue} SHALL stay above 12k EUR.', ['above', 12_000, 'EUR', 'above 12k EUR each week', 'week']],
    ['The monthly {revenue} SHALL be above 80,000 EUR.', ['above', 80_000, 'EUR', 'above 80,000 EUR monthly', 'month']],
    ['The {revenue} per quarter SHALL stay above 2.3 million EUR.', ['above', 2_300_000, 'EUR', 'above 2.3 million EUR per quarter', 'quarter']],
    ['The {revenue} SHALL stay above EUR 1,000,000/year.', ['above', 1_000_000, 'EUR', 'above EUR 1,000,000 per year', 'year']],
    ['Der {Umsatz} MUSS im Jahr über 1,5 Mio. EUR liegen.', ['above', 1_500_000, 'EUR', 'über 1,5 Mio. EUR im Jahr', 'year']],
    ['Das System MUSS den {Umsatz} über 90.000 EUR im Monat halten.', ['above', 90_000, 'EUR', 'über 90.000 EUR im Monat', 'month']],
    ['WENN Ware kommt, DANN MUSS der {Umsatz} über 1.000.000 EUR bleiben.', ['above', 1_000_000, 'EUR', 'über 1.000.000 EUR', null]],
    ['Die Anzahl der {offenen Fälle} darf nie über 50 steigen.', ['at_most', 50, null, 'nie über 50', null]],
    ['Le {chiffre d’affaires} DOIT rester au-dessus de 1 200 000 € par an.', ['above', 1_200_000, '€', 'au-dessus de 1 200 000 € par an', 'year']],
    ['Le nombre de {réclamations} ne doit pas dépasser 50.', ['at_most', 50, null, 'ne doit pas dépasser 50', null]],
  ])('%s', (sentence, target) => expect(of(sentence)).toEqual(target as never));
  test.each([
    // a condition, which wants nothing of the number
    'WHEN {open claims} are more than 50 THEN THE SYSTEM SHALL tell the team lead.',
    'THE SYSTEM SHALL warn when {open claims} exceed 50.',
    'THE SYSTEM SHALL warn when an order is late, or {open claims} are above 50.',
    'WHERE the {revenue} is below 1,000 EUR THE SYSTEM SHALL ask why.',
    'Customers whose {revenue} exceeds 5,000 EUR SHALL get a discount.',
    'THE SYSTEM SHALL show that {open claims} are above 50.',
    'WENN die {offenen Fälle} über 50 liegen, DANN MUSS das System warnen.',
    'Das System MUSS warnen, wenn der {Umsatz} unter 50.000 EUR sinkt.',
    'SI le {chiffre d’affaires} est inférieur à 1 000 €, le système DOIT avertir.',
    // what it is over others, or only a part of it
    'THE SYSTEM SHALL list all customers with a {revenue} above 1,000 EUR.',
    'THE SYSTEM SHALL show {open claims} below 50 in green.',
    '{Open claims} above 50 SHALL be shown in red.',
    '{Open claims} of a customer SHALL never be more than 3.',
    '{Open claims} SHALL be at most 3 per customer.',
    'Each customer’s {open claims} SHALL be at most 3.',
    'The {revenue} with key accounts SHALL stay above 1,000,000 EUR.',
    'Der {Umsatz} der Region Nord MUSS über 50.000 EUR bleiben.',
    // something else that is called after it
    'The {revenue} report SHALL open in less than 5 seconds.',
    'The {revenue} growth SHALL be above 5 %.',
    'An increase in {revenue} SHALL be above 5 %.',
    'The {repeat purchase rate} SHALL rise by more than 5 %.',
    'The average {revenue} SHALL be above 500 EUR.',
    'The share of {returns paid on time} SHALL be above 95 %.',
    'Der Anteil der {offenen Fälle} MUSS unter 5 % bleiben.',
    '{Open claims} SHALL be below 50 % of the orders.',
    '{Open claims} SHALL be shown to more than 5 people.',
    'The {revenue} SHALL be above 90.000 EUR.',
    // days that nobody asks for here
    'The {revenue} SHALL be above 1,000,000 EUR in 2027.',
    'The {revenue} SHALL stay above 5,000 EUR in the last 12 months.',
    'The {revenue} SHALL stay above 5,000 EUR when a campaign runs.',
    'The {revenue} SHALL rise from 50 to above 80.',
  ])('no target: %s', (sentence) => expect(of(sentence)).toBeNull());
  test('is read in a moment, however long it is', () => {
    const at = performance.now();
    for (const words of ['the number of ', 'shall be ', 'revenue, ', 'each customer’s ', '(', 'der Anteil der ', 'a year ', '1.000 ']) {
      const lead = words.repeat(4_000);
      numberTargetAt(`${lead}revenue SHALL stay above 5 EUR`, lead.length, lead.length + 7);
      numberTargetAt(`revenue ${lead} above 5 EUR ${lead}`, 0, 7);
    }
    expect(performance.now() - at).toBeLessThan(2_000);
  });
});

test('amounts in the ways of three languages, and none where two readings are possible', () => {
  expect(['95', '0,5', '0.123', '1,200', '1,200,000', '1.234,5', '1 200,5', "1'200.50", '-3', '−3'].map((text) => amountOf(text))).toEqual([95, 0.5, 0.123, 1200, 1_200_000, 1234.5, 1200.5, 1200.5, -3, -3]);
  expect(['1.200', '1,200,5', 'x', ''].map((text) => amountOf(text))).toEqual([null, null, null, null]);
  // where the sentence is German or French, it is plain
  expect(['90.000', '-1.200', '1.234.567', '1,200', '0,5', '12.5'].map((text) => amountOf(text, true))).toEqual([90_000, -1200, 1_234_567, null, 0.5, 12.5]);
});

test('a value is compared only in its own unit', () => {
  const above = { is: 'above', value: 95, unit: '%' } as const;
  expect([isReached(above, '91.4', '%'), isReached(above, '95', 'percent'), isReached(above, '95.1', '%')]).toEqual([false, false, true]);
  expect([isReached({ ...above, is: 'at_least' }, '95', '%'), isReached({ ...above, is: 'at_most' }, '95', '%'), isReached({ ...above, is: 'below' }, '95', '%')]).toEqual([true, true, false]);
  expect([isReached(above, '0.96', null), isReached(above, '96', 'days'), isReached(above, null, '%'), isReached(above, '', '%'), isReached(above, 'many', '%')]).toEqual([null, null, null, null, null]);
  expect([isReached({ ...above, unit: null }, '96', '%'), isSameUnit('€', 'EUR'), isSameUnit('Tage', 'Tag'), isSameUnit('days', 'day'), isSameUnit('days', 'hours')]).toEqual([true, true, true, true, false]);
});
