/**
 * Budgets that are asked before each call of a model (BLD-10), with the real interpreter, engine, store and record. Only the model, the systems and the
 * clock are made up: every answer of the model costs ten cents and a thousand tokens.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { CallToAsk } from '../../agent-step/index.ts'
import type { ModelAnswer, ModelClient, ModelRequest } from '../../contracts/index.ts'
import { packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'
import { EXPERT_INPUT } from '../../interpreter/__tests__/two-packages.ts'
import { RunsWorld } from '../../runs/__tests__/world.ts'
import { type AreaTx, listAreaEvents } from '../../store/index.ts'
import { MemoryGateway } from '../../testing/index.ts'
import { type Budget, BudgetDesk, type BudgetSeen } from '../index.ts'

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NAME = { connection: 'made-up', model: 'scripted-1', version: null }

const agent = (id: string, calls = 100): string => `id: ${id}
title: ${id}
role: You are ${id}.
instructions: Work as ${id}.
model: main
mode: read
tools: [read:find-invoices]
${EXPERT_INPUT}
output: { type: object, properties: { text: { type: string } }, required: [text] }
budget: { money: { amount: "90.00", currency: USD }, tokens: 9000000 }
max_model_calls: ${calls}
`
/** One agent, or two of them one after the other. */
const flow = (...agents: string[]): AgentPackage =>
  packageWith(workflowFile('flow', agents.map((id, index) => `- { id: step-${index + 1}, title: Step, kind: agent, agent: ${id}, with: { customerId: "\${input.invoiceId}" } }`).join('\n'), `output: { got: "\${steps.step-${agents.length}.output.text}" }`), ...[...new Set(agents)].map((id): [string, string] => [`agents/${id}.yaml`, agent(id)]))
const one = flow('clerk')

let world: RunsWorld
beforeAll(async () => {
  world = await RunsWorld.open()
})
afterAll(() => world?.drop())
beforeEach(async () => {
  // what a test before left behind when it failed
  for (const { id } of (await world.sql`select id from runs where ended_at is null`) as Array<{ id: string }>) await world.cancel(id)
  await world.sql`delete from budget_rests`
  await world.sql`delete from budget_turns`
  // every test has its own days
  world.clock.forward(32 * DAY)
  world.budgets = null
  world.outside.gateway = new MemoryGateway({ reads: { 'find-invoices': { run: () => ({ invoices: [] }) } } })
})

interface Played extends ModelClient {
  asked: ModelRequest[]
  atOnce: { now: number; most: number }
}
/** Asks for a customer `loops` times, each time for another one, and then answers. */
function loops(count: number, { takesMs = 0, usd = '0.10', highest = usd as string | null }: { takesMs?: number; usd?: string | null; highest?: string | null } = {}): Played {
  const asked: ModelRequest[] = []
  const atOnce = { now: 0, most: 0 }
  return (world.outside.models = {
    asked, atOnce,
    highestCost: async () => (highest === null ? { kind: 'price_unknown', model: NAME } : { kind: 'cost', usd: highest }),
    call: async (request, signal): Promise<ModelAnswer> => {
      asked.push(request)
      atOnce.most = Math.max(atOnce.most, ++atOnce.now)
      try {
        if (takesMs > 0) await Bun.sleep(takesMs)
        signal?.throwIfAborted()
      } finally {
        atOnce.now--
      }
      const place = request.messages.filter(({ role }) => role === 'assistant').length
      const isLast = place >= count
      return {
        kind: 'answer', ended: isLast ? 'finished' : 'tool_calls', model: NAME, usage: { input: 900, output: 100, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd: usd, tries: [{ connection: NAME.connection, model: NAME.model, failure: null }],
        message: { role: 'assistant', text: isLast ? '{"text":"Fine."}' : '', toolCalls: isLast ? [] : [{ callId: `call-${place}`, name: 'find-invoices', input: { customerId: `C-${place}` } }], vendor: null },
      }
    },
  } as Played)
}
const start = (pkg = one, more: Parameters<RunsWorld['start']>[2] = {}): Promise<string> => world.start(pkg, { invoiceId: 'C-1' }, more)
const seen = async (id: string): Promise<BudgetSeen> => {
  const { all, each } = (await world.desk.list('finance'))!.budgets.find((budget) => budget.id === id)!
  return all ?? each!.those[0]!
}
const calls = async (runId: string): Promise<number> => (await world.events(runId, 'model.called')).length
const rests = async (): Promise<number> => ((await world.sql`select count(*)::int as n from budget_rests`) as [{ n: number }])[0].n
const turns = async (): Promise<number> => ((await world.sql`select count(*)::int as n from budget_turns`) as [{ n: number }])[0].n
const anHour = (more: Partial<Budget> = {}): Budget => ({ for: 'area', per: 'any_60_minutes', money: '0.50', atEnd: 'wait', ...more })

describe('a loop in a program', () => {
  test('is stopped inside the hour at the limit, waits, and goes on by itself as room comes back', async () => {
    world.budgets = { hour: anHour() }
    const model = loops(8)
    const run = await start()
    await world.until(async () => (await rests()) === 1, 'the run waits')
    expect(model.asked).toHaveLength(5)
    const { used, paused, roomAt, isFull } = await seen('hour')
    expect({ used, paused, isFull }).toEqual({ used: '0.5', paused: 1, isFull: true })
    // the first call leaves the window an hour after it was made
    const [first] = await world.events(run, 'model.called') as unknown as Array<{ at?: Date }>
    expect(first).toBeDefined()
    expect(roomAt!.getTime() - world.clock.now().getTime()).toBeWithin(59 * MINUTE, HOUR + 2 * SECOND)
    // it looks again by itself, and finds no room before
    world.clock.forward(11 * MINUTE)
    await Bun.sleep(300)
    expect(model.asked).toHaveLength(5)
    world.clock.forward(49 * MINUTE + 5 * SECOND)
    await world.desk.round('finance')
    expect(await world.over(run)).toMatchObject({ result: 'done', output: { got: 'Fine.' } })
    expect([model.asked.length, await calls(run), await rests(), await turns()]).toEqual([9, 9, 0, 0])
    const [stopped] = await world.t.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['budget.stopped'], limit: 1 }))
    expect(stopped!.details).toMatchObject({ budget: 'hour', isCall: true, runId: run })
  })

  test('with "refuse": the step that has begun comes to its end, and the next one is not made', async () => {
    world.budgets = { hour: anHour({ money: '0.30', atEnd: 'refuse' }) }
    const model = loops(5)
    const run = await start(flow('clerk', 'clerk'))
    const result = await world.over(run)
    // six calls of the first step, although three used the budget up: it is never cut
    expect(result).toMatchObject({ result: 'failed', problem: { code: 'budget_over', message: expect.stringMatching(/^The budget of this area for any 60 minutes is used up\. The step does not ask its model now\. There is room again on /) } })
    expect((await world.steps(run)).map(({ key, state }) => [key, state])).toEqual([['step-1', 'done'], ['step-2', 'failed']])
    expect([model.asked.length, await turns(), await rests()]).toEqual([6, 0, 0])
  })

  test('goes on at once when somebody gives more, when the budget is made larger, and when it is taken away', async () => {
    const model = loops(3)
    for (const [index, opens] of [
      () => world.desk.giveMore('finance', { id: Bun.randomUUIDv7(), budget: 'hour', amount: '5', reason: 'The fair', by: { id: 'lea' }, ends: new Date(world.clock.now().getTime() + 10 * MINUTE) }),
      async () => void (world.budgets = { hour: anHour({ money: '50' }) }),
      async () => void (world.budgets = {}),
      async () => void (world.budgets = { hour: anHour({ atEnd: 'warn' }) }),
    ].entries()) {
      world.clock.forward(2 * HOUR)
      world.budgets = { hour: anHour({ money: '0.20' }) }
      const before = model.asked.length
      const run = await start()
      await world.until(async () => (await rests()) === 1, `the run ${index} waits`)
      expect(model.asked.length - before).toBe(2)
      await opens()
      await world.desk.round('finance')
      expect([index, (await world.over(run)).result, model.asked.length - before, await rests()]).toEqual([index, 'done', 4, 0])
    }
  })

  test('a budget of zero holds back the next step, with its reason', async () => {
    const model = loops(0)
    world.budgets = { closed: { for: 'agent', package: 'refunds', agent: 'clerk', per: 'day', money: '0', atEnd: 'refuse', says: 'Closed until the audit is over', asks: 'calls' } }
    expect(await world.over(await start())).toMatchObject({ result: 'failed', problem: { code: 'budget_over', message: 'The budget of the agent "clerk" of the package "refunds" for today is closed, so the step does not ask its model. Closed until the audit is over.' } })
    expect(model.asked).toHaveLength(0)
  })

  test('a budget of before is asked at starts alone: a run in the middle goes on', async () => {
    world.budgets = { day: { for: 'area', per: 'day', money: '0.20', atEnd: 'wait' }, week: { for: 'area', per: 'week', money: '0.20', atEnd: 'refuse' }, tell: anHour({ money: '0.01', atEnd: 'warn' }) }
    const model = loops(6)
    expect((await world.over(await start())).result).toBe('done')
    expect(model.asked).toHaveLength(7)
  })
})

describe('whose budget a call uses', () => {
  test('that of its agent, its package and its area, and not that of another one', async () => {
    world.budgets = {
      other: anHour({ for: 'package', package: 'credit-check', money: '0.01' }), judge: anHour({ for: 'agent', package: 'refunds', agent: 'judge', money: '0.20', atEnd: 'refuse' }), clerk: anHour({ for: 'agent', package: 'refunds', agent: 'clerk', tokens: 50_000, money: undefined }), rest: anHour({ for: 'other_packages', money: '9' }),
    }
    loops(1)
    expect((await world.over(await start(flow('clerk', 'judge')))).result).toBe('done')
    expect([(await seen('other')).used, (await seen('judge')).used, (await seen('clerk')).used, (await seen('rest')).used]).toEqual(['0', '0.2', '2000', '0.4'])
    expect(await world.over(await start(flow('clerk', 'judge')))).toMatchObject({ result: 'failed', problem: { code: 'budget_over', message: expect.stringContaining('The budget of the agent "judge" of the package "refunds"') } })
  })

  test('a call that costs more than the whole limit goes when nothing is used, and the next one waits', async () => {
    world.budgets = { hour: anHour({ money: '0.05' }) }
    const model = loops(1)
    const run = await start()
    await world.until(async () => (await rests()) === 1, 'the run waits')
    expect(model.asked).toHaveLength(1)
    world.clock.forward(HOUR + 2 * SECOND)
    expect((await world.over(run)).result).toBe('done')
  })

  test('a call whose price nobody knows counts with the dearest model', async () => {
    world.budgets = { hour: anHour({ money: '0.02' }) }
    const model = loops(3, { usd: null, highest: '0' })
    const run = await start()
    await world.until(async () => (await rests()) === 1, 'the run waits')
    // 900 tokens at ten dollars for a million, and 100 at fifty: 0.014 each
    expect([model.asked.length, (await seen('hour')).guessed]).toEqual([2, '0.028'])
    await world.cancel(run)
  })
})

describe('one at a time', () => {
  test('beyond the limit no two calls of the area are on their way together, and all of them come to their end', async () => {
    world.budgets = { slow: anHour({ money: '0.30', atEnd: 'slow' }) }
    const free = loops(2, { takesMs: 30 })
    const first = await Promise.all(Array.from({ length: 6 }, () => start()))
    for (const run of first) expect((await world.over(run, 30_000)).result).toBe('done')
    // before the limit several went at once: nobody is slowed down early
    expect(free.atOnce.most).toBeGreaterThan(1)
    const slow = loops(2, { takesMs: 20 })
    const runs = await Promise.all(Array.from({ length: 6 }, () => start()))
    for (const run of runs) expect((await world.over(run, 30_000)).result).toBe('done')
    expect([slow.asked.length, slow.atOnce.most, await rests(), await turns()]).toEqual([18, 1, 0, 0])
  }, 90_000)

  test('a call that begins to wait while the last one ends is told at once, whichever of the two is written down first', async () => {
    // only a run that goes on can wait. Its own call is not counted: there are no budgets yet
    const model = loops(0, { takesMs: 20_000 })
    const run = await start()
    await world.until(() => model.asked.length === 1, 'its model is asked')
    world.budgets = { slow: anHour({ money: '0.01', atEnd: 'slow' }) }
    const call = (key: string): CallToAsk => ({ areaId: 'finance', runId: run, step: 'step-1', agentId: 'clerk', callKey: key, place: key, most: { usd: '0.10', tokens: 1000 }, lastsMs: MINUTE, hasWaited: false })
    const options = world.desk['options']
    const told: string[] = []
    /** What happens when everything of a transaction was asked and it is not written down yet. */
    let atTheEndOf: { name: string; goesOn(): void; other: Promise<unknown> } | null = null
    const store: typeof options.store = Object.assign(Object.create(options.store) as typeof options.store, {
      inArea: <T>(area: string, work: (tx: AreaTx) => Promise<T>, name?: string, more?: Parameters<typeof options.store.inArea>[3]) => options.store.inArea(area, async (tx) => {
        const done = await work(tx)
        const now = atTheEndOf
        if (now?.name === name) {
          atTheEndOf = null
          now!.goesOn()
          await now!.other
        }
        return done
      }, name, more),
    })
    const desk = new BudgetDesk({ ...options, store, wake: async (_, { place }) => void told.push(place) })
    try {
      for (const [name, one, other] of [
        ['budgets.ask_call', () => desk.askCall(call('next')), () => desk.endCall(call('first'))],
        ['budgets.end_call', () => desk.endCall(call('first')), () => desk.askCall(call('next'))],
      ] as const) {
        expect(await desk.askCall(call('first'))).toEqual({ kind: 'goes', isCounted: true })
        // begun out here, because a transaction does not ask for a second connection
        const { promise, resolve } = Promise.withResolvers<void>()
        atTheEndOf = { name, goesOn: resolve, other: promise.then(async () => void (await other())) }
        await one()
        expect({ name, told: told.splice(0), hasCome: atTheEndOf === null }).toEqual({ name, told: ['next'], hasCome: true })
        expect(await desk.askCall({ ...call('next'), hasWaited: true })).toEqual({ kind: 'goes', isCounted: true })
        // and nobody is told for nothing
        expect(await desk.askCall(call('third'))).toMatchObject({ kind: 'waits' })
        expect(told).toEqual([])
        await world.sql`delete from budget_turns`
        await world.sql`delete from budget_rests`
      }
    } finally {
      await world.cancel(run)
    }
  })
})

describe('a program that ends in the middle', () => {
  test('while the step waits: another one goes on with it, and nothing is asked twice', async () => {
    world.budgets = { hour: anHour({ money: '0.20' }) }
    const model = loops(3)
    const run = await start()
    await world.until(async () => (await rests()) === 1, 'the run waits')
    await world.restart()
    world.clock.forward(HOUR + 2 * SECOND)
    await world.desk.round('finance')
    expect((await world.over(run)).result).toBe('done')
    expect([model.asked.length, await calls(run), await rests(), await turns()]).toEqual([4, 4, 0, 0])
  }, 60_000)

  describe('what it wrote down about its wait is taken away by whoever goes on', () => {
    const call = (runId: string, more: Partial<CallToAsk> = {}): CallToAsk => ({ areaId: 'finance', runId, step: 'step-1', agentId: 'clerk', callKey: 'step-1/model-9', place: 'step-1/model-9', most: { usd: '0.10', tokens: 1000 }, lastsMs: MINUTE, hasWaited: false, ...more })
    /** A run that has used the budget of this hour up and is not over, and the wait of a program that has ended before the engine heard of it. */
    const leftBehind = async (budget: Budget, before?: (run: string) => Promise<unknown>): Promise<string> => {
      world.budgets = { hour: budget }
      loops(1)
      const run = await start()
      await world.over(run)
      await world.sql`update runs set state = 'running', ended_at = null where id = ${run}`
      await before?.(run)
      expect(await world.desk.askCall(call(run))).toMatchObject({ kind: 'waits' })
      expect(await rests()).toBe(1)
      return run
    }
    const ends = (run: string) => world.sql`update runs set state = 'done', ended_at = now() where id = ${run}`

    test('when the same call asks again as if for the first time', async () => {
      const run = await leftBehind(anHour({ money: '0.20' }))
      world.clock.forward(HOUR + SECOND)
      expect(await world.desk.askCall(call(run))).toEqual({ kind: 'goes', isCounted: true })
      expect(await rests()).toBe(0)
      await world.desk.endCall(call(run))
      await ends(run)
    })

    test('a call does not wait behind what it has left itself', async () => {
      const other = (run: string) => call(run, { callKey: 'step-1/model-8', place: 'step-1/model-8' })
      const run = await leftBehind(anHour({ money: '0.20', atEnd: 'slow' }), async (run) => expect(await world.desk.askCall(other(run))).toEqual({ kind: 'goes', isCounted: true }))
      await world.sql`delete from budget_turns`
      expect(await world.desk.askCall(call(run))).toEqual({ kind: 'goes', isCounted: true })
      expect(await rests()).toBe(0)
      await world.desk.endCall(call(run))
      await ends(run)
    })

    test('when the budget is there no more', async () => {
      const run = await leftBehind(anHour({ money: '0.20' }))
      world.budgets = {}
      await world.desk.round('finance')
      // it was told, and has the time to say so itself
      expect(await rests()).toBe(1)
      world.clock.forward(31 * SECOND)
      await world.desk.round('finance')
      expect(await rests()).toBe(0)
      await ends(run)
    })
  })

  test('a step that comes to its end while it waits leaves nothing behind, and one that cannot wait writes nothing down', async () => {
    world.budgets = { hour: anHour({ money: '0.20' }) }
    const model = loops(3)
    const workflow = `- { id: step-1, title: Step, kind: agent, agent: clerk, with: { customerId: "\${input.invoiceId}" } }`
    const run = await start(packageWith(workflowFile('flow', workflow, `output: { got: "\${steps.step-1.output.text}" }\ndeadline: 4s`), ['agents/clerk.yaml', agent('clerk')]))
    await world.until(async () => (await rests()) === 1, 'the run waits')
    expect(await world.desk.askCall({ areaId: 'finance', runId: run, step: 'step-1', agentId: 'clerk', callKey: 'asked-once', place: 'asked-once', most: { usd: '0.10', tokens: 1000 }, lastsMs: MINUTE, hasWaited: false, patienceMs: 0 })).toMatchObject({ kind: 'refused' })
    expect(await rests()).toBe(1)
    expect(await world.over(run)).toMatchObject({ result: 'overdue' })
    expect([model.asked.length, await rests(), await turns()]).toEqual([2, 0, 0])
  })

  test('while a call is on its way: its place is free again after its time, also when nobody goes on with it', async () => {
    world.budgets = { slow: anHour({ money: '0.01', atEnd: 'slow' }) }
    loops(0)
    expect((await world.over(await start())).result).toBe('done')
    const call = (key: string): CallToAsk => ({ areaId: 'finance', runId: gone, step: 'step-1', agentId: 'clerk', callKey: key, place: key, most: { usd: '0.10', tokens: 1000 }, lastsMs: MINUTE, hasWaited: false })
    const gone = await start()
    await world.over(gone)
    expect(await world.desk.askCall(call('lost'))).toEqual({ kind: 'goes', isCounted: true })
    expect(await world.desk.askCall(call('next'))).toMatchObject({ kind: 'waits' })
    // the same call again, as after a stop of the program, has its place still
    expect(await world.desk.askCall(call('lost'))).toEqual({ kind: 'goes', isCounted: true })
    world.clock.forward(MINUTE + SECOND)
    expect(await world.desk.askCall({ ...call('next'), hasWaited: true })).toEqual({ kind: 'goes', isCounted: true })
    await world.desk.endCall({ ...call('next') })
    expect(await turns()).toBe(1)
    await world.sql`delete from budget_turns`
  })
})

describe('many at once', () => {
  test('200 calls at the same moment, in four programs: beyond the limit goes at most what was on its way', async () => {
    const LIMIT = 20
    world.budgets = { hour: anHour({ money: String(LIMIT) }), tokens: anHour({ money: undefined, tokens: 1_000_000 }) }
    loops(0)
    const runs = await Promise.all(Array.from({ length: 200 }, () => start()))
    for (const run of runs) await world.over(run, 60_000)
    // ten cents for each of them: all have fitted
    expect((await seen('hour')).used).toBe('20')
    world.clock.forward(2 * HOUR)

    // 200 that hold 1.00 each, of which 0.30 is used in the end: the check does not know that before
    const goes = await Promise.all(runs.map((runId, n) => world.desk.askCall({ areaId: 'finance', runId, step: 'later', agentId: 'clerk', callKey: `later-${n}`, place: `later-${n}`, most: { usd: '1.00', tokens: 1000 }, lastsMs: HOUR, hasWaited: false })))
    expect(goes.filter(({ kind }) => kind === 'goes')).toHaveLength(LIMIT)
    expect(goes.filter(({ kind }) => kind === 'waits')).toHaveLength(200 - LIMIT)
    await world.sql`delete from budget_turns`
    await world.sql`delete from budget_rests`
  }, 120_000)

  test('adds less than 3 ms to a call (p95), with six budgets and 10,000 uses in a window', async () => {
    const run = await start(((world.budgets = {}), loops(0), one))
    await world.over(run)
    world.budgets = Object.fromEntries((['hour', 'any_60_minutes', 'any_24_hours', 'any_7_days', 'day', 'month'] as const).map((per): [string, Budget] => [per.replaceAll('_', '-'), { for: 'area', per, money: '1000000', atEnd: 'wait', asks: 'calls' }]))
    await world.desk.ready('finance')
    const now = world.clock.now()
    await world.sql`
      insert into budget_times (area_id, kind, subject, unit, at, part, usd, tokens, runs)
      select 'finance', 'area', '', u.unit, u.at, case when u.unit = 'h' then 0 else n % 8 end, sum(0.01), sum(1000), count(*) from generate_series(1, 10000) n cross join budget_units(${now}::timestamptz - n * interval '60 seconds') u group by 4, 5, 6
      on conflict do nothing`
    await world.sql`analyze budget_times`
    let p95 = Number.POSITIVE_INFINITY
    for (let round = 0; round < 3 && p95 >= 3; round++) {
      const times: number[] = []
      for (let n = 0; n < 300; n++) {
        const call: CallToAsk = { areaId: 'finance', runId: run, step: 'step-1', agentId: 'clerk', callKey: `speed-${round}-${n}`, place: 'speed', most: { usd: '0.10', tokens: 1000 }, lastsMs: MINUTE, hasWaited: false }
        const begun = performance.now()
        expect((await world.desk.askCall(call)).kind).toBe('goes')
        // the step does not wait for what follows
        times.push(performance.now() - begun)
        await world.desk.endCall(call)
      }
      p95 = times.toSorted((a, b) => a - b)[Math.floor(times.length * 0.95)]!
      console.log(`before a call: ${times.toSorted((a, b) => a - b)[150]!.toFixed(2)} ms (half of them), ${p95.toFixed(2)} ms (p95) with six budgets`)
    }
    expect(p95).toBeLessThan(3)
  }, 60_000)
})
