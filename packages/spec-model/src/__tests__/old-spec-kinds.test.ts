/** OLD-4: the kinds of differences, units, and the amount that puts one first. */
import { describe, expect, test } from 'bun:test';
import { kindBetween, largestMoney, sameInOtherUnits, SAID_DIFFERENCES, saidDifference } from '../old-spec-kinds';

describe('what an answer says a difference is', () => {
  test('one of the three words, however it is written, and nothing else', () => {
    expect(SAID_DIFFERENCES.map((k) => saidDifference(` ${k.toUpperCase()}\n`))).toEqual([...SAID_DIFFERENCES]);
    for (const none of ['', 'values', 'value | condition | period', null, undefined, 1, {}, ['value']]) expect(saidDifference(none)).toBeNull();
  });
});

describe('the same in another unit', () => {
  test('is no difference', () => {
    for (const [one, other] of [
      ['within 24 months', 'within 2 years'],
      ['after 30 days', 'after one month'],
      ['after 90 days', 'after 3 months'],
      ['three months', '90 days'],
      ['14 days', 'two weeks'],
      ['a year', '12 months'],
      ['one year', '365 days'],
      ['at most 10 thousand EUR', 'at most EUR 10,000'],
      ['10 TEUR', '10,000 EUR'],
      ['EUR 10k', 'EUR 10.000'],
      ['2.5 Mio. EUR', '2,500,000 EUR'],
      ['1.5 million EUR', 'EUR 1500000'],
      ['1,250.500 thousand EUR', '1,250,500 EUR'],
      ['ten thousand EUR', '10,000 EUR'],
      ['zehn Tausend Euro', '10.000 Euro'],
      ['100k rows', '100,000 rows'],
      ['5 %', '5 percent'],
      ['Smokers pay 35 % more.', 'Smokers pay 35 percent more.'],
    ] as const) {
      expect([one, other, sameInOtherUnits(one, other)]).toEqual([one, other, true]);
      expect([other, one, sameInOtherUnits(other, one)]).toEqual([other, one, true]);
    }
  });

  test('other quantities, and the same ones written alike, may differ: the agent decides', () => {
    for (const [one, other] of [
      ['within 24 months', 'within 36 months'],
      ['one month', 'two months'],
      ['within 2 years', 'within 25 months'],
      ['5.00 EUR', '4.00 EUR'],
      ['10 thousand EUR', '100,000 EUR'],
      // another edge, exception or subject, with the same number
      ['from 10,000', 'more than 10,000'],
      ['after 60 days', 'after 60 days unless the customer is older than 80'],
      ['EUR 5.00 in cash', 'EUR 5 by transfer'],
      // no quantity at all
      ['the policy ends', 'the policy goes on'],
      ['a customer', 'the customer'],
      ['within a month', 'within a year'],
      ['', ''],
    ] as const) {
      expect([one, other, sameInOtherUnits(one, other)]).toEqual([one, other, false]);
      expect([other, one, sameInOtherUnits(other, one)]).toEqual([other, one, false]);
    }
  });
});

describe('the kind when nobody said it', () => {
  test('another day is a period, another number a value, and the rest a condition', () => {
    expect(kindBetween('It holds from 1 April 2019.', 'It holds from 1 January 2019.')).toBe('period');
    expect(kindBetween('5 days', '6 days')).toBe('value');
    expect(kindBetween('5 days', '5 days, for smokers 10')).toBe('value');
    expect(kindBetween('counted from the day of the order', 'counted from the day of the delivery')).toBe('condition');
    expect(kindBetween('more than 10,000', 'from 10,000')).toBe('condition');
  });
});

describe('the amount that puts a difference first', () => {
  test('is the largest amount of money of both sides, in full', () => {
    expect(largestMoney(['up to 10 thousand EUR', 'EUR 500'])).toBe(10_000);
    expect(largestMoney([null, '€ 1.250,50 a year'])).toBe(1250.5);
    expect(largestMoney(['USD 3', 'GBP 7'])).toBe(7);
  });
  test('days, percentages and plain numbers are none', () => {
    expect(largestMoney(['covers of class A2 million EUR'])).toBeNull();
    expect(largestMoney(['10 days', '35 %', 'up to 10,000 rows', null])).toBeNull();
    expect(largestMoney([])).toBeNull();
  });
  test('never more than a column holds', () => {
    expect(largestMoney([`EUR ${'9'.repeat(18)}`])).toBe(1e15);
  });
});
