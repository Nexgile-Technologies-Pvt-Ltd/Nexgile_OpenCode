/** RPL-1: the numbers of a rule, and whether two rules have the same ones. */
import { describe, expect, test } from 'bun:test';
import { numbersThatDiffer, ruleNumbers } from '../rule-numbers.ts';

const keys = (text: string) => ruleNumbers(text).map((n) => n.key);

describe('ruleNumbers', () => {
  test('thousands and decimals as they are written in English and German', () => {
    expect(['1,000', '1.000', '1 000', '1\u00a0000', '1000'].map(keys)).toEqual(Array(5).fill(['1000']));
    expect(['1.5', '1,5', '1.50'].map(keys)).toEqual(Array(3).fill(['1.5']));
    expect(['1.234.567,89 €', '1,234,567.89 euros', '€1234567.89'].map(keys)).toEqual(Array(3).fill(['1234567.89 EUR']));
    expect(keys('0.100 mm')).toEqual(['0.1']);
  });

  test('a time, a size, a percentage and money with their unit; any other word is none', () => {
    expect(keys('for 30 minutes, 7 days, 2 years, 10 MB, 19 %, 3 pieces')).toEqual(['1800 s', '604800 s', '24 months', '10240 KB', '19 %', '3']);
    expect(keys('$50 and 50 € and 50 CHF')).toEqual(['50 USD', '50 EUR', '50 CHF']);
  });

  test('below zero is another number; the dash of a range, of a name or of a list is no minus', () => {
    expect(ruleNumbers('a temperature from -40 to 85 °C').filter((n) => !n.article)).toEqual([{ written: '-40', key: '-40' }, { written: '85', key: '85' }]);
    expect(['von −40 °C', 'below –40', 'minus 40 degrees', '(-40)', '>-40', '-40'].map(keys)).toEqual(Array(6).fill(['-40']));
    expect([keys('-5 €'), keys('-1.5 %'), keys('minus five')]).toEqual([['-5 EUR'], ['-1.5 %'], ['-5']]);
    expect(['5-10 pieces', '5 - 10 pieces', '5 -10 pieces', '5–10 pieces'].map(keys)).toEqual(Array(4).fill(['5', '10']));
    expect(keys('- 40 items, TC-9001')).toEqual(['40']);
    expect(numbersThatDiffer('from -40 to 85 °C', ['from 40 to 85 °C'])).toEqual({ old: ['-40'], new: ['40'] });
    expect(numbersThatDiffer('from −40 to 85 °C', ['between minus 40 and 85 degrees'])).toBeNull();
  });

  test('dates are one number; ids, standards, and names with a digit are none', () => {
    expect(['2026-01-31', '31.01.2026', '31. Januar 2026', 'January 31, 2026', '31 January 2026'].map(keys)).toEqual(Array(5).fill(['2026-1-31 date']));
    expect(keys('REQ-CART-003 follows ISO 8601 and RFC 9110 in the 3D view of COVID-19')).toEqual([]);
    expect(keys('version 2.0, HTTP 404')).toEqual(['2', '404']);
  });

  test('a range joined with dashes has both its ends, and an ordinal is its number', () => {
    expect(['a 1-to-3 digit day count', 'a 1- to 3-digit count', 'a 1-or-3-digit count', 'eine 1-bis-3-stellige Zahl'].map((t) => keys(t).filter((k) => k !== '1'))).toEqual(Array(4).fill(['3']));
    expect(keys('up-to-5 retries')).toEqual(['5']);
    // the name keeps its dash
    expect(keys('SHA-256, the plug-to-12-pin and COVID-19')).toEqual([]);
    expect([keys('2nd'), keys('the 10th'), keys('3D and 4th-gen')]).toEqual([['2'], ['10'], ['4']]);
  });

  test('#2231: a word that multiplies belongs to its number', () => {
    expect(['1 million', '1,000,000', 'a million', 'eine Million', '1 Mio.', 'one million'].map((t) => keys(t).at(-1))).toEqual(Array(6).fill('1000000'));
    expect(['€2.5 million', '2,5 Millionen Euro', '2.5 Mio. €', '2500 k€'].map(keys)).toEqual(Array(4).fill(['2500000 EUR']));
    expect(['3 thousand', '3 Tausend', '3k rows', 'three thousand'].map(keys)).toEqual(Array(4).fill(['3000']));
    expect(['2 billion', '2 Milliarden', '2 Mrd.'].map(keys)).toEqual(Array(3).fill(['2000000000']));
    // names, and words that only begin like one
    expect([keys('4K screens'), keys('5 millionaires'), keys('1 million.')]).toEqual([[], ['5'], ['1000000']]);
    expect(ruleNumbers('At most 1 million.')).toEqual([{ written: '1 million', key: '1000000' }]);
  });

  test('#2231: a number from 13 on in words is that number, written as the text has it', () => {
    expect(ruleNumbers('Within thirty days.')).toEqual([{ written: 'thirty days', key: '2592000 s', word: true }]);
    expect(['30 days', 'dreißig Tage', 'trente jours', 'eine 30-tägige Frist', 'dreißigtägig'].map((t) => keys(t).at(-1))).toEqual(Array(5).fill('2592000 s'));
    expect(['a hundred and fifty euros', 'zweihundert Euro', 'twenty-one pieces', 'zwanzigmal'].map(keys)).toEqual([['150 EUR'], ['200 EUR'], ['21'], ['20']]);
    expect([keys('5 per cent'), keys('cinq pour cent'), keys('fifty percent')]).toEqual([['5 %'], [], ['50 %']]);
  });

  test('each number once, and nothing from a text without any', () => {
    expect(ruleNumbers('5 of 5, at most five')).toEqual([{ written: '5', key: '5' }]);
    expect([ruleNumbers(''), ruleNumbers('No number at all.')]).toEqual([[], []]);
    expect(ruleNumbers(`${'9'.repeat(400)} pieces`)).toEqual([]);
  });
});

describe('numbersThatDiffer', () => {
  const same: Array<[string, string | string[]]> = [
    ['at most five pieces', 'at most 5 items'],
    ['höchstens fünf Stück', 'at most 5 pieces'],
    ['lock for 30 minutes', 'lock for 1800 seconds'],
    ['a 30-minute lock', 'a lock of 30 min'],
    ['after 24 hours', 'after one day'],
    ['12 months', '1 year'],
    ['1,5 Stunden', '90 minutes'],
    ['at 8:00', 'at 08:00'],
    ['within thirty days', 'within 30 days'],
    ['a file of 1 million rows', 'a file of 1,000,000 rows'],
    ['between 08:00 and 18:00', 'from 8 to 18'],
    ['open 08:00-18:00', 'open from 8 am to 6 pm'],
    ['geöffnet von 8 bis 18 Uhr', 'open 8:00 a.m. to 6:00 p.m.'],
    ['closes at 18:30', 'closes at 6:30 pm'],
    ['at 12 pm', 'at 12:00:00'],
    ['10 % off', 'ten percent off'],
    ['REQ-CART-003: retry once', 'retry 1 time'],
    ['5-7 days', '5 to 7 days'],
    ['one coupon per order', 'a coupon for each order'],
    ['on 2026-01-31', 'on 31 January 2026'],
    // the numbers of one rule may be spread over the ones that stand for it
    ['2 of 3', ['2 there', '3 here']],
    // a word that is more of a phrase, with no number in its place
    ['The button cannot be pressed twice', 'The button works only for the first press'],
    ['No two accounts have the same address', 'An address belongs to an account'],
    ['after the 3rd attempt', 'after the third attempt'],
    ['the 1st address', 'an address'],
    ['', ''],
  ];
  for (const [old, now] of same) test(`"${old}" and "${[now].flat().join(' | ')}" have the same`, () => expect(numbersThatDiffer(old, [now].flat())).toBeNull());

  const differ: Array<[string, string | string[], { old: string[]; new: string[] }]> = [
    ['at most 5 pieces of an article', 'at most 7 pieces of one article', { old: ['5'], new: ['7'] }],
    ['höchstens fünf Stück', 'höchstens 7 Stück', { old: ['fünf'], new: ['7'] }],
    // from a real old system (#1116): the end of the range was taken for a part of a name
    ['accepts a 1-to-3 digit day count', 'accepts a 1-to-4 digit day count', { old: ['3'], new: ['4'] }],
    ['after the 3rd failed attempt', 'after the 5th failed attempt', { old: ['3rd'], new: ['5th'] }],
    ['lock for 30 minutes', 'lock for 30 days', { old: ['30 minutes'], new: ['30 days'] }],
    ['a fee of $50', 'a fee of 50 €', { old: ['$50'], new: ['50 €'] }],
    ['VAT 19%', 'VAT 20 percent', { old: ['19%'], new: ['20 percent'] }],
    // the other side says no number: a limit that is gone, or a new one
    ['retry 3 times', 'retry', { old: ['3'], new: [] }],
    ['retry', ['retry 3 times', 'wait 5 seconds'], { old: [], new: ['3', '5 seconds'] }],
    ['after the third attempt', 'after the 5 attempts', { old: ['third'], new: ['5'] }],
    ['on 31.01.2026', 'on 2026-02-01', { old: ['31.01.2026'], new: ['2026-02-01'] }],
    ['between 5 and 10', 'between 5 and 12', { old: ['10'], new: ['12'] }],
    ['between 08:00 and 18:00', 'from 8 to 16', { old: ['18:00'], new: ['16'] }],
    ['closes at 6 pm', 'closes at 18:30', { old: [], new: ['30'] }],
    ['closes at 6 pm', 'closes at 6', { old: ['6 pm'], new: ['6'] }],
    // no times: a ratio, more hours than a day has, an offset
    ['a picture of 16:9', 'a picture of 4:3', { old: ['16', '9'], new: ['4', '3'] }],
    ['after 99:00', 'after 98:00', { old: ['99'], new: ['98'] }],
    ['höchstens 12 am Tag', 'höchstens 10 am Tag', { old: ['12'], new: ['10'] }],
  ];
  for (const [old, now, numbers] of differ) test(`"${old}" and "${[now].flat().join(' | ')}" differ`, () => expect(numbersThatDiffer(old, [now].flat())).toEqual(numbers));

  test('a rule with nothing for it now has lost its numbers', () => expect(numbersThatDiffer('at most 5', [])).toEqual({ old: ['5'], new: [] }));

  test('a long text without spaces takes no time', () => {
    const before = performance.now();
    for (const text of ['x'.repeat(200_000), '1'.repeat(200_000), '1,'.repeat(100_000), '1 000 '.repeat(30_000), 'a1-'.repeat(60_000), ' '.repeat(200_000), 'REQ-'.repeat(50_000)]) ruleNumbers(text);
    expect(performance.now() - before).toBeLessThan(2000);
  });
});
