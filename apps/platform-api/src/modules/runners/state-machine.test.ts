/** PLT-07 step 6: every allowed and refused transition of the workspace state machine, and what the reconciler does next. */
import { describe, expect, test } from 'bun:test'
import { WORKSPACE_DESIRED_STATES, WORKSPACE_STATES, type WorkspaceKind, type WorkspaceState } from '@nexgile/platform-client'
import { AGENT_REST_AFTER_FAILURE_MS, assertTransition, canTransition, countsAsRunning, InvalidTransitionError, mayStartAfterFailure, nextStep, TRANSITIONS } from './lifecycle.ts'

const ALLOWED: Record<WorkspaceState, WorkspaceState[]> = {
  pending: ['provisioning', 'stopped', 'failed', 'deleting'],
  // To stopped, and from failed to pending: only the machine of a thread whose disk is not made yet (MCH-1)
  provisioning: ['starting', 'stopped', 'failed', 'deleting'],
  // To itself: only the machine of a thread that is killed before it is ready (MCH-1)
  starting: ['starting', 'running', 'stopping', 'failed', 'deleting'],
  running: ['stopping', 'starting', 'failed', 'deleting'],
  stopping: ['stopped', 'deleting'],
  stopped: ['pending', 'starting', 'deleting'],
  failed: ['pending', 'starting', 'stopped', 'deleting'],
  deleting: ['deleted'],
  deleted: [],
}

describe('workspace state machine', () => {
  test('the table names every state and only known states', () => {
    expect(Object.keys(TRANSITIONS).sort()).toEqual([...WORKSPACE_STATES].sort())
    for (const to of Object.values(TRANSITIONS).flat()) expect(WORKSPACE_STATES).toContain(to)
  })

  for (const from of WORKSPACE_STATES) {
    for (const to of WORKSPACE_STATES) {
      const allowed = ALLOWED[from].includes(to)
      test(`${from} → ${to} is ${allowed ? 'allowed' : 'refused'}`, () => {
        expect(canTransition(from, to)).toBe(allowed)
        if (allowed) expect(() => assertTransition(from, to)).not.toThrow()
        else expect(() => assertTransition(from, to)).toThrow(InvalidTransitionError)
      })
    }
  }

  test('deleted is final, and every other state can be deleted', () => {
    expect(TRANSITIONS.deleted).toEqual([])
    for (const s of WORKSPACE_STATES) if (s !== 'deleted' && s !== 'deleting') expect(canTransition(s, 'deleting')).toBe(true)
  })

  test('a refused transition names both states', () => {
    expect(() => assertTransition('stopped', 'running')).toThrow('workspace state cannot go from stopped to running')
  })
})

describe('nextStep: what the reconciler does with a state and a desired state', () => {
  const cases: Array<[WorkspaceState, (typeof WORKSPACE_DESIRED_STATES)[number], ReturnType<typeof nextStep>]> = [
    ['pending', 'running', { kind: 'transition', to: 'provisioning' }],
    ['pending', 'stopped', { kind: 'transition', to: 'stopped' }],
    ['pending', 'deleted', { kind: 'transition', to: 'deleting' }],
    ['provisioning', 'running', { kind: 'drive' }],
    ['provisioning', 'stopped', { kind: 'drive' }],
    ['provisioning', 'deleted', { kind: 'transition', to: 'deleting' }],
    ['starting', 'running', { kind: 'drive' }],
    ['starting', 'stopped', { kind: 'transition', to: 'stopping' }],
    ['starting', 'deleted', { kind: 'transition', to: 'deleting' }],
    ['running', 'running', { kind: 'drive' }],
    ['running', 'stopped', { kind: 'transition', to: 'stopping' }],
    ['running', 'deleted', { kind: 'transition', to: 'deleting' }],
    ['stopping', 'stopped', { kind: 'drive' }],
    ['stopping', 'running', { kind: 'drive' }],
    ['stopping', 'deleted', { kind: 'transition', to: 'deleting' }],
    ['stopped', 'stopped', { kind: 'none' }],
    ['stopped', 'running', { kind: 'transition', to: 'starting' }],
    ['stopped', 'deleted', { kind: 'transition', to: 'deleting' }],
    ['failed', 'stopped', { kind: 'none' }],
    ['failed', 'running', { kind: 'transition', to: 'starting' }],
    ['failed', 'deleted', { kind: 'transition', to: 'deleting' }],
    ['deleting', 'deleted', { kind: 'drive' }],
    ['deleted', 'deleted', { kind: 'none' }],
    ['deleted', 'running', { kind: 'none' }],
  ]
  for (const [state, desired, step] of cases) {
    test(`${state} wanting ${desired}: ${step.kind}${step.kind === 'transition' ? ` to ${step.to}` : ''}`, () => {
      expect(nextStep(state, desired)).toEqual(step)
      if (step.kind === 'transition') expect(canTransition(state, step.to)).toBe(true)
    })
  }

  test('every combination has a step, and every transition step is allowed', () => {
    for (const needsDisk of [false, true]) {
      for (const state of WORKSPACE_STATES) {
        for (const desired of WORKSPACE_DESIRED_STATES) {
          const step = nextStep(state, desired, needsDisk)
          if (step.kind === 'transition') expect([state, desired, canTransition(state, step.to)]).toEqual([state, desired, true])
        }
      }
    }
  })

  test("a thread's machine without a disk begins at the beginning, and leaves the wait for its disk when it is not wanted any more; nothing else is different", () => {
    const others: string[] = []
    for (const state of WORKSPACE_STATES) for (const desired of WORKSPACE_DESIRED_STATES) if (!Bun.deepEquals(nextStep(state, desired, true), nextStep(state, desired))) others.push(`${state} ${desired}`)
    expect(others.sort()).toEqual(['failed running', 'provisioning stopped', 'stopped running'])
    expect(nextStep('stopped', 'running', true)).toEqual({ kind: 'transition', to: 'pending' })
    expect(nextStep('failed', 'running', true)).toEqual({ kind: 'transition', to: 'pending' })
    expect(nextStep('provisioning', 'stopped', true)).toEqual({ kind: 'transition', to: 'stopped' })
  })
})

describe('countsAsRunning: the concurrent-runner limit', () => {
  test('a workspace counts while it runs, is about to run, or is still stopping', () => {
    expect(countsAsRunning('running', 'running')).toBe(true)
    expect(countsAsRunning('pending', 'running')).toBe(true)
    expect(countsAsRunning('starting', 'running')).toBe(true)
    expect(countsAsRunning('stopped', 'running')).toBe(true)
    expect(countsAsRunning('stopping', 'stopped')).toBe(true)
  })
  test('stopped, failed and deleted workspaces do not count', () => {
    expect(countsAsRunning('stopped', 'stopped')).toBe(false)
    expect(countsAsRunning('failed', 'stopped')).toBe(false)
    expect(countsAsRunning('failed', 'running')).toBe(false)
    expect(countsAsRunning('running', 'deleted')).toBe(false)
    expect(countsAsRunning('deleting', 'deleted')).toBe(false)
  })
})

describe('after a workspace gave up', () => {
  const failedAt = new Date('2026-12-25T01:03:45Z')
  const at = failedAt.getTime() + AGENT_REST_AFTER_FAILURE_MS
  const may = (kind: WorkspaceKind, reason: string, now = at) => mayStartAfterFailure({ kind, stateChangedAt: failedAt }, reason, now)

  test("a person's workspace waits for its owner's Start, however long ago it failed", () => {
    expect(may('interactive', 'api_start')).toBe(true)
    for (const reason of ['connect', 'scheduled', 'github_event', 'platform_call']) expect([reason, may('interactive', reason, at + 86_400_000)]).toEqual([reason, false])
  })

  test("a project agent's workspace starts again with the first platform call after its rest", () => {
    expect(may('specs_agent', 'platform_call', at - 1)).toBe(false)
    expect(may('specs_agent', 'platform_call')).toBe(true)
    expect([may('studio_agent', 'platform_call', at - 1), may('studio_agent', 'platform_call')]).toEqual([false, true])
    expect(may('specs_agent', 'connect')).toBe(false)
    expect(may('specs_agent', 'api_start', failedAt.getTime())).toBe(true)
  })
})
