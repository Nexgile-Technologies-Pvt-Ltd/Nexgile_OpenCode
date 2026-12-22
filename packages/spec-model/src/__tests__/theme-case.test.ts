import { describe, expect, test } from 'bun:test';
import { caseDraftSourceKeys, caseNumberReadings, caseSourceKeys, caseThemeSource, checkCaseDraft, checkCaseNumbers, textHasNumber, type CaseDraftNumber } from '../theme-case.ts';

const SOURCES = new Map([
  ['FB-1', 'We are 40 clerks and each of us types 1,200 orders a month twice.'],
  ['FB-2', 'Es kostet uns 1.200,50 EUR im Monat.'],
  ['THM-3', 'Typing orders twice\nAbout ٣٠٠ orders a day.'],
]);
const kinds = (text: string) => checkCaseNumbers(text, SOURCES).map((p) => `${p.kind}:${p.number}${p.source ? `:${p.source}` : ''}`);

describe('the numbers of a drafted case', () => {
  test('a number is given by the text its mark names, or a guess; anything else is a problem', () => {
    expect(kinds('40 clerks type every order twice (FB-1).')).toEqual([]);
    expect(kinds('It saves about 25 minutes a day (guess).')).toEqual([]);
    expect(kinds('It saves 25 minutes a day.')).toEqual(['unmarked:25']);
    expect(kinds('45 clerks (FB-1) type orders.')).toEqual(['not_in_source:45:FB-1']);
    expect(kinds('40 clerks (FB-9) type orders.')).toEqual(['unknown_source:40:FB-9']);
    expect(kinds('')).toEqual([]);
    expect(kinds('Nobody knows how many clerks do this.')).toEqual([]);
  });

  test('a mark counts for its own sentence, for every number before it that has none', () => {
    expect(kinds('40 clerks type 1200 orders each (FB-1).')).toEqual([]);
    expect(kinds('40 clerks (FB-1) lose 3 hours a week (guess).')).toEqual([]);
    // after the mark, in the next sentence and on the next line there is none
    expect(kinds('40 clerks (FB-1) lose 3 hours.')).toEqual(['unmarked:3']);
    expect(kinds('We lose 3 hours. That is much (guess).')).toEqual(['unmarked:3']);
    expect(kinds('We lose 3 hours\nThat is much (guess)')).toEqual(['unmarked:3']);
    expect(kinds('We are 40. Each types a lot (FB-1).')).toEqual(['unmarked:40']);
    // a decimal point is not the end of a sentence
    expect(kinds('We lose 3.5 hours a week (guess).')).toEqual([]);
    // one of several sources has it
    expect(kinds('40 clerks (FB-2, FB-1).')).toEqual([]);
    expect(kinds('41 clerks (FB-2, FB-1).')).toEqual(['not_in_source:41:FB-2, FB-1']);
    expect(kinds('40 clerks (fb-1) and 5 more (Guess).')).toEqual([]);
  });

  test('the same number in another notation or script is the same number', () => {
    for (const same of ['1200', '1,200', '1.200', "1'200", '1 200', '1 200', '١٢٠٠']) expect({ same, out: kinds(`${same} orders (FB-1).`) }).toEqual({ same, out: [] });
    for (const same of ['1200.5', '1.200,50', '1,200.50']) expect({ same, out: kinds(`${same} EUR (FB-2).`) }).toEqual({ same, out: [] });
    expect(kinds('300 orders (THM-3).')).toEqual([]);
    expect(kinds('1201 orders (FB-1).')).toEqual(['not_in_source:1201:FB-1']);
    expect(kinds('12000 orders (FB-1).')).toEqual(['not_in_source:12000:FB-1']);
    expect(caseNumberReadings('1.200').sort()).toEqual(['1.2', '1200']);
    expect(caseNumberReadings('007')).toEqual(['7']);
    expect(caseNumberReadings('0.50')).toEqual(['0.5']);
    expect(caseNumberReadings('1,200,300')).toContain('1200300');
    // no date reads as one number
    expect(textHasNumber('due 2026.12.22', '20261222')).toBe(false);
    expect(textHasNumber('due 2026-12-22', '22')).toBe(true);
  });

  test('keys, numbers inside words and list numbers are not numbers', () => {
    expect(kinds('As FB-7 and NEX-12 say, B2B clerks in Q4 want it.')).toEqual([]);
    expect(kinds('1. Fewer calls\n2) Less typing\n 3. Fewer errors')).toEqual([]);
    expect(kinds('1. 5 fewer calls')).toEqual(['unmarked:5']);
    // a range has two numbers, a share and an amount one each
    expect(kinds('10-20 clerks')).toEqual(['unmarked:10', 'unmarked:20']);
    expect(kinds('50% of them pay €9')).toEqual(['unmarked:50', 'unmarked:9']);
    expect(kinds('10k orders')).toEqual(['unmarked:10']);
  });

  test('the sources a text names, once each', () => {
    expect(caseSourceKeys('40 (FB-1), 3 (guess), 5 (fb-2, THM-3) and 6 (FB-1)')).toEqual(['FB-1', 'FB-2', 'THM-3']);
    expect(caseSourceKeys('as in FB-9')).toEqual([]);
  });

  test('a whole draft: its texts, its amounts and their units, with words that say what to do', () => {
    const draft = (texts: Record<string, string>, numbers: Record<string, CaseDraftNumber> = {}) => ({ texts: Object.entries(texts), numbers: Object.entries(numbers) });
    const of = (d: ReturnType<typeof draft>) => checkCaseDraft(d, SOURCES)?.message ?? null;
    expect(of(draft({ problem: '40 clerks (FB-1).' }, { people: { amount: 40, basis: 'given', from: ' fb-1 ' }, cost: { amount: 12, unit: 'days', basis: 'guess', from: 'FB-9' } }))).toBeNull();
    expect(of(draft({ risks: 'It costs 3 days.' }))).toBe('risks: the number 3 has no mark: put (FB-n) after it when that item says it, (THM-n) when the theme itself does, else (guess).');
    expect(of(draft({}, { people: { amount: 41, basis: 'given', from: 'FB-1' } }))).toBe('people: the text of FB-1 does not have the number 41: name the item that says it, or mark it (guess).');
    expect(of(draft({}, { people: { amount: 40, basis: 'given', from: 'FB-9' } }))).toStartWith('people.from: FB-9 is not an item of this theme');
    for (const from of [null, undefined, '']) expect(of(draft({}, { people: { amount: 40, basis: 'given', from } }))).toStartWith('people.from: an empty `from` is not an item');
    expect(of(draft({}, { valueAmount: { amount: 3, unit: 'hours per 100 orders', basis: 'guess' } }))).toBe('valueAmount.unit: must be words only, without the number 100.');
    // an amount as a program writes it
    expect(of(draft({}, { valueAmount: { amount: 1200.5, unit: 'EUR', basis: 'given', from: 'FB-2' } }))).toBeNull();
    expect(caseDraftSourceKeys(draft({ a: '40 (FB-1)', b: '3 (guess)' }, { people: { amount: 1, basis: 'given', from: 'thm-3' }, cost: { amount: 1, basis: 'guess', from: 'FB-7' }, x: { amount: 1, basis: 'given', from: '' } }))).toEqual(['FB-1', 'THM-3']);
  });

  test('a theme says its own texts and how many items ask for it', () => {
    const source = caseThemeSource({ title: 'Typing twice', description: null, brief: '300 orders', items: 5 });
    expect(source).toBe('Typing twice\n300 orders\n5 feedback items');
    expect(checkCaseNumbers('5 items ask for it (THM-1), with 300 orders (THM-1).', new Map([['THM-1', source]]))).toEqual([]);
  });

  test('a long text is checked in time, also one made to backtrack', () => {
    const started = performance.now();
    checkCaseNumbers('1 '.repeat(2000) + '('.repeat(2000), SOURCES);
    checkCaseNumbers('9'.repeat(4000), SOURCES);
    checkCaseNumbers('1,'.repeat(2000), SOURCES);
    checkCaseNumbers(`(FB-1${', FB-1'.repeat(600)}`, SOURCES);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
