import { describe, expect, it } from 'bun:test'
import type { SessionMeta } from '@/atoms/sessions'
import type { SessionStatus } from '@/config/session-status-config'
import { deriveRunState, runProgress, runResult } from '../subtask-run-state'

const statuses = new Map([['done', { id: 'done', category: 'closed' }], ['in-progress', { id: 'in-progress', category: 'open' }]]) as unknown as Map<string, SessionStatus>
const child = (over: Partial<SessionMeta>) => ({ id: 'c', messageCount: 0, ...over }) as SessionMeta

describe('the state of one subtask', () => {
  const state = (over: Partial<SessionMeta>) => deriveRunState(child(over), statuses)

  it('is done once its turn has ended, and to do before', () => {
    expect(state({})).toBe('pending')
    expect(state({ messageCount: 2, isProcessing: true })).toBe('running')
    expect(state({ messageCount: 3, lastMessageRole: 'assistant', lastFinalMessageId: 'm3' })).toBe('done')
  })

  it('is to do again when a person stopped it, also when the agent had written something by then', () => {
    expect(state({ messageCount: 3, lastTurnStopped: true })).toBe('pending')
    expect(state({ messageCount: 4, lastTurnStopped: true, lastMessageRole: 'assistant', lastFinalMessageId: 'm3' })).toBe('pending')
    // stopped, and marked Done by hand
    expect(state({ messageCount: 3, lastTurnStopped: true, sessionStatus: 'done' })).toBe('done')
  })

  it('is failed when its turn ended with an error', () => {
    expect(state({ messageCount: 2, lastMessageRole: 'error' })).toBe('failed')
  })

  it('is to do again when the run it was a step of was stopped', () => {
    expect(state({ taskRunId: 'run-1', sessionStatus: 'todo', messageCount: 1, lastMessageRole: 'user' })).toBe('pending')
    expect(state({ taskRunId: 'run-1', sessionStatus: 'done', messageCount: 2 })).toBe('done')
    expect(state({ taskRunId: 'run-1', sessionStatus: 'needs-review', messageCount: 2 })).toBe('failed')
  })
})

describe('how far a task\'s run is', () => {
  it('counts what is done, what works and what waits its turn, also the steps without a session yet', () => {
    const children = [
      child({ sessionStatus: 'done' }),
      child({ sessionStatus: 'done' }),
      child({ sessionStatus: 'in-progress', isProcessing: true, messageCount: 3 }),
    ]
    expect(runProgress(children, statuses, 12)).toEqual({ done: 2, inProgress: 1, queued: 9, total: 12 })
  })

  it('says nothing before a run and after it: then the task can be run', () => {
    expect(runProgress([], statuses, 12)).toBeNull()
    expect(runProgress([child({ sessionStatus: 'done' })], statuses, 1)).toBeNull()
  })

  it('a task whose brief lists no steps counts its sessions', () => {
    expect(runProgress([child({ isProcessing: true })], statuses, 0)).toEqual({ done: 0, inProgress: 1, queued: 0, total: 1 })
  })
})

describe('what a task\'s last run came to', () => {
  it('counts the steps that are done once nothing works any more, so a finished task does not look like a new one', () => {
    const done = child({ sessionStatus: 'done' })
    expect(runResult([done, done, done], statuses, 3)).toEqual({ done: 3, total: 3 })
    expect(runResult([done, child({ sessionStatus: 'needs-review', messageCount: 4 })], statuses, 3)).toEqual({ done: 1, total: 3 })
  })

  it('says nothing before the first run and during one', () => {
    expect(runResult([], statuses, 3)).toBeNull()
    expect(runResult([child({})], statuses, 3)).toBeNull()
    expect(runResult([child({ sessionStatus: 'done' }), child({ isProcessing: true })], statuses, 3)).toBeNull()
  })
})
