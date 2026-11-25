import { describe, expect, it } from 'bun:test'
import { listedInWorkstream, sessionsDeletedWithWorkstream } from '../session-placement'

// Where a workstream's sessions are listed, and which go when it is deleted.

describe('listedInWorkstream', () => {
  const ids = new Set(['ws-a', 'ws-archived'])

  it('keeps a session bound to a workstream out of Recents while Threads is on', () => {
    expect(listedInWorkstream({ projectId: 'ws-a' }, ids, true)).toBe(true)
  })

  it('counts an archived workstream like any other (its sessions stay in it)', () => {
    expect(listedInWorkstream({ projectId: 'ws-archived' }, ids, true)).toBe(true)
  })

  it('lists every session in Recents while Threads is off', () => {
    expect(listedInWorkstream({ projectId: 'ws-a' }, ids, false)).toBe(false)
  })

  it('lists a session bound to no workstream, or to one that no longer exists, in Recents', () => {
    expect(listedInWorkstream({}, ids, true)).toBe(false)
    expect(listedInWorkstream({ projectId: null }, ids, true)).toBe(false)
    expect(listedInWorkstream({ projectId: '' }, ids, true)).toBe(false)
    expect(listedInWorkstream({ projectId: 'ws-gone' }, ids, true)).toBe(false)
  })
})

describe('sessionsDeletedWithWorkstream', () => {
  it('takes the roots and everything started under them, children before their parents', () => {
    const sessions = [
      { id: 'thread-1' },
      { id: 'helper-1', parentSessionId: 'thread-1' },
      { id: 'helper-1a', parentSessionId: 'helper-1' },
      { id: 'thread-2' },
      { id: 'coord' },
      { id: 'plain', projectId: 'ws-a' },
      { id: 'plain-child', parentSessionId: 'plain' },
    ]
    const out = sessionsDeletedWithWorkstream(sessions, ['thread-1', 'thread-2', 'coord'])
    expect(out.sort()).toEqual(['coord', 'helper-1', 'helper-1a', 'thread-1', 'thread-2'])
    const order = sessionsDeletedWithWorkstream(sessions, ['thread-1'])
    expect(order).toEqual(['helper-1a', 'helper-1', 'thread-1'])
  })

  it('leaves out roots that are no session, and lists each session once', () => {
    const sessions = [{ id: 'thread-1' }, { id: 'helper', parentSessionId: 'thread-1' }]
    expect(sessionsDeletedWithWorkstream(sessions, ['missing', 'thread-1', 'thread-1', 'helper'])).toEqual(['helper', 'thread-1'])
  })

  it('stops at a cycle in bad data', () => {
    const sessions = [{ id: 'a', parentSessionId: 'b' }, { id: 'b', parentSessionId: 'a' }]
    expect(sessionsDeletedWithWorkstream(sessions, ['a']).sort()).toEqual(['a', 'b'])
  })

  it('takes nothing without roots', () => {
    expect(sessionsDeletedWithWorkstream([{ id: 'a' }], [])).toEqual([])
  })
})
