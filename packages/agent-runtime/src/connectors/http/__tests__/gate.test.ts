import { describe, expect, test } from 'bun:test'
import { workFor } from '../../../clock/index.ts'
import { CallFailure } from '../../failure.ts'
import { Gate, type Place } from '../gate.ts'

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

  test('those for whom it is asked take turns: one call for somebody else does not wait behind hundreds, and what is for the same one keeps its order', async () => {
    const gate = new Gate('the system')
    const order: string[] = []
    const ask = (whom: string, index: number) => workFor(whom, async () => {
      const leave = await gate.enter({ atOnce: 2, perSecond: null }, never)
      order.push(`${whom} ${index}`)
      await Bun.sleep(0)
      leave()
    })
    const all = Array.from({ length: 300 }, (_, index) => ask('invoices', index))
    while (order.length < 50) await Bun.sleep(0)
    const before = order.length
    all.push(ask('answers', 0), ask('answers', 1), ask('letters', 0))
    await Promise.all(all)
    // within the next two rounds
    for (const one of ['answers 0', 'answers 1', 'letters 0']) expect(order.indexOf(one)).toBeWithin(before, before + 8)
    expect(order.filter((one) => one.startsWith('invoices'))).toEqual(Array.from({ length: 300 }, (_, index) => `invoices ${index}`))
    // nobody waits any more, and the rounds begin anew for everybody
    order.length = 0
    await Promise.all([ask('invoices', 1), ask('answers', 1), ask('answers', 2), ask('invoices', 2)])
    expect(order).toHaveLength(4)
  })

  test('of a thing that it takes only once in some time, the next call waits for its turn, also of other work, and what is asked beside it does not', async () => {
    const gate = new Gate('the system')
    const begun: [string, number][] = []
    const from = performance.now()
    const enter = async (name: string, of: string | null) => {
      const leave = await gate.enter(open, never, Infinity, {}, '', of === null ? null : { of, ms: 60 })
      begun.push([name, performance.now() - from])
      leave()
    }
    await Promise.all([enter('a1', 'a'), enter('a2', 'a'), enter('b1', 'b'), enter('a3', 'a'), enter('other', null)])
    expect(begun.map(([name]) => name)).toEqual(['a1', 'b1', 'other', 'a2', 'a3'])
    const at = new Map(begun)
    for (const one of ['a1', 'b1', 'other']) expect(at.get(one)!).toBeLessThan(50)
    expect(at.get('a2')! - at.get('a1')!).toBeGreaterThanOrEqual(59)
    expect(at.get('a3')! - at.get('a2')!).toBeGreaterThanOrEqual(59)
    // it is the beginning that counts, and after the time nobody waits
    await Bun.sleep(70)
    const again = performance.now()
    await enter('a4', 'a')
    expect(performance.now() - again).toBeLessThan(30)
  })

  test('whoever cannot wait so long for that thing hears it, and its turn goes to the next', async () => {
    const gate = new Gate('the system')
    const spaced = { of: 'a', ms: 120 }
    ;(await gate.enter(open, never, Infinity, {}, '', spaced))()
    const short = gate.enter(open, never, 20, {}, '', spaced).catch((error: unknown) => error)
    const from = performance.now()
    const long = gate.enter(open, never, Infinity, {}, '', spaced)
    expect(await short).toMatchObject({ kind: 'not_sent', code: 'too_many_calls' })
    ;(await long)()
    expect(performance.now() - from).toBeLessThan(200)
    expect(performance.now() - from).toBeGreaterThan(90)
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

  test.each([3_000, 1_800_000])('a part with a limit of its own pauses alone when the system asks for %p ms, and the others go on', async (ms) => {
    const gate = new Gate('the system "mails"')
    const one = { atOnce: 1, perSecond: null }
    const place = {}
    ;(await gate.enter(one, never, Infinity, place, 'lists'))()
    gate.refused(place, ms, 'lists', true)
    const waits = gate.enter(one, never, 30, {}, 'lists').catch((error: unknown) => error)
    for (let count = 0; count < 3; count++) (await gate.enter(one, never, 30, {}, ''))()
    expect(await waits).toMatchObject({ kind: 'not_sent', code: 'too_many_calls' })
    if (ms > 5_000) expect(String(((await waits) as Error).message)).toBe('The system "mails" has asked for a pause with calls of this kind that lasts 1800 more seconds, so it was not called.')
    // without a limit of its own, everybody pauses
    gate.refused(place, 60_000, 'lists')
    await expect(gate.enter(one, never, 30, {}, '')).rejects.toThrow('a pause that lasts 60 more seconds')
  })
  test('when only the day of one part is used up, that part rests, also for whoever waits there, and the calls to the others go on', async () => {
    const gate = new Gate('the system "videos"')
    const one = { atOnce: 1, perSecond: null }
    const leave = await gate.enter(one, never, Infinity, {}, 'searches')
    const waits = gate.enter(one, never, Infinity, {}, 'searches').catch((error: unknown) => error)
    gate.pause(10 * 60_000, 'day_used_up', 'searches')
    const missed = { kind: 'not_sent', code: 'day_used_up', message: 'The system "videos" takes no more calls of this kind today, so it was not called. It is asked again in 10 minutes. Its other calls go on.' }
    expect(await waits).toMatchObject(missed)
    leave()
    expect(await gate.enter(one, never, Infinity, {}, 'searches').catch((error: unknown) => error)).toMatchObject(missed)
    for (let count = 0; count < 3; count++) (await gate.enter(one, never, 30, {}, 'comments'))()
    // a pause for everybody still holds for everybody
    gate.pause(60_000)
    await expect(gate.enter(one, never, 30, {}, 'comments')).rejects.toThrow('a pause that lasts 60 more seconds')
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

  describe('when the system says that it is asked too much', () => {
    const ten = { atOnce: 10, perSecond: null }
    /** One call of a piece of work, which the system takes or not. */
    async function call(gate: Gate, place: Place, isTaken: boolean, turns?: string[], name = ''): Promise<void> {
      const leave = await gate.enter(ten, never, Infinity, place)
      turns?.push(name)
      await Bun.sleep(1)
      place.isRefused = false
      if (!isTaken) gate.refused(place, null)
      leave()
    }

    test('everybody pauses, twice as long each time, and half as long again when work got done; those that were refused together count once', async () => {
      const gate = new Gate('the system')
      const places: Place[] = [{}, {}, {}]
      const leaves = await Promise.all(places.map((place) => gate.enter(ten, never, Infinity, place)))
      let began = performance.now()
      const pauses: number[] = []
      const refuse = (place: Place, leave: () => void): void => {
        gate.refused(place, null)
        leave()
        gate.over(place)
      }
      places.forEach((place, at) => refuse(place, leaves[at]!))
      const pause = async (place: Place): Promise<() => void> => {
        const leave = await gate.enter(ten, never, Infinity, place)
        pauses.push(performance.now() - began)
        began = performance.now()
        return leave
      }
      for (const place of [{}, {}] as Place[]) refuse(place, await pause(place))
      // this one gets done, and the one after it is refused
      const good: Place = {}
      ;(await pause(good))()
      gate.over(good)
      const last: Place = {}
      refuse(last, await gate.enter(ten, never, Infinity, last))
      await pause({})
      expect(pauses).toHaveLength(4)
      for (const [at, least] of [250, 500, 1_000, 1_000].entries()) {
        expect(pauses[at]!).toBeGreaterThanOrEqual(least - 5)
        expect(pauses[at]!).toBeLessThan(least * 1.8)
      }
    })

    test('one piece of work goes on alone until it is over, then two, and so on until there are as many as before', async () => {
      const gate = new Gate('the system')
      const turns: string[] = []
      const work = async (name: string): Promise<void> => {
        const place: Place = {}
        for (let at = 1; at <= 3; at++) {
          await call(gate, place, true, turns, `${name}${at}`)
          // it does something with the answer, and nobody takes its place meanwhile
          await Bun.sleep(3)
        }
        gate.over(place)
      }
      const refused: Place = {}
      await call(gate, refused, false)
      gate.over(refused)
      await Promise.all(['a', 'b', 'c', 'd', 'e', 'f'].map(work))
      expect(turns.slice(0, 3)).toEqual(['a1', 'a2', 'a3'])
      expect(turns.slice(3, 9).sort()).toEqual(['b1', 'b2', 'b3', 'c1', 'c2', 'c3'])
      expect(turns.slice(9, 12).sort()).toEqual(['d1', 'e1', 'f1'])
      expect(turns).toHaveLength(18)
    })

    test('work that was refused makes no room, and neither does work that never had its turn', async () => {
      const gate = new Gate('the system')
      const first: Place = {}
      await call(gate, first, false)
      gate.over(first)
      gate.over({})
      const [second, third]: Place[] = [{}, {}]
      const leave = await gate.enter(ten, never, Infinity, second)
      expect(await gate.enter(ten, never, 30, third).catch((error: unknown) => error)).toMatchObject({
        kind: 'not_sent', code: 'too_many_calls', message: 'The system was not called: it has said that it is asked too much, and other work was first. Its turn did not come within 30 milliseconds.',
      })
      leave()
      // the second one is not over, so the third one still waits for it
      await expect(gate.enter(ten, never, 30, third)).rejects.toThrow('other work was first')
      gate.over(second!)
      ;(await gate.enter(ten, never, 30, third))()
    })

    test('a time that the system names is the pause, and one piece of work goes first after it too', async () => {
      const gate = new Gate('the system')
      const [first, second]: Place[] = [{}, {}]
      const leave = await gate.enter(ten, never, Infinity, first)
      const began = performance.now()
      gate.refused(first!, 60)
      leave()
      ;(await gate.enter(ten, never, Infinity, first))()
      expect(performance.now() - began).toBeGreaterThanOrEqual(55)
      expect(performance.now() - began).toBeLessThan(240)
      await expect(gate.enter(ten, never, 30, second)).rejects.toThrow('other work was first')
    })

    test('it is one part of the system that is asked too much: the calls to the others go on, also those of the same work, until the system names a time', async () => {
      const gate = new Gate('the system')
      const [first, second]: Place[] = [{}, {}]
      const leave = await gate.enter(ten, never, Infinity, first, 'tables')
      gate.refused(first!, null, 'tables')
      leave()
      const began = performance.now()
      // it stands before the others in the line
      const waits = gate.enter(ten, never, Infinity, first, 'tables')
      for (const place of [first, second]) (await gate.enter(ten, never, 30, place, 'mails'))()
      expect(performance.now() - began).toBeLessThan(100)
      ;(await waits)()
      expect(performance.now() - began).toBeGreaterThanOrEqual(245)
      await expect(gate.enter(ten, never, 30, second, 'tables')).rejects.toThrow('other work was first')

      const before = performance.now()
      gate.refused(first!, 60, 'tables')
      ;(await gate.enter(ten, never, Infinity, second, 'mails'))()
      expect(performance.now() - before).toBeGreaterThanOrEqual(55)
    })

    test('the next work for the same thing keeps the turn of the one before, and does not stand behind everybody who came since', async () => {
      const gate = new Gate('the system')
      const [refused, first] = [gate.placeOf(undefined), gate.placeOf('row 1')]
      const leaves = [await gate.enter(ten, never, Infinity, refused), await gate.enter(ten, never, Infinity, first)]
      gate.refused(refused, 20)
      leaves[1]!()
      gate.over(first)
      const turns: string[] = []
      const wait = async (name: string, place: Place): Promise<void> => {
        const leave = await gate.enter(ten, never, Infinity, place)
        turns.push(name)
        leave()
        gate.over(place)
      }
      const all = [wait('row 2', gate.placeOf('row 2')), wait('row 3', gate.placeOf('row 3')), wait('row 1', gate.placeOf('row 1'))]
      leaves[0]!()
      gate.over(refused)
      await Promise.all(all)
      expect(turns).toEqual(['row 1', 'row 2', 'row 3'])
    })

    test('work with very many calls does not keep the others out', async () => {
      const gate = new Gate('the system')
      const long: Place = {}
      await call(gate, long, false)
      for (let at = 1; at < 20; at++) await call(gate, long, true)
      ;(await gate.enter(ten, never, 30, {}))()
    })
  })
})
