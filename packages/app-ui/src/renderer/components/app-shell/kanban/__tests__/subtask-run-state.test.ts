import { describe, expect, it } from 'bun:test'
import type { SessionMeta } from '@/atoms/sessions'
import type { SessionStatus } from '@/config/session-status-config'
import { runProgress } from '../subtask-run-state'

const statuses = new Map([['done', { id: 'done', category: 'closed' }], ['in-progress', { id: 'in-progress', category: 'open' }]]) as unknown as Map<string, SessionStatus>
const child = (over: Partial<SessionMeta>) => ({ id: 'c', messageCount: 0, ...over }) as SessionMeta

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
