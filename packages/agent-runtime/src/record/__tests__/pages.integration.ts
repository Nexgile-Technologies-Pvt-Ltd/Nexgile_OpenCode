/** Pages of the record that fit into the memory of the Runtime, however large the events are (#1650), on PostgreSQL. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { RunEvent, RunScope } from '../../contracts/index.ts'
import { destroyCaseKey, listRunEventsWithin } from '../../store/index.ts'
import { randomFrom } from '../../testing/index.ts'
import type { PageEvent } from '../run-record.ts'
import { finished, type RecordWorld, recordWorld, step } from './db.ts'

let w: RecordWorld
beforeAll(async () => {
  w = await recordWorld()
})
afterAll(() => w?.drop())

const kB = 1_000
const textOf = (bytes: number, sign = 'x') => sign.repeat(Math.round(bytes / Buffer.byteLength(sign)))
/** A run with an event for each of these sizes, in bytes. */
async function runWith(sizes: readonly number[], sign?: string): Promise<RunScope & { at: { areaId: string; runId: string } }> {
  const scope = await w.newRun()
  for (const [index, bytes] of sizes.entries()) await w.record.append(finished(scope, `s${index + 1}`, textOf(bytes, sign)))
  return { ...scope, at: { areaId: scope.areaId, runId: scope.runId } }
}
const outputOf = ({ event }: { event: RunEvent | { type: 'newer' } }) => (event as Extract<RunEvent, { type: 'step.finished' }>).output
/** `3` for an event with its values, `-3` for one without them. */
const told = (events: readonly PageEvent[]) => events.map(({ number, leftOutBytes }) => (leftOutBytes === undefined ? number : -number))
const SIZE = { ofOne: 200 * kB, ofAll: 1_000 * kB }

describe('a page', () => {
  test('is the same as before when nothing is large: the events after a number, and whether there are more', async () => {
    const { at } = await runWith([10, 20, 30, 40, 50])
    const all = await w.record.read({ ...at, after: 0, limit: 10 })
    expect(await w.record.page({ ...at, after: 0, limit: 10, size: SIZE })).toEqual({ events: all, isCut: false })
    // as many as there are is no sign that there are more
    expect(await w.record.page({ ...at, after: 0, limit: 5, size: SIZE })).toEqual({ events: all, isCut: false })
    expect(await w.record.page({ ...at, after: 1, limit: 3, size: SIZE })).toEqual({ events: all.slice(1, 4), isCut: true })
    expect(await w.record.page({ ...at, after: 5, limit: 3, size: SIZE })).toEqual({ events: [], isCut: false })
    expect(await w.record.page({ ...at, before: 5, limit: 2, size: SIZE })).toEqual({ events: all.slice(2, 4), isCut: true })
    expect(await w.record.page({ ...at, before: 3, limit: 2, size: SIZE })).toEqual({ events: all.slice(0, 2), isCut: false })
    expect(await w.record.page({ ...at, before: 1, limit: 2, size: SIZE })).toEqual({ events: [], isCut: false })
    expect(await w.record.page({ areaId: 'finance', runId: 'nowhere', after: 0, limit: 2, size: SIZE })).toEqual({ events: [], isCut: false })
    expect(await w.record.page({ ...at, areaId: 'sales', after: 0, limit: 2, size: SIZE })).toEqual({ events: [], isCut: false })
  })

  test('leaves the values of a very large event where they are, and says how large they are', async () => {
    const { at } = await runWith([10, 5_000 * kB, 20])
    const { events, isCut } = await w.record.page({ ...at, after: 0, limit: 10, size: SIZE })
    expect(isCut).toBe(false)
    expect(told(events)).toEqual([1, -2, 3])
    const [large, whole] = [events[1]!, (await w.record.read({ ...at, after: 1, limit: 1 }))[0]!]
    // everything else of it stands there: who, when, which step, and its place in the chain
    expect(large).toEqual({ ...whole, event: { ...whole.event, output: null }, leftOutBytes: large.leftOutBytes } as PageEvent)
    expect(large.leftOutBytes).toBeGreaterThan(5_000 * kB)
    expect(large.leftOutBytes).toBeLessThan(5_001 * kB)
    // no word that they were deleted: they are there
    expect(large.personalDataDeleted).toBeUndefined()
    // alone it can be read
    const { events: [alone] } = await w.record.page({ ...at, after: 1, limit: 1, size: { ofOne: Number.MAX_SAFE_INTEGER, ofAll: Number.MAX_SAFE_INTEGER } })
    expect(alone).toEqual(whole)
    expect(outputOf(alone!)).toHaveLength(5_000 * kB)
  })

  test('takes no more rows out of the database than it needs, and at least one', async () => {
    const { at } = await runWith(Array.from({ length: 12 }, () => 40 * kB))
    const rows = (from: { after: number } | { before: number }, bytes: number, limit = 10) => w.t.store.inArea(at.areaId, async (tx) => {
      const { rows, isCut } = await listRunEventsWithin(tx, at.runId, { ...from, bytes, limit })
      return [rows.map(({ number }) => number), isCut]
    })
    expect(await rows({ after: 0 }, 100 * kB)).toEqual([[1, 2, 3], true])
    expect(await rows({ before: 13 }, 100 * kB)).toEqual([[10, 11, 12], true])
    expect(await rows({ after: 4 }, 1)).toEqual([[5], true])
    expect(await rows({ after: 11 }, 1)).toEqual([[12], false])
    expect(await rows({ after: 0 }, 9_000 * kB, 4)).toEqual([[1, 2, 3, 4], true])
  })

  test('reads nothing of it from the object store', async () => {
    const { at } = await runWith([300 * kB, 100 * kB])
    const { objects } = w.t.store
    const [get, asked] = [objects.get.bind(objects), [] as string[]]
    objects.get = (key) => {
      asked.push(key)
      return get(key)
    }
    try {
      expect(told((await w.record.page({ ...at, after: 0, limit: 10, size: SIZE })).events)).toEqual([-1, 2])
      expect(asked).toHaveLength(1)
      expect(await w.record.withNumbers({ ...at, numbers: [1], size: SIZE })).toMatchObject([{ number: 1, leftOutBytes: expect.any(Number) }])
      expect(asked).toHaveLength(1)
    } finally {
      objects.get = get
    }
  })

  test('says of an event whose values the object store has lost that they are, and shows the others', async () => {
    const { at, ...scope } = await runWith([10, 150 * kB, 20])
    const many = { ...finished(scope, 'many', 'x').event, observationIds: Array.from({ length: 3_000 }, () => crypto.randomUUID()) } as RunEvent
    await w.record.append({ scope, eventKey: 'many', actor: { kind: 'system' }, event: many })
    const [first, large, third, last] = await w.record.read({ ...at, after: 0, limit: 10 })
    const page = async () => (await w.record.page({ ...at, after: 0, limit: 10, size: SIZE })).events
    await w.t.store.objects.deleteUnder(`${at.areaId}/runs/${at.runId}/`)
    // the personal fields are empty, and nobody is told that somebody has deleted them
    const without = { ...large, event: { ...large!.event, output: null }, isLost: true } as PageEvent
    expect(await page()).toEqual([first, without, third, last] as PageEvent[])
    // whoever needs the values gets the error, and never an event that says nothing of it
    await expect(w.record.read({ ...at, after: 0, limit: 10 })).rejects.toThrow('the object store has no bytes')
    await expect(w.record.withNumbers({ ...at, numbers: [2], size: SIZE })).rejects.toThrow('the object store has no bytes')

    await w.t.store.objects.deleteUnder(`${at.areaId}/records/${at.runId}/`)
    const { event: _, ...rest } = last!
    expect(await page()).toEqual([first, without, third, { ...rest, event: { type: 'newer', v: 0, wrote: { type: 'step.finished', v: 1 }, fields: {}, personal: null }, isLost: true }] as PageEvent[])
    // somebody deletes the personal data of the case meanwhile, and its large values with it
    await w.t.store.inArea(at.areaId, (tx) => destroyCaseKey(tx, scope.caseId, w.clock.now()))
    expect((await page()).map(({ isLost = false, personalDataDeleted = false }) => [isLost, personalDataDeleted])).toEqual([[false, true], [false, true], [false, true], [true, false]])
  })

  test.each([['in the object store', 150], ['in the rows', 50]])('ends when it is full, with events %s of %i kB, and the next one goes on behind it', async (_, size) => {
    const { at } = await runWith(Array.from({ length: 30 }, () => size * kB))
    const seen: number[] = []
    let pages = 0
    for (let after = 0; ; pages++) {
      const { events, isCut } = await w.record.page({ ...at, after, limit: 100, size: SIZE })
      const bytes = events.reduce((sum, event) => sum + String(outputOf(event)).length, 0)
      expect(bytes).toBeLessThan(SIZE.ofAll + 160 * kB)
      expect(events.length).toBeGreaterThan(0)
      seen.push(...told(events))
      if (!isCut) break
      expect(bytes).toBeGreaterThan(SIZE.ofAll - 160 * kB)
      after = events.at(-1)!.number
    }
    expect(seen).toEqual(Array.from({ length: 30 }, (_one, index) => index + 1))
    expect(pages).toBe(size === 150 ? 4 : 1)
    // from the end it keeps the newest ones
    const { events, isCut } = await w.record.page({ ...at, before: 31, limit: 100, size: SIZE })
    expect(isCut).toBe(true)
    expect(events.at(-1)!.number).toBe(30)
    expect(told(events)).toEqual(Array.from({ length: events.length }, (_one, index) => 31 - events.length + index))
  })

  test('counts bytes and not signs: a text in Japanese is three times as large', async () => {
    const { at } = await runWith([150 * kB, 250 * kB], '請')
    const { events } = await w.record.page({ ...at, after: 0, limit: 10, size: SIZE })
    expect(told(events)).toEqual([1, -2])
    expect(outputOf(events[0]!)).toBe('請'.repeat(50 * kB))
  })

  test('always has at least one event, also when that alone is more than a page', async () => {
    const { at } = await runWith([150 * kB, 150 * kB])
    expect(await w.record.page({ ...at, after: 0, limit: 10, size: { ofOne: 200 * kB, ofAll: 1 } })).toMatchObject({ events: [{ number: 1 }], isCut: true })
    expect(await w.record.page({ ...at, before: 3, limit: 10, size: { ofOne: 200 * kB, ofAll: 1 } })).toMatchObject({ events: [{ number: 2 }], isCut: true })
  })

  test('what is not personal counts too: a step that rests on 5,000 reads', async () => {
    const scope = await w.newRun()
    const observationIds = Array.from({ length: 5_000 }, (_, index) => `observation-${String(index).padStart(28, '0')}`)
    for (let index = 0; index < 10; index++) {
      const { event, ...input } = finished(scope, `s${index}`, 'done')
      await w.record.append({ ...input, event: { ...event, observationIds } as RunEvent })
    }
    const { events, isCut } = await w.record.page({ areaId: 'finance', runId: scope.runId, after: 0, limit: 100, size: SIZE })
    expect([told(events), isCut]).toEqual([[1, 2, 3, 4, 5], true])
  })

  test('after the personal data was deleted, it says that and nothing of a size', async () => {
    const { at, caseId } = await runWith([10, 5_000 * kB])
    await w.t.store.inArea('finance', (tx) => destroyCaseKey(tx, caseId, w.clock.now()))
    const { events } = await w.record.page({ ...at, after: 0, limit: 10, size: SIZE })
    expect(events).toMatchObject([{ personalDataDeleted: true, event: { output: null } }, { personalDataDeleted: true, event: { output: null } }])
    expect(told(events)).toEqual([1, 2])
  })

  test('100 made-up runs, read in pages of any size from both ends, give every event once and in its order', async () => {
    const random = randomFrom(1_650)
    for (let story = 0; story < 100; story++) {
      const sizes = Array.from({ length: 1 + random.below(12) }, () => random.pick([5, 300, 40 * kB, 70 * kB, 199 * kB, 260 * kB]))
      const { at } = await runWith(sizes)
      const size = { ofOne: random.pick([1 * kB, 100 * kB, 200 * kB]), ofAll: random.pick([1, 50 * kB, 250 * kB, 5_000 * kB]) }
      const limit = random.pick([1, 2, 5, 100])
      const isUp = random.below(2) === 0
      const seen: PageEvent[] = []
      for (;;) {
        const { events, isCut } = await w.record.page({ ...at, limit, size, ...(isUp ? { after: seen.at(-1)?.number ?? 0 } : { before: seen[0]?.number ?? sizes.length + 1 }) })
        if (isUp) seen.push(...events)
        else seen.unshift(...events)
        // `isCut` is always true to what is there
        expect([story, isCut]).toEqual([story, isUp ? (seen.at(-1)?.number ?? 0) < sizes.length : (seen[0]?.number ?? 1) > 1])
        if (!isCut) break
      }
      expect([story, seen.map(({ number }) => number)]).toEqual([story, sizes.map((_, index) => index + 1)])
      for (const event of seen) {
        const bytes = sizes[event.number - 1]!
        // the sizes lie far enough from the limits that the signs around the text do not matter
        if (event.leftOutBytes === undefined) expect([story, String(outputOf(event)).length, bytes <= size.ofOne]).toEqual([story, bytes, true])
        else expect([story, outputOf(event), bytes > size.ofOne, Math.round(event.leftOutBytes / 500)]).toEqual([story, null, true, Math.round((bytes + 60) / 500)])
      }
    }
  }, 60_000)
})

describe('the ones with their numbers', () => {
  test('are all there, in their order, and the older ones without their values when there is no more room', async () => {
    const { at } = await runWith([10, ...Array.from({ length: 8 }, () => 190 * kB), 20])
    const events = await w.record.withNumbers({ ...at, numbers: [9, 1, 3, 4, 5, 6, 7, 8, 10, 77], size: SIZE })
    // five of 190 kB fit into 1,000 kB, the newest first, and the small ones always
    expect(told(events)).toEqual([1, -3, -4, 5, 6, 7, 8, 9, 10])
    expect(await w.record.withNumbers({ ...at, numbers: [], size: SIZE })).toEqual([])
    expect(await w.record.withNumbers({ areaId: 'finance', runId: 'nowhere', numbers: [1], size: SIZE })).toEqual([])
    // only when it was, and nothing of its values
    expect(await w.record.withNumbers({ ...at, numbers: [10], size: { ofOne: 0, ofAll: 0 } })).toMatchObject([{ number: 10, at: '2027-01-04T09:00:00.000Z', event: { output: null } }])
  })
})

describe('one after the other', () => {
  test('gives every event of a long run, each with all of its values, and what came meanwhile', async () => {
    const scope = await w.newRun()
    for (let index = 0; index < 1_203; index++) await w.record.append(step(scope, `s${index}`))
    const seen: number[] = []
    for await (const { number } of w.record.each({ areaId: 'finance', runId: scope.runId })) {
      seen.push(number)
      if (number === 1_203) await w.record.append(finished(scope, 'late', 'x'))
    }
    expect(seen).toEqual(Array.from({ length: 1_204 }, (_, index) => index + 1))
    const rest: number[] = []
    for await (const { number } of w.record.each({ areaId: 'finance', runId: scope.runId, after: 1_202 })) rest.push(number)
    expect(rest).toEqual([1_203, 1_204])
    for await (const _ of w.record.each({ areaId: 'finance', runId: 'nowhere' })) throw new Error('there is no such run')
  }, 30_000)

  test('holds one large event at a time', async () => {
    const { at } = await runWith(Array.from({ length: 6 }, () => 6_000 * kB))
    const { objects } = w.t.store
    const get = objects.get.bind(objects)
    let [asked, given] = [0, 0]
    objects.get = (key) => {
      asked++
      return get(key)
    }
    try {
      for await (const event of w.record.each(at)) {
        given++
        expect(outputOf(event)).toHaveLength(6_000 * kB)
        // the next one is read when somebody asks for it
        expect(asked).toBe(given)
      }
    } finally {
      objects.get = get
    }
    expect(given).toBe(6)
  }, 30_000)
})
