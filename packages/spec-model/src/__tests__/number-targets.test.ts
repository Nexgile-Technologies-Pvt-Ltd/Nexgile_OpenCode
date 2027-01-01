/** USE-5: what a requirement wants of a number of the company map, read out of its sentence. */
import { describe, expect, test } from 'bun:test';
import { amountOf, isReached, isSameUnit, numberTargetAt } from '../number-targets.ts';

const read = (text: string, name: string) => { const from = text.indexOf(name); return numberTargetAt(text, from, from + name.length); };
const short = (text: string, name = 'returns paid on time') => { const target = read(text, name); return target && [target.is, target.value, target.unit, target.text]; };

describe('a target in a sentence', () => {
  test.each([
    ['WHEN a customer sends back an order THEN THE shop SHALL pay back within 5 days, and the number returns paid on time SHALL stay above 95 %.', ['above', 95, '%', 'above 95 %']],
    ['The number returns paid on time SHALL be at least 95%', ['at_least', 95, '%', 'at least 95%']],
    ['returns paid on time SHALL not fall below 95 percent.', ['at_least', 95, 'percent', 'not fall below 95 percent']],
    ['returns paid on time SHALL NEVER be more than 1,200 orders a day', ['at_most', 1200, 'orders', 'NEVER be more than 1,200 orders']],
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

test('amounts in the ways of three languages, and none where two readings are possible', () => {
  expect(['95', '0,5', '0.123', '1,200', '1,200,000', '1.234,5', '1 200,5', "1'200.50", '-3', '−3'].map(amountOf)).toEqual([95, 0.5, 0.123, 1200, 1_200_000, 1234.5, 1200.5, 1200.5, -3, -3]);
  expect(['1.200', '1,200,5', 'x', ''].map(amountOf)).toEqual([null, null, null, null]);
});

test('a value is compared only in its own unit', () => {
  const above = { is: 'above', value: 95, unit: '%' } as const;
  expect([isReached(above, '91.4', '%'), isReached(above, '95', 'percent'), isReached(above, '95.1', '%')]).toEqual([false, false, true]);
  expect([isReached({ ...above, is: 'at_least' }, '95', '%'), isReached({ ...above, is: 'at_most' }, '95', '%'), isReached({ ...above, is: 'below' }, '95', '%')]).toEqual([true, true, false]);
  expect([isReached(above, '0.96', null), isReached(above, '96', 'days'), isReached(above, null, '%'), isReached(above, '', '%'), isReached(above, 'many', '%')]).toEqual([null, null, null, null, null]);
  expect([isReached({ ...above, unit: null }, '96', '%'), isSameUnit('€', 'EUR'), isSameUnit('Tage', 'Tag'), isSameUnit('days', 'day'), isSameUnit('days', 'hours')]).toEqual([true, true, true, true, false]);
});
