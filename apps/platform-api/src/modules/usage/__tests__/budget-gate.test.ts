/** Whose budget is at its end (LST-3): a door tells a person that it is theirs, and not that the organisation has a limit. */
import { expect, test } from 'bun:test'
import { ApiError } from '../../../http/errors.ts'
import { isOwnBudget } from '../budget-gate.ts'

const ended = (scope: string) => new ApiError('quota_exceeded', undefined, { details: { limitKey: 'budget', scope, work: 'all', period: 'month', amountUsd: 10, resetsAt: '2027-02-01T00:00:00.000Z', timeZone: 'UTC' } })

test('a budget of the person or of their group is theirs, one of the organisation is not, and another limit is none', () => {
  expect(['person', 'group', 'organization'].map((scope) => [scope, isOwnBudget(ended(scope))])).toEqual([['person', true], ['group', true], ['organization', false]])
  for (const other of [new ApiError('quota_exceeded', undefined, { details: { limitKey: 'cowork_threads.waiting' } }), new ApiError('quota_exceeded'), new ApiError('forbidden'), new Error('x'), null, undefined]) expect(isOwnBudget(other)).toBe(false)
})
