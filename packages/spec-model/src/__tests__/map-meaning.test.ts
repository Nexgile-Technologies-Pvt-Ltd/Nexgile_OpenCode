import { describe, expect, test } from 'bun:test';
import { compareTexts } from '../../../agent-ontology/src/sayings/index.ts';
import { mapMeaningDifferences } from '../map-meaning.ts';
import { termsOfMap } from '../map-words.ts';
import { HARMLESS, PLANTED, PLANTED_WORD, SHOP_MAP, shopRequirements } from './map-contradictions.ts';

const compare = (first: string, second: string): string | null => { const said = compareTexts(first, second); return said?.is === 'differs' ? said.by : null; };
const terms = termsOfMap(SHOP_MAP, [], 'en');
const find = (markdown: string) => mapMeaningDifferences(markdown, terms, compare);

describe('what a document says otherwise than the company map', () => {
  test('of 15 planted ones a program finds every one that it can tell, each at its own entry', () => {
    const found = PLANTED.map(({ text }) => find(`1. ${text}`).map(({ entry }) => entry));
    expect(found).toEqual(PLANTED.map(({ entry, byProgram }) => (byProgram ? [entry] : [])));
    expect(find(`## Glossary\n\n${PLANTED_WORD.text}\n`).map(({ entry, by, line }) => [entry, by, line])).toEqual([[PLANTED_WORD.entry, '10,000 EUR', 3]]);
  });

  test('and nothing in the sentences that only look like it', () => {
    expect(HARMLESS.flatMap((text) => find(`1. ${text}`).map(({ entry, by }) => [text, entry, by]))).toEqual([]);
  });

  test('a rule that calls whoever does something by the word, in three languages', () => {
    const by = (text: string) => find(`1. ${text}`).map((one) => one.by);
    expect(by('THE SYSTEM SHALL call an active customer whoever has an order in the last 12 months.')).toEqual(['12 months']);
    expect(by('THE SYSTEM SHALL call an active customer everyone who has an order in the last 90 days.')).toEqual([]);
    expect(by('Der Shop nennt jemanden aktiver Kunde, wer in den letzten 12 Monaten bestellt hat.')).toHaveLength(1);
    // it only asks somebody to ring them up
    expect(by('THE service SHALL call an active customer within 12 months of the last order.')).toEqual([]);
  });

  test('in a whole document, with the place of the words that differ', () => {
    const markdown = shopRequirements();
    const found = find(markdown);
    expect(found).toHaveLength([...PLANTED, PLANTED_WORD].filter(({ byProgram }) => byProgram).length);
    const lines = markdown.split('\n');
    for (const { line, column, length, by } of found) expect(lines[line - 1]!.slice(column - 1, column - 1 + length)).toBe(by);
    expect(found.find(({ entry, by }) => entry === 'word/active-customer' && by === '12 months')).toMatchObject({ term: 'Active customer', meaning: 'A customer with a paid order in the last 90 days.' });
  });

  test('a word that the project defines itself is the project’s, and code, links and names say nothing', () => {
    const own = { id: 'own', term: 'active customer', meaning: 'An order in the last 12 months.', allowed: [], avoid: [], exceptions: [], codeName: null, language: 'en' as const };
    const text = PLANTED[0]!.text;
    expect(mapMeaningDifferences(text, [own, ...termsOfMap(SHOP_MAP, [own], 'en')], compare)).toEqual([]);
    expect(find('`active customer (an order in the last 12 months)`')).toEqual([]);
    expect(find('```\nactive customer (an order in the last 12 months)\n```')).toEqual([]);
    expect(find('[the rule](https://shop.test/active-customer-(12-months))')).toEqual([]);
  });

  test('a sentence that goes on in the next line, and a long document', () => {
    expect(find('An active customer\n(an order in the last 12 months) gets a voucher.').map(({ by, line }) => [by, line])).toEqual([['12 months', 1]]);
    const long = Array.from({ length: 4_000 }, (_, at) => `${at + 1}. ${[...PLANTED.map(({ text }) => text), ...HARMLESS][at % 29]}`).join('\n');
    const from = performance.now();
    expect(find(long)).toHaveLength(100);
    expect(performance.now() - from).toBeLessThan(5_000);
  });
});
