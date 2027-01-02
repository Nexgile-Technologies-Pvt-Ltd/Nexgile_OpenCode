/**
 * A change whose answer got lost, on a route that takes no key: pressed once more, it is refused because of the press before. The pages say so and
 * blame nobody else; where it was somebody else, they say that as before.
 */
import { expect, test } from 'bun:test'
import { PlatformApiError, type PlatformErrorCode } from '@nexgile/platform-client'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { keptProblem } from '../../cloud/data/kept'
import { taskProblem } from '../../cloud/tasks/task-words'
import { ruleProblem } from '../../settings/pages/message-rules/problems'
import { MAYBE_OWN } from '../errors'

test.each([
  ['a page of numbers, its schedule or a number of it', keptProblem, 'conflict', 'web.data.kept.changed'],
  ['a rule for messages', ruleProblem, 'conflict', 'web.settings.messages.problem.changedMeanwhile'],
  ['the address that starts a task', taskProblem, 'stale', 'cloud.taskStarts.problem.stale'],
] as const)('%s', (_what, words, code: PlatformErrorCode, others) => {
  const error = new PlatformApiError({ status: 409, code, message: 'changed', details: { reason: 'version_conflict' } })
  expect(words(error).key).toBe(others)
  expect(en[others]).toContain('Somebody')
  error.isMaybeOwn = true
  expect(words(error).key).toBe(MAYBE_OWN)
  expect(en[MAYBE_OWN]).not.toContain('omebody')
})
