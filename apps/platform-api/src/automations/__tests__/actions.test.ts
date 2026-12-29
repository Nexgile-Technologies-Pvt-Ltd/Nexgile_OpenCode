/**
 * SAG-04's actions without a database (actions/run.ts): how a refusal of SAG-01 or HND-02 ends a run, how a run ends
 * with its agent job or cloud run, and HND-02's input of a cloud task run (the permission mode, pull requests, the
 * budget, the run-as person, the sources, the trigger's work item).
 */
import { describe, expect, test } from 'bun:test'
import { DEFAULT_AUTOMATION_RESTRICTIONS, type AutomationEffectivePermissions } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { agentJobEnd, cloudRunEnd, cloudTaskInput, refusalEnd } from '../actions/run.ts'
import { effectivePermissions } from '../rules.ts'
import type { AutomationRow, RunRow } from '../store.ts'

const ORG = '01a2273d-97a2-7000-9e62-918f72541c00'
const PERSON = '01a2273d-97a2-7000-9e62-918f72541c01'
const ITEM = '01a2273d-97a2-7000-9e62-918f72541c02'

function automation(action: AutomationRow['action']): AutomationRow {
  return {
    id: '01a2273d-97a2-7000-9e62-918f72541c99',
    orgId: ORG,
    projectId: '01a2273d-97a2-7000-9e62-918f72541c98',
    name: 'Cloud task',
    enabled: true,
    runAsUserId: PERSON,
    runAsAcceptedAt: new Date(0),
    pendingRunAsUserId: null,
    trigger: { type: 'work_item_status', to: ['in_progress'] },
    action,
    restrictions: DEFAULT_AUTOMATION_RESTRICTIONS,
    acceptedRestrictions: DEFAULT_AUTOMATION_RESTRICTIONS,
    pausedReason: null,
    failureStreak: 0,
    nextRunAt: null,
    createdBy: PERSON,
    updatedBy: PERSON,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  } as AutomationRow
}

function run(summary: RunRow['triggerSummary']): RunRow {
  return { id: '01a2273d-97a2-7000-9e62-918f72541ca1', triggerSummary: summary } as RunRow
}

const perms = (over: Partial<typeof DEFAULT_AUTOMATION_RESTRICTIONS> = {}): AutomationEffectivePermissions =>
  effectivePermissions(PERSON, 'editor', { ...DEFAULT_AUTOMATION_RESTRICTIONS, ...over })

describe('refusalEnd', () => {
  test('cost and quota refusals skip quota_exceeded with the limit key; the switch and access skip; the rest fail with a code', () => {
    expect(refusalEnd(new ApiError('quota_exceeded', undefined, { details: { limitKey: 'specs.agent_jobs.daily_cost', limit: 25 } }))).toEqual({
      status: 'skipped',
      skippedReason: 'quota_exceeded',
      errorCode: 'specs.agent_jobs.daily_cost',
    })
    expect(refusalEnd(new ApiError('quota_exceeded'))).toEqual({ status: 'skipped', skippedReason: 'quota_exceeded', errorCode: null })
    // the day has room when other work of the agent ends: another code, because "today's limit is reached" is not true
    expect(refusalEnd(new ApiError('quota_exceeded', undefined, { details: { limitKey: 'specs.agent.daily_cost', held: true } }))).toEqual({ status: 'skipped', skippedReason: 'quota_exceeded', errorCode: 'specs.agent.daily_cost.held' })
    expect(refusalEnd(new ApiError('rate_limited')).skippedReason).toBe('quota_exceeded')
    expect(refusalEnd(new ApiError('feature_disabled'))).toEqual({ status: 'skipped', skippedReason: 'feature_disabled', errorCode: null })
    expect(refusalEnd(new ApiError('run_as_no_access'))).toEqual({ status: 'skipped', skippedReason: 'no_workspace', errorCode: null })
    expect(refusalEnd(new ApiError('forbidden'))).toEqual({ status: 'skipped', skippedReason: 'not_permitted', errorCode: null })
    for (const code of ['validation_failed', 'invalid_action', 'not_found'] as const) expect(refusalEnd(new ApiError(code))).toEqual({ status: 'failed', errorCode: 'invalid_action' })
    expect(refusalEnd(new ApiError('job_running'))).toEqual({ status: 'failed', errorCode: 'job_running' })
    expect(refusalEnd(new ApiError('run_active'))).toEqual({ status: 'failed', errorCode: 'run_active' })
  })
})

describe('a run ends with its work', () => {
  test('an agent job: succeeded, canceled, failed or refused, with its cost', () => {
    expect(agentJobEnd({ status: 'succeeded', errorCode: null, costUsd: 0.0123 })).toEqual({ status: 'succeeded', costUsd: 0.0123 })
    expect(agentJobEnd({ status: 'canceled', errorCode: 'feature_disabled', costUsd: null })).toEqual({ status: 'canceled', errorCode: 'feature_disabled', costUsd: null })
    expect(agentJobEnd({ status: 'failed', errorCode: 'runner_unavailable', costUsd: 0 })).toEqual({ status: 'failed', errorCode: 'runner_unavailable', costUsd: 0 })
    expect(agentJobEnd({ status: 'refused', errorCode: null, costUsd: null })).toEqual({ status: 'failed', errorCode: 'refused', costUsd: null })
  })

  test('a cloud run: finished succeeds; stopped cancels, except at its budget; failed and refused fail', () => {
    expect(cloudRunEnd({ status: 'finished', errorCode: null, spentUsd: 0.4 })).toEqual({ status: 'succeeded', costUsd: 0.4 })
    expect(cloudRunEnd({ status: 'stopped', errorCode: 'thread_stopped', spentUsd: 0.1 })).toEqual({ status: 'canceled', errorCode: 'thread_stopped', costUsd: 0.1 })
    expect(cloudRunEnd({ status: 'stopped', errorCode: 'budget_reached', spentUsd: 1 })).toEqual({ status: 'failed', errorCode: 'budget_reached', costUsd: 1 })
    expect(cloudRunEnd({ status: 'failed', errorCode: 'thread_failed', spentUsd: null })).toEqual({ status: 'failed', errorCode: 'thread_failed', costUsd: null })
    expect(cloudRunEnd({ status: 'refused', errorCode: null, spentUsd: null })).toEqual({ status: 'failed', errorCode: 'refused', costUsd: null })
  })
})

describe('cloudTaskInput', () => {
  test("safe by default: no pull request, no sources, the cost limit as budget, the run-as person, the run's id", () => {
    const a = automation({ type: 'cloud_task', prompt: 'Summarise the open items', useTriggerWorkItem: false })
    expect(cloudTaskInput(ORG, a, run({ type: 'schedule' }), perms())).toEqual({
      orgId: ORG,
      projectId: a.projectId,
      prompt: 'Summarise the open items',
      permissionMode: 'safe',
      openPullRequest: false,
      budgetUsd: 1,
      runAs: PERSON,
      automationRunId: '01a2273d-97a2-7000-9e62-918f72541ca1',
      enabledSourceSlugs: [],
    })
  })

  test("the restrictions as accepted: allow-all, pull requests, exactly the allowed sources; the trigger's work item when asked", () => {
    const a = automation({ type: 'cloud_task', prompt: 'Implement it', useTriggerWorkItem: true })
    const p = perms({ cloudTaskPermissionMode: 'allow-all', mayOpenPullRequests: true, allowedSourceSlugs: ['linear'], maxCostUsdPerRun: 0.5 })
    const input = cloudTaskInput(ORG, a, run({ type: 'work_item_status', objectType: 'work_item', objectId: ITEM }), p)
    expect(input).toMatchObject({ workItemId: ITEM, permissionMode: 'allow-all', openPullRequest: true, budgetUsd: 0.5, enabledSourceSlugs: ['linear'] })
    expect('prompt' in input).toBe(false)
    // a trigger with no work item runs the prompt
    expect(cloudTaskInput(ORG, a, run({ type: 'schedule' }), p)).toMatchObject({ prompt: 'Implement it' })
    // a Viewer has no edit right, so mayOpenPullRequests stays off whatever the restriction says
    expect(cloudTaskInput(ORG, a, run({ type: 'schedule' }), effectivePermissions(PERSON, 'viewer', { ...DEFAULT_AUTOMATION_RESTRICTIONS, mayOpenPullRequests: true })).openPullRequest).toBe(false)
  })
})
