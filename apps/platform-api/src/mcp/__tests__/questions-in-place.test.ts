/** EAS-2 (#2276): what a model puts one level too deep in `ask_questions` is taken from there. The first two calls are of a real model. */
import { expect, test } from 'bun:test'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { withQuestionsInPlace } from '../questions-in-place.ts'

const DESK = { answer: 'At the desk', for: 'No waiting', against: 'Only while it is open', from: 'Handbook, page 150' }
const ONLINE = { answer: 'Online', for: 'Members plan ahead' }
const QUESTION = { question: 'How does a member borrow a boat?', topic: 'Borrowing', options: [ONLINE, DESK], recommended: 0 }
const takes = (given: unknown) => SPECS_MCP_TOOLS.ask_questions.input.safeParse(withQuestionsInPlace(given)).success

test('how many questions come belongs to the card, also when it stands in the question', () => {
  expect(SPECS_MCP_TOOLS.ask_questions.input.safeParse({ questions: [{ ...QUESTION, more: 5 }] }).success).toBe(false)
  expect(withQuestionsInPlace({ questions: [{ ...QUESTION, more: 5 }] })).toEqual({ questions: [QUESTION], more: 5 })
  expect(takes({ questions: [{ ...QUESTION, more: 5 }] })).toBe(true)
  // what stands on the card counts, and none is a number too
  expect(withQuestionsInPlace({ questions: [{ ...QUESTION, more: 5 }], more: 0 })).toEqual({ questions: [QUESTION], more: 0 })
})

test('the words of an answer that stand beside the question once more are left out; others are refused as before', () => {
  expect(withQuestionsInPlace({ questions: [{ ...QUESTION, ...DESK }] })).toEqual({ questions: [QUESTION] })
  const other = { questions: [{ ...QUESTION, answer: 'By letter' }] }
  expect(withQuestionsInPlace(other)).toEqual(other)
  expect(takes(other)).toBe(false)
  expect(takes({ questions: [{ ...QUESTION, more: 'many' }] })).toBe(false)
})

test('a call that is right, and one that is none, stay as they are', () => {
  for (const given of [{ questions: [QUESTION], more: 3 }, { questions: [] }, { questions: 'none' }, { questions: [null, 'x', 4] }, {}, null, 'x', [1]]) expect(withQuestionsInPlace(given)).toEqual(given)
})
