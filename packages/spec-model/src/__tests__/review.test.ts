/**
 * GRN-4.1: the review label of a comment and the no-duplicate rule (`skills/review.ts`) that `comment_on_document` and
 * the skill harness apply.
 */
import { describe, expect, it } from 'bun:test';
import { REVIEW_NOTHING_BLOCKS, reviewLabelOf, sameFinding, samePassage } from '../skills/review.ts';

describe('reviewLabelOf', () => {
  it('reads the four labels at the start, with a colon or a dash, in bold or not, in any case', () => {
    expect(reviewLabelOf('Conflict: the accounts spec asks for sign-in.')).toBe('Conflict');
    expect(reviewLabelOf('**Gap:** nothing says what happens when the card is declined.')).toBe('Gap');
    expect(reviewLabelOf('**Duplicate**: criterion 3.2 says the same.')).toBe('Duplicate');
    expect(reviewLabelOf('  ambiguity \u2014 "priority order" is not defined')).toBe('Ambiguity');
    expect(reviewLabelOf('> Gap - the empty case')).toBe('Gap');
    expect(reviewLabelOf('_Conflict:_ two answers')).toBe('Conflict');
  });

  it('is null for any other start: another word, a label later in the text, a label without its colon, a word that starts like one', () => {
    for (const body of ['Question: who may invite?', 'This is a Gap: nothing says', 'Gap in the criteria', 'Gaps: two', 'Conflicting: no', 'Duplicated: yes', 'Gap-free', '', '   ']) {
      expect([body, reviewLabelOf(body)]).toEqual([body, null]);
    }
  });
});

describe('samePassage', () => {
  it('is equal text with spaces folded, or a quote of at least 12 characters in the other', () => {
    expect(samePassage('WHEN the basket is empty', 'WHEN  the basket\nis empty')).toBe(true);
    expect(samePassage('a priority order', 'WHEN an order is a priority order THEN the shop SHALL send it the same day.')).toBe(true);
    expect(samePassage('WHEN an order is a priority order THEN the shop SHALL send it the same day.', 'a priority order')).toBe(true);
    // too short to be the same passage, or another passage
    expect(samePassage('order', 'WHEN an order is a priority order')).toBe(false);
    expect(samePassage('WHEN the basket is empty', 'WHEN the basket holds no items')).toBe(false);
  });

  it("with the block the first passage is in: another phrase of that block is the same passage, one outside it or under 12 characters is not", () => {
    const block = 'WHEN an order is a priority order THEN the shop SHALL send it the same day.';
    expect(samePassage('send it the same day', 'WHEN an order is a priority order', block)).toBe(true);
    expect(samePassage('priority', 'WHEN an order is a priority order', block)).toBe(true);
    expect(samePassage('send it the same day', 'WHEN the basket is empty', block)).toBe(false);
    expect(samePassage('send it the same day', 'priority', block)).toBe(false);
    expect(samePassage('send it the same day', 'WHEN an order is a priority order', null)).toBe(false);
    expect(sameFinding({ quote: 'send it the same day', block, body: 'Ambiguity: which orders?' }, { quote: 'a priority order', bodies: ['Ambiguity: undefined.'] })).toBe(true);
  });

  it('the whole document (null) is the same only as the whole document; empty text is no passage', () => {
    expect(samePassage(null, null)).toBe(true);
    expect(samePassage(null, 'WHEN the basket is empty')).toBe(false);
    expect(samePassage('WHEN the basket is empty', null)).toBe(false);
    expect(samePassage('   ', '   ')).toBe(false);
  });
});

describe('sameFinding', () => {
  const thread = { quote: 'WHEN an order is a priority order THEN the shop SHALL send it the same day.', bodies: ['Ambiguity: "priority order" is not defined.', 'Agreed, we need a definition.'] };

  it('the same label on the same passage is the same finding, whatever the words', () => {
    expect(sameFinding({ quote: 'a priority order', body: '**Ambiguity:** what makes an order a priority order?' }, thread)).toBe(true);
  });

  it('another label, another passage, or a thread on the whole document for a quoted comment is not', () => {
    expect(sameFinding({ quote: 'a priority order', body: 'Gap: what happens on a Sunday?' }, thread)).toBe(false);
    expect(sameFinding({ quote: 'WHEN the basket is empty', body: 'Ambiguity: empty of what?' }, thread)).toBe(false);
    expect(sameFinding({ quote: 'a priority order', body: 'Ambiguity: again' }, { quote: null, bodies: ['Ambiguity: again'] })).toBe(false);
  });

  it('a label in a reply of the thread counts; a comment without a label is never held back, not even the same text', () => {
    expect(sameFinding({ quote: 'a priority order', body: 'Gap: no cut-off time.' }, { ...thread, bodies: ['Who decides?', '**Gap:** there is no cut-off time.'] })).toBe(true);
    expect(sameFinding({ quote: 'a priority order', body: 'Agreed, we need a definition.' }, thread)).toBe(false);
    expect(sameFinding({ quote: thread.quote, body: thread.bodies[1]! }, thread)).toBe(false);
    // a deleted comment's empty body says nothing
    expect(sameFinding({ quote: 'a priority order', body: 'Gap: no cut-off time.' }, { ...thread, bodies: [''] })).toBe(false);
  });

  it('on the whole document, the same label on another whole-document thread is the same', () => {
    expect(sameFinding({ quote: null, body: 'Gap: no requirement covers refunds.' }, { quote: null, bodies: ['Gap: refunds are missing.'] })).toBe(true);
  });

  it('the words of a review with nothing to report', () => {
    expect(REVIEW_NOTHING_BLOCKS).toBe('Nothing that blocks building');
  });
});
