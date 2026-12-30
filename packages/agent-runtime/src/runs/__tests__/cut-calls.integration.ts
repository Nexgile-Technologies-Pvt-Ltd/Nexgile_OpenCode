/**
 * Runs that are canceled in the middle of a call of a model (SEE-7), with the real interpreter, engine, store, record and client of models. Only the vendor
 * is made up: it writes word after word, over a real connection.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { RunEvent } from '../../contracts/index.ts'
import { packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'
import { EXPERT_INPUT } from '../../interpreter/__tests__/two-packages.ts'
import { createModelClient, localSecrets, readModelSettings } from '../../models/index.ts'
import { verifyRecord } from '../../record/index.ts'
import { readTimesOfRun, timesOfModels } from '../../store/index.ts'
import { MemoryGateway } from '../../testing/index.ts'
import { type MadeUpVendors, type SeenRequest, startVendors, type VendorPlan } from '../../testing/vendors.ts'
import { timesOfRun } from '../index.ts'
import { RunsWorld } from './world.ts'

const agent = (id: string, more = ''): string => `id: ${id}
title: ${id}
role: You are ${id}.
instructions: Work as ${id}.
model: main
mode: read
tools: [read:find-invoices]
${EXPERT_INPUT}
output: { type: object, properties: { text: { type: string } }, required: [text] }
budget: { money: { amount: "90.00", currency: USD }, tokens: 9000000 }
max_model_calls: 10
${more}`
const STEP = '{ id: work, title: Work, kind: agent, agent: clerk, with: { customerId: "${input.invoiceId}" } }'
const JUDGE: [string, string] = ['judges/clear.yaml', 'id: clear\ntitle: Is it clear?\nquestion: Is the answer clear?\nscale: { points: [It has an amount., It has a reason., It is polite., It is short., It is right.] }\ngood_from: 5\nown_model: allowed\n']
const pack = (steps: string, more = ''): AgentPackage => packageWith(workflowFile('flow', steps, 'output: { got: "Done." }'), ['agents/clerk.yaml', agent('clerk', more)], JUDGE)
const one = pack(`- ${STEP}`)

let w: RunsWorld
let vendors: MadeUpVendors
/** What the vendor says to a request, by the customer in it. Without a plan it writes an answer at once. */
let says: (customer: string, request: SeenRequest) => VendorPlan
beforeAll(async () => {
  vendors = await startVendors()
  w = await RunsWorld.open()
  const model = { connection: 'own', model: 'made-up-1', prices: { input: '3.00', output: '15.00' } }
  const reading = readModelSettings({ connections: { own: { kind: 'openai-compatible', address: `${vendors.address}/v1`, key: 'none' } }, areas: { finance: { main: model, judge: model } } })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  w.outside.models = createModelClient({ settings: () => reading.settings, secrets: localSecrets({}), network: { fetch: (input, init) => fetch(input, init), secrets: [] }, reserveTested: async () => false, stops: w.stops, tell: async () => {}, clock: w.clock, measures: () => true })
}, 60_000)
afterAll(async () => {
  await w?.drop()
  await vendors?.close()
})

const ANSWER: VendorPlan = { kind: 'text', text: ['{"text":', '"Fine."}'], usage: { input: 900, output: 100 } }
/** Words for many seconds. */
const LONG: VendorPlan = { kind: 'text', text: Array.from({ length: 400 }, (_, n) => (n === 0 ? '{"text":"' : `word${n} `)), pauseMs: 25 }
const customerIn = ({ body }: SeenRequest): string => /C-[A-Za-z0-9]+/.exec(JSON.stringify(body))?.[0] ?? ''
beforeEach(() => {
  vendors.reset()
  says = () => LONG
  vendors.otherwise = (request) => says(customerIn(request), request)
  w.budgets = null
  w.outside.gateway = new MemoryGateway({ reads: { 'find-invoices': { run: () => ({ invoices: [] }) } } })
})

let count = 0
const start = async (pkg = one, more: Parameters<RunsWorld['start']>[2] = {}) => {
  const customer = `C-${++count}`
  return { customer, runId: await w.start(pkg, { invoiceId: customer }, more) }
}
const asked = (customer: string): number => vendors.seen.filter((request) => customerIn(request) === customer).length
const isAsked = (customer: string, times = 1) => w.until(() => asked(customer) >= times, `the question about ${customer}`)
type Called = Extract<RunEvent, { type: 'model.called' }>
const calls = (runId: string): Promise<Called[]> => w.events(runId, 'model.called') as Promise<Called[]>
const left = async (): Promise<number> => ((await w.sql`select count(*)::int as n from calls_at_work`) as [{ n: number }])[0].n
const units = (usd: string | null | undefined): number => Math.round(Number(usd ?? 0) * 1e9)

/** What holds for the record of every run that was canceled. */
/** `inside`: the calls of the runs that it has started. */
async function isWhole(runId: string, inside = 0): Promise<{ called: Called[]; times: ReturnType<typeof timesOfRun> }> {
  const [events, called] = [await w.events(runId), await calls(runId)]
  expect(events.at(-1)).toMatchObject({ type: 'run.finished', result: 'canceled' })
  expect(events.filter(({ type }) => type === 'run.finished')).toHaveLength(1)
  const { costUsd } = events.at(-1) as Extract<RunEvent, { type: 'run.finished' }>
  const sum = called.reduce((all, call) => all + units(call.costUsd), 0)
  expect(units(costUsd)).toBe(sum)
  const [row] = (await w.sql`select cost_usd::text as cost from runs where id = ${runId}`) as [{ cost: string }]
  expect(units(row.cost)).toBe(sum)
  const uses = (await w.sql`select coalesce(sum(times), 0)::int as times, coalesce(sum(cost_usd), 0)::text as cost, coalesce(sum(errors), 0)::int as errors from run_uses where run_id = ${runId} and kind = 'model'`) as [{ times: number; cost: string; errors: number }]
  // that a call was broken off is no mistake of its model
  expect([uses[0].times, units(uses[0].cost), uses[0].errors]).toEqual([called.length, sum, called.filter(({ failure }) => failure !== null && failure !== 'canceled').length])
  expect((await verifyRecord({ store: w.t.store }, { areaId: 'finance', runId })).problem).toBeNull()
  const times = timesOfRun((await w.t.store.inArea('finance', (tx) => readTimesOfRun(tx, runId)))!, w.clock.now())
  expect(Object.values(times.parts).reduce((all, ms) => all + ms, 0)).toBeCloseTo(times.ms, 6)
  expect(times.models.calls).toBe(called.length + inside)
  return { called, times }
}

describe('a run that is canceled in the middle of a call', () => {
  test('has a line for it, with its time, its first word, its tokens and its cost, and ends as fast as before', async () => {
    const { runId, customer } = await start()
    await isAsked(customer)
    await Bun.sleep(300)
    const began = performance.now()
    expect(await w.cancel(runId, 'The customer has called.')).toBe(true)
    expect(performance.now() - began).toBeLessThan(1_000)
    const { called, times } = await isWhole(runId)
    expect(called).toHaveLength(1)
    const [call] = called as [Extract<Called, { v: 5 }>]
    expect(call).toMatchObject({ v: 5, step: 'work', role: 'main', model: { connection: 'own', model: 'made-up-1' }, failure: 'canceled', usage: { estimated: true } })
    expect(call.usage!.input).toBeGreaterThan(50)
    expect(call.usage!.output).toBeWithin(5, 200)
    expect(units(call.costUsd)).toBeGreaterThan(0)
    expect(call.measured).toMatchObject({ stopped: null, tries: [{ connection: 'own', model: 'made-up-1', failure: 'canceled' }] })
    expect(call.measured.firstWordMs).toBeNumber()
    expect(call.measured.ms).toBeGreaterThan(200)
    expect(times.parts.model).toBeGreaterThan(200)
    expect(times.calls).toMatchObject([{ failure: 'canceled', isMeasured: true }])
    expect(times.firstWord).toMatchObject({ of: 'model' })
    expect((await w.events(runId)).slice(-3).map(({ type }) => type)).toEqual(['model.called', 'step.finished', 'run.finished'])
    expect([await left(), asked(customer)]).toEqual([0, 1])
    // a second cancel changes nothing
    expect(await w.cancel(runId)).toBe(false)
    expect(await calls(runId)).toHaveLength(1)
  })

  test('what was used is what the vendor has said, when it has', async () => {
    says = () => ({ kind: 'silent' })
    const { runId, customer } = await start()
    await isAsked(customer)
    await w.cancel(runId)
    const { called: [call] } = await isWhole(runId)
    // no word came: the question alone counts, and the time until the end
    expect(call).toMatchObject({ failure: 'canceled', usage: { output: 0, estimated: true }, measured: { firstWordMs: null } })
    expect(units(call!.costUsd)).toBeGreaterThan(0)
  })

  test('the calls before it stay as they are', async () => {
    says = (_customer, { body }) => (JSON.stringify(body).includes('"tool"') ? LONG : { kind: 'tool', name: 'find-invoices', input: '{"customerId":"C-1"}', usage: { input: 900, output: 100 } })
    const { runId } = await start()
    await w.until(async () => (await calls(runId)).length === 1 && vendors.seen.length === 2, 'the second question')
    await Bun.sleep(60)
    await w.cancel(runId)
    const { called } = await isWhole(runId)
    expect(called.map(({ failure, usage }) => [failure, usage!.estimated])).toEqual([[null, false], ['canceled', true]])
  })

  test('of several calls side by side, each one has its line', async () => {
    const many = pack(`- { id: parts, title: Parts, kind: parallel, branches: [${[1, 2, 3].map((n) => `{ id: b${n}, title: B, steps: [${STEP.replace('id: work', `id: part-${n}`)}] }`).join(', ')}] }`)
    const { runId, customer } = await start(many)
    await isAsked(customer, 3)
    await Bun.sleep(100)
    await w.cancel(runId)
    const { called } = await isWhole(runId)
    expect(called.map(({ step, failure }) => `${step} ${failure}`).toSorted()).toEqual(['part-1 canceled', 'part-2 canceled', 'part-3 canceled'])
  })
})

describe('whoever else makes the call', () => {
  test('a run inside of the canceled one tells its own', async () => {
    const pkg = packageWith(workflowFile('flow', `- { id: more, title: More, kind: workflow, workflow: inner, with: { invoiceId: "\${input.invoiceId}" } }`), workflowFile('inner', `- ${STEP}`), ['agents/clerk.yaml', agent('clerk')])
    const { runId, customer } = await start(pkg)
    await isAsked(customer)
    await Bun.sleep(60)
    await w.cancel(runId)
    const [{ id }] = (await w.sql`select id from runs where parent_run_id = ${runId}`) as [{ id: string }]
    expect((await isWhole(id)).called).toMatchObject([{ step: 'work', failure: 'canceled' }])
    // a run says what it cost itself
    const outer = await isWhole(runId, 1)
    expect(outer.called).toEqual([])
    expect(outer.times.calls).toMatchObject([{ runId: id, failure: 'canceled', isMeasured: true }])
  })

  test('a judge too', async () => {
    const steps = `- { id: best, title: Best, kind: improve, agent: clerk, with: { customerId: "\${input.invoiceId}" }, score: { judges: [clear] }, good_from: "4.5", at_once: 1, max: 2, budget: { money: { amount: "50.00", currency: EUR } } }`
    says = (_customer, { body }) => (JSON.stringify(body).includes('Work as clerk.') ? ANSWER : LONG)
    const { runId } = await start(pack(steps))
    await w.until(async () => vendors.seen.length === 2, 'the question to the judge')
    await Bun.sleep(60)
    await w.cancel(runId)
    const { called } = await isWhole(runId)
    expect(called.map(({ role, failure }) => [role, failure])).toEqual([['main', null], ['judge', 'canceled']])
    expect(units(called[1]!.costUsd)).toBeGreaterThan(0)
  })
})

test('a call that the time of its agent ends has a line too, and the run goes on to its end', async () => {
  const { runId, customer } = await start(pack(`- ${STEP}`, 'timeout: 1s\n'))
  expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'too_slow' } })
  const [events, called] = [await w.events(runId), await calls(runId)]
  expect(called).toMatchObject([{ failure: 'canceled', usage: { estimated: true }, measured: { stopped: null } }])
  expect(units(called[0]!.costUsd)).toBeGreaterThan(0)
  expect((events.at(-1) as Extract<RunEvent, { type: 'run.finished' }>).costUsd).toBe(called[0]!.costUsd!)
  expect([await left(), asked(customer)]).toEqual([0, 1])
})

describe('a run that is canceled without a call at work', () => {
  test('looks as before: while it waits for a person', async () => {
    const { runId } = await start(pack('- { id: ask, title: Ask, kind: ask, to: "role:finance-lead", question: "Is it fine?", form: [{ id: note, label: Note, kind: text, required: true }], deadline: 2h }'))
    await w.question(runId)
    await w.cancel(runId)
    expect((await isWhole(runId)).called).toEqual([])
    expect((await w.events(runId)).slice(-2).map(({ type }) => type)).toEqual(['step.finished', 'run.finished'])
  })

  test('and between two calls, while a tool works', async () => {
    const [begun, opened] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    w.outside.gateway = new MemoryGateway({ reads: { 'find-invoices': { run: async () => (begun.resolve(), await opened.promise, { invoices: [] }) } } })
    says = () => ({ kind: 'tool', name: 'find-invoices', input: '{"customerId":"C-1"}', usage: { input: 900, output: 100 } })
    const { runId } = await start()
    await begun.promise
    const canceled = w.cancel(runId)
    await Bun.sleep(20)
    opened.resolve()
    await canceled
    expect((await isWhole(runId)).called).toMatchObject([{ failure: null }])
    expect(vendors.seen).toHaveLength(1)
  })
})

describe('budgets', () => {
  const room = async () => (await w.desk.list('finance'))!.budgets[0]!.all!
  const turns = async (): Promise<number> => ((await w.sql`select count(*)::int as n from budget_turns`) as [{ n: number }])[0].n

  test('what it has used counts once, and whoever waits for its room goes on', async () => {
    // what the tests before have used is not in this hour
    w.clock.forward(3 * 3_600_000)
    w.budgets = { hour: { for: 'area', per: 'any_60_minutes', money: '0.05', atEnd: 'wait' } }
    const first = await start()
    await isAsked(first.customer)
    const second = await start()
    await w.until(async () => ((await w.sql`select count(*)::int as n from budget_rests`) as [{ n: number }])[0].n === 1, 'the second one waits')
    expect(asked(second.customer)).toBe(0)
    says = () => ANSWER
    await w.cancel(first.runId)
    expect((await w.over(second.runId)).result).toBe('done')
    const cost = [...(await calls(first.runId)), ...(await calls(second.runId))].reduce((all, call) => all + units(call.costUsd), 0)
    expect(units((await room()).used)).toBe(cost)
    expect([await turns(), await left()]).toEqual([0, 0])
  })
})

describe('a program that is at work and says nothing', () => {
  test('is not waited for longer than two seconds, and the most counts', async () => {
    const { models } = w.outside
    w.outside.models = { ...models, highestCost: models.highestCost, call: () => new Promise(() => {}) }
    const runs = [await start(), await start(), await start()]
    try {
      await w.until(async () => (await left()) === 3, 'three calls')
      const took: number[] = []
      for (const { runId } of runs) {
        const began = performance.now()
        await w.cancel(runId)
        took.push(performance.now() - began)
        const { called: [call], times } = await isWhole(runId)
        const { usd } = (await models.highestCost({ areaId: 'finance', releaseDigest: '', role: 'main', instructions: '', messages: [], tools: [], maxOutputTokens: 4_096 })) as { usd: string }
        // nobody has measured it, and nobody knows it: the most that it can have cost
        expect(call).toMatchObject({ v: 1, failure: 'canceled', model: { connection: 'own', model: 'made-up-1' }, usage: { output: 4_096, estimated: true } })
        expect(units(call!.costUsd)).toBeGreaterThan(units(usd))
        expect(times.models).toEqual({ calls: 1, notMeasured: 1 })
      }
      expect(took[0]).toBeWithin(1_500, 3_500)
      // it is known by now that this program says nothing
      expect(Math.max(...took.slice(1))).toBeLessThan(700)
    } finally {
      w.outside.models = models
    }
  }, 30_000)
})

test('fifty runs are canceled at moments that nobody chose: no call is told twice, and none is lost', async () => {
  const random = (most: number) => Math.random() * most
  says = (_customer, { body }) => {
    const loops = JSON.stringify(body).split('"role":"tool"').length - 1
    const [beforeMs, pauseMs] = [random(100), 20 + random(80)]
    return loops < 3 ? { kind: 'tool', name: 'find-invoices', input: `{"customerId":"${loops}"}`, usage: { input: 900, output: 100 } } : { kind: 'text', beforeMs, pauseMs, text: ['{"text":', '"Fine', ', and ', 'good', '."}'], usage: { input: 900, output: 100 } }
  }
  const runs = await Promise.all(Array.from({ length: 50 }, () => start()))
  const isCanceled = await Promise.all(runs.map(async ({ runId, customer }) => {
    // a slow machine needs longer for each step, so the moment is counted from one of its questions
    await isAsked(customer, 1 + Math.floor(random(4)))
    await Bun.sleep(random(300))
    return w.cancel(runId)
  }))
  let cut = 0
  for (const [index, { runId, customer }] of runs.entries()) {
    const called = isCanceled[index] ? (await isWhole(runId)).called : ((await w.over(runId)), await calls(runId))
    cut += called.filter(({ failure }) => failure === 'canceled').length
    // the last one may have been broken off before the vendor had read its question
    expect(called.length - asked(customer)).toBeWithin(0, called.at(-1)?.failure === 'canceled' ? 2 : 1)
    expect(called.slice(0, -1).filter(({ failure }) => failure !== null)).toEqual([])
  }
  expect(isCanceled.filter(Boolean).length).toBeGreaterThan(10)
  expect(cut).toBeGreaterThan(5)
  expect(await left()).toBe(0)
}, 90_000)

test('how long a model takes: a call that was broken off says nothing about it', async () => {
  const now = () => w.t.store.inArea('finance', (tx) => timesOfModels(tx, { days: 3, now: w.clock.now() }))
  const before = (await now()).find(({ day }) => day === null)
  const { runId, customer } = await start()
  await isAsked(customer)
  await Bun.sleep(40)
  await w.cancel(runId)
  expect((await isWhole(runId)).called).toHaveLength(1)
  expect((await now()).find(({ day }) => day === null)).toEqual(before)
  expect(before!.failed).toBe(0)
})
