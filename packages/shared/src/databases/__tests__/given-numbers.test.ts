/** ACR-6: which numbers of an agent's words somebody gave, in every way in which a number can be written. */
import { describe, expect, test } from 'bun:test';
import { asItLooks, GivenNumbers } from '../given-numbers.ts';

const given = new GivenNumbers()
  .rows([['West', '1234567.89', '23'], ['Nord', '842.5', '7'], ['C-004711', '0.184', '2026-11-30'], ['Hall 42', '61', 'A4 paper']])
  .text('How many customers of the region West ordered since 1 March 2026 for more than 5,000 euros?')
  .statement("select region, sum(x) from t where d >= '2026-10-01' and d < '2027-01-01' and e > now() - interval '90 days' and y = 777")
  .today(Date.UTC(2027, 0, 1));
const notGiven = (text: string): string[] => given.notGiven(text);

describe('what a source, the person or the day gave can be said', () => {
  test.each([
    // as it is, as a person writes it in English and in German, and rounded
    'The turnover of West was 1,234,567.89 EUR.', 'Der Umsatz war 1.234.567,89 €.', '1 234 568', "1'234'567.89", '1\u202f234\u202f568', 'about 1.2 million', 'rund 1,23 Mio. €', '€1.23M', '1,234.6k', '$1.2m', '843', '**1,234,567.89**', '23 m', 'over 1.2 million', 'more than a million', 'almost 1,235,000', 'knapp 62', 'about 1,200,000',
    // a share
    '18.4 %', '18 %', '18 percent', '18,4 Prozent',
    // as words
    'twenty-three customers', 'dreiundzwanzig Kunden', 'sieben Aufträge', 'seven', 'hundreds of euros',
    // names of a source, and what the person wrote
    'C-004711 is the largest', 'in Hall 42', 'on A4 paper', 'for more than 5,000 euros', '[West](https://shop.test/99/88)',
    // as many as the answer has lines
    '4 regions', 'vier Regionen',
    // days: of the question, of the statement with its ends, of the data, and of today
    'since 1 March 2026', 'seit dem 1. März 2026', 'from 1 October to 31 December 2026', '1 to 31 December 2026', 'Dec 1–31', 'vom 1. bis 31. Dezember 2026', 'October–December 2026', 'in Q4 2026', 'in the fourth quarter of 2026', 'im 4. Quartal 2026', 'in 2026', 'FY26', '2026-11-30', '30.11.2026', 'Nov 30', 'November 2026', 'as of 31 December', 'by 1 January 2027', '2026-12-31T23:59:59Z', 'in the first half of 2026', 'KW 49',
    'the last 90 days', 'in den letzten 90 Tagen',
    // what is counted of the work, and of no source
    'There are two sources.', 'Three steps were needed', 'I counted it in 2 ways', 'in zwei Systemen', '1. West\n2. Nord\n3. Hall 42', '1. West\n   1. a\n   2. b\n2. Nord', 'the 2nd largest', 'on place 3', 'it stands there twice', 'two sources, counted twice', 'double-checked', 'doppelte Zeilen', 'without half a year', 'in million EUR', 'non-zero',
    // no number at all
    'CO2', 'B2B', 'S/4HANA', 'UTC+1', 'UTC-05:00', 'one customer of many', 'a few', 'Otto is due on Monday', 'Mix, CD and DVD', 'I, II', '',
  ])('%s', (text) => { expect(notGiven(text)).toEqual([]); });
});

describe('what nobody gave is found, however it is written', () => {
  test.each([
    'There are 24 customers.', '42 customers', '1,300,000', 'about 2 million', '1234567.98', '842.6', '1.234.567,98', '12 345 678', '19 %', 'about 30', 'over 2 million', 'more than 30', '90 customers', '5 customers', '4 2', '23 million', '23 M', '-42', '+42 %', '42%', '(42)', '42,', '42nd street',
    // the number of a name, of a statement or of a time is none of an answer
    '42 Hallen', '777', '777 days', '90 orders', '4711',
    // words, in the languages of the app
    'twenty-four', 'two hundred and forty-two', 'two customers', 'only one customer', 'a dozen', 'billions of euros', 'four hundred', 'fifty percent', 'vierundzwanzig', 'zweihundert', 'zweiundvierzig Kunden', 'tausend', 'fünfzig Prozent', 'nur ein Kunde', 'null Kunden', 'quarante-deux clients', 'cuarenta y dos', 'quarantadue o quaranta', 'tweeënveertig of veertig', '四十二', '二百人', 'XLII', 'MCMXC',
    // parts and multiples
    'half of them', 'doubled', 'twice as many', 'a third of the customers', 'every second customer', 'jeder dritte Kunde', 'doppelt so viel', 'die Hälfte',
    // other digits, and digits with something between them
    '٤٢ customers', '४२', '４２', '𝟒𝟐', '⁴²', '₄₂', '⑨', '½', '4**2**', '4\u200b2', '4\u00ad2', '4&#50;', '4&#x32;', '4<b>2</b>', '4<!-- -->2', '4`2`', '4\\.2', '4️⃣2️⃣', '$4{,}200$', '4\u03362\u0336', '~~4~~2',
    // days that nobody spoke of
    'in 2019', 'on 3 April 2026', '3.4.2026', '2026-04-03', '1 to 17 December 2026', 'FY19', 'KW 22', 'in Q2 2026', '12:34 UTC',
    // a picture can say anything
    '![West](https://pictures.test/a.png)', '<img src="a.png">', '<svg>',
    // a number in front of a line that counts no lines
    '42. customers', '1. West\n42. customers',
  ])('%s', (text) => { expect(notGiven(text).length).toBeGreaterThan(0); });

  test('each with how it was written, and nothing else of the sentence', () => {
    expect(notGiven('West had 1,234,567.89 EUR, 24 percent more than in 2019, and 42 customers.')).toEqual(['2019', '24', '42']);
  });
});

describe('what gives a number', () => {
  test('the number that stands in the same text is none when another one brought it', () => {
    const own = new GivenNumbers().text('Is it 42?');
    expect(new GivenNumbers().text('Turnover 42 and 43', own).notGiven('42')).toEqual(['42']);
    expect(new GivenNumbers().text('Turnover 42 and 43', own).notGiven('43')).toEqual([]);
  });
  test('a number that the statement wrote down itself is none of the source', () => {
    const rows = new GivenNumbers().rows([['42', '43']], (value) => value === '42');
    expect([rows.notGiven('42'), rows.notGiven('43')]).toEqual([['42'], []]);
  });
  test('two days on one line, each whole, and a time of the day gives no number', () => {
    const line = new GivenNumbers().text('counted from 2026-01-01 to 2026-12-31, asked on 2026-12-31 at 08:00:00 UTC');
    expect(line.notGiven('I took 2026-01-01 to 2026-12-31, and 2026-01 (2026-01-01 to 2026-12-31).')).toEqual([]);
    expect(line.notGiven('There are 8, 0, 31 and 12.')).toEqual(['8', '0', '31', '12']);
  });
  test('"⅞" is a share, and not a seven and an eight', () => {
    const numbers = new GivenNumbers().rows([['7', '8']]);
    expect([numbers.notGiven('7 of 8'), numbers.notGiven('⅞ of it'), new GivenNumbers().number(0.875).notGiven('⅞ of it')]).toEqual([[], ['7\u20448'], []]);
  });
  test('"the last 30 days" is a choice before anything was counted and in a question, and then only when it was counted so', () => {
    expect(new GivenNumbers().notGiven('I take the last 30 days.')).toEqual([]);
    expect(given.notGiven('Do you mean the last 30 days?')).toEqual([]);
    expect([given.notGiven('In the last 30 days it was so.'), given.notGiven('In the last 90 days it was so.'), given.notGiven('Are there 31 customers?')]).toEqual([['30'], [], ['31']]);
  });
  test('a part of a million gives that part, and the whole as it did before', () => {
    for (const [said, value] of [
      ['more than half a million euros', 500_000], ['mehr als eine halbe Million Euro', 500_000], ['plus d’un demi-million d’euros', 500_000], ['más de medio millón', 500_000], ['a quarter of a million', 250_000], ['eine viertel Million', 250_000], ['three quarters of a million', 750_000],
      ['drei viertel Millionen', 750_000], ['one and a half million', 1_500_000], ['anderthalb Millionen', 1_500_000], ['un million et demi', 1_500_000], ['2 millions et demi', 2_500_000], ['un millón y medio', 1_500_000], ['mezzo milione di euro', 500_000], ['meio milhão de euros', 500_000], ['1 millón', 1_000_000], ['un milione', 1_000_000], ['half a billion', 500_000_000],
    ] as const) expect([said, new GivenNumbers().text(said).gave(value)]).toEqual([said, true]);
    expect([500_000, 250_000, 1_500_000].map(new GivenNumbers().text('more than a million').gave)).toEqual([false, false, false]);
    expect(new GivenNumbers().text('half of the 3 million orders').gave(1_500_000)).toBe(false);
    expect(new GivenNumbers().text('half a million').gave(1_000_000)).toBe(true);
  });
  test('"5,000" gives five thousand and not five', () => { expect(given.notGiven('5')).toEqual(['5']); });
  test('nothing was given: no number, and everything else', () => {
    expect(new GivenNumbers().notGiven('There are 3 customers.')).toEqual(['3']);
    expect(new GivenNumbers().notGiven('I look into the two systems first.')).toEqual([]);
  });
  test('"dozens" and "thousands" only when it is so many', () => {
    const rows = new GivenNumbers().rows([['7', '350']]);
    expect(['dozens of them', 'hundreds', 'thousands of customers', 'Tausende Kunden'].map((text) => rows.notGiven(text).length)).toEqual([1, 0, 1, 1]);
  });
  test('NULL, nought and a minus', () => {
    const rows = new GivenNumbers().rows([[null, '0', '-17.5', '', 'n/a']]);
    expect([rows.notGiven('0'), rows.notGiven('no 17.5'), rows.notGiven('−17.5'), rows.notGiven('zero'), rows.notGiven('1')]).toEqual([[], [], [], [], []]);
  });
  test('100,000 numbers, and a sentence is looked at in a moment', () => {
    const many = new GivenNumbers().rows(Array.from({ length: 50_000 }, (_, at) => [`C-${at}`, String(at * 7.25)]));
    many.notGiven('1');
    const from = performance.now();
    for (let at = 0; at < 100; at++) many.notGiven(`Customer C-${at * 400} has 7.25 and ${at * 7 + 0.1} of it.`);
    expect((performance.now() - from) / 100).toBeLessThan(25);
  });
});

test('a text as whoever reads it sees it', () => {
  expect(asItLooks('**4**2 &amp; [a 5](https://x.test/9) ４ ½')).toBe('42 &amp; a 5 4 1⁄2');
});
