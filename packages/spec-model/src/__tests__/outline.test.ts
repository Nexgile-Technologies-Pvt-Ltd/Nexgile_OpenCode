import { describe, expect, test } from 'bun:test';
import { chaptersOf, chaptersRead, firstLineOf, mergeRanges, numberedHeadingsOf, OUTLINE_PIECES_MAX, outlineOf, upperOutline, type OutlinePart } from '../outline.ts';

const part = (path: string, chars = 1_000, page: number | null = null): OutlinePart => ({ headingPath: path === '' ? [] : path.split('>'), chars, page });
const short = (e: { from: number; to: number; depth: number; title: string; chars: number }) => [e.depth, e.title, e.from, e.to, e.chars];

describe('the outline of a text', () => {
  test('each heading with what is under it, deeper ones too', () => {
    const entries = outlineOf([part('Manual', 10, 1), part('Manual>One', 100, 2), part('Manual>One>A', 20, 2), part('Manual>One>B', 30, 3), part('Manual>Two', 40, 4), part('Manual>Two', 5, 5)]);
    expect(entries.map(short)).toEqual([
      [1, 'Manual', 0, 6, 205],
      [2, 'One', 1, 4, 150],
      [3, 'A', 2, 3, 20],
      [3, 'B', 3, 4, 30],
      [2, 'Two', 4, 6, 45],
    ]);
    expect(entries.map((e) => e.page)).toEqual([1, 2, 2, 3, 4]);
    expect(chaptersOf(entries).map((e) => e.title)).toEqual(['One', 'Two']);
  });

  test('several headings begin at one part; the same heading comes again', () => {
    const entries = outlineOf([part('A>B>C'), part('A>B'), part('A>D'), part('A>B')]);
    expect(entries.map((e) => [e.title, e.from, e.to])).toEqual([['A', 0, 4], ['B', 0, 2], ['C', 0, 1], ['D', 2, 3], ['B', 3, 4]]);
  });

  test('one heading above a long text: the text in pieces, which are the chapters', () => {
    const entries = outlineOf(Array.from({ length: 21 }, (_, i) => part('Terms', 1_000, i + 1)));
    expect(entries[0]).toMatchObject({ title: 'Terms', kind: 'heading', from: 0, to: 21, chars: 21_000 });
    const pieces = entries.slice(1);
    expect(pieces.map((e) => [e.kind, e.depth, e.from, e.to])).toEqual([['piece', 2, 0, 5], ['piece', 2, 5, 10], ['piece', 2, 10, 15], ['piece', 2, 15, 21]]);
    expect(pieces.map((e) => e.page)).toEqual([1, 6, 11, 16]);
    expect(chaptersOf(entries)).toEqual(pieces);
  });

  test('no heading at all: pieces of about 5,000 characters; a short text is one', () => {
    const entries = outlineOf(Array.from({ length: 40 }, () => part('', 1_300)));
    expect(entries.every((e) => e.kind === 'piece' && e.depth === 1)).toBe(true);
    expect(entries.map((e) => e.to)).toEqual([...entries.slice(1).map((e) => e.from), 40]);
    expect(entries.slice(0, -1).every((e) => e.chars === 3_900)).toBe(true);
    expect(chaptersOf(entries)).toEqual(entries);
    expect(outlineOf([part('', 300)]).map(short)).toEqual([[1, '', 0, 1, 300]]);
    expect(outlineOf([])).toEqual([]);
    expect(chaptersOf([])).toEqual([]);
  });

  test('a very long text without headings has longer pieces, not more of them', () => {
    const entries = outlineOf(Array.from({ length: 4_000 }, () => part('', 1_300)));
    expect(entries.length).toBeLessThanOrEqual(OUTLINE_PIECES_MAX * 1.25);
    expect(entries.length).toBeGreaterThan(OUTLINE_PIECES_MAX / 2);
    expect(entries.at(-1)!.to).toBe(4_000);
  });

  test('what stands before the first heading is a piece and no chapter; a long section is divided, its own headings stay', () => {
    const entries = outlineOf([part('', 50), ...Array.from({ length: 12 }, () => part('One', 1_000)), part('One>Sub', 100), part('Two', 100)]);
    expect(entries.map(short)).toEqual([
      [1, '', 0, 1, 50],
      [1, 'One', 1, 14, 12_100],
      [2, '', 1, 6, 5_000],
      [2, '', 6, 11, 5_000],
      [2, '', 11, 13, 2_000],
      [2, 'Sub', 13, 14, 100],
      [1, 'Two', 14, 15, 100],
    ]);
    expect(chaptersOf(entries).map((e) => e.title)).toEqual(['One', 'Two']);
  });

  test('2,000 headings: the upper levels first; one level alone is not cut', () => {
    const deep = outlineOf(Array.from({ length: 2_000 }, (_, i) => part(`Chapter ${Math.floor(i / 100)}>Section ${i}`)));
    expect(deep).toHaveLength(2_020);
    const upper = upperOutline(deep, 300);
    expect([upper.entries.length, upper.leftOut]).toEqual([20, 2_000]);
    const flat = outlineOf(Array.from({ length: 2_000 }, (_, i) => part(`Section ${i}`)));
    expect(upperOutline(flat, 300)).toEqual({ entries: flat, leftOut: 0 });
    expect(upperOutline(deep, 5_000).leftOut).toBe(0);
    expect(upperOutline([], 300)).toEqual({ entries: [], leftOut: 0 });
  });
});

test('the first line with words names a piece', () => {
  expect(firstLineOf('\n---\n> ## The  pump\nis off')).toBe('The pump');
  expect(firstLineOf('| Row | Country |\n| --- | --- |\n| 312 | Norway |')).toBe('Row · Country');
  expect(firstLineOf('- [ ] a task')).toBe('[ ] a task');
  expect(firstLineOf('返品'.repeat(60))).toHaveLength(80);
  expect(firstLineOf('***\n---')).toBe('');
});

test('lines that look like numbered headings, each once; no sentence, no row and no line of a table of contents', () => {
  const headings = ['Section 72: Lockout after failed sign-ins', 'CHAPTER 3 PAYMENTS', 'Annex B – Prices', 'Part IV', 'Clause 14.2(b) Fees', 'Art. 7 Rights', 'Artikel 5 Fristen', 'Capítulo 2. Pagos', '§ 12 Kündigung', '4.2 Rates', '1.2.3. Deep', '3. Rates', '第3章 規則'];
  expect(numberedHeadingsOf(headings.join('\n'))).toEqual(headings);
  expect(numberedHeadingsOf('**5.1  Returns**\n> ## 5.2 Fees\n5.1 Returns')).toEqual(['5.1 Returns', '5.2 Fees']);
  const others = [
    'Page 5 of 80',
    'Section 5 applies to all accounts that',
    'Section 9: what happens when it is late,',
    'part 3 of the plan',
    '3. Open the valve.',
    '4.2 rates are low',
    '12 Apples 3.50',
    'Chapter 3 Payments ........ 17',
    'Chapter 3 Payments      17',
    '| 4.2 Rates | 17 |',
    `Section 5: ${'long '.repeat(30)}`,
    '',
  ];
  expect(numberedHeadingsOf(others.join('\n'))).toEqual([]);
});

test('what was read of each chapter: all, a part, nothing', () => {
  const chapters = chaptersOf(outlineOf(Array.from({ length: 9 }, (_, i) => part(`Chapter ${Math.floor(i / 3)}`))));
  const read = chaptersRead(chapters, [{ from: 1, to: 3 }, { from: 0, to: 2 }, { from: 5, to: 6 }]);
  expect([read.read, read.partly, read.unread].map((c) => c.map((e) => e.title))).toEqual([['Chapter 0'], ['Chapter 1'], ['Chapter 2']]);
  expect(chaptersRead(chapters, []).unread).toHaveLength(3);
  expect(mergeRanges([{ from: 5, to: 6 }, { from: 0, to: 2 }, { from: 2, to: 4 }, { from: 9, to: 9 }])).toEqual([{ from: 0, to: 4 }, { from: 5, to: 6 }]);
});
