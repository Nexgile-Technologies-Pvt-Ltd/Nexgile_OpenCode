import { expect, test } from 'bun:test'
import { isModeOfNewerApp } from '../mode-text'

test('a mode that an older workspace does not know is told apart from every other reason', () => {
  const unknown = new Error("Error invoking remote method 'sessions:command': Error: Unknown mode: data-questions")
  expect(isModeOfNewerApp('data-questions', unknown)).toBe(true)
  expect(isModeOfNewerApp('data-questions', 'Unknown mode: data-questions')).toBe(true)
  // a mode of one's own that was deleted, and any other failure
  expect(isModeOfNewerApp('our-reviewer', new Error('Unknown mode: our-reviewer'))).toBe(false)
  expect(isModeOfNewerApp('data-questions', new Error('Request timed out'))).toBe(false)
})
