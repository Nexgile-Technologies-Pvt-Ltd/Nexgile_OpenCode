/** TRC-1.3: the sentences of a file's text a person chooses a source from. */
import { describe, expect, test } from 'bun:test';
import { findQuote, SOURCE_QUOTE_MAX_CHARS, type QuotePassage } from '../quote-find.ts';
import { quotePieces, wholeSentences } from '../quote-pieces.ts';

const at = (path: string[], text: string): QuotePassage => ({ headingPath: path, text });
const POLICY: QuotePassage[] = [
  at(['Refunds'], 'Refunds'),
  at(['Refunds'], 'Buyers may ask for a refund\nwithin 14 days of the pur\u00ADchase. The request needs the order number, see Art. 5 of the terms.\n\n- A gift is paid back\n  to the giver only.\n- Shipping is not re-\nturned.\n\n1. First ask the buyer. Then pay.'),
  at(['Refunds', 'Amounts'], '| Order | Paid back |\n| --- | :-: |\n| up to 100 EUR | 5 days |\n| above | 10 days |\n\n```\nrefund(order, amount);\n```\n\n**Bold** words and `code` stay readable here.'),
];
const texts = (query?: string, limit = 100, passages = POLICY) => quotePieces(passages, { query, limit }).items.map((i) => i.text);

describe('the pieces of a text', () => {
  test('sentences over line ends, list items, table rows, lines of code and headings, each once and in order', () => {
    expect(texts()).toEqual([
      'Refunds',
      'Buyers may ask for a refund within 14 days of the purchase.',
      'The request needs the order number, see Art. 5 of the terms.',
      'A gift is paid back to the giver only.',
      'Shipping is not re-turned.',
      'First ask the buyer. Then pay.',
      'Order | Paid back',
      'up to 100 EUR | 5 days',
      'above | 10 days',
      'refund(order, amount);',
      'Bold words and code stay readable here.',
    ]);
    expect(quotePieces([...POLICY, POLICY[1]!], { limit: 100 }).items).toHaveLength(11);
  });

  test('the rows of a PDF, whose cells stand apart, each on its own with its wrapped lines', () => {
    const rows = [at([], 'No.   Requirement   Kind\nREQ-001   The system must print. It must copy too.   must\nREQ-002   The supplier must deliver every part\non time.   must\nREQ-003   Data must be kept   should\nThe rest of the page.')]
    expect(texts(undefined, 100, rows)).toEqual(['No. Requirement Kind', 'REQ-001 The system must print.', 'It must copy too. must', 'REQ-002 The supplier must deliver every part on time. must', 'REQ-003 Data must be kept should The rest of the page.'])
    const { text } = rows[0]!
    const from = text.indexOf('REQ-002')
    expect(wholeSentences(text, from, from + 12)).toEqual({ from, to: text.indexOf('\nREQ-003') })
  })

  test('a sentence that begins or ends with a quoted word keeps both of its quotation marks', () => {
    const steps = [at(['Steps'], '1. Open the panel "Compactor".\n2. Look at the panel "Compactor"\n3. Read the log for \u201Elevel=error\u201C\n\n"Paid" is the last state of an order\n\n"The whole sentence is somebody\u2019s words."\n\nThe users\u2019 orders stay')];
    const pieces = texts(undefined, 100, steps);
    expect(pieces).toEqual([
      'Open the panel "Compactor".',
      'Look at the panel "Compactor"',
      'Read the log for \u201Elevel=error\u201C',
      '"Paid" is the last state of an order',
      'The whole sentence is somebody\u2019s words.',
      'The users\u2019 orders stay',
    ]);
    for (const piece of pieces) expect(findQuote(steps, piece)).toMatchObject({ exact: piece, count: 1 });
  });

  test('every piece is found again in the text it is of, with its headings', () => {
    for (const piece of quotePieces(POLICY, { limit: 100 }).items) {
      const found = findQuote(POLICY, piece.text, piece.headingPath.join(' > '));
      expect(typeof found === 'string' ? `${found}: ${piece.text}` : [found.exact, found.headingPath]).toEqual([piece.text, piece.headingPath]);
    }
  });

  test('a search: every word, anywhere, without regard to capitals, accents, line ends and hyphens', () => {
    expect(texts('DAYS refund')).toEqual(['Buyers may ask for a refund within 14 days of the purchase.']);
    expect(texts('purchase')).toEqual(['Buyers may ask for a refund within 14 days of the purchase.']);
    expect(texts('returned')).toEqual(['Shipping is not re-turned.']);
    expect(texts('100 5 days')).toEqual(['up to 100 EUR | 5 days']);
    expect(texts('nothing like it')).toEqual([]);
    expect(texts('  ')).toHaveLength(11);
    expect(texts('ruckerstattung', 10, [at([], 'Eine R\u00FCckerstattung ist m\u00F6glich.')])).toEqual(['Eine R\u00FCckerstattung ist m\u00F6glich.']);
  });

  test('scripts without spaces, emoji and right-to-left text', () => {
    const passages = [at([], '退款在14天内支付。礼物退给赠送者。'), at([], 'Paid \u{1F4B6} within five days! Always.'), at([], 'يدفع المبلغ خلال خمسة أيام.')];
    expect(texts(undefined, 10, passages)).toEqual(['退款在14天内支付。礼物退给赠送者。', 'Paid \u{1F4B6} within five days! Always.', 'يدفع المبلغ خلال خمسة أيام.']);
    expect(texts('礼物', 10, passages)).toHaveLength(1);
    expect(texts('\u{1F4B6}', 10, passages)).toHaveLength(1);
  });

  test('at most the number asked for, and whether there are more', () => {
    expect(quotePieces(POLICY, { limit: 3 })).toEqual({
      more: true,
      items: [
        { text: 'Refunds', headingPath: ['Refunds'] },
        { text: 'Buyers may ask for a refund within 14 days of the purchase.', headingPath: ['Refunds'] },
        { text: 'The request needs the order number, see Art. 5 of the terms.', headingPath: ['Refunds'] },
      ],
    });
    expect(quotePieces(POLICY, { limit: 11 }).more).toBe(false);
    expect(quotePieces([], { limit: 3 })).toEqual({ items: [], more: false });
  });

  test('a sentence longer than a source may be is cut between two words; one word that long is no source', () => {
    const long = `${Array.from({ length: 300 }, (_, i) => `word${i}`).join(' ')} end.`;
    const cut = texts(undefined, 10, [at([], long)]);
    expect(cut.length).toBe(3);
    expect(cut.join(' ')).toBe(long);
    for (const t of cut) expect(Array.from(t).length).toBeLessThanOrEqual(SOURCE_QUOTE_MAX_CHARS);
    expect(texts(undefined, 10, [at([], 'x'.repeat(2500))])).toEqual([]);
  });

  test('TRC-6: the whole sentences, items and rows that some words stand in', () => {
    const text = 'The buyer writes to the office. The clerk checks\nthe form. Then it is signed.\n\n- An item. With two sentences.\n\n| Row | Country |\n| --- | --- |\n| 2 | France |';
    const whole = (words: string) => {
      const from = text.indexOf(words);
      const { from: start, to } = wholeSentences(text, from, from + words.length);
      return text.slice(start, to);
    };
    expect(whole('clerk checks')).toBe('The clerk checks\nthe form.');
    expect(whole('the form. Then')).toBe('The clerk checks\nthe form. Then it is signed.');
    expect(whole('buyer')).toBe('The buyer writes to the office.');
    expect(whole('France')).toContain('| 2 | France |');
    expect(whole('two sentences')).toContain('With two sentences.');
  });

  test('a file of 500 pages is searched in time', () => {
    const page = Array.from({ length: 12 }, (_, i) => `Sentence number ${i} of this page says that the system shall answer within some seconds. `).join('');
    const file = Array.from({ length: 2000 }, (_, i) => at([`Chapter ${i}`], `${page}\n\n- Item ${i} of the list.`));
    const started = performance.now();
    expect(quotePieces(file, { query: 'item 1999', limit: 50 }).items).toEqual([{ text: 'Item 1999 of the list.', headingPath: ['Chapter 1999'] }]);
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
