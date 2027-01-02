/** #2547: a place that says one of two things which its source can mean. */
import { describe, expect, test } from 'bun:test';
import { meantLike, SPEC_SOURCE_TWO_WAYS, sourceValueKey, valuesTaken, type SourceValue, type SourceWithValues } from '../source-readings.ts';
import { SPEC_TWO_WAYS, twoWaysIn, twoWaysReader } from '../two-ways.ts';
import { runSpecChecks } from '../checks.ts';

const PAGE = `# Requirements Document

### Requirement 1

**User Story:** As a buyer, I want the new prices on time, so that no order is wrong.

#### Acceptance Criteria

1. WHEN the day is 3 April 2027, THE Shop SHALL show the new prices.
2. IF an order is above 1,500 EUR, THEN THE Shop SHALL ask the head of purchasing.
3. THE Shop SHALL print the address of the company.
`;
const of = (quote: string, more: Partial<SourceWithValues> = {}, meant?: 0 | 1): SourceWithValues => ({
  sourceId: 's1', anchor: '1.1', name: 'Letter of the supplier.pdf', values: twoWaysIn(quote).map((value): SourceValue => ({ ...value, ...(meant === undefined ? {} : { meant }) })), ...more,
});
const taken = (sources: SourceWithValues[], page = PAGE, kind = 'requirements') => valuesTaken(page, kind, sources).map(({ anchor, line, column, written, says }) => `${anchor} ${line}:${column} ${written} ${says}`);
const DAY = 'The new prices hold from 03/04/2027 for the company.';
const AMOUNT = 'An order above 1.500 EUR goes to the head of purchasing.';

describe('a day', () => {
  test('which the place writes in one way', () => {
    expect(taken([of(DAY)])).toEqual(['1.1 9:20 3 April 2027 0']);
    expect(taken([of(DAY)], PAGE.replace('3 April 2027', 'March 4th, 2027'))).toEqual(['1.1 9:20 March 4th, 2027 1']);
    expect(taken([of(DAY)], PAGE.replace('3 April 2027', '2027-03-04'))).toEqual(['1.1 9:20 2027-03-04 1']);
  });

  test('without a year, in the passage or in the place', () => {
    expect(taken([of('The new prices hold from 03/04 on for the company.')])).toEqual(['1.1 9:20 3 April 2027 0']);
    // a passage with a year, and a place without one: it says nothing of the year
    expect(taken([of(DAY)], PAGE.replace('3 April 2027', '3 April'))).toEqual([]);
  });

  test('which the place leaves open, says twice, or does not say', () => {
    expect(taken([of(DAY)], PAGE.replace('3 April 2027', '03/04/2027'))).toEqual([]);
    expect(taken([of(DAY)], PAGE.replace('3 April 2027', '3 April 2027 or 4 March 2027'))).toEqual([]);
    expect(taken([of(DAY)], PAGE.replace('3 April 2027', '5 May 2027'))).toEqual([]);
    expect(taken([of(DAY, { anchor: '1.3' })])).toEqual([]);
  });

  test('a person said that it is this one, or the other', () => {
    expect(taken([of(DAY, {}, 0)])).toEqual([]);
    expect(taken([of(DAY, {}, 1)])).toEqual(['1.1 9:20 3 April 2027 0']);
  });
});

describe('an amount', () => {
  test.each([
    ['1,500 EUR', '1,500 0'], ['1500 EUR', '1500 0'], ['€1,500', '1,500 0'], ['1.50 EUR', '1.50 1'],
  ])('%s', (written, said) => {
    const [found] = taken([of(AMOUNT, { anchor: '1.2' })], PAGE.replace('1,500 EUR', written));
    expect(found?.replace(/^1\.2 10:\d+ /, '')).toBe(said);
  });

  test('another amount, another currency, and the same letters again', () => {
    for (const written of ['1,600 EUR', '1,500 USD', '1,500 kg', '1.500 EUR']) expect(taken([of(AMOUNT, { anchor: '1.2' })], PAGE.replace('1,500 EUR', written)).filter((one) => !/1\.500/.test(one))).toEqual([]);
  });
});

describe('places', () => {
  test('a heading stands for its section, and not for the next one', () => {
    const feature = '# Prices\n\n## When they change\n\nThe new prices count from 3 April 2027.\n\n## Who is told\n\nEvery buyer, on 4 March 2027.\n';
    const anchors = ['#when-they-change', '#who-is-told'];
    const found = anchors.flatMap((anchor) => taken([of(DAY, { anchor })], feature, 'feature'));
    expect(found.map((one) => one.replace(/^\S+ /, ''))).toEqual(['5:27 3 April 2027 0', '9:17 4 March 2027 1']);
  });

  test('a place that is gone, a page without sources, and code between the lines', () => {
    expect(taken([of(DAY, { anchor: '9.9' })])).toEqual([]);
    expect(taken([])).toEqual([]);
    expect(taken([of(DAY)], PAGE.replace('3 April 2027', '`3 April 2027`'))).toEqual([]);
  });

  test('two sources with the same letter ask once', () => {
    expect(taken([of(DAY), of(DAY, { sourceId: 's2', name: 'Mail.txt' })])).toHaveLength(1);
  });
});

const check = (sources: SourceWithValues[], page = PAGE, language: 'en' | 'de' = 'en') =>
  runSpecChecks([{ kind: 'requirements', markdown: page }], { twoWays: true, language, sourceValues: sources.map((one) => ({ ...one, file: 'requirements' as const })) }).findings.filter(({ code }) => code === SPEC_SOURCE_TWO_WAYS);

describe('the finding', () => {
  test('asks with both readings, and stops when a person decided', () => {
    const [found, ...more] = check([of(DAY)]);
    expect(more).toEqual([]);
    expect(found).toMatchObject({ source: 'values', severity: 'warning', file: 'requirements', line: 9, column: 20, length: 12, sourceId: 's1', readings: ['3 April 2027', '4 March 2027'], messageKey: 'specs.productDocs.checks.twoWays.source' });
    expect(found!.message).toBe('Letter of the supplier.pdf says 03/04/2027, which can be read in two ways: 3 April 2027, as it is here, or 4 March 2027.');
    expect(found!.replacement).toBeUndefined();
    expect(check([of(DAY, {}, 0)])).toEqual([]);
  });

  test('is a mistake, with the other one to write, when a person said that it is not this one', () => {
    const [found] = check([of(DAY, { name: '' }, 1)]);
    expect(found).toMatchObject({ severity: 'error', replacement: '4 March 2027', messageKey: 'specs.productDocs.checks.twoWays.sourceOtherUnnamed' });
    expect(found!.readings).toBeUndefined();
    expect(found!.message).toBe('03/04/2027 in the source means 4 March 2027, and here it is 3 April 2027.');
  });

  test('writes both in the language of the page, whatever that of the source', () => {
    const german = PAGE.replace('WHEN the day is 3 April 2027, THE Shop SHALL show the new prices.', 'WENN der 3. April 2027 ist, MUSS das System die neuen Preise für alle Bestellungen zeigen.').replace('IF an order is above 1,500 EUR, THEN THE Shop SHALL ask the head of purchasing.', 'FALLS eine Bestellung über 1.500 EUR liegt, MUSS das System die Leitung des Einkaufs fragen.').replace('THE Shop SHALL print the address of the company.', 'Das System MUSS die Adresse der Firma auf die Rechnung drucken.');
    expect(check([of(DAY)], german, 'de')[0]?.readings).toEqual(['3. April 2027', '4. März 2027']);
    const [amount] = check([of(AMOUNT, { anchor: '1.2' })], german, 'de');
    expect(amount).toMatchObject({ readings: ['1.500', '1,50'], values: { says: '1.500', other: '1,50', passage: '1.500' } });
  });

  test('a page that leaves it open has the other finding, not this one', () => {
    const open = PAGE.replace('3 April 2027', '03/04/2027');
    expect(check([of(DAY)], open)).toEqual([]);
    expect(runSpecChecks([{ kind: 'requirements', markdown: open }], { twoWays: true }).findings.some(({ code }) => code === SPEC_TWO_WAYS)).toBe(true);
  });
});

describe('what was said of one value of a file', () => {
  const day = (written: string, meant: 0 | 1) => ({ kind: 'day' as const, written, meant });
  const amount = (written: string, meant: 0 | 1) => ({ kind: 'amount' as const, written, meant });
  const like = (value: { kind: 'day' | 'amount'; written: string }, ...said: Parameters<typeof meantLike>[1]) => meantLike(value, said);

  test('counts for the others of its kind, that are written in the same way', () => {
    expect(like({ kind: 'day', written: '02/04/2027' }, day('03/04/2027', 0))).toEqual({ meant: 0, like: '03/04/2027' });
    expect(like({ kind: 'day', written: '5/3' }, day('03/04/2027', 1), amount('1.500', 0))).toEqual({ meant: 1, like: '03/04/2027' });
    expect(like({ kind: 'amount', written: '2.750' }, amount('1.500', 0))).toEqual({ meant: 0, like: '1.500' });
    expect(like({ kind: 'amount', written: '2.750' }, amount('1.500', 1))).toEqual({ meant: 1, like: '1.500' });
    // a point between the thousands leaves the comma for the parts, and the other way round
    expect(like({ kind: 'amount', written: '2,750' }, amount('1.500', 0))).toEqual({ meant: 1, like: '1.500' });
    expect(like({ kind: 'amount', written: '2,750' }, amount('1.500', 1))).toEqual({ meant: 0, like: '1.500' });
  });

  test('not for the other kind, and not when two answers contradict each other', () => {
    expect(like({ kind: 'day', written: '02/04/2027' })).toBeNull();
    expect(like({ kind: 'day', written: '02/04/2027' }, amount('1.500', 0))).toBeNull();
    expect(like({ kind: 'day', written: '02/04/2027' }, day('03/04/2027', 0), day('05/03/2027', 1))).toBeNull();
    expect(like({ kind: 'day', written: '02/04/2027' }, day('03/04/2027', 0), day('05/03/2027', 0))).toEqual({ meant: 0, like: '03/04/2027' });
  });

  test('is the reason in the finding of a place that says the other thing', () => {
    const source = of(DAY);
    const [found] = check([{ ...source, values: source.values.map((value) => ({ ...value, meant: 1 as const, like: '05/06/2027' })) }]);
    expect(found).toMatchObject({ severity: 'error', replacement: '4 March 2027', messageKey: 'specs.productDocs.checks.twoWays.sourceOtherLike', values: { like: '05/06/2027' } });
    expect(found!.message).toBe('03/04/2027 in Letter of the supplier.pdf means 4 March 2027, read in the same way as 05/06/2027, and here it is 3 April 2027.');
  });
});

describe('a value that the page copied from its source as it is', () => {
  const open = PAGE.replace('3 April 2027', '03/04/2027');
  const copied = (sources: SourceWithValues[], page = open) =>
    runSpecChecks([{ kind: 'requirements', markdown: page }], { twoWays: true, sourceValues: sources.map((one) => ({ ...one, file: 'requirements' as const })) }).findings.filter(({ code }) => code === SPEC_TWO_WAYS).map((f) => f.copiedFrom);

  test('names every source of its place that says it, so that one answer is enough', () => {
    expect(copied([of(DAY), of(DAY, { sourceId: 's2', name: 'Mail.txt' })])).toEqual([['s1', 's2']]);
  });

  test('not one of another place, with another value, or that somebody has answered for', () => {
    expect(copied([of(DAY, { anchor: '1.2' }), of(DAY.replace('03/04', '05/04'), { sourceId: 's2' }), of(DAY, { sourceId: 's3' }, 0), of(AMOUNT, { sourceId: 's4' })])).toEqual([undefined]);
    expect(copied([])).toEqual([undefined]);
  });
});

describe('what a person said is kept by the value as it is written', () => {
  test('with the unit of an amount', () => {
    expect(twoWaysIn(`${DAY} ${AMOUNT}`).map(sourceValueKey)).toEqual(['03/04/2027', '1.500 EUR']);
  });
});

test('a file that settles how it writes settles its passages, read once for all of them', () => {
  const read = twoWaysReader({ within: 'Our year ends on 31/03/2027 and the company moves. The fee is 12,50 EUR and 1.234,00 EUR.' });
  expect(read(DAY)).toEqual([]);
  expect(twoWaysReader({ within: 'Our year ends on the last day of March and the company moves.' })(DAY)).toHaveLength(1);
});

test('one criterion as large as a document may be is read once, however many of its sources have such values', () => {
  const large = Array.from({ length: 30_000 }, (_, i) => `${1 + (i % 9)} April 2027 (${i} EUR), `).join('').slice(0, 500_000);
  const page = PAGE.replace('3 April 2027', `${large} 3 April 2027`);
  const values = twoWaysIn(Array.from({ length: 200 }, (_, i) => `From 0${1 + (i % 9)}/1${i % 3}/20${27 + (i % 60)} on, and above ${1 + (i % 9)}.${1 + (i % 9)}00 EUR.`).join('\n'));
  const sources = Array.from({ length: 200 }, (_, i) => ({ sourceId: `s${i}`, anchor: '1.1', name: 'Letter.md', values: values.slice(i % 100, (i % 100) + 20) }));
  const at = performance.now();
  expect(valuesTaken(page, 'requirements', sources).length).toBeLessThanOrEqual(20);
  expect(performance.now() - at).toBeLessThan(6000);
});
