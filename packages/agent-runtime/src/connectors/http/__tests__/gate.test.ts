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

  /** Several pieces of work at once, each with so many calls one after the other. The names of the calls, in the order in which they had their turn. */
  async function turnsOf(calls: readonly number[]): Promise<string[]> {
    const gate = new Gate('the system')
    const turns: string[] = []
    const busy = await gate.enter({ atOnce: 1, perSecond: null }, never)
    const all = calls.map(async (count, work) => {
      const place = {}
      for (let call = 1; call <= count; call++) {
        const leave = await gate.enter({ atOnce: 1, perSecond: null }, never, Infinity, place)
        turns.push(`${'abc'[work]}${call}`)
        // the next call of this work stands in the line before this one has left
        setTimeout(leave, 1)
      }
    })
    busy()
    await Promise.all(all)
    return turns
  }

  test('what is begun gets done: its next calls go before the work that nobody has begun yet', async () => {
    expect(await turnsOf([3, 2, 1])).toEqual(['a1', 'a2', 'a3', 'b1', 'b2', 'c1'])
  })

  test('work with very many calls lets others go first after a while', async () => {
    const turns = await turnsOf([25, 2])
    expect(turns.slice(0, 20)).toEqual(Array.from({ length: 20 }, (_, at) => `a${at + 1}`))
    expect(turns.slice(20)).toEqual(['b1', 'b2', 'a21', 'a22', 'a23', 'a24', 'a25'])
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

  test('when the day of the system is used up, everybody hears that, for as long as the pause lasts', async () => {
    const gate = new Gate('the system "ledger"')
    const missed = () => gate.enter(open, never).catch((error: unknown) => error)
    gate.pause(10 * 60_000, 'day_used_up')
    expect(await missed()).toMatchObject({ kind: 'not_sent', code: 'day_used_up', message: 'The system "ledger" takes no more calls today, so it was not called. It is asked again in 10 minutes.' })
    // a short pause within it changes nothing, and a longer one has its own reason
    gate.pause(60_000)
    expect(await missed()).toMatchObject({ code: 'day_used_up' })
    gate.pause(11 * 60_000)
    expect(await missed()).toMatchObject({ code: 'too_many_calls' })
  })

  test('whoever does not come to the turn in time is told so, and takes no place', async () => {
    const gate = new Gate('the system "ledger"')
    const two = { atOnce: 2, perSecond: null }
    const leaves = [await gate.enter(two, never), await gate.enter(two, never)]
    const began = performance.now()
    const late = gate.enter(two, never, 60).catch((error: unknown) => error)
    const patient = gate.enter(two, never, 5_000)
    expect(await late).toMatchObject({ kind: 'not_sent', code: 'too_many_calls', mayPass: false, message: 'The system "ledger" was not called: 2 calls to it were open, and it takes no more at a time. Its turn did not come within 60 milliseconds.' })
    expect(performance.now() - began).toBeGreaterThanOrEqual(55)
    leaves[0]!()
    ;(await patient)()
    // a free place needs no wait, also for one that may not wait at all
    ;(await gate.enter(two, never, 0))()
    leaves[1]!()
  })

  test('says that it is the number of calls in a second when it is that', async () => {
    const gate = new Gate('the system')
    const one = { atOnce: 100, perSecond: 1 }
    ;(await gate.enter(one, never, 0))()
    await expect(gate.enter(one, never, 40)).rejects.toThrow('The system was not called: it takes only so many calls in a second. Its turn did not come within 40 milliseconds.')
    // the one behind it still gets its turn
    ;(await gate.enter(one, never, 2_000))()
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
