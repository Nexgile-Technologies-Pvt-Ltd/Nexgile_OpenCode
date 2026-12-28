/**
 * GRN-4.1: the review label of a comment and the no-duplicate rule (`skills/review.ts`) that `comment_on_document` and
 * the skill harness apply. SYNC-2.2: the same rule for the disagreements of Requirements and design in step.
 */
import { describe, expect, it } from 'bun:test';
import { FINDING_KINDS, inStepFindingOf, isFindingBody, KIND_OF_LABEL, kindOfLabel, placesOfMoved, REVIEW_LABELS, REVIEW_NOTHING_BLOCKS, reviewLabelOf, sameFinding, samePassage, saysTheSame, withoutLabel } from '../skills/review.ts';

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

describe('SYNC-2.2: the disagreements of Requirements and design in step', () => {
  it("reads the kind and the requirement or criterion by number, as the skill writes them, in bold or not, in any case", () => {
    expect(inStepFindingOf('**Contradicts criterion 1.2:** "WHEN 7 days have passed…"')).toEqual({ kind: 'Contradicts', ref: 'criterion 1.2' });
    expect(inStepFindingOf('**Not designed: requirement 3** "As a team lead, I want…"')).toEqual({ kind: 'Not designed', ref: 'requirement 3' });
    expect(inStepFindingOf('**Goes beyond requirement 1:** "As a team member…"')).toEqual({ kind: 'Goes beyond', ref: 'requirement 1' });
    expect(inStepFindingOf('contradicts Criterion 12.10 — the design says 30')).toEqual({ kind: 'Contradicts', ref: 'criterion 12.10' });
    expect(inStepFindingOf('> _Not designed_ - requirement 4')).toEqual({ kind: 'Not designed', ref: 'requirement 4' });
    expect(isFindingBody('**Contradicts criterion 1.2:** x')).toBe(true);
    expect(isFindingBody('Gap: x')).toBe(true);
  });

  it('is null without a number, with the kind later in the text, for another word, or a number too long to be one', () => {
    for (const body of ['Contradicts: the retention', 'The design contradicts criterion 1.2', 'Contradiction criterion 1.2', 'Not designed requirement', 'Goes beyond the requirements', 'Contradicts criterion 1234', 'Contradicts section 1.2', '']) {
      expect([body, inStepFindingOf(body), isFindingBody(body)]).toEqual([body, null, false]);
    }
  });

  const design = { quote: 'Export files are deleted 30 days after they were made.', bodies: ['**Contradicts criterion 1.2:** "WHEN 7 days have passed…" The design deletes them after 30 days.'] };

  it('the same kind and number on the same passage is the same disagreement, whatever the words, whoever wrote it', () => {
    expect(sameFinding({ quote: '30 days after they were made', body: '**Contradicts criterion 1.2:** the design keeps the files 30 days.' }, design)).toBe(true);
    expect(sameFinding({ quote: design.quote, body: 'Contradicts criterion 1.2: thirty days, not seven.' }, { ...design, bodies: ['Is 30 right?', ...design.bodies] })).toBe(true);
  });

  it('another criterion, another kind, another passage, or the review labels are not the same', () => {
    expect(sameFinding({ quote: design.quote, body: '**Contradicts criterion 1.3:** the design emails nobody.' }, design)).toBe(false);
    expect(sameFinding({ quote: design.quote, body: '**Goes beyond requirement 1:** weekly exports.' }, design)).toBe(false);
    expect(sameFinding({ quote: 'Weekly exports are sent every Monday.', body: '**Contradicts criterion 1.2:** again' }, design)).toBe(false);
    // a review finding on the passage is not a disagreement, nor the other way round
    expect(sameFinding({ quote: design.quote, body: 'Gap: what happens to a file being downloaded?' }, design)).toBe(false);
    expect(sameFinding({ quote: design.quote, body: '**Contradicts criterion 1.2:** x' }, { ...design, bodies: ['Gap: criterion 1.2'] })).toBe(false);
  });

  it('on the whole design, each requirement that is not designed is its own finding; the same requirement again is not written', () => {
    const whole = { quote: null, bodies: ['**Not designed: requirement 3** "As a team lead, I want to see the exports…"'] };
    expect(sameFinding({ quote: null, body: '**Not designed: requirement 3** the export history' }, whole)).toBe(true);
    expect(sameFinding({ quote: null, body: '**Not designed: requirement 4** "As an admin…"' }, whole)).toBe(false);
    expect(sameFinding({ quote: design.quote, body: '**Not designed: requirement 3** x' }, whole)).toBe(false);
  });
});

describe('RVW-1: the kind', () => {
  it('each label stands for a kind of its own', () => {
    expect(REVIEW_LABELS.map((l) => KIND_OF_LABEL[l])).toEqual(['unclear', 'missing', 'contradicts', 'twice']);
    expect(FINDING_KINDS).toEqual(['contradicts', 'missing', 'unclear', 'twice', 'differs']);
    expect(kindOfLabel('**Gap:** no one says')).toBe('missing');
    expect(kindOfLabel('Gaps: two')).toBeNull();
  });

  it('RVW-3: a label beside the kind that says the same is taken away, and only that', () => {
    for (const [body, kind, rest] of [
      ['Gap: nothing says who pays.', 'missing', 'Nothing says who pays.'],
      ['**Gap:** nothing says who pays.', 'missing', 'Nothing says who pays.'],
      ['**Conflict** — two numbers.\n\nSecond paragraph.', 'contradicts', 'Two numbers.\n\nSecond paragraph.'],
      ['> _Ambiguity:_ “soon” has no number', 'unclear', '“soon” has no number'],
      ['Duplicate: 1.3 says it.', 'twice', '1.3 says it.'],
      ['**Gap:** **Important:** nobody pays.', 'missing', '**Important:** nobody pays.'],
      ['**Gap: nobody pays.** Who does?', 'missing', '**Nobody pays.** Who does?'],
      ['Gap: *nobody* pays.', 'missing', '*nobody* pays.'],
      // another kind than the label says: the text is the writer's
      ['Gap: nothing says who pays.', 'unclear', 'Gap: nothing says who pays.'],
      ['Gap: the code does it.', 'differs', 'Gap: the code does it.'],
      ['Gaps in the list are fine.', 'missing', 'Gaps in the list are fine.'],
      ['The Gap: nobody pays.', 'missing', 'The Gap: nobody pays.'],
      // nothing but the label: a comment is never empty
      ['**Gap:**', 'missing', '**Gap:**'],
      ['Gap: ', 'missing', 'Gap: '],
    ] as const) expect(withoutLabel(body, kind), body).toBe(rest);
  });

  it('is compared, whether a comment has it as a field, a label, or its thread was sorted by a person', () => {
    const quote = 'WHEN an order is a priority order';
    const thread = { quote, bodies: ['Ambiguity: which ones?'], kind: 'missing' as const };
    // the thread is of the kind a person gave it and of the one its text says
    for (const kind of ['missing', 'unclear'] as const) expect(sameFinding({ quote, body: 'Say which.', kind }, thread)).toBe(true);
    expect(sameFinding({ quote, body: 'Gap: say which.' }, thread)).toBe(true);
    for (const kind of ['contradicts', 'twice', 'differs'] as const) expect(sameFinding({ quote, body: 'Say which.', kind }, thread)).toBe(false);
    // the field wins over the label of the same comment; no kind at all is never the same
    expect(sameFinding({ quote, body: 'Gap: say which.', kind: 'differs' }, thread)).toBe(false);
    expect(sameFinding({ quote, body: 'Say which.' }, thread)).toBe(false);
    expect(sameFinding({ quote, body: 'Say which.', kind: null }, { ...thread, kind: null, bodies: ['Hm.'] })).toBe(false);
  });

  it('two disagreements that name a criterion are the same by its number; on the whole document one that names none is another finding', () => {
    const about = (ref: string) => ({ quote: null, bodies: [`**Not designed: criterion ${ref}:** nothing.`], kind: 'missing' as const });
    const body = '**Not designed: criterion 1.2:** the address.';
    expect(saysTheSame({ quote: null, body, kind: 'missing' }, about('1.2'))).toBe(true);
    expect(saysTheSame({ quote: null, body, kind: 'missing' }, about('1.3'))).toBe(false);
    expect(saysTheSame({ quote: null, body: 'Nothing about gift cards.', kind: 'missing' }, about('1.2'))).toBe(false);
    expect(saysTheSame({ quote: null, body, kind: 'missing' }, { quote: null, bodies: ['Nothing about gift cards.'], kind: 'missing' })).toBe(false);
    // on a passage the kind is enough
    expect(saysTheSame({ quote: 'the address', body: 'Which one?', kind: 'missing' }, { ...about('1.2'), quote: 'the address' })).toBe(true);
  });
});

describe('RVW-1: placesOfMoved', () => {
  const pay = 'WHEN the basket is empty THE SYSTEM SHALL switch the Pay button off';
  const blocks = ['Requirement 1: Pay', 'WHEN a guest presses Pay THE SYSTEM SHALL ask for an address', 'WHEN the basket is completely empty THE SYSTEM SHALL switch the Pay button off', 'Notes'];

  it('is the block with the most of the words, when it has three quarters of them', () => {
    expect(placesOfMoved(pay, blocks)).toEqual([2]);
    expect(placesOfMoved('the basket is quite empty', blocks)).toEqual([2]);
    expect(placesOfMoved('WHEN a voucher has run out THE SHOP SHALL say so', blocks)).toEqual([]);
    expect(placesOfMoved(pay, [])).toEqual([]);
  });

  it('is nothing for a few words, for words that two blocks have equally, and for an empty quote', () => {
    for (const quote of ['Pay', 'the Pay button', '', '   ', '...']) expect(placesOfMoved(quote, blocks)).toEqual([]);
    expect(placesOfMoved('THE SYSTEM SHALL do', ['WHEN a THE SYSTEM SHALL do x', 'WHEN b THE SYSTEM SHALL do y'])).toEqual([]);
  });

  it('is every part of a quote over several blocks', () => {
    const quote = `${blocks[1]}\n${pay}\nWHEN the card is refused THE SYSTEM SHALL say why`;
    expect(placesOfMoved(quote, blocks)).toEqual([1, 2]);
  });
});
