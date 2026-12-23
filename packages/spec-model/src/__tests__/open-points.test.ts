import { describe, expect, test } from 'bun:test';
import { samePassages, sentenceKey, sentencesTouched, type Passage } from '../open-points.ts';

const policy = [
  { headingPath: ['Refunds'], text: 'Refunds are paid within 5 working days. The buyer gets an email.\n\n- Gifts are paid back to the giver.\n- Vouchers are not paid back.' },
  { headingPath: ['Returns'], text: '| Country | Days |\n| --- | --- |\n| Austria | 14 |\n| Italy | 30 |' },
];

describe('the sentences a quote touches', () => {
  test('a part of a sentence, the sentence, and more than it are one passage', () => {
    const whole = sentencesTouched('Refunds are paid within 5 working days.', policy);
    expect(whole).toEqual([sentenceKey('Refunds are paid within 5 working days')]);
    expect(sentencesTouched('within 5 working days', policy)).toEqual(whole);
    expect(sentencesTouched('paid within 5 working days. The buyer gets', policy)).toEqual([...whole, sentenceKey('The buyer gets an email')]);
  });

  test('list items and table rows are sentences of their own', () => {
    expect(sentencesTouched('Vouchers are not paid back', policy)).toEqual([sentenceKey('Vouchers are not paid back')]);
    expect(sentencesTouched('Austria | 14', policy.slice(1))).toEqual([sentenceKey('| Austria | 14 |')]);
  });

  test('another number is another sentence, also written another way', () => {
    expect(sentenceKey('within 5 days')).not.toBe(sentenceKey('within 4 days'));
    expect(sentenceKey('5-10 days')).not.toBe(sentenceKey('510 days'));
    expect(sentenceKey('1.5 days')).not.toBe(sentenceKey('15 days'));
    expect(sentenceKey('> 5 days')).not.toBe(sentenceKey('5 days'));
    expect(sentenceKey('**Within** 5\ndays.')).toBe(sentenceKey('within 5 days'));
  });

  test('words without a text around them are their own passage', () => {
    expect(sentencesTouched('Decided by the head of support on 3 March 2026. It counts from April.')).toEqual([sentenceKey('Decided by the head of support on 3 March 2026'), sentenceKey('It counts from April')]);
    expect(sentencesTouched('…')).toEqual([]);
  });
});

describe('the same pair of passages', () => {
  const side = (source: string, ...sentences: string[]): Passage => ({ source, sentences });
  test('in either order, by a sentence in common', () => {
    expect(samePassages([side('a', 'x', 'y'), side('b', 'z')], [side('b', 'z', 'w'), side('a', 'y')])).toBe(true);
  });
  test('not when one passage is another one, or of another file', () => {
    expect(samePassages([side('a', 'x'), side('b', 'z')], [side('a', 'x'), side('b', 'q')])).toBe(false);
    expect(samePassages([side('a', 'x'), side('b', 'z')], [side('a', 'x'), side('c', 'z')])).toBe(false);
  });
  test('two passages of one file need two sides of their own', () => {
    expect(samePassages([side('a', 'x'), side('a', 'z')], [side('a', 'x', 'z'), side('b', 'q')])).toBe(false);
    expect(samePassages([side('a', 'x'), side('a', 'z')], [side('a', 'z'), side('a', 'x')])).toBe(true);
  });
  test('a third side does not make another contradiction of the same two', () => {
    expect(samePassages([side('a', 'x'), side('b', 'z')], [side('a', 'x'), side('b', 'z'), side('c', 'q')])).toBe(true);
    expect(samePassages([], [side('a', 'x')])).toBe(false);
  });
});
