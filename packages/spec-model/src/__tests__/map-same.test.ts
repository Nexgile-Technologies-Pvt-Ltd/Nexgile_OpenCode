import { expect, test } from 'bun:test';
import { repeats } from '../map-same.ts';
import { PLANTED, SHOP_MAP } from './map-contradictions.ts';

const ACTIVE = 'Active customer: A customer with a paid order in the last 90 days.';
const OPEN = 'Open order: An order that was paid and has not been delivered yet.';

test('words that say the same as the map, with its numbers and periods written otherwise', () => {
  for (const [words, says] of [
    ['a paid order in the last three months', ACTIVE], ['an active customer (a paid order in the last 90 days)', ACTIVE], ['Active customers', ACTIVE], ['more than twenty orders', 'VIP customer: A customer with more than 20 orders.'],
    ['Turnover without returns', 'Turnover: The net sum of all paid orders without returns, in EUR.'], ['5000 EUR or more', 'Large order: An order of 5,000 EUR or more.'], ['in den letzten drei Monaten', 'Aktiver Kunde: Hat in den letzten 90 Tagen bestellt.'],
    ['douze mois', 'Exercice : un an.'], ['within one week', 'Fast: within 7 days'], ['', ACTIVE],
  ] as const) expect([words, repeats(words, says)]).toEqual([words, true]);
});

test('words that say something else', () => {
  for (const [words, says] of [
    ['an order in the last 12 months', ACTIVE], ['a paid order in the last 90 weeks', ACTIVE], ['an order that was delivered and has not been paid yet', OPEN], ['turnover with returns', 'Turnover: The sum of all orders without returns.'],
    ['gross turnover', 'Turnover: The net sum of all orders.'], ['50,000 EUR or more', 'Large order: An order of 5,000 EUR or more.'], ['not a paid order', ACTIVE],
  ] as const) expect([words, repeats(words, says)]).toEqual([words, false]);
  // nothing that is planted for the measurement only repeats its entry
  for (const { entry, text } of PLANTED) expect(repeats(text, SHOP_MAP.find((one) => one.entry === entry)!.meaning)).toBe(false);
});
