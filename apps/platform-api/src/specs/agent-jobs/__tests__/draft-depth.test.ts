/** DPH-4: the questions and the cases of a drafted page, before anything is written: their places, their answers, and what is left out. */
import { describe, expect, test } from 'bun:test'
import { ANSWER_LIMITS, FLAG_LIMITS } from '@nexgile/platform-client'
import type { SpecAgentOpenQuestion } from '@nexgile/spec-model'
import { casesByWords, questionsOfDraft } from '../draft-depth.ts'

const page = (markdown: string, kind = 'requirements') => ({ markdown, kind, language: 'en' as const })
const PLAIN = page('# Requirements Document: Cart\n\n## Requirements\n\n### Requirement 1: Fill the cart\n\n#### Acceptance Criteria\n\n1. WHEN a buyer adds an item THEN THE system SHALL show it\n2. WHEN the cart is empty THEN THE system SHALL say so\n\n### Requirement 2: Pay\n\n**User Story:** As a buyer, I want to pay.\n')
const WITH_IDS = page('# Requirements Document: Cart\n\n## Requirements\n\n### REQ-CART-001: Fill the cart\n\n#### Acceptance Criteria\n\n1. **AC-CART-001.1:** WHEN a buyer adds an item THEN THE system SHALL show it\n')
const question = (over: Partial<SpecAgentOpenQuestion> = {}): SpecAgentOpenQuestion => ({ requirement: '1', case: 'limits', question: 'How many items may a cart hold?', why: 'The brief says "a normal cart".', answers: [{ title: '50', criterion: 'WHEN a cart holds 50 items THEN THE system SHALL take no more' }, { title: 'No limit', criterion: 'THE system SHALL take any number of items' }], recommended: 0, ...over })
const texts = (asked: ReturnType<typeof questionsOfDraft>['asked']) => asked.map((a) => a.flag.answers.map((x) => x.text))

describe('the questions of a draft', () => {
  test('stand at the last criterion of their requirement, or at its heading, in the order of the page', () => {
    const { asked, left } = questionsOfDraft(PLAIN, [question({ requirement: '2', answers: [], recommended: null }), question({ requirement: '1.1' }), question({ requirement: 'Fill the cart' })])
    expect(left).toBe(0)
    expect(asked.map((a) => [a.requirement, a.flag.anchor, a.flag.anchorText])).toEqual([
      ['1', '1.2', 'WHEN the cart is empty THEN THE system SHALL say so'],
      ['1', '1.2', 'WHEN the cart is empty THEN THE system SHALL say so'],
      ['2', '2', 'Pay'],
    ])
    expect(asked[0]!.flag).toMatchObject({ kind: 'missing', quote: null, other: null, wrote: '', says: 'The brief says "a normal cart".', recommended: 0 })
  })

  test('an answer is written like the criteria before it: the next number, or the next ID; the second question has an ID of its own', () => {
    expect(texts(questionsOfDraft(PLAIN, [question(), question()]).asked)).toEqual(Array(2).fill(['\n3. WHEN a cart holds 50 items THEN THE system SHALL take no more', '\n3. THE system SHALL take any number of items']))
    expect(texts(questionsOfDraft(WITH_IDS, [question({ requirement: 'REQ-CART-001' }), question({ requirement: 'REQ-CART-001' })]).asked).map((t) => t[1])).toEqual(['\n2. **AC-CART-001.2:** THE system SHALL take any number of items', '\n2. **AC-CART-001.3:** THE system SHALL take any number of items'])
    // the first criterion of a requirement comes with their heading
    expect(texts(questionsOfDraft(PLAIN, [question({ requirement: '2' })]).asked)[0]![1]).toBe('\n#### Acceptance Criteria\n\n1. THE system SHALL take any number of items')
  })

  test('a long question is kept whole in what is said of it; nothing is longer than a comment takes', () => {
    const long = `How many ${'very '.repeat(80)}large items may a cart hold?`
    const [one] = questionsOfDraft(PLAIN, [question({ question: long, why: 'x'.repeat(900) })]).asked
    expect(Array.from(one!.flag.question)).toHaveLength(ANSWER_LIMITS.questionChars)
    expect(one!.flag.question).toEndWith('…')
    expect(one!.flag.says).toStartWith(long)
    expect(Array.from(one!.flag.says)).toHaveLength(FLAG_LIMITS.saysChars)
  })

  test('without a place, or with a credential in any of its words, it is left out and counted', () => {
    const secret = ['AKIA', 'IOSFODNN7', 'EXAMPLE'].join('')
    const all = [question({ requirement: '9' }), question({ why: secret }), question({ question: `Is it ${secret}?` }), question({ answers: [{ title: 'Yes', criterion: `THE system SHALL use ${secret}` }, { title: 'No', criterion: 'THE system SHALL not' }] })]
    expect(questionsOfDraft(PLAIN, all)).toEqual({ asked: [], left: 4 })
    expect(questionsOfDraft(page('# Requirements Document: Cart\n'), [question()])).toEqual({ asked: [], left: 1 })
  })

  test('when one of its answers cannot be written it is a question without a choice', () => {
    const [one] = questionsOfDraft(PLAIN, [question({ answers: [{ title: 'Yes', criterion: 'THE system SHALL count' }, { title: 'No', criterion: 'x'.repeat(5_000) }], recommended: 1 })]).asked
    expect(one!.flag).toMatchObject({ answers: [], recommended: null })
  })
})

describe('the cases of a draft', () => {
  test('are named by the words of the page as the agent wrote it, since its numbers may be others in the document', () => {
    expect(casesByWords(PLAIN, [{ requirement: '1', case: 'limits', state: 'answered', criteria: ['1.2', '1.9'] }, { requirement: '2', case: 'no_right', state: 'not_needed', reason: 'All may.' }, { requirement: '7', case: 'limits', state: 'missing' }])).toEqual([
      { requirement: 'Fill the cart', case: 'limits', state: 'answered', criteria: ['WHEN the cart is empty THEN THE system SHALL say so', '1.9'] },
      { requirement: 'Pay', case: 'no_right', state: 'not_needed', reason: 'All may.' },
      { requirement: '7', case: 'limits', state: 'missing' },
    ])
  })

  test('two requirements of the same title keep their numbers', () => {
    const twice = page(PLAIN.markdown.replace('Requirement 2: Pay', 'Requirement 2: Fill the cart'))
    expect(casesByWords(twice, [{ requirement: '2', case: 'limits', state: 'missing' }])[0]!.requirement).toBe('2')
  })
})
