/**
 * When an agent's work is tried again and when it ends at once, by what refused its runner. The refusal comes from the
 * runner's call (`RunnerCallError`, with the plan's limit as its cause) or, for the first work of a project, straight from
 * making its agent workspace (`ApiError`).
 */
import { describe, expect, test } from 'bun:test'
import { ApiError } from '../../../http/errors.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { capacityFull } from '../../../modules/runners/capacity.ts'
import { quotaExceeded, runnerProviderNotConfigured, WorkspaceUnavailableError } from '../../../modules/runners/errors.ts'
import { BUDGET_ENDED } from '../../../modules/usage/runner-spending.ts'
import { isUnreachableForGood, unreachableCode } from '../runner-workspace.ts'

const byRunner = (cause: Error) => new RunnerCallError('workspace_unavailable', "The workspace's runner is not available: quota", 'quota', { cause: new WorkspaceUnavailableError('quota', 'The limit is reached', { cause }) })
const limit = (limitKey: string) => new ApiError('quota_exceeded', 'The limit is reached', { details: { limitKey } })

describe('a runner that cannot be reached', () => {
  const cases: Array<[string, Error, ReturnType<typeof unreachableCode>, boolean]> = [
    ['as many workspaces run as the plan allows', quotaExceeded('running', 3), 'running_limit', false],
    ['no more workspace may be made', quotaExceeded('workspaces', 3), 'plan_limit', true],
    ["the month's hours are used up", limit('runner.seconds.monthly'), 'runner_time_limit', true],
  ]
  for (const [name, refusal, code, forGood] of cases) {
    test(`${name}: the same for a workspace that is there and for one that has to be made`, () => {
      expect([unreachableCode(refusal), isUnreachableForGood(refusal)]).toEqual([code, forGood])
      expect([unreachableCode(byRunner(refusal)), isUnreachableForGood(byRunner(refusal))]).toEqual([code, forGood])
    })
  }

  test('a budget in money is used up (CTL-1): ends at once, and says so', () => {
    const refusal = new RunnerCallError('refused', 'The budget of the person is used up.', BUDGET_ENDED)
    expect([unreachableCode(refusal), isUnreachableForGood(refusal)]).toEqual(['budget_ended', true])
  })

  test('the whole service is full for a minute: tried again', () => {
    expect([unreachableCode(capacityFull(100)), isUnreachableForGood(capacityFull(100))]).toEqual(['runner_unavailable', false])
    const waiting = new RunnerCallError('workspace_unavailable', "The workspace's runner is not available: capacity", 'capacity', { cause: capacityFull(100) })
    expect([unreachableCode(waiting), isUnreachableForGood(waiting)]).toEqual(['runner_unavailable', false])
  })

  test('nothing that a minute changes: ends at once', () => {
    for (const err of [runnerProviderNotConfigured(), new ApiError('org_suspended'), new ApiError('conflict', 'The owner has left', { details: { reason: 'owner_not_member' } }), new RunnerCallError('refused', 'The runner refused the call')]) {
      expect([unreachableCode(err), isUnreachableForGood(err)]).toEqual(['runner_unavailable', true])
    }
  })

  test('it does not answer, or the database was away: tried again', () => {
    for (const err of [new RunnerCallError('timeout', 'no answer', null), new RunnerCallError('workspace_unavailable', 'the workspace is starting', 'failed'), new Error('connection lost')]) {
      expect([unreachableCode(err), isUnreachableForGood(err)]).toEqual(['runner_unavailable', false])
    }
  })
})
