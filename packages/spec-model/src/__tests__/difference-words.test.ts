import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';
import { differingWords, type SaidSide } from '../difference-words.ts';
import { holdsValue, numbersOf, sameValue } from '../differences.ts';
import { valueKey, valuesIn } from '../written-values.ts';

const requirement = (says: string | null, value: string | null): SaidSide => ({ kind: 'requirement', says, value });
const design = (says: string | null, value: string | null): SaidSide => ({ kind: 'design', says, value });
const code = (says: string | null, value: string | null): SaidSide => ({ kind: 'code', says, value });

/** The words that are marked, side by side. */
const marked = (...sides: SaidSide[]): string[][] => differingWords(sides).map((ranges, i) => ranges.map((r) => sides[i]!.says!.slice(r.from, r.to)));

interface Planted {
  question?: string;
  push: string;
  extract: string;
  value: string;
  sides: Array<{ document: string; quote: string; value: string }>;
}
const KEY = JSON.parse(readFileSync(new URL('../../../../infra/dev/fixtures/specs-projects/brownfield-differences/planted.json', import.meta.url), 'utf8')) as Planted[];

/** The ten planted differences of the test repository: the documents' words, and the code's. */
const TEN: Record<string, string[][]> = {
  'basket-kept-60-days': [['90 days'], ['90 days'], ['90 days'], ['60']],
  'basket-of-50': [['100'], ['100'], ['100'], ['50']],
  'sold-out-is-not-available': [['409 sold_out'], ['422']],
  'free-from-75': [['50 euros'], ['50 euros'], ['75_00']],
  'link-for-12-hours': [['24 hours'], [], ['12']],
  'one-try': [['3 times'], ['1']],
  'pay-before-stock': [['stock'], ['takePayment']],
  // a line that is missing says nothing that could be marked
  'no-confirmation': [['email'], [], []],
  'confirmed-not-paid': [['paid'], ['confirmed']],
  'clerks-refund': [['manager'], ['Only', 'manager'], ['clerk']],
};

describe('the words that differ', () => {
  const planted = KEY.filter((k) => k.question);
  test.each(planted.map((k) => [k.push, k] as const))('%s', (push, k) => {
    const texts = k.sides.map((s): SaidSide => ({ kind: s.document.endsWith('/requirements') ? 'requirement' : 'design', says: s.quote, value: s.value }));
    expect(marked(...texts, code(k.extract, k.value))).toEqual(TEN[push]!);
  });
  test('all ten are in the list', () => expect(planted.map((k) => k.push).sort()).toEqual(Object.keys(TEN).sort()));

  test('the three sides of the picture: 90 days, 90 days and 60', () => {
    expect(marked(requirement('After 90 days without use, the shop empties the basket.', '90 days'), design('The nightly job removes baskets that were not used for 90 days.', '90 days'), code('const KEEP_DAYS = 60', '60 days'))).toEqual([['90 days'], ['90 days'], ['60']]);
  });

  test.each<[string, SaidSide[], string[][]]>([
    ['a number in words', [requirement('After ninety days without use', '90 days'), requirement('It waits ninety-five days, then two more.', '95 days')], [['ninety days'], ['ninety-five days']]],
    ['another unit, and what only looks like it', [design('every 90-day period, not 190 days nor 90 weeks nor 2.90 days', '90 days'), code('keep_hours = 2160', '60 days')], [['90-day'], ['2160']]],
    ['the same time in other words', [requirement('kept 2160 hours', '90 days'), requirement('closes at 2 p.m. and 16:30', '14:00')], [['2160 hours'], ['2 p.m']]],
    ['a language without spaces', [requirement('在九十天内未使用后清空购物车', '90天'), design('90天后清空', '90 天'), code('KEEP_DAYS = 60', '60天')], [['九十天'], ['90天'], ['60']]],
    ['money and shares', [requirement('Orders over €50 ship free, 1,000 € too', '€50'), design('A discount of 10 % for members', '10%'), code('rate = 0.15', '15%')], [['€50'], ['10 %'], ['0.15']]],
    ['a number of an ID or a name is none', [requirement('AC-002.2 lets 2 days pass', '2 days'), code('sha256(x, 256)', '256')], [['2 days'], ['256']]],
    ['a comment says nothing', [requirement('kept 90 days', '90 days'), code('function f() {\n  // 60 days\n  const a = 60 /* 60 */ * DAY // 60\n  return a\n}', '60 days')], [['90 days'], ['60']]],
    ['every place that says it', [requirement('Kept 90 days; after 90 days it goes.', '90 days'), code('keep(60, 60)', '60 days')], [['90 days', '90 days'], ['60', '60']]],
    ['words with other capitals', [requirement('Only an ADMIN may delete.', 'Admin'), code("role === 'owner'", 'Owner')], [['ADMIN'], ['owner']]],
    ['two sentences without values', [requirement('The shop sends an email after each order.', null), design('The shop sends a text message after each order.', null)], [['an email'], ['a text message']]],
  ])('%s', (_name, sides, words) => expect(marked(...sides)).toEqual(words));

  test('what cannot be told is not marked: a side that says nothing, texts with nothing in common, code without a number of its own', () => {
    expect(marked(requirement('After 90 days without use, the shop empties the basket.', '90 days'), design(null, null), code('const KEEP_DAYS = 60', null))).toEqual([['90 days'], [], ['60']]);
    expect(marked(requirement('Alpha beta gamma.', null), design('One two three four.', null))).toEqual([[], []]);
    expect(marked(requirement('Kept 90 days.', null), code('return keep(90)', null))).toEqual([[], []]);
    expect(marked(requirement('', ''), code('a = 1; b = 2; c = 3; d = 4', null))).toEqual([[], []]);
  });

  test('the ranges are in the order of the text, inside it and apart, for a long text too', () => {
    const says = `${'The basket is kept for 90 days, and "ninety days" is what (the shop) says: [90 days](/a.ts). '.repeat(11)}`.slice(0, 1000);
    const start = performance.now();
    const [ranges] = differingWords([requirement(says, '90 days'), code('60', '60 days')]);
    expect(performance.now() - start).toBeLessThan(200);
    expect(ranges!.length).toBeGreaterThan(20);
    ranges!.forEach((r, i) => {
      expect(r.to).toBeGreaterThan(r.from);
      expect(r.from).toBeGreaterThanOrEqual(i === 0 ? 0 : ranges![i - 1]!.to);
      expect(r.to).toBeLessThanOrEqual(says.length);
    });
  });

  test('signs of a pattern in a value are only signs', () => {
    expect(marked(requirement('Send (a+b)* to $1.', '(a+b)*'), code('x = "c"', 'c'))).toEqual([['(a+b)*'], ['c']]);
  });
});

// SOU-3: the comparison with the code and the search of a changed value say the same of one value, however it is written.
describe('one value in both functions', () => {
  const SAME: ReadonlyArray<readonly [string, string]> = [
    ['5,000 euros', '5.000 €'],
    ['5,000 euros', 'EUR 5k'],
    ['5,000 euros', '5 000 euros'],
    ['5,000 euros', 'five thousand euros'],
    ['5,000 euros', 'fünftausend Euro'],
    ['2.5 million dollars', '$2,500,000'],
    ['two weeks', '14 Tage'],
    ['90 days', '2160 hours'],
    ['30 seconds', 'dreißig Sekunden'],
    ['12.5 hours', '12,5 Stunden'],
    ['1.5 percent', '1,5 %'],
    ['3 months', 'drei Monate'],
    ['1 GB', '1024 MB'],
  ];
  const keyOf = (text: string): string => valuesIn(text).map(valueKey).join();
  test.each([...SAME])('%s is %s', (a, b) => {
    expect(keyOf(a)).toBe(keyOf(b));
    expect([sameValue(a, b), sameValue(b, a)]).toEqual([true, true]);
    expect([holdsValue(`The limit is ${b} at the most.`, a), holdsValue(`The limit is ${a} at the most.`, b)]).toEqual([true, true]);
  });
  test.each([
    ['5,000 euros', '5.00 euros'],
    ['5,000 euros', 'EUR 50k'],
    ['5,000 euros', '5.000 Zeilen'],
    ['14 days', '14 weeks'],
    ['3 months', '90 days'],
  ])('%s is not %s', (a, b) => {
    expect(keyOf(a)).not.toBe(keyOf(b));
    expect([sameValue(a, b), sameValue(b, a)]).toEqual([false, false]);
  });
  test('the numbers of a sentence in another language', () => {
    expect(numbersOf('Ab 5.000 € zahlt der Kunde $7 und zwölf Prozent.', 'requirement')).toEqual(['5000', '7', '12']);
    // in code a dollar and a digit are a name
    expect(numbersOf('values ($1, 12)', 'code')).toEqual(['12']);
  });
});
