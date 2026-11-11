import { describe, expect, it } from 'bun:test'
import { REPEAT_WINDOW_MS, repeatedThread, sameWords } from '../coordinator-actions.ts'

describe('coordinator repeat guard (THR-23)', () => {
  it('compares words whatever their spacing and case', () => {
    expect(sameWords(' Fix  the Bug', 'fix the bug')).toBe(true)
    expect(sameWords('Fix the bug', 'Fix a bug')).toBe(false)
  })

  it('finds the same call within the window only, and never a scheduled run', () => {
    const now = Date.parse('2026-11-11T10:00:00Z')
    const th = { id: 't1', title: 'Fix it', task: 'Fix the bug', createdAt: new Date(now - 60_000).toISOString() }
    expect(repeatedThread([th], { title: 'fix it', task: 'Fix the  bug' }, now)?.id).toBe('t1')
    expect(repeatedThread([{ ...th, createdAt: new Date(now - REPEAT_WINDOW_MS - 1).toISOString() }], { title: 'Fix it', task: 'Fix the bug' }, now)).toBeUndefined()
    expect(repeatedThread([{ ...th, scheduled: { taskId: 'x', at: th.createdAt } as never }], { title: 'Fix it', task: 'Fix the bug' }, now)).toBeUndefined()
  })
})
