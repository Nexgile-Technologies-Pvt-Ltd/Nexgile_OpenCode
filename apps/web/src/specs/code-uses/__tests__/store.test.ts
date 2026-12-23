/**
 * DBR-4: a question about uses while it is open. It wakes nothing by itself, waits for a machine that a person started and
 * for a first graph, reads the next page of the same graph, and drops an answer that a newer question has overtaken.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type CodeUsesAnswer, type CodeUsesQuery } from '@nexgile/platform-client'
import { ASK_AGAIN_LATER_MS, ASK_AGAIN_MS, ASK_AGAIN_SOON, UsesStore, type UsesClient } from '../store'
import { answered, REPOSITORY, oneUse, USES } from './fixtures'

type Reply = CodeUsesAnswer | Error | Promise<CodeUsesAnswer>
const QUERY: CodeUsesQuery = { repository: REPOSITORY, symbol: 'employees' }
const refused = (status: number, code: string) => new PlatformApiError({ status, code, message: 'for the log', details: {}, requestId: 'r' } as never)

function setup(replies: Reply[], start: () => Promise<unknown> = async () => ({ state: 'starting' })) {
  const asked: CodeUsesQuery[] = []
  const starts: unknown[] = []
  const timers: Array<{ ms: number; run(): void }> = []
  const clock = {
    time: 1_000_000,
    away: false,
    now: () => clock.time,
    hidden: () => clock.away,
    after: (ms: number, run: () => void) => {
      const timer = { ms, run }
      timers.push(timer)
      return () => void timers.splice(timers.indexOf(timer), timers.includes(timer) ? 1 : 0)
    },
  }
  const client = {
    call: (async (id: string, input: { params: unknown; query?: CodeUsesQuery }) => {
      if (id === 'specs.codeUses.start') {
        starts.push(input.params)
        return start()
      }
      asked.push(input.query!)
      const reply = replies.length > 1 ? replies.shift()! : replies[0]!
      if (reply instanceof Error) throw reply
      return reply
    }) as unknown as UsesClient['call'],
  }
  const store = new UsesStore(client, { orgId: 'o', projectId: 'p' }, QUERY, clock)
  /** Lets the time of the one timer pass. */
  const wait = async () => {
    expect(timers).toHaveLength(1)
    const { ms, run } = timers.shift()!
    clock.time += ms
    run()
    await settled()
    return ms
  }
  return { store, asked, starts, timers, clock, wait }
}
const settled = () => new Promise((done) => setTimeout(done, 0))

describe('a question', () => {
  test('is asked once, and an agent that sleeps is left asleep', async () => {
    const { store, asked, starts, timers } = setup([{ state: 'asleep' }])
    expect(store.getSnapshot()).toMatchObject({ answer: null, asking: true })
    await store.ask()
    expect(store.getSnapshot()).toMatchObject({ answer: { state: 'asleep' }, asking: false, problem: null })
    expect([asked.length, starts.length, timers.length]).toEqual([1, 0, 0])
  })
  test('Start wakes it, and the question is asked until the uses are there', async () => {
    const { store, starts, wait, timers } = setup([{ state: 'asleep' }, { state: 'asleep' }, { state: 'starting' }, { state: 'building', current: 1, total: 9 }, answered()])
    await store.ask()
    await store.start()
    expect(starts).toEqual([{ orgId: 'o', projectId: 'p' }])
    expect(store.getSnapshot().answer).toEqual({ state: 'starting' })
    // just started, and still read as asleep: no second Start is offered
    expect(await wait()).toBe(ASK_AGAIN_MS)
    expect(store.getSnapshot().answer).toEqual({ state: 'starting' })
    await wait()
    await wait()
    expect(store.getSnapshot().answer).toEqual({ state: 'building', current: 1, total: 9 })
    await wait()
    expect(store.getSnapshot().uses).toEqual(USES)
    expect(timers).toHaveLength(0)
  })
  test('one that stays asleep after a minute offers Start again', async () => {
    const { store, wait, timers } = setup([{ state: 'asleep' }])
    await store.start()
    for (let i = 0; i < 11; i++) await wait()
    expect(store.getSnapshot().answer).toEqual({ state: 'starting' })
    await wait()
    expect(store.getSnapshot().answer).toEqual({ state: 'asleep' })
    expect(timers).toHaveLength(0)
  })
  test('after two minutes it asks more seldom, and not at all while nobody looks', async () => {
    const { store, wait, asked, clock } = setup([{ state: 'building', current: 1, total: 9 }])
    await store.ask()
    for (let i = 0; i < ASK_AGAIN_SOON; i++) expect(await wait()).toBe(ASK_AGAIN_MS)
    expect(await wait()).toBe(ASK_AGAIN_LATER_MS)
    const before = asked.length
    clock.away = true
    await wait()
    await wait()
    expect(asked).toHaveLength(before)
    clock.away = false
    await wait()
    expect(asked).toHaveLength(before + 1)
    store.stop()
  })
  test('a second press on Start while the first is on its way does nothing', async () => {
    let done = (_: unknown) => {}
    const { store, starts } = setup([{ state: 'asleep' }], () => new Promise((resolve) => (done = resolve)))
    const first = store.start()
    void store.start()
    expect(starts).toHaveLength(1)
    expect(store.getSnapshot().starting).toBe(true)
    done({})
    await first
    expect(store.getSnapshot().starting).toBe(false)
    store.stop()
  })
  test('a refused Start says why and keeps the button', async () => {
    const { store, timers } = setup([{ state: 'asleep' }], async () => { throw refused(402, 'quota_exceeded') })
    await store.ask()
    await store.start()
    expect(store.getSnapshot()).toMatchObject({ answer: { state: 'asleep' }, starting: false, problem: { key: 'specs.codeUses.errors.plan' } })
    expect(timers).toHaveLength(0)
  })
  test('a refused question says why; one that did not get through while waiting is asked again', async () => {
    const no = setup([refused(404, 'not_found')])
    await no.store.ask()
    expect(no.store.getSnapshot()).toMatchObject({ answer: null, asking: false, problem: { key: 'specs.codeUses.errors.disconnected' } })
    const waits = setup([{ state: 'starting' }, refused(503, 'unavailable'), answered()])
    await waits.store.ask()
    await waits.wait()
    expect(waits.store.getSnapshot()).toMatchObject({ answer: { state: 'starting' }, problem: null })
    await waits.wait()
    expect(waits.store.getSnapshot().answer?.state).toBe('answered')
    const gone = setup([{ state: 'starting' }, refused(404, 'not_found')])
    await gone.store.ask()
    await gone.wait()
    expect(gone.store.getSnapshot()).toMatchObject({ answer: null, problem: { key: 'specs.codeUses.errors.disconnected' } })
    expect(gone.timers).toHaveLength(0)
  })
  test('a machine that has just started may answer too late three times in a row before the page says so', async () => {
    const late: CodeUsesAnswer = { state: 'unavailable', reason: 'timeout' }
    const slow = setup([{ state: 'starting' }, late, late, { state: 'building', current: 1, total: 9 }, late, late, late, answered()])
    await slow.store.ask()
    for (const state of ['starting', 'starting', 'building', 'building', 'building', 'building', 'answered']) {
      await slow.wait()
      expect(slow.store.getSnapshot().answer?.state).toBe(state as never)
    }
    const stuck = setup([{ state: 'starting' }, late])
    await stuck.store.ask()
    for (let i = 0; i < 4; i++) await stuck.wait()
    expect(stuck.store.getSnapshot().answer).toEqual(late)
    expect(stuck.timers).toHaveLength(0)
    // asked by a person, it says so at once
    const pressed = setup([late])
    await pressed.store.ask()
    expect(pressed.store.getSnapshot().answer).toEqual(late)
  })
  test('closed: nothing more is asked, and an answer on its way is dropped', async () => {
    let done = (_: CodeUsesAnswer) => {}
    const { store, timers } = setup([new Promise<CodeUsesAnswer>((resolve) => (done = resolve))])
    const asking = store.ask()
    store.stop()
    done({ state: 'starting' })
    await asking
    expect(store.getSnapshot().answer).toBeNull()
    expect(timers).toHaveLength(0)
  })
})

describe('pages and filters', () => {
  const page = (from: number, count: number) => Array.from({ length: count }, (_, i) => oneUse({ line: from + i + 1 }))
  test('Show more reads on where the list ends', async () => {
    const { store, asked } = setup([answered({ uses: page(0, 200), total: 450 }), answered({ uses: page(200, 200), total: 450 }), answered({ uses: page(400, 50), total: 450 })])
    await store.ask()
    await store.more()
    await store.more()
    expect(asked.map((q) => q.offset)).toEqual([undefined, 200, 400])
    expect(store.getSnapshot().uses.map((u) => u.line)).toEqual(Array.from({ length: 450 }, (_, i) => i + 1))
  })
  test('a double press reads one page', async () => {
    const { store, asked } = setup([answered({ uses: page(0, 200), total: 450 }), answered({ uses: page(200, 200), total: 450 })])
    await store.ask()
    await Promise.all([store.more(), store.more()])
    expect(asked).toHaveLength(2)
    expect(store.getSnapshot().uses).toHaveLength(400)
  })
  test('a graph built again between two pages is read from the start', async () => {
    const newer = { commit: 'beef'.repeat(10), builtAt: '2026-12-22T11:00:00.000Z', files: 13, newer: false }
    const { store, asked } = setup([answered({ uses: page(0, 200), total: 450 }), answered({ uses: page(200, 200), total: 451, graph: newer }), answered({ uses: page(0, 200), total: 451, graph: newer })])
    await store.ask()
    await store.more()
    expect(asked.map((q) => q.offset)).toEqual([undefined, 200, undefined])
    expect(store.getSnapshot().uses).toHaveLength(200)
    expect(store.getSnapshot().answer).toMatchObject({ total: 451, graph: newer })
  })
  test('a page that fails keeps the list, and can be asked for again', async () => {
    const { store } = setup([answered({ uses: page(0, 200), total: 450 }), refused(503, 'unavailable'), answered({ uses: page(200, 200), total: 450 })])
    await store.ask()
    await store.more()
    expect(store.getSnapshot()).toMatchObject({ asking: false, problem: { key: 'specs.project.errors.unavailable' } })
    expect(store.getSnapshot().uses).toHaveLength(200)
    await store.more()
    expect(store.getSnapshot()).toMatchObject({ problem: null })
    expect(store.getSnapshot().uses).toHaveLength(400)
  })
  test('another filter keeps what is shown until its answer is there; the last one pressed wins', async () => {
    let slow = (_: CodeUsesAnswer) => {}
    const { store, asked } = setup([answered(), new Promise<CodeUsesAnswer>((resolve) => (slow = resolve)), answered({ uses: [USES[0]!], total: 1 })])
    await store.ask()
    const reads = store.filter({ ...QUERY, kind: 'reads' })
    expect(store.getSnapshot()).toMatchObject({ asking: true })
    expect(store.getSnapshot().uses).toEqual(USES)
    await store.filter({ ...QUERY, kind: 'writes' })
    slow(answered({ uses: [USES[1]!], total: 1 }))
    await reads
    expect(asked.map((q) => q.kind)).toEqual([undefined, 'reads', 'writes'])
    expect(store.getSnapshot().uses).toEqual([USES[0]!])
  })
})
