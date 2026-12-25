import { describe, expect, test } from 'bun:test'
import { CallFailure } from '../../failure.ts'
import { Gate } from '../gate.ts'

const never = new AbortController().signal
const open = { atOnce: 100, perSecond: null }
const turn = () => Bun.sleep(5)

describe('the gate of a system', () => {
  test('lets only so many in at the same time, and the first who waits is the next', async () => {
    const gate = new Gate('the system')
    const inside: number[] = []
    const leaves: (() => void)[] = []
    const all = Array.from({ length: 5 }, async (_, index) => {
      leaves[index] = await gate.enter({ atOnce: 2, perSecond: null }, never)
      inside.push(index)
    })
    await turn()
    expect(inside).toEqual([0, 1])
    leaves[1]!()
    // leaving twice does not make room twice
    leaves[1]!()
    await turn()
    expect(inside).toEqual([0, 1, 2])
    leaves[0]!()
    leaves[2]!()
    await Promise.all(all)
    expect(inside).toEqual([0, 1, 2, 3, 4])
  })

  test('lets only so many begin within a second', async () => {
    const gate = new Gate('the system')
    const began = performance.now()
    const at = await Promise.all(Array.from({ length: 5 }, async () => {
      ;(await gate.enter({ atOnce: 100, perSecond: 2 }, never))()
      return Math.floor((performance.now() - began) / 990)
    }))
    expect(at).toEqual([0, 0, 1, 1, 2])
  })

  test('waits as long as the system asks, and says no at once when that is too long', async () => {
    const gate = new Gate('the system "ledger"')
    gate.pause(60)
    const began = performance.now()
    ;(await gate.enter(open, never))()
    expect(performance.now() - began).toBeGreaterThanOrEqual(55)
    const leave = await gate.enter({ ...open, atOnce: 1 }, never)
    const waits = gate.enter({ ...open, atOnce: 1 }, never).catch((error: unknown) => error)
    gate.pause(60_000)
    // a shorter pause does not end a longer one
    gate.pause(1)
    leave()
    for (const failure of [await waits, await gate.enter(open, never).catch((error: unknown) => error)]) {
      expect(failure).toBeInstanceOf(CallFailure)
      expect(failure).toMatchObject({ kind: 'not_sent', code: 'too_many_calls', message: 'The system "ledger" has asked for a pause that lasts 60 more seconds, so it was not called.' })
    }
  })

  test('whoever goes away while waiting takes no place', async () => {
    const gate = new Gate('the system')
    const one = { atOnce: 1, perSecond: null }
    const leave = await gate.enter(one, never)
    const gone = new AbortController()
    const canceled = gate.enter(one, gone.signal).catch((error: unknown) => error)
    const next = gate.enter(one, never)
    gone.abort(new Error('canceled'))
    expect(await canceled).toMatchObject({ message: 'canceled' })
    leave()
    ;(await next)()
    await expect(gate.enter(one, AbortSignal.abort(new Error('over')))).rejects.toThrow('over')
    ;(await gate.enter(one, never))()
  })
})
