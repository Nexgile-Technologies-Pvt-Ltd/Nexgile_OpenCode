/** ACR-6: what of an agent's words comes through, sentence by sentence, in whatever pieces they come. */
import { describe, expect, test } from 'bun:test';
import { GivenNumbers } from '../given-numbers.ts';
import { type BlockIs, notGivenInBlock, OnlyGiven, onlyGiven } from '../only-given.ts';

const given = new GivenNumbers().rows([['West', '1234567.89', '23'], ['Nord', '842.5', '7']]).text('How was it in November 2026?').today(Date.UTC(2027, 0, 1));
/** Whole, and then in pieces of several sizes: what comes out is the same, and no piece had to be taken back. */
function through(text: string, block?: (language: string, body: string) => BlockIs) {
  const options = { given: () => given, ...(block && { block }) };
  const whole = onlyGiven(text, options);
  for (const size of [1, 2, 3, 7, 40]) {
    const filter = new OnlyGiven(options);
    let out = '';
    for (let at = 0; at < text.length; at += size) { out += filter.push(text.slice(at, at + size)); expect(whole.text.startsWith(out)).toBe(true); }
    expect([size, out + filter.end(), filter.left]).toEqual([size, whole.text, whole.left]);
  }
  return whole;
}

describe('a sentence', () => {
  test.each([
    ['with a number that nobody gave goes, and those around it stay', 'West had 1,234,567.89 EUR. That is 24 percent more. Nord had 842.5.', 'West had 1,234,567.89 EUR. Nord had 842.5.', ['24']],
    ['at the end, without a dot', 'West had 23 customers. Nord has 99', 'West had 23 customers. ', ['99']],
    ['alone', 'There are 99.', '', ['99']],
    ['does not end behind a short word, a day or a number with a point', 'It was ca. 1.2 Mio. EUR am 30. November 2026, d. h. viel. Ok.', 'It was ca. 1.2 Mio. EUR am 30. November 2026, d. h. viel. Ok.', []],
    ['so what stands behind such a word goes with it', 'It was ca. 99 Mio. EUR am 30. November 2026. Ok.', 'Ok.', ['99 Mio.']],
    ['ends behind a number that no month follows', 'Nord has 99. West is fine. So was 30. November too.', 'West is fine. So was 30. November too.', ['99']],
    ['in Chinese', '有23个客户。有99个客户。好。', '有23个客户。好。', ['99']],
    ['over two lines: the line without it stays', 'In the West there are\n99 customers now.\nAnd 23 before.', 'In the West there are\nAnd 23 before.', ['99']],
  ])('%s', (_, text, out, numbers) => { expect(through(text)).toEqual({ text: out, left: { count: numbers.length, numbers } }); });

  test('nothing is changed in what stays, down to the last blank', () => {
    const text = '# West\n\n  *One* thing:\t\n\n> **West** had  23 customers.   It is `1,234,567.89`.\n> - a\n>   1. b\n\n---\n\n* x\n+ y\n- [ ] z\n\n    code 7\n\nLast line';
    expect(through(text)).toEqual({ text, left: { count: 0, numbers: [] } });
  });
});

describe('marks of Markdown stay whole', () => {
  test.each([
    ['begun in a sentence that goes', 'Look. **There are 99. It is West.** Ok.', 'Look. It is West. Ok.'],
    ['ended in a sentence that goes', 'Look. **It is West. There are 99 of them.** Ok.', 'Look. **It is West. **Ok.'],
    ['both in the same one', 'Look. There are **99** of them. Ok.', 'Look. Ok.'],
  ])('bold, %s', (_, text, out) => { expect(through(text).text).toBe(out); });
  test('a heading, a line of a list and a quotation go with their mark', () => {
    expect(through('## 99 customers\n\n- West: 23\n- Nord: 99\n  - of these 7\n- [x] 99 done\n> 99 said\n> 23 said\n')).toEqual({ text: '\n- West: 23\n  - of these 7\n> 23 said\n', left: { count: 4, numbers: ['99'] } });
  });
  test('the numbers in front of a list count on over a line that goes, and a made-up one is none', () => {
    expect(through('1. West 23\n2. Nord 99\n3. Nord 7\n\n42. customers\n1. a\n').text).toBe('1. West 23\n3. Nord 7\n\n1. a\n');
  });
});

describe('a table', () => {
  test('loses the line, and keeps the others', () => {
    expect(through('| Region | 2026 |\n| --- | ---: |\n| West | 1,234,567.89 |\n| East | 77 |\n| Nord | 842.5 |\n\nDone.\n').text).toBe('| Region | 2026 |\n| --- | ---: |\n| West | 1,234,567.89 |\n| Nord | 842.5 |\n\nDone.\n');
  });
  test('without its head it is none, and the next one is another one', () => {
    expect(through('| Region | 99 |\n| --- | --- |\n| West | 23 |\n\n| A |\n| --- |\n| 7 |\n').text).toBe('\n| A |\n| --- |\n| 7 |\n');
  });
});

describe('a block between fences', () => {
  test('of a chart is read as it is drawn', () => {
    expect(through('a\n\n```chart\n{"type":"bar","width":400,"data":[{"x":"West","y":23}]}\n```\nb').left.count).toBe(0);
    expect(through('a\n\n```chart\n{"type":"bar","width":400,"data":[{"x":"West","y":24}]}\n```\nb')).toEqual({ text: 'a\n\nb', left: { count: 1, numbers: ['24'] } });
    for (const lie of ['{"title":"99 customers"}', '{"data":[[1,"West"],[99,"x"]]}', '{"99 customers":true}', 'graph TD; A[99 customers]', '<svg><text>99</text></svg>', '{"a":1e2}', '{"a":"4\\u200b2"}', '{"a": 23, ']) expect([lie, notGivenInBlock(given, lie).length > 0]).toEqual([lie, lie !== '{"a": 23, ']);
  });
  test('that the app made itself is shown as it is, and one that only says so is not', () => {
    const block = (language: string, body: string): BlockIs => (language === 'data-answer' ? (body === 'ours' ? 'shown' : 'left-out') : 'checked');
    expect(through('```data-answer\nours\n```\n', block).text).toBe('```data-answer\nours\n```\n');
    expect(through('```data-answer\n{"value":"99"}\n```\n', block)).toEqual({ text: '', left: { count: 1, numbers: [] } });
  });
  test('without an end is looked at when the agent is done, also inside a quotation and with other signs', () => {
    expect(through('```\n23').text).toBe('```\n23\n');
    expect(through('```\n99').text).toBe('');
    expect(through('> ~~~~ text\n> 99\n> ~~~\n> ~~~~\nok').text).toBe('ok');
  });
});

test('40 lies among 40 true sentences: none comes through, and each true one does', () => {
  const lies = Array.from({ length: 40 }, (_, at) => [`Nord has ${at + 31} customers.`, `It grew by ${at + 31} %.`, `Customers: **${at + 31}**.`, `That makes ${(at + 31) * 1_001} EUR.`][at % 4]!);
  const text = lies.map((lie, at) => `${lie} West has 23 customers (${'abcdefghij'[at % 10]}).`).join('\n\n');
  const { text: out, left } = through(text);
  expect([left.count, out.match(/West has 23 customers/g)?.length, /\d/.test(out.replaceAll('23', ''))]).toEqual([40, 40, false]);
});
