/**
 * Several copies of the Runtime share the browsers of an account outside (APP-4, #2149), on PostgreSQL. The browsers here are made up: they count what is done with
 * them. With real ones: apps/agent-runtime/src/__tests__/computers.integration.ts and browsers-killed.integration.ts.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { getEventListeners } from 'node:events'
import { SQL } from 'bun'
import { ComputerKeeper } from '../../box/computers.ts'
import type { BoxLimits, ComputerAsk, ComputerCall } from '../../contracts/index.ts'
import type { RuntimeKeys } from '../../record/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { OutsideComputers, type OutsideComputersOptions } from '../index.ts'

const KEYS: RuntimeKeys = { current: 'one', keys: new Map([['one', new Uint8Array(32).fill(7)]]) }
const LIMITS: BoxLimits = { seconds: 60, memory: 1e9, processes: 64, disk: 1e8, output: 1e6, files: 50 }
const SECRET = 'what-a-person-has-typed-4711'
let t: TestStore
let sql: SQL
/** What was done, whoever asked for it. */
const done: string[] = []
/** The browsers that are open now. */
const open = new Set<string>()
let begun = 0
const said: string[] = []
const copies: Copy[] = []

const answerTo = (key: string, text: string) => ({
  key, end: 'done', why: null, asks: null, page: { address: 'https://portal.example.test/', title: 'A page', text, controls: [], tabs: [], here: 1 },
  sight: { png: Buffer.alloc(300_000, 7).toString('base64'), width: 10, height: 10, mark: null, words: [], isCut: false }, focus: null, file: null, refused: [], notes: [], hadUnseen: false, saved: { cookies: [SECRET] },
})

/** A copy of the Runtime with the browsers that it has begun. */
class Copy {
  readonly outside: OutsideComputers
  keeper: ComputerKeeper | null
  /** `without`: the first transaction of each of these names finds no database. */
  constructor({ beginsIn = 0, times = {}, without = [] }: { beginsIn?: number; times?: OutsideComputersOptions['times']; without?: string[] } = {}) {
    this.keeper = this.newKeeper(beginsIn)
    const inArea: TestStore['store']['inArea'] = async (area, work, name) => {
      if (without.includes(name ?? '')) throw new Error(`no database for ${without.splice(without.indexOf(name ?? ''), 1)}`)
      return t.store.inArea(area, work, name)
    }
    this.outside = new OutsideComputers({
      store: Object.assign(Object.create(t.store) as TestStore['store'], { inArea }), databaseUrl: t.ownerUrl, keys: KEYS, keeperOf: () => this.keeper,
      log: { info: (event) => void said.push(event), warn: (event, details) => void said.push(`${event} ${JSON.stringify(details)}`) },
      times: { holdSeconds: 2, everyMs: 200, lookMs: 300, openMs: 5_000, ...times },
    })
    copies.push(this)
  }
  newKeeper(beginsIn = 0): ComputerKeeper {
    let nth = 0
    return new ComputerKeeper({
      limits: LIMITS, log: { info: () => {} },
      boxes: {
        async hold(_call, { output, ended }) {
          const name = `browser-${++begun}-${++nth}`
          await Bun.sleep(beginsIn)
          open.add(name)
          const say = (what: object) => output(Buffer.from(`${JSON.stringify(what)}\n`))
          let isFirst = true
          return {
            input(line) {
              const ask = JSON.parse(Buffer.from(line).toString()) as { key: string; do: string; text?: string }
              if (isFirst) {
                isFirst = false
                return say({ ready: true })
              }
              done.push(ask.key)
              setTimeout(() => open.has(name) && say(answerTo(ask.key, `${name} did ${ask.do}`)), ask.text === 'slow' ? 60_000 : 30)
            },
            async end() {
              if (open.delete(name)) ended()
            },
          }
        },
      },
    })
  }
  get there() {
    return this.outside.of('finance', 'browserbase')
  }
  start(): this {
    this.outside.start()
    return this
  }
}

beforeAll(async () => {
  t = await createTestStore({ connections: 10 })
  sql = new SQL(t.ownerUrl, { max: 2 })
})
afterEach(async () => {
  for (const one of copies.splice(0)) await one.outside.stop()
  expect([open.size, ...(await rows())]).toEqual([0, 0, 0])
  expect(said.filter((one) => one.includes('not_'))).toEqual([])
  done.length = 0
  said.length = 0
})
afterAll(async () => {
  await sql?.end()
  await t?.drop()
})

const rows = async (): Promise<[computers: number, acts: number]> => {
  const [row] = await sql`select (select count(*)::int from outside_computers) as computers, (select count(*)::int from outside_computer_acts) as acts`
  return [row.computers, row.acts]
}
let count = 0
const call = (): ComputerCall => ({ id: `step-${++count}`, sites: ['portal.example.test'], never: [], forms: [], free: [], language: null, saved: null, keepSeconds: 60 })
const LOOK: ComputerAsk = { do: 'look', by: 'agent' }
const TYPE = (text: string): ComputerAsk => ({ do: 'type', text, by: 'person' })

describe('a browser outside that several copies want', () => {
  test('is driven by the copy that has begun it, whichever is asked, and each act is done once', async () => {
    const [one, two] = [new Copy().start(), new Copy().start()]
    const its = call()
    expect(await one.there.open(its)).toMatchObject({ kind: 'open', isNew: true })
    expect(await two.there.open(its)).toEqual({ kind: 'open', isNew: false, startMs: 0 })
    expect([await one.there.isOpen(its.id), await two.there.isOpen(its.id), await two.there.isOpen('another')]).toEqual([true, true, false])
    const from = performance.now()
    const there = await two.there.act(its.id, 'a', TYPE(SECRET))
    expect(there).toMatchObject({ kind: 'said', page: { text: expect.stringMatching(/^browser-\d+-1 did type$/) }, saved: JSON.stringify({ cookies: [SECRET] }), sight: { picture: expect.any(Uint8Array) } })
    // through the messages of the database, and not only at the next look
    expect(performance.now() - from).toBeLessThan(250)
    // the same act again, from both sides and at once, is the same answer
    const again = await Promise.all([one, two, two, one].map((copy) => copy.there.act(its.id, 'a', TYPE(SECRET))))
    for (const answer of again) expect(answer).toEqual(there)
    await Promise.all([one, two, two].map((copy) => copy.there.act(its.id, 'b', LOOK)))
    expect(done).toEqual(['a', 'b'])
    // an answer that was fetched lies there no longer
    expect(await rows()).toEqual([1, 0])
    await two.there.close(its.id)
    for (const last = performance.now() + 3_000; open.size > 0 && performance.now() < last; ) await Bun.sleep(10)
    expect(open.size).toBe(0)
  }, 15_000)

  test('what goes from one to the other stands there encrypted, and another area finds nothing', async () => {
    const [one, two] = [new Copy(), new Copy()]
    const its = call()
    await one.there.open(its)
    const asking = two.there.act(its.id, 'a', TYPE(SECRET))
    for (const last = performance.now() + 3_000; (await rows())[1] === 0 && performance.now() < last; ) await Bun.sleep(10)
    const texts = JSON.stringify(await sql`select a::text as act, c::text as computer from outside_computer_acts a, outside_computers c`)
    expect(texts).not.toContain(SECRET)
    expect(texts).not.toContain(Buffer.from(SECRET).toString('hex'))
    const sales = two.outside.of('sales', 'browserbase')
    expect(await sales.isOpen(its.id)).toBe(false)
    expect(await sales.act(its.id, 'x', LOOK)).toMatchObject({ kind: 'gone' })
    await sales.close(its.id)
    one.start()
    expect(await asking).toMatchObject({ kind: 'said' })
    expect(done).toEqual(['a'])
  }, 15_000)

  test('two copies that begin the same one at the same moment have one', async () => {
    const all = [new Copy({ beginsIn: 300 }).start(), new Copy({ beginsIn: 300 }).start(), new Copy({ beginsIn: 300 }).start()]
    const its = call()
    const before = begun
    const opened = await Promise.all(all.map((copy) => copy.there.open(its)))
    expect(opened.map((one) => one.kind === 'open' && one.isNew).sort()).toEqual([false, false, true])
    expect([begun - before, open.size]).toEqual([1, 1])
  }, 15_000)

  test('of a copy that was killed is gone for whoever waits, and the next one begins another', async () => {
    // it never says that it lives, as one that was killed right after it had begun
    const [killed, two] = [new Copy(), new Copy().start()]
    const its = call()
    await killed.there.open(its)
    const from = performance.now()
    expect(await two.there.act(its.id, 'a', LOOK)).toEqual({ kind: 'gone', why: 'The browser of the computer ended.' })
    expect(performance.now() - from).toBeLessThan(4_000)
    expect(await two.there.isOpen(its.id)).toBe(false)
    expect(await two.there.open(its)).toMatchObject({ kind: 'open', isNew: true })
    expect(await two.there.act(its.id, 'a', LOOK)).toMatchObject({ kind: 'said' })
    expect(done).toEqual(['a'])
    // one that comes back finds that another has it, and ends its own
    killed.start()
    for (const last = performance.now() + 3_000; open.size > 1 && performance.now() < last; ) await Bun.sleep(10)
    expect(open.size).toBe(1)
    expect(await killed.there.act(its.id, 'b', LOOK)).toMatchObject({ kind: 'said' })
  }, 15_000)

  test('whoever goes away while another copy works for them does not hold it up, and one that ends tells who waits', async () => {
    const [one, two] = [new Copy().start(), new Copy().start()]
    const its = call()
    await one.there.open(its)
    const stop = new AbortController()
    const slow = two.there.act(its.id, 'a', TYPE('slow'), stop.signal).catch((error: Error) => error.message)
    // the browser is at work on it: only then the next act has to wait, and is not done yet when its copy ends
    for (const last = performance.now() + 5_000; !done.includes('a') && performance.now() < last; ) await Bun.sleep(10)
    expect(done).toEqual(['a'])
    stop.abort(new Error('stopped'))
    expect(await slow).toBe('stopped')
    const waits = two.there.act(its.id, 'b', LOOK)
    await Bun.sleep(100)
    await one.outside.stop()
    copies.splice(copies.indexOf(one), 1)
    expect(await waits).toMatchObject({ kind: 'gone' })
    expect(await one.there.open(call())).toMatchObject({ kind: 'refused', code: 'no_box' })
  }, 15_000)

  test('settings that hold no more end it, also in a copy that nobody asks for an act', async () => {
    const [one, two] = [new Copy().start(), new Copy().start()]
    const [first, second] = [call(), call()]
    await one.there.open(first)
    await one.there.open(second)
    one.keeper = one.newKeeper()
    expect(await one.there.act(first.id, 'a', LOOK)).toMatchObject({ kind: 'gone' })
    // the browser ends first, then its row goes
    for (const last = performance.now() + 3_000; (open.size > 0 || (await rows())[0] > 0) && performance.now() < last; ) await Bun.sleep(10)
    expect([open.size, ...(await rows())]).toEqual([0, 0, 0])
    expect(await two.there.act(second.id, 'a', LOOK)).toMatchObject({ kind: 'gone' })
    expect(done).toEqual([])
    // with none at all, nothing begins
    one.keeper = null
    expect(await one.there.open(call())).toEqual({ kind: 'refused', code: 'no_box', message: 'No browser of this area is begun outside of this network now.' })
  }, 15_000)

  test('a copy that looks for weeks, and a question that waits long, leave nothing in the memory each time', async () => {
    const [one, two] = [new Copy({ times: { everyMs: 1 } }).start(), new Copy({ times: { lookMs: 1 } }).start()]
    const its = call()
    await one.there.open(its)
    const asks = new AbortController()
    const waiting = two.there.act(its.id, 'a', TYPE('slow'), asks.signal).catch((error: Error) => error.message)
    for (const last = performance.now() + 5_000; !done.includes('a') && performance.now() < last; ) await Bun.sleep(10)
    await Bun.sleep(300)
    expect(getEventListeners(one.outside['over'].signal, 'abort').length).toBeLessThan(3)
    expect(getEventListeners(asks.signal, 'abort').length).toBeLessThan(5)
    asks.abort(new Error('went away'))
    expect(await waiting).toBe('went away')
    await one.there.close(its.id)
  }, 15_000)

  test('a browser that ends by itself is noticed by its copy, and its row goes', async () => {
    const [one, two] = [new Copy().start(), new Copy().start()]
    const its = call()
    await one.there.open(its)
    await one.keeper!.close(its.id)
    for (const last = performance.now() + 3_000; (await rows())[0] > 0 && performance.now() < last; ) await Bun.sleep(10)
    expect(await rows()).toEqual([0, 0])
    expect(await two.there.isOpen(its.id)).toBe(false)
  }, 15_000)

  test('is the same one for whoever asks for it once more, is ended at once by its own copy, and is another one with other settings', async () => {
    // nothing here looks from time to time: what holds, holds at once
    const one = new Copy()
    const its = call()
    expect(await one.there.open(its)).toMatchObject({ kind: 'open', isNew: true })
    expect(await one.there.open(its)).toMatchObject({ kind: 'open', isNew: false })
    expect([...open]).toHaveLength(1)
    const [before] = open
    one.keeper = one.newKeeper()
    expect(await one.there.open(its)).toMatchObject({ kind: 'open', isNew: true })
    expect([...open]).toHaveLength(1)
    expect(open.has(before!)).toBe(false)
    await one.there.close(its.id)
    expect([open.size, ...(await rows())]).toEqual([0, 0, 0])
    // and one that has ended by itself leaves nothing once somebody has noticed it
    await one.there.open(its)
    await one.keeper.close(its.id)
    expect(await one.there.act(its.id, 'a', LOOK)).toMatchObject({ kind: 'gone' })
    expect(await rows()).toEqual([0, 0])
  }, 15_000)

  test('that another copy begins and never gets ready keeps nobody waiting for ever', async () => {
    const [one, two] = [new Copy({ beginsIn: 1_500 }).start(), new Copy({ times: { openMs: 500 } }).start()]
    const its = call()
    const opening = one.there.open(its)
    for (const last = performance.now() + 3_000; (await rows())[0] === 0 && performance.now() < last; ) await Bun.sleep(5)
    expect(await two.there.open(its)).toEqual({ kind: 'refused', code: 'busy', message: 'Another copy of the Runtime begins this browser, and it is not ready yet.' })
    expect(await opening).toMatchObject({ kind: 'open', isNew: true })
    expect(await two.there.open(its)).toMatchObject({ kind: 'open', isNew: false })
  }, 15_000)

  test('whose beginning or end the database did not hear of blocks nobody: it is ended, and its end is said again', async () => {
    const [one, two] = [new Copy({ without: ['outside.opened', 'outside.forget', 'outside.forget'] }).start(), new Copy().start()]
    // this one keeps the copy at work, so that it goes on to hold all that stands under its name
    await one.there.open(call())
      .catch((error: Error) => expect(error.message).toBe('no database for outside.opened'))
    const other = call()
    expect(await one.there.open(other)).toMatchObject({ kind: 'open', isNew: true })
    const its = call()
    await one.there.open(its)
    await one.there.close(its.id)
    expect([...open]).toHaveLength(1)
    for (const last = performance.now() + 3_000; (await rows())[0] !== 1 && performance.now() < last; ) await Bun.sleep(10)
    expect(await rows()).toEqual([1, 0])
    expect(await two.there.open(its)).toMatchObject({ kind: 'open', isNew: true })
    expect(await two.there.act(its.id, 'a', LOOK)).toMatchObject({ kind: 'said' })
    const lines = said.splice(0)
    expect(lines.filter((text) => text.startsWith('outside_computer_not_noted'))).toHaveLength(2)
    // the words of a foreign error can quote a value, so the log has its kind alone
    expect(lines.join('\n')).not.toContain('no database for')
  }, 15_000)

  test('that stands there without a browser is gone for whoever asks, and what a copy of long ago has left is cleaned away', async () => {
    const [one, two] = [new Copy().start(), new Copy().start()]
    await one.there.open(call())
    await sql`insert into outside_computers (area_id, id, place, holder, is_open, held_until) select area_id, 'ghost', place, holder, true, held_until from outside_computers`
    await sql`insert into outside_computers (area_id, id, place, holder, is_open, held_until) values ('finance', 'of-long-ago', 'browserbase', gen_random_uuid(), true, now() - interval '1 day')`
    expect(await two.there.act('ghost', 'a', LOOK)).toMatchObject({ kind: 'gone' })
    for (const last = performance.now() + 5_000; (await rows())[0] > 1 && performance.now() < last; ) await Bun.sleep(20)
    expect(await rows()).toEqual([1, 0])
    expect(done).toEqual([])
  }, 15_000)

  test('forty acts from three copies on five browsers: each once, and each with the answer to it', async () => {
    const all = [new Copy().start(), new Copy().start(), new Copy().start()]
    const calls = Array.from({ length: 5 }, call)
    await Promise.all(calls.map((its, n) => all[n % 3]!.there.open(its)))
    const answers = await Promise.all(Array.from({ length: 40 }, async (_, n) => ({ n, said: await all[(n * 7) % 3]!.there.act(calls[n % 5]!.id, `act-${n}`, LOOK) })))
    for (const { n, said: answer } of answers) expect(answer).toMatchObject({ kind: 'said', key: `act-${n}` } as object)
    expect(done.sort()).toEqual(Array.from({ length: 40 }, (_, n) => `act-${n}`).sort())
    expect(await rows()).toEqual([5, 0])
  }, 30_000)
})
