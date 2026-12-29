import { expect, test } from 'bun:test'
import { NO_ANSWER_THERE, sayingWhatIsMissing } from '../no-answer.ts'
import type { Failure } from '../types.ts'

const failure = (message: string): Failure => ({ check: 'state', forbidden: false, step: null, message })
const NOTE = '"credit/check" was asked with {"price":"$& $1"}, and the test has no answer to it.'

test('a failure says what the test has no answer to, and not only that there is none', () => {
  const failures = [failure('The action "save" was not done.'), failure(`The run is "failed", and the test expects "done": ${NO_ANSWER_THERE}`)]
  expect(sayingWhatIsMissing(failures, [NOTE, 'And another one.'])).toEqual({
    failures: [failures[0]!, failure(`The run is "failed", and the test expects "done": ${NOTE} And another one.`)],
    // it stands in the failure now, and once is enough
    notes: [],
  })
})

test('what an agent only heard stays a note, and nothing is changed when nothing is missing', () => {
  const failures = [failure('The action "save" was not done.')]
  expect(sayingWhatIsMissing(failures, [NOTE])).toEqual({ failures, notes: [NOTE] })
  expect(sayingWhatIsMissing([], [NOTE])).toEqual({ failures: [], notes: [NOTE] })
  expect(sayingWhatIsMissing([failure(NO_ANSWER_THERE)], [])).toEqual({ failures: [failure(NO_ANSWER_THERE)], notes: [] })
})
