/** The purses in front of the models (CTL-1): what may start, what waits, what is given back, and that everything counts once. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SpendBook, type Who } from '../book.ts'
import { CLOSE_MS, IDLE_MS, LEFT_OVER_MS, PATIENCE_MS, SpendGate, type CallOf, type LeftOver } from '../gate.ts'
import type { UsedTokens } from '../measure.ts'
import type { KnownPrice } from '../prices.ts'
import { END, FakePlatform } from './fake-platform.ts'

const USD = 1_000_000
/** A dollar for each million tokens that come in, ten for each that goes out. */
const PRICE: KnownPrice = { input: 1, output: 10, cacheRead: 0.1, cacheWrite: 1.25, isFree: false, mostOutput: 100_000 }
const used = (output: number, input = 0): UsedTokens => ({ input, output, cacheRead: 0, cacheWrite: 0 })
const call = (agent: string, more: Partial<CallOf> = {}): CallOf => ({ agent, model: 'm', price: PRICE, inputTokens: 1_000, outputTokens: 10_000, connectionKind: 'byok', ...more })

let dir: string
let file: string
let now: number
let platform: FakePlatform
let reports: LeftOver[]
let working: Set<string>
let whose: Map<string, Who>
let waiting: Set<string>
/** What happens while something waits. */
let whileWaiting: () => void

const open = () => new SpendGate({
  book: new SpendBook(file), ask: (request) => platform.ask(request), whoOf: (agent) => ({ ...(whose.get(agent) ?? { payer: 'mia', work: 'chat' as const }), sessionId: agent }),
  isWorking: (id) => working.has(id), isWaiting: (purse) => waiting.has(purse), report: (left) => reports.push(left), now: () => now,
  sleep: async (ms) => { now += ms; whileWaiting(); await Bun.sleep(0) },
})
const start = (budgets = true) => { const gate = open(); gate.setState({ budgets, version: platform.version }); return gate }
/** What the usage meter does with what is reported from here. */
const take = (gate: SpendGate) => { for (const left of reports.splice(0)) { gate.reported(crypto.randomUUID(), { agent: left.agent, purse: left.purse, cost: left.cost, replaces: { model: left.model } }); all.push(left) } }
let all: LeftOver[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gate-'))
  file = join(dir, 'spending.json')
  now = 1_800_000_000_000
  platform = new FakePlatform(25 * USD)
  reports = []; all = []; working = new Set(); whose = new Map(); waiting = new Set(); whileWaiting = () => {}
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const go = async (gate: SpendGate, of: CallOf) => {
  const answer = await gate.enter(of)
  if (answer.state !== 'go') throw new Error(answer.state)
  return answer.call
}

describe('while the organisation keeps no budgets', () => {
  it('nothing is asked, counted or written', async () => {
    const gate = open()
    gate.setState(undefined)
    ;(await go(gate, call('a'))).done(used(500))
    await gate.look()
    expect([platform.asked, gate.isOn(), gate.ofReport('a'), existsSync(file)]).toEqual([[], false, null, false])
  })

  it('uses are counted without a question as long as there is no budget, so that a new one knows them', async () => {
    const gate = start(false)
    ;(await go(gate, call('a'))).done(used(500, 1_000))
    expect(platform.asked).toEqual([])
    expect(gate.ofReport('a')).toEqual({ payer: 'mia', work: 'chat', purse: null })
    expect(gate.open().measured).toBe(6_000)
  })

  it('switching it off forgets all, and writes nothing any more', async () => {
    const gate = start()
    ;(await go(gate, call('a'))).done(used(500))
    expect(existsSync(file)).toBe(true)
    gate.setState(undefined)
    expect([existsSync(file), gate.open()]).toEqual([false, { purses: 0, measured: 0 }])
  })
})

describe('a call', () => {
  it('holds the most that it can cost, and gives back what it did not use', async () => {
    const gate = start()
    const first = await go(gate, call('a'))
    expect(platform.asked[0]!.purses[0]).toMatchObject({ payer: 'mia', work: 'chat', needMicrousd: 1_250 + 100_000, heldMicrousd: 0, usedMicrousd: 0 })
    first.done(used(100, 1_000))
    // What it did not use pays for the next ones
    for (let n = 0; n < 5; n++) (await go(gate, call('a', { outputTokens: 5_000 }))).done(used(100, 1_000))
    expect(platform.asked).toHaveLength(1)
    expect(gate.open().measured).toBe(6 * 2_000)
  })

  it('so long that it costs more is held at that, and counts at that, so a budget ends where the bill does', async () => {
    platform = new FakePlatform(1 * USD)
    const gate = start()
    const price: KnownPrice = { ...PRICE, tiers: [{ inputTokensAbove: 100_000, input: 5, output: 50, cacheRead: 0.5, cacheWrite: 6.25 }] }
    const first = await go(gate, call('a', { price, inputTokens: 120_000, outputTokens: 1_000 }))
    expect(platform.asked[0]!.purses[0]).toMatchObject({ needMicrousd: 120_000 * 6.25 + 1_000 * 50 })
    first.done({ input: 120_000, output: 1_000, cacheRead: 0, cacheWrite: 0 })
    expect(gate.open().measured).toBe(650_000)
    // at the price for a short one seven of them would have gone, for 4.55 dollars
    expect((await gate.enter(call('a', { price, inputTokens: 120_000, outputTokens: 1_000 }))).state).toBe('ended')
  })

  it('that never reached the model costs nothing, and one is over once', async () => {
    const gate = start()
    const one = await go(gate, call('a'))
    one.done(null)
    one.done(used(9_999))
    expect(gate.open().measured).toBe(0)
  })

  it('of an agent whose calls are known holds four times its dearest of the last five', async () => {
    const gate = start()
    for (const output of [100, 300, 200]) (await go(gate, call('a'))).done(used(output))
    platform.version = 2
    gate.setState({ budgets: true, version: 2 })
    const held = await go(gate, call('a'))
    expect(platform.asked.at(-1)!.purses[0]!.needMicrousd).toBe(12_000)
    held.done(used(10))
  })

  it('of a model that costs nothing goes at the end of a budget; one whose price nobody knows does not', async () => {
    platform.amount = 0
    const gate = start()
    expect(await gate.enter(call('a'))).toEqual({ state: 'ended', end: END })
    expect(await gate.enter(call('a', { price: null }))).toEqual({ state: 'ended', end: END })
    ;(await go(gate, call('a', { price: { ...PRICE, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, isFree: true } }))).done(used(5_000))
    expect(gate.open().measured).toBe(0)
    expect(await gate.before('a', PRICE)).toEqual(END)
    expect(await gate.before('a', { ...PRICE, isFree: true })).toBeNull()
  })

  it('of a model without a known price counts as nothing and says so', async () => {
    const gate = start()
    ;(await go(gate, call('a', { price: null }))).done(used(5_000))
    now += LEFT_OVER_MS
    await gate.look()
    expect(reports).toMatchObject([{ agent: 'a', cost: 0, priced: false, tokens: { output: 5_000 } }])
  })
})

describe('the end of a budget', () => {
  it('twenty threads together spend no more than one call over it', async () => {
    platform.amount = 2 * USD
    platform.reserve = 50_000
    const gate = start()
    let spent = 0
    let ended = 0
    await Promise.all(Array.from({ length: 20 }, async (_, n) => {
      whose.set(`t${n}`, { payer: 'mia', work: 'thread' })
      working.add(`t${n}`)
      for (;;) {
        const answer = await gate.enter(call(`t${n}`, { outputTokens: 20_000 }))
        if (answer.state !== 'go') { ended += 1; return }
        await Bun.sleep(0)
        const output = 1_000 + ((n * 7_919 + spent) % 9_000)
        spent += output * 10
        answer.call.done(used(output))
      }
    }))
    expect(ended).toBe(20)
    expect(spent).toBeLessThanOrEqual(2 * USD * 1.02)
    expect(spent).toBeGreaterThan(2 * USD * 0.85)
    expect(platform.taken().used).toBe(spent)
  })

  it('two calls of one moment never hold the same room', async () => {
    platform.amount = 1_000 * USD
    const gate = start()
    for (const calls of [1, 2, 5, 12]) {
      const held = await Promise.all(Array.from({ length: calls }, () => go(gate, call('a'))))
      expect([...platform.purses.values()][0]!.granted).toBe(calls * 101_250)
      for (const one of held) one.done(null)
    }
  })

  it('is asked once for all that wait, and again after three seconds', async () => {
    platform.amount = 0
    const gate = start()
    const answers = await Promise.all(Array.from({ length: 20 }, () => gate.enter(call('a'))))
    expect(new Set(answers.map(({ state }) => state))).toEqual(new Set(['ended']))
    expect(platform.asked).toHaveLength(1)
    now += 3_001
    platform.amount = USD
    ;(await go(gate, call('a'))).done(null)
  })

  it('waits while others hold what is left, and goes when they give it back', async () => {
    platform.amount = 150_000
    const gate = start()
    whose.set('b', { payer: 'mia', work: 'thread' })
    const first = await go(gate, call('a'))
    let isIn = false
    const second = go(gate, call('b')).then((held) => { isIn = true; return held })
    await Bun.sleep(5)
    expect(isIn).toBe(false)
    first.done(used(100))
    now += IDLE_MS
    await gate.look()
    ;(await second).done(null)
  })

  it('that somebody raised or lowered is known with the next call', async () => {
    platform.reserve = USD
    const gate = start()
    ;(await go(gate, call('a'))).done(used(100))
    ;(await go(gate, call('a'))).done(used(100))
    expect(platform.asked).toHaveLength(1)
    platform.amount = 1_000
    platform.version = 2
    gate.setState({ budgets: true, version: 2 })
    expect((await gate.enter(call('a'))).state).toBe('ended')
  })
})

describe('an end that was heard a moment ago', () => {
  const atTheEnd = async () => {
    platform.amount = 0
    const gate = start()
    expect(await gate.before('a', PRICE)).toEqual(END)
    return gate
  }

  it('holds for three seconds: whoever starts meanwhile asks nobody', async () => {
    const gate = await atTheEnd()
    platform.amount = 25 * USD
    expect(await gate.before('a', PRICE)).toEqual(END)
    expect((await gate.enter(call('a'))).state).toBe('ended')
    expect(platform.asked).toHaveLength(1)
    now += 3_000
    expect(await gate.before('a', PRICE)).toBeNull()
  })

  it('holds no longer once a budget was changed: the word about it comes once, and what waits must not miss it', async () => {
    const gate = await atTheEnd()
    platform.amount = 25 * USD
    gate.setState({ budgets: true, version: platform.version })
    expect(await gate.before('a', PRICE)).toEqual(END) // the same as before: nothing changed
    platform.version += 1
    gate.setState({ budgets: true, version: platform.version })
    expect(await gate.before('a', PRICE)).toBeNull()
  })

  it('does not stand in the way of a person who says that there is more now', async () => {
    const gate = await atTheEnd()
    expect(await gate.before('a', PRICE, undefined, true)).toEqual(END) // there is not: asked, and still the end
    expect(platform.asked).toHaveLength(2)
    platform.amount = 25 * USD
    expect(await gate.before('a', PRICE, undefined, true)).toBeNull()
  })

  it('an answer that is older than the last change is asked once more', async () => {
    const gate = await atTheEnd()
    now += 3_000
    const ask = platform.ask
    // the change comes while the answer from before it is on its way
    platform.ask = async (request) => {
      const old = await ask(request)
      platform.ask = ask
      platform.amount = 25 * USD
      platform.version += 1
      gate.setState({ budgets: true, version: platform.version })
      return old
    }
    expect((await gate.enter(call('a'))).state).toBe('go')
    expect(platform.asked).toHaveLength(3)
  })
})

describe('a platform that is away', () => {
  it('stops nothing that has room, and lets the others go when it is back', async () => {
    platform.reserve = USD
    const gate = start()
    ;(await go(gate, call('a'))).done(used(100))
    platform.isAway = true
    ;(await go(gate, call('a'))).done(used(100))
    let waits = 0
    whileWaiting = () => { platform.isAway = ++waits < 5 }
    expect((await gate.enter(call('a', { inputTokens: 2_000_000 }))).state).toBe('go')
    expect(waits).toBe(5)
  })

  it('for ten minutes: the call is told so, and before a turn nobody waits', async () => {
    platform.isAway = true
    const gate = start()
    expect(await gate.before('a', PRICE)).toBeNull()
    const since = now
    expect(await gate.enter(call('a'))).toEqual({ state: 'unreachable' })
    expect(now - since).toBeGreaterThan(PATIENCE_MS)
    expect(now - since).toBeLessThan(PATIENCE_MS + 60_000)
  })

  it('and a turn that is stopped waits no longer', async () => {
    platform.isAway = true
    const gate = start()
    const stop = new AbortController()
    const waits = gate.enter(call('a'), stop.signal)
    stop.abort()
    expect(await waits).toEqual({ state: 'unreachable' })
  })

  it('at the start of a runner that knows nothing: a call waits for a moment for its word, then goes', async () => {
    const gate = open()
    const since = now
    ;(await go(gate, call('a'))).done(used(1))
    expect(now - since).toBe(5_000)
    // One that knew of budgets before it was killed asks at once
    start()
    const next = open()
    platform.amount = 0
    expect((await next.enter(call('a'))).state).toBe('ended')
  })
})

describe('what was used', () => {
  it('is in the purse until the turn is reported, and the report takes its place', async () => {
    const gate = start()
    ;(await go(gate, call('a'))).done(used(100, 1_000))
    const purse = gate.ofReport('a')!.purse!
    gate.reported('r1', { agent: 'a', purse, cost: 2_100, replaces: 'all' })
    gate.reported('r1', { agent: 'a', purse, cost: 2_100, replaces: 'all' })
    await Bun.sleep(1)
    expect(platform.asked.at(-1)!.purses[0]).toMatchObject({ usedMicrousd: 2_100, measuredMicrousd: 0, needMicrousd: 0 })
  })

  it('and never reported by an engine is reported from here, once, when the agent is over', async () => {
    const gate = start()
    working.add('a')
    ;(await go(gate, call('a'))).done(used(100, 1_000))
    ;(await go(gate, call('a', { model: 'n' }))).done(used(50))
    now += LEFT_OVER_MS + 1
    await gate.look()
    expect(reports).toEqual([]) // its turn goes on
    working.delete('a')
    const running = await go(gate, call('a'))
    now += LEFT_OVER_MS + 1
    await gate.look()
    expect(reports).toEqual([]) // a call goes on
    running.done(null)
    await gate.look()
    expect(reports).toEqual([]) // it was just over
    now += LEFT_OVER_MS + 1
    await gate.look()
    expect(reports).toMatchObject([{ model: 'm', cost: 2_000, sessionId: 'a', payer: 'mia', work: 'chat', priced: true }, { model: 'n', cost: 500 }])
    take(gate)
    now += LEFT_OVER_MS + 1
    await gate.look()
    expect(reports).toEqual([])
    expect(gate.open().measured).toBe(0)
  })

  it('counts for whom the agent works when it calls, and by kind of work', async () => {
    const gate = start()
    ;(await go(gate, call('a'))).done(used(100))
    whose.set('a', { payer: 'adam', work: 'thread' })
    ;(await go(gate, call('b'))).done(used(100))
    whose.set('b', { payer: null, work: 'automation' })
    ;(await go(gate, call('c'))).done(used(100))
    expect(gate.open().purses).toBe(1)
    ;(await go(gate, call('a'))).done(used(100))
    ;(await go(gate, call('b'))).done(used(100))
    expect([...platform.purses.values()].map((purse) => [purse.payer, purse.work])).toEqual([['mia', 'chat'], ['adam', 'thread'], [null, 'automation']])
  })

  it('a purse gives back what it does not need after 15 seconds, and is closed after a minute, but not before its reports are sent', async () => {
    platform.reserve = USD
    const gate = start()
    ;(await go(gate, call('a'))).done(used(100))
    const purse = gate.ofReport('a')!.purse!
    expect(platform.taken().granted).toBeGreaterThan(USD)
    now += IDLE_MS
    await gate.look()
    expect(platform.taken().granted).toBe(0)
    gate.reported('r1', { agent: 'a', purse, cost: 1_000, replaces: 'all' })
    waiting.add(purse)
    now += CLOSE_MS
    await gate.look()
    expect(gate.open().purses).toBe(1)
    waiting.clear()
    await gate.look()
    expect(gate.open().purses).toBe(0)
    expect(platform.asked.at(-1)!.purses[0]).toMatchObject({ id: purse, done: true, usedMicrousd: 1_000 })
  })

  it('a purse that could not be closed stays, and is closed later', async () => {
    const gate = start()
    ;(await go(gate, call('a'))).done(null)
    platform.isAway = true
    now += CLOSE_MS
    await gate.look()
    expect(gate.open().purses).toBe(1)
    platform.isAway = false
    await gate.look()
    expect(gate.open().purses).toBe(0)
  })
})

describe('a runner that was killed', () => {
  it('reports what the one before it left: what was used, and of a call on its way what is certain', async () => {
    const gate = start()
    ;(await go(gate, call('a'))).done(used(100, 1_000))
    await go(gate, call('b', { inputTokens: 7_000 }))
    const next = start()
    expect(next.recover()).toEqual({ calls: 1, uses: 2 })
    expect(reports.map(({ agent, cost }) => [agent, cost])).toEqual([['a', 2_000], ['b', 7_000]])
    take(next)
    now += CLOSE_MS
    await next.look()
    expect(platform.asked.at(-1)!.purses[0]).toMatchObject({ done: true, usedMicrousd: 9_000 })
    const third = start()
    expect(third.recover()).toEqual({ calls: 0, uses: 0 })
    expect(all).toHaveLength(2)
  })

  it('with a book that cannot be read begins a new one, and keeps the old one', async () => {
    writeFileSync(file, '{"version":1,"purses":')
    const reasons: string[] = []
    const book = new SpendBook(file, (reason) => reasons.push(reason))
    expect([reasons.length, book.uses(), existsSync(`${file}.corrupt`)]).toEqual([1, [], true])
  })

  it('writes nothing of a chat into the book', async () => {
    const gate = start()
    ;(await go(gate, call('a'))).done(used(100))
    expect(Object.keys(JSON.parse(readFileSync(file, 'utf8'))).sort()).toEqual(['calls', 'early', 'purses', 'reports', 'state', 'uses', 'version'])
  })

  it('one that stops gives everything back at once', async () => {
    platform.reserve = USD
    const gate = start()
    ;(await go(gate, call('a'))).done(used(100))
    await gate.stop()
    expect(platform.taken().granted).toBe(0)
    expect(reports).toHaveLength(1)
  })
})
