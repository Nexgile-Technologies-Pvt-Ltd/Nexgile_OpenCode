/**
 * FDB-3: the words of the message to the people who wrote about a theme that is live, and what must not stand in them.
 */
import { describe, expect, test } from 'bun:test';
import { hasWebAddress, LIVE_MESSAGE_LIMITS, liveDay, liveDraft, plainLiveDraft, publicVersion } from '../feedback-live.ts';

const at = (iso: string) => Date.parse(iso);
const NOW = at('2027-01-12T10:00:00Z');
const about = (more: Partial<Parameters<typeof liveDraft>[0]> = {}) => ({ title: 'The basket is empty after a reload', kind: 'bug' as const, since: at('2027-01-12T08:00:00Z'), version: '4.12', now: NOW, ...more });

describe('the message', () => {
  test('something was broken: what they told us, that it is fixed, since when and in which version', () => {
    expect(liveDraft(about())).toEqual({
      subject: 'Fixed: “The basket is empty after a reload”',
      words: 'You told us about this: The basket is empty after a reload.\n\nIt has been fixed since 12 January, with version 4.12. Thank you for telling us.',
    });
  });

  test('something was missing: it is there', () => {
    expect(liveDraft(about({ kind: 'wish', title: 'Pay with a voucher.', version: null }))).toEqual({
      subject: 'It is there: “Pay with a voucher”',
      words: 'You asked us for this: Pay with a voucher.\n\nIt has been there since 12 January. Thank you for telling us.',
    });
  });

  test('not known which of the two: words that are right for both', () => {
    expect(liveDraft(about({ kind: null, title: 'Prices change on the last page' }))).toEqual({
      subject: 'Solved: “Prices change on the last page”',
      words: 'You wrote to us about this: Prices change on the last page.\n\nIt has been solved since 12 January, with version 4.12. Thank you for telling us.',
    });
  });

  test('says who writes, unless the name is an address or nothing', () => {
    const end = (from: string | null | undefined) => [liveDraft(about({ from })), plainLiveDraft(about({ from }))].map(({ words }) => words.split('Thank you for telling us.')[1]);
    expect(end('Rain & Lamps')).toEqual(['\n\nRain & Lamps', '\n\nRain & Lamps']);
    expect(end(' Rain\u202e &\r\nLamps. ')).toEqual(['\n\nRain & Lamps', '\n\nRain & Lamps']);
    for (const from of [undefined, null, '', ' ', 'https://rain.example', 'shop.de', 'ada@shop.test', 'Call 030 1234 5678']) expect(end(from), String(from)).toEqual(['', '']);
    const long = liveDraft(about({ from: '😀'.repeat(200) })).words;
    expect([...long.split('\n\n').at(-1)!]).toHaveLength(80);
    expect(long.isWellFormed()).toBe(true);
  });

  test('that goes out by itself names neither the theme nor the release', () => {
    const all = (['bug', 'wish', null] as const).map((kind) => {
      const draft = plainLiveDraft({ kind, since: at('2026-12-30T08:00:00Z'), version: 'Falcon, with thanks to Olivia (4.12)', now: NOW });
      expect(`${draft.subject} ${draft.words}`).not.toMatch(/Falcon|Olivia|4\.12|basket/);
      expect(draft.words).toContain('since 30 December 2026. Thank you');
      return draft.subject;
    });
    expect(all).toEqual(['What you told us about is fixed', 'What you asked us for is there', 'What you wrote to us about is done']);
    expect(plainLiveDraft({ kind: 'bug', since: NOW, version: 'Release 4.12', now: NOW }).words).toContain('since 12 January, with version 4.12.');
  });

  test.each([
    ['an address of a page', 'The basket on https://shop.test/basket is empty'],
    ['a mailbox', 'Mail from ada@shop.test is lost'],
    ['a telephone number', 'Call +49 30 901820 does nothing'],
    ['nothing that is seen', ' \u200b\u202e '],
  ])('a title with %s is not repeated', (_what, title) => {
    expect(liveDraft(about({ title }))).toEqual(plainLiveDraft(about()));
  });

  test('a very long title is cut, in the subject and in the words, never through a character', () => {
    const draft = liveDraft(about({ title: '😀 basket '.repeat(60) }));
    expect([...draft.subject].length).toBeLessThanOrEqual(LIVE_MESSAGE_LIMITS.subjectChars);
    expect(draft.subject).toEndWith('…”');
    expect([...draft.words].length).toBeLessThan(400);
    expect(`${draft.subject}${draft.words}`.isWellFormed()).toBe(true);
  });

  test('line breaks and characters that nobody sees are taken out of a title', () => {
    expect(liveDraft(about({ title: 'The basket\n\tis \u202eempty\u200b' })).subject).toBe('Fixed: “The basket is empty”');
    // a title that ends its sentence itself gets no second mark
    for (const [title, sentence] of [['Where is my basket?', 'Where is my basket?'], ['The basket is empty.', 'The basket is empty.'], ['The basket is empty', 'The basket is empty.']] as const) expect(liveDraft(about({ title })).words).toStartWith(`You told us about this: ${sentence}\n\n`);
  });
});

describe('the day', () => {
  test('in UTC, with the year only when it is another one', () => {
    expect(liveDay(at('2027-01-12T23:59:59Z'), NOW)).toBe('12 January');
    expect(liveDay(at('2026-12-31T23:59:59Z'), NOW)).toBe('31 December 2026');
    expect(liveDay(at('2027-01-01T00:00:00Z'), NOW)).toBe('1 January');
  });
});

describe('a web address', () => {
  test.each([
    'Look at https://shop.test/basket',
    'see www.shop.test',
    'shop.com has it',
    'Go to shop.de.',
    'on eu.shop.co.uk now',
    'shop.example/basket',
    'write to help@shop.test',
    'http://10.0.0.1/',
    'ftp://files',
    'SHOP.COM',
  ])('is found: %s', (text) => expect(hasWebAddress(text)).toBe(true));

  test.each([
    'It has been fixed since 12 January, with version 4.12.',
    'It is fixed.It works again.',
    'Upload of report.pdf and basket.js works, e.g. on a phone.',
    'Press Ctrl+S, then 50% of the price is shown (v4.12.1-rc.2).',
    'Prices and/or taxes: €3.50',
    'Danke, z.B. für den Hinweis.',
  ])('is not found: %s', (text) => expect(hasWebAddress(text)).toBe(false));
});

test('the number of a version, only when the name of the release is nothing else', () => {
  expect(['4.12', 'v4.12', 'Version 4.12.1', 'release 2027.1', ' 4.12 '].map(publicVersion)).toEqual(['4.12', '4.12', '4.12.1', '2027.1', '4.12']);
  expect(['Falcon (4.12)', '4', 'January', '4.12 for Big Customer', '', null, undefined].map(publicVersion)).toEqual([null, null, null, null, null, null, null]);
});
