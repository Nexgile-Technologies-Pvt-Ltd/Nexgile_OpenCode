/** PGE-4: the parts of a document in the tree beside it. */
import { describe, expect, test } from 'bun:test';
import { DOCUMENT_PARTS_MAX, documentPartsOf, PART_TITLE_CHARS, searchWords } from '../document-parts.ts';
import { sourceAnchorsOf } from '../source-anchors.ts';

const BASKET = `# Saved basket

What the shop keeps.

## Words we use

**Basket**: what a customer has picked.

## Requirements

### REQ-SAV-001: The basket survives **sign-in**

**User Story:** As a customer, I want to keep my basket.

#### Acceptance Criteria

1. WHEN a customer signs in THE SYSTEM SHALL keep every item.

### REQ-SAV-002: Old baskets are cleared

#### Acceptance Criteria

1. WHEN 83 days pass THE SYSTEM SHALL send an email.
2. WHEN 90 days pass THE SYSTEM SHALL empty the basket \`quickly\`.
`;
const shown = (markdown: string, kind: string) => documentPartsOf(markdown, kind).parts.map((p) => [p.id, p.number, p.title]);

describe('the parts', () => {
  test('requirements, with their number and their name in plain words', () => {
    expect(shown(BASKET, 'requirements')).toEqual([
      ['REQ-SAV-001', '001', 'The basket survives sign-in'],
      ['REQ-SAV-002', '002', 'Old baskets are cleared'],
    ]);
    expect(shown('### Requirement 3: Search\n\n### Requirement 3: Search\n\n### Requirement 4\n', 'requirements')).toEqual([
      ['3', '3', 'Search'],
      ['3~2', '3', 'Search'],
      ['4', '4', ''],
    ]);
  });

  test('without requirements the headings of the highest level under the title', () => {
    expect(shown('# Overview\n\nHi\n\n## One\n\na\n\n### Two\n\nb\n\n## Three\n\nc', 'product')).toEqual([['#one', null, 'One'], ['#three', null, 'Three']]);
    // no title: the first heading is a part as well
    expect(shown('## One\n\n## One\n\n### Below\n', 'design')).toEqual([['#one', null, 'One'], ['#one-1', null, 'One']]);
    expect(shown('# One\n\n# Two\n', 'design')).toEqual([['#one', null, 'One'], ['#two', null, 'Two']]);
    // levels that are left out
    expect(shown('# Title\n\n### Deep\n\n#### Deeper\n\n### Deep too\n', 'design')).toEqual([['#deep', null, 'Deep'], ['#deep-too', null, 'Deep too']]);
    // a line that looks like one, in a block of code
    expect(shown('# T\n\n## Real\n\n```sh\n## no heading\n```\n', 'design')).toEqual([['#real', null, 'Real']]);
  });

  test('a text without headings, an empty one and one with its title only have none', () => {
    for (const text of ['', 'Just text\n\n- a list', '\n\n', '# Only a title\n\nx']) expect([text, shown(text, 'design')]).toEqual([text, []]);
  });

  test('line ends of Windows, a mark at the start of the file', () => {
    const windows = `\uFEFF${BASKET.replaceAll('\n', '\r\n')}`;
    expect(shown(windows, 'requirements')).toEqual(shown(BASKET, 'requirements'));
    expect(documentPartsOf(windows, 'requirements').withQuote({ exact: '83 days' })).toBe(1);
  });

  test('long names are cut between letters, long lists after their limit', () => {
    const { parts, more } = documentPartsOf(`# T\n\n## a${'😀'.repeat(400)}\n\n${Array.from({ length: DOCUMENT_PARTS_MAX + 9 }, (_, i) => `## Part ${i}\n`).join('\n')}`, 'design');
    expect([parts.length, more, parts[0]!.title]).toEqual([DOCUMENT_PARTS_MAX, 10, `a${'😀'.repeat(PART_TITLE_CHARS - 1)}`]);
  });
});

describe('what belongs to a part', () => {
  const basket = documentPartsOf(BASKET, 'requirements');

  test('an anchor: a requirement, one of its criteria, also one that is gone; a place outside of the requirements is in none', () => {
    const at = (anchor: string) => [anchor, basket.withAnchor(anchor)];
    expect([at('REQ-SAV-001'), at('AC-SAV-001.1'), at('AC-SAV-002.2'), at('AC-SAV-002.9')]).toEqual([['REQ-SAV-001', 0], ['AC-SAV-001.1', 0], ['AC-SAV-002.2', 1], ['AC-SAV-002.9', 1]]);
    expect([at('#words-we-use'), at('REQ-SAV-009'), at('AC-SAV-009.1'), at('#nowhere'), at('')]).toEqual([['#words-we-use', null], ['REQ-SAV-009', null], ['AC-SAV-009.1', null], ['#nowhere', null], ['', null]]);
    const numbered = documentPartsOf('### Requirement 1: A\n\n### Requirement 2: B\n', 'requirements');
    expect([numbered.withAnchor('2'), numbered.withAnchor('2.4'), numbered.withAnchor('3.1')]).toEqual([1, 1, null]);
    // a heading below another one belongs to it
    expect(documentPartsOf('# T\n\n## A\n\n## B\n\n### C\n', 'design').withAnchor('#c')).toBe(1);
  });

  test('every anchor of a requirement or criterion is found in a part', () => {
    for (const a of sourceAnchorsOf(BASKET, 'requirements')) if (a.kind !== 'heading') expect([a.id, basket.withAnchor(a.id)]).toEqual([a.id, a.id.includes('-001') ? 0 : 1]);
  });

  test('words of a comment: in one part; in several, by what stood around them; changed since, by most of them', () => {
    expect(basket.withQuote({ exact: 'empty the basket' })).toBe(1);
    // the marks of the text are not in what a person selected
    expect(basket.withQuote({ exact: 'the basket quickly' })).toBe(1);
    expect(basket.withQuote({ exact: 'THE SYSTEM SHALL' })).toBeNull();
    expect(basket.withQuote({ exact: 'THE SYSTEM SHALL', prefix: 'signs in ', suffix: ' keep' })).toBe(0);
    expect(basket.withQuote({ exact: 'THE SYSTEM SHALL', prefix: 'something else ', suffix: ' keep' })).toBe(0);
    expect(basket.withQuote({ exact: 'THE SYSTEM SHALL', prefix: 'other ', suffix: ' words' })).toBeNull();
    expect(basket.withQuote({ exact: 'WHEN 60 days pass THE SYSTEM SHALL empty the basket slowly' })).toBe(1);
    // most of them stand in two parts
    const twice = documentPartsOf('### Requirement 1: A\n\nThe basket is kept for sixty days.\n\n### Requirement 2: B\n\nThe basket is kept for sixty days.\n', 'requirements');
    expect(twice.withQuote({ exact: 'The basket is kept for ninety days' })).toBeNull();
    expect(basket.withQuote({ exact: 'three other words' })).toBeNull();
    expect(basket.withQuote({ exact: 'What the shop keeps.' })).toBeNull();
    expect(basket.withQuote({ exact: '…' })).toBeNull();
    expect(documentPartsOf('', 'requirements').withQuote({ exact: 'a b c d e' })).toBeNull();
  });

  test('a search: all of the words, in any order, in the name or the text', () => {
    expect(basket.withWords('cleared OLD')).toEqual([1]);
    expect(basket.withWords('bäsket')).toEqual([0, 1]);
    expect(basket.withWords('basket zebra')).toEqual([]);
    expect(basket.withWords(' - ')).toEqual([]);
    expect(searchWords('  Größe: 10 % — ÉTÉ_2 ')).toBe('große 10 ete 2');
  });
});
