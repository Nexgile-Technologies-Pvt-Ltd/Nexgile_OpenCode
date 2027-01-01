/** MCH-2: where a thread works, and what that means for its state and its place. */
import { describe, expect, it } from 'bun:test'
import { mayChooseMachine, onOwnMachine, threadMachineSchema, threadWorksOn, threadWorksOnSchema, waitsForMachine } from '../machines.ts'
import { projectThreadSettings } from '../project-settings.ts'
import { takesPlace, threadState } from '../state.ts'
import { threadRecordSchema, type ThreadRecord } from '../types.ts'

const AT = '2026-12-31T00:00:00.000Z'
const thread = (more: Partial<ThreadRecord> = {}): ThreadRecord => threadRecordSchema.parse({ id: 't', title: 'T', task: 'Do it', createdAt: AT, folder: '/w', isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], ...more })

describe('Threads work on', () => {
  it('is the machine of the workspace until somebody chooses otherwise, and the thread wins over its workstream', () => {
    expect(projectThreadSettings({}).worksOn).toEqual({ own: false })
    const own = projectThreadSettings({ threadSettings: { worksOn: { own: true, size: 'large' } } }).worksOn
    expect(own).toEqual({ own: true, size: 'large' })
    expect(threadWorksOn({}, own)).toEqual(own)
    expect(threadWorksOn({ worksOn: { own: false } }, own)).toEqual({ own: false })
  })

  it('knows no other size, and nothing that is not said here', () => {
    expect(threadWorksOnSchema.safeParse({ own: true, size: 'huge' }).success).toBe(false)
    expect(threadWorksOnSchema.safeParse({ own: true, provider: 'x' }).success).toBe(false)
  })

  it('may be chosen until the thread starts', () => {
    expect(mayChooseMachine({})).toBe(true)
    for (const started of [{ sessionId: 's' }, { machine: { at: AT } }, { resolvedAt: AT }]) expect(mayChooseMachine(started)).toBe(false)
  })
})

describe('a thread on a machine of its own', () => {
  it('is Queued until it is there, and has its place already', () => {
    const waits = thread({ machine: { at: AT } })
    expect([onOwnMachine(waits), waitsForMachine(waits), threadState(waits), takesPlace(waits)]).toEqual([true, true, 'queued', true])
    // One that waits for a place of the workstream has none
    expect(takesPlace(thread())).toBe(false)
    const there = thread({ machine: { at: AT, id: 'm', since: AT }, sessionId: 's', running: true })
    expect([waitsForMachine(there), threadState(there), takesPlace(there)]).toEqual([false, 'working', true])
  })

  it('a record that a later version wrote is still read', () => {
    const machine = { at: AT, id: 'm', problem: { code: 'no_room', at: 'not a time' }, handedOver: { at: AT }, novel: 1 }
    expect(threadMachineSchema.parse(machine)).toEqual({ at: AT, id: 'm' })
    expect(threadRecordSchema.parse({ ...thread(), machine: 'x', worksOn: { own: 'yes' } })).toMatchObject({ id: 't' })
  })
})
