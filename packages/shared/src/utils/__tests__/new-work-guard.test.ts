/**
 * RUN-09 step 6: the new-work guard a host installs to refuse new work (the cloud runner while its volume
 * is full). Its use by thread starts is checked in server-core `threads/new-work-guard.test.ts`.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { newWorkRefusal, setNewWorkGuard, type NewWorkKind } from '../new-work-guard.ts'

afterEach(() => setNewWorkGuard(null))

describe('newWorkRefusal', () => {
  it('refuses nothing without a guard', () => {
    for (const kind of ['session', 'thread', 'clone'] as const) expect(newWorkRefusal(kind)).toBeNull()
  })

  it('asks the guard with the kind of work and returns its error', () => {
    const asked: NewWorkKind[] = []
    const full = Object.assign(new Error('out of disk space'), { code: 'DISK_FULL' })
    setNewWorkGuard(kind => {
      asked.push(kind)
      return kind === 'clone' ? null : full
    })
    expect(newWorkRefusal('session')).toBe(full)
    expect(newWorkRefusal('thread')).toBe(full)
    expect(newWorkRefusal('clone')).toBeNull()
    expect(asked).toEqual(['session', 'thread', 'clone'])
  })

  it('counts a guard that throws as a refusal', () => {
    setNewWorkGuard(() => {
      throw new Error('cannot read the volume')
    })
    expect(newWorkRefusal('session')?.message).toBe('cannot read the volume')
    setNewWorkGuard(() => {
      throw 'not an error'
    })
    const refusal = newWorkRefusal('thread')
    expect(refusal).toBeInstanceOf(Error)
    expect(refusal?.message).toBe('not an error')
  })

  it('is removed by null', () => {
    setNewWorkGuard(() => new Error('no'))
    setNewWorkGuard(null)
    expect(newWorkRefusal('session')).toBeNull()
  })
})
