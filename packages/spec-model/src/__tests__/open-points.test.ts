import { describe, expect, test } from 'bun:test';
import { questionsInFewerWords, samePassages, sentenceKey, sentencesTouched, type Passage } from '../open-points.ts';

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

describe('a question of a chat that the agent proposed in fewer words', () => {
  const found = (questions: string[], titles: string[]) => [...questionsInFewerWords(questions, titles.map((title) => ({ title })))].map(([q, p]) => [questions.indexOf(q), titles.indexOf(p.title)]);
  const get = 'In the get macro: what permissions should a newly created file get when the panel leaves them empty?';
  const put = 'In the put macro: what permissions should a newly created file get when the panel leaves them empty?';

  test('it is known by its words, whatever their endings and order', () => {
    expect(found(['It inserts a tab only when a block ends in two blanks. Is that intended?'], ['Should a tab be inserted only when a block ends in two blanks?'])).toEqual([[0, 0]]);
    expect(found(['Wo ist das Limit für die Nacht festgelegt? Im Code steht nichts.'], ['Wo ist das Limit für die Nacht festgelegt?'])).toEqual([[0, 0]]);
    expect(found(['夜間処理の上限件数はどこで定義されていますか。コードには見つかりません。'], ['夜間処理の上限件数はどこで定義されていますか'])).toEqual([[0, 0]]);
  });

  test('of two that are much alike each has its own, the likest first', () => {
    expect(found([get, put], ['What permissions should a newly created file get in the put macro?', 'What permissions should a newly created file get in the get macro?'])).toEqual([[1, 0], [0, 1]]);
    expect(found([get], ['What permissions should a new file get in the get macro?', 'What permissions should a newly created file get?'])).toHaveLength(1);
  });

  test('another question is not taken for it, and neither is one of two words', () => {
    expect(found([get], ['Who reads the nightly report of the macro?', 'What now?', ''])).toEqual([]);
  });
});
