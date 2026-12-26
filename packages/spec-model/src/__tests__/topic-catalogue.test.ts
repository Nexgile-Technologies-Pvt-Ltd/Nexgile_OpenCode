import { describe, expect, test } from 'bun:test';
import { SPEC_LANGUAGES } from '../ears-languages.ts';
import { QUALITY_SYSTEMS } from '../quality-catalogue.ts';
import { PROJECT_TOPICS, topicsFor } from '../topic-catalogue.ts';
import { TOPIC_PASSAGE_CHARS, hasText, topicBlocks, topicPassages, topicPlaces } from '../topic-passages.ts';

/** What the issue names, in its order, the group that SCP-5 answers, `counting_figures` and `counting_overlaps` (#1111). An id is stored in projects: it stays. */
const NAMED = [
  'accounts_rights',
  'admin_screens',
  'accessibility',
  'wrong_input',
  'empty_first_use',
  'undo',
  'deletion_keeping',
  'export',
  'search',
  'notifications',
  'times_zones',
  'money_rounding',
  'languages',
  'printing',
  'limits',
  'several_at_once',
  'outages_of_others',
  'support',
  'reports',
  'counting_figures',
  'counting_overlaps',
  'audit',
  'moving_data',
  'switching_off',
  'quality_targets',
];
const topic = (id: string) => PROJECT_TOPICS.find((t) => t.id === id)!;
const passagesOf = (id: string, markdown: string, kind = 'product') => topicPassages([topic(id)], [{ id: 'd', kind, markdown }]).get(id)!;

describe('the topics', () => {
  test('hold what the story names, each id once', () => {
    expect(PROJECT_TOPICS.map((t) => t.id)).toEqual(NAMED);
  });

  test('each has a question, two examples, a kind of system and words in every language', () => {
    for (const t of PROJECT_TOPICS) {
      expect(t.name.length, t.id).toBeGreaterThan(2);
      expect(t.name.length, t.id).toBeLessThanOrEqual(80);
      expect(t.question, t.id).toMatch(/^[A-Z].{15,}\?$/);
      expect(t.examples, t.id).toHaveLength(2);
      expect(t.examples[0], t.id).not.toBe(t.examples[1]);
      for (const example of t.examples) expect(example, t.id).toMatch(/^[A-Z0-9].{15,}\.$/);
      expect(t.systems.length, t.id).toBeGreaterThan(0);
      expect(t.systems.every((s) => QUALITY_SYSTEMS.includes(s)), t.id).toBe(true);
      expect(new Set(t.systems).size, t.id).toBe(t.systems.length);
      for (const language of SPEC_LANGUAGES) {
        expect(t.words[language].length, `${t.id} ${language}`).toBeGreaterThanOrEqual(5);
        for (const word of t.words[language]) expect(word, t.id).toBe(word.trim().toLowerCase());
        expect(new Set(t.words[language]).size, `${t.id} ${language}`).toBe(t.words[language].length);
        const proved = t.provedBy?.[language] ?? [];
        for (const word of proved) expect(word, t.id).toBe(word.trim().toLowerCase());
        expect(new Set(proved).size, `${t.id} ${language}`).toBe(proved.length);
        if (t.provedBy) expect(proved.length, `${t.id} ${language}`).toBeGreaterThanOrEqual(5);
      }
    }
  });

  test('no word is the beginning of another common one, which would find the topic everywhere', () => {
    const common = 'important center central century such evidence video about design system product customer order requirement shall when the and then with from into page user users data time'.split(' ');
    for (const t of PROJECT_TOPICS) {
      const found = passagesOf(t.id, common.map((w) => `- ${w}`).join('\n')).map((p) => p.text);
      expect(found, t.id).toEqual([]);
    }
  });

  test('each kind of system has topics of its own: a shop all of them, an API no screens', () => {
    expect(topicsFor(['web_shop'], PROJECT_TOPICS)).toHaveLength(NAMED.length);
    const api = topicsFor(['api'], PROJECT_TOPICS).map((t) => t.id);
    expect(api).toContain('switching_off');
    expect(api).toContain('several_at_once');
    for (const id of ['accessibility', 'printing', 'empty_first_use', 'undo', 'languages', 'reports']) expect(api).not.toContain(id);
    for (const system of QUALITY_SYSTEMS) expect(topicsFor([system], PROJECT_TOPICS).length, system).toBeGreaterThanOrEqual(10);
    // two kinds have the topics of both, and none said has all
    expect(topicsFor(['api', 'mobile_app'], PROJECT_TOPICS).map((t) => t.id)).toContain('accessibility');
    expect(topicsFor([], PROJECT_TOPICS)).toHaveLength(NAMED.length);
  });

  test('the first example of each topic is found by its own words, so that a covered topic is offered with its passage', () => {
    const silent = PROJECT_TOPICS.filter((t) => t.examples.every((e) => passagesOf(t.id, e).length === 0)).map((t) => t.id);
    expect(silent).toEqual([]);
  });
});

const REQUIREMENTS = `---
nexgile: { kind: requirements }
---
# Requirements: Checkout

## Introduction

The shop sells coffee. Payments go through a payment service.

## Requirements

### Requirement 1: Pay

**User story:** As a customer, I want to pay, so that I get my coffee.

#### Acceptance criteria

1. WHEN the customer presses Pay THE SYSTEM SHALL charge the card once, also after a double click
2. IF the payment service does not answer within 10 seconds, THEN THE SYSTEM SHALL keep the cart and say when to try again

## Printing

| What | How |
| --- | --- |
| Delivery note | prints on one A4 page |

\`\`\`ts
// the migration of the old shop is in this file
\`\`\`
`;

describe('the passages of a topic', () => {
  test('have the place they stand at: a criterion, else the heading above; code and front matter say nothing', () => {
    expect(passagesOf('several_at_once', REQUIREMENTS, 'requirements')).toEqual([
      { documentId: 'd', anchor: '1.1', headingPath: ['Requirements: Checkout', 'Requirements', 'Requirement 1: Pay', 'Acceptance criteria'], text: expect.stringContaining('also after a double click') as unknown as string },
    ]);
    expect(passagesOf('outages_of_others', REQUIREMENTS, 'requirements').map((p) => p.anchor)).toEqual(['1.2']);
    // the heading itself comes last
    expect(passagesOf('printing', REQUIREMENTS, 'requirements').map((p) => [p.anchor, p.text])).toEqual([['#printing', '| Delivery note | prints on one A4 page |'], ['#printing', 'Printing']]);
    expect(passagesOf('moving_data', REQUIREMENTS, 'requirements')).toEqual([]);
    expect(passagesOf('accessibility', REQUIREMENTS, 'requirements')).toEqual([]);
  });

  test('those with the most words of the topic come first, and another document has its turn', () => {
    const documents = [
      { id: 'a', kind: 'product', markdown: 'Print it.\n\nPrint the PDF.\n\nPrint the PDF on paper.\n\nA PDF.' },
      { id: 'b', kind: 'product', markdown: 'A label printer stands in the warehouse; it prints.' },
    ];
    const found = topicPassages([topic('printing')], documents).get('printing')!;
    expect(found.map((p) => p.text)).toEqual(['Print the PDF on paper.', 'A label printer stands in the warehouse; it prints.', 'Print the PDF.']);
    expect(topicPassages([topic('printing')], documents, 1).get('printing')).toHaveLength(1);
  });

  test('a document that only touches the topic takes no place from the one that speaks of it', () => {
    const documents = [
      { id: 'a', kind: 'product', markdown: 'It sends an email on Monday.\n\nIt sends an email on Friday.\n\nIt sends an email after an order.' },
      { id: 'b', kind: 'product', markdown: 'A name and an address for email.' },
    ];
    expect(topicPassages([topic('notifications')], documents).get('notifications')!.map((p) => p.documentId)).toEqual(['a', 'a', 'a']);
  });

  test('the line that says what belongs into an empty section is none', () => {
    expect(passagesOf('limits', '## Limits\n\n_The limits every design must respect._\n').map((p) => p.text)).toEqual(['Limits']);
    expect(passagesOf('limits', '*The limits every design must respect.*')).toEqual([]);
    expect(passagesOf('limits', 'At most _100_ lines.')).toHaveLength(1);
  });

  test('are found in German, inside a compound too, and in French, with either apostrophe', () => {
    expect(passagesOf('accounts_rights', 'Jeder Kunde hat ein Kundenkonto.')).toHaveLength(1);
    expect(passagesOf('undo', 'Eine Bestellung lässt sich stornieren.')).toHaveLength(1);
    expect(passagesOf('wrong_input', "La boutique affiche un message d’erreur.")).toHaveLength(1);
    expect(passagesOf('limits', 'Le panier contient au plus 100 lignes.')).toHaveLength(1);
    // a word of another language inside a word is none
    expect(passagesOf('audit', 'The auditorium has 300 seats')).toHaveLength(1);
    expect(passagesOf('printing', 'A blueprint of the hall')).toEqual([]);
  });

  test('a long passage is cut, emoji whole; an empty document has none; words of an organisation work like the product\'s', () => {
    const [long] = passagesOf('printing', `Print ${'😀'.repeat(TOPIC_PASSAGE_CHARS)}`);
    expect(Array.from(long!.text)).toHaveLength(TOPIC_PASSAGE_CHARS + 1);
    expect(long!.text.endsWith('😀…')).toBe(true);
    expect(passagesOf('printing', '')).toEqual([]);
    const own = { id: 'own', words: { en: ['c++ (old)', '在庫', '  '], de: [], fr: [] } };
    const found = topicPassages([own], [{ id: 'd', kind: 'product', markdown: '- C++ (old) code\n- 在庫 は 0\n- nothing' }]).get('own')!;
    expect(found.map((p) => p.text)).toEqual(['- C++ (old) code', '- 在庫 は 0']);
  });

  test('a document with headings and their guidance alone says nothing yet', () => {
    expect(hasText('---\nkind: product\n---\n\n# Users\n\n## Who\n\n_Who uses it, and how often._\n\n<!-- later -->\n')).toBe(false);
    expect(hasText('')).toBe(false);
    expect(hasText('# Users\n\nCustomers.')).toBe(true);
    expect(hasText('# Users\n\n| Who |\n|---|\n| Office |')).toBe(true);
  });

  test('a large project is read fast', () => {
    const documents = Array.from({ length: 100 }, (_, i) => ({ id: String(i), kind: 'requirements', markdown: REQUIREMENTS.repeat(10) }));
    const started = performance.now();
    topicPassages(PROJECT_TOPICS, documents);
    // about 0.2 s alone; a busy machine takes longer
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});

describe('the place of the words an agent names', () => {
  test('is the criterion they stand in, in the words of the document', () => {
    const find = topicPlaces(REQUIREMENTS, 'requirements');
    expect(find('keep the cart and say when to try  again')).toEqual({ anchor: '1.2', headingPath: ['Requirements: Checkout', 'Requirements', 'Requirement 1: Pay', 'Acceptance criteria'], quote: 'keep the cart and say when to try again' });
    expect(find('Delivery note prints on one A4 page')?.anchor).toBe('#printing');
    expect(find('the shop works with a screen reader')).toBeNull();
    expect(find('Pay')).toBeNull();
    expect(find('')).toBeNull();
  });

  test('follows the document: other numbers above it change the anchor, other words lose it', () => {
    const moved = REQUIREMENTS.replace('1. WHEN the customer', '1. WHEN the cart is empty THE SYSTEM SHALL say so\n2. WHEN the customer').replace('2. IF', '3. IF');
    expect(topicPlaces(moved, 'requirements')('keep the cart and say when to try again')?.anchor).toBe('1.3');
    expect(topicPlaces(REQUIREMENTS.replace('keep the cart', 'empty the cart'), 'requirements')('keep the cart and say when to try again')).toBeNull();
  });

  test('blocks of a text without any heading have no place', () => {
    expect(topicBlocks('One.\n\nTwo\nlines.\n', 'product')).toEqual([{ anchor: null, headingPath: [], text: 'One.', isTitle: false }, { anchor: null, headingPath: [], text: 'Two\nlines.', isTitle: false }]);
  });
});
