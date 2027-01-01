import { describe, expect, test } from 'bun:test';
import { termsOfMap, type MapWord } from '../map-words.ts';
import { readMapIn } from '../map-reads.ts';
import type { Term, TermLanguage } from '../terms.ts';

const word = (entry: string, title: string, meaning = `What ${title} means.`, more: Partial<MapWord> = {}): MapWord => ({ entry, title, meaning, also: [], avoid: [], ...more });
const MAP = [
  word('number/returns-paid-on-time', 'Returns paid on time', 'The share of the returns that were paid back within 14 days.'),
  word('word/customer', 'Customer'),
  word('thing/order', 'Order'),
];
const own = (term: string): Term => ({ id: 'own', term, meaning: 'Ours.', allowed: [], avoid: [], exceptions: [], codeName: null, language: 'en' });
const read = (markdown: string, { kind = 'requirements', words = MAP, mine = [] as Term[], language = 'en' as TermLanguage } = {}) => readMapIn(markdown, kind, [...mine, ...termsOfMap(words, mine, language)]);

const DOC = `# Returns

Every customer gets their money back.

## Requirements

### Requirement 1: Pay back

**User Story:** As a customer, I want my money back.

#### Acceptance Criteria

1. WHEN a parcel arrives, THE SYSTEM SHALL pay the order back.
2. THE SYSTEM SHALL pay so early that returns paid on time stays above 95 %.

### Requirement 2: Tell

#### Acceptance Criteria

1. WHEN the money is sent, THE SYSTEM SHALL tell the customer.

## Notes

The list of \`orders\` is at https://shop.test/orders.
`;

describe('what a document uses of the company map', () => {
  test('each entry with the requirements in which it stands, and the number that is a target', () => {
    expect(read(DOC)).toEqual({
      entries: { 'word/customer': ['1', '2.1'], 'thing/order': ['1.1'], 'number/returns-paid-on-time': ['1.2'] },
      targets: [{ number: 'returns-paid-on-time', requirement: '1.2', is: 'above', value: 95, unit: '%', text: 'above 95 %' }],
    });
  });

  test('a word that the project defines itself is no use of the map', () => {
    expect(Object.keys(read(DOC, { mine: [own('Customer')] }).entries)).toEqual(['thing/order', 'number/returns-paid-on-time']);
  });

  test('a target that goes on in the next line of its paragraph, and one that does not belong to it', () => {
    expect(read('Returns paid on time stays\nabove 95 %.').targets).toMatchObject([{ requirement: null, is: 'above', value: 95 }]);
    expect(read('- We look at returns paid on time\n- Above 95 % is good').targets).toEqual([]);
  });

  test('the same target twice in one requirement is one', () => {
    expect(read('Returns paid on time is above 95 %.\n\nReturns paid on time is above 95 %.').targets).toHaveLength(1);
  });

  test('a document without a word of the map, an empty one, and a map without entries', () => {
    expect(read('Nothing of it here.')).toEqual({ entries: {}, targets: [] });
    expect(read('')).toEqual({ entries: {}, targets: [] });
    expect(read(DOC, { words: [] })).toEqual({ entries: {}, targets: [] });
  });

  test('an entry with the name of something that every object has', () => {
    expect(read('The constructor is here.', { words: [word('word/constructor', 'Constructor')] }).entries).toEqual({ 'word/constructor': [] });
  });
});
