import { expect, test } from 'bun:test'
import { markAfter } from '../sent-mark'

const UNANSWERED = { code: 'network', status: 0 }
const sent = { mark: 'order', was: null }

test('after a mark without an answer, what is read next says whether it is there, or whether somebody else was faster', () => {
  expect(markAfter(sent, 'order', UNANSWERED)).toBe('there')
  expect(markAfter(sent, 'other', UNANSWERED)).toBe('others')
  // not read yet, or it did not arrive: the person presses again
  expect(markAfter(sent, null, UNANSWERED)).toBeNull()
  expect(markAfter({ mark: 2, was: 1 }, 1, { code: 'timeout' })).toBeNull()
  expect(markAfter({ mark: 2, was: 1 }, null, UNANSWERED)).toBe('others')
})

test('with an answer, its own words count', () => {
  expect(markAfter(null, 'order', UNANSWERED)).toBeNull()
  expect(markAfter(sent, 'order', null)).toBeNull()
  expect(markAfter(sent, 'other', { code: 'conflict', status: 409, details: { reason: 'newer_mark' } })).toBeNull()
  expect(markAfter(sent, 'order', { code: 'unavailable', status: 503 })).toBeNull()
})
