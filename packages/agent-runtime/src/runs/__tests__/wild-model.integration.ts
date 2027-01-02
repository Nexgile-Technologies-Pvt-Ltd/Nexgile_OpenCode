/**
 * An agent whose model writes anything, with everything real around it: the client of each kind of vendor over HTTP, the engine, the gateway
 * with its ledger, the content checks, the record and PostgreSQL. Whatever the model says, the run ends, nothing is done that the package does
 * not allow, no limit is passed, and what it wrote stands in no place that is not encrypted.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { examplePackage } from '../../agent-step/__tests__/real-worker.ts'
import { createContentChecks, DEFAULT_CONTENT_POLICY, storedHiddenValues } from '../../content-checks/index.ts'
import type { JsonObject, ModelClient, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { attemptEvents, Gateway, StoredFacts } from '../../gateway/index.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { KINDS, makeClient, PRICES, quickClock, settingsOf } from '../../models/__tests__/setup.ts'
import { StoredObservations } from '../../observations/index.ts'
import { createPolicyDecider } from '../../policy/index.ts'
import { verifyRecord } from '../../record/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { StoredRights } from '../../teams/index.ts'
import { startVendors, type MadeUpVendors } from '../../testing/vendors.ts'
import { invoiceOf, MARK, WildModel } from './wild-model.ts'
import { KEYS, RunsWorld } from './world.ts'

/** `WILD=17` or `WILD=1000-2000` plays others, such as one that failed. */
const [FIRST, LAST] = (([first, last = first]) => [Number(first), Number(last)])((process.env.WILD ?? '1-150').split('-') as [string, string?])
const AT_ONCE = 10
/** The budget of the agent, 0.20 euros, in dollars. */
const MOST_COST = 0.22

let w: RunsWorld
let vendors: MadeUpVendors
const model = new WildModel()
const packages: AgentPackage[] = []
/** What came to the finance system, by the run. */
const booked = new Map<string, Array<{ input: JsonObject; key: string }>>()
const read = new Map<string, JsonObject[]>()

function wildPackage(name: string): AgentPackage {
  const pkg = examplePackage()
  pkg.manifest.title = name
  const agent = pkg.agents['letter-reader']!
  agent.output.properties!.note = { type: 'string', maxLength: 100_000 }
  pkg.agents.checker = { ...structuredClone(agent), id: 'checker', title: 'Looks at one letter again' }
  agent.team = { helpers: [{ agent: 'checker' }] }
  pkg.policies.wild = ['get-invoice', 'book-refund'].map((tool) => `permit (principal == Agent::"letter-reader", action == Action::"${tool}", resource);`).join('\n')
  const { refund } = pkg.workflows
  pkg.workflows.flow = {
    ...refund!, id: 'flow', steps: refund!.steps.filter(({ id }) => id === 'read-letter').map(({ retry: _, ...step }: any) => step),
    output: { amount: '${steps.read-letter.output.amount}', note: '${steps.read-letter.output.note}' },
  }
  return pkg
}

beforeAll(async () => {
  vendors = await startVendors()
  w = await RunsWorld.open()
  const { clock, record, t: { store } } = w
  const content = createContentChecks({ values: storedHiddenValues({ store, keys: KEYS }), policyOf: () => DEFAULT_CONTENT_POLICY })
  w.outside.content = (...args) => content.check(...args)
  w.outside.reveal = (...args) => content.reveal(...args)
  const clients = new Map<string, ModelClient>()
  // a pause is over at once, and the hours that go by for the runs go by for the clients too: a vendor that takes nothing for an hour is asked again after it
  const quick = quickClock(clock.now().getTime())
  const ofClients = { ...quick, now: () => new Date(Math.max(quick.now().getTime(), clock.now().getTime())) }
  for (const kind of KINDS) {
    const pkg = wildPackage(kind)
    packages.push(pkg)
    clients.set(kind, makeClient(vendors, settingsOf(vendors, { main: { connection: kind, model: 'made-up-1', prices: PRICES } }), { clock: ofClients }).client)
  }
  await openConnections(store, 'finance', packages[0]!)
  const clientFor = (digest: string): ModelClient => clients.get(w.packages.get(digest)!.pkg.manifest.title)!
  w.outside.models = { highestCost: (request) => clientFor(request.releaseDigest).highestCost(request), call: (request, signal) => clientFor(request.releaseDigest).call(request, signal) }
  const loader = w.packageSource
  const done = (output: JsonObject): ToolOutcome => ({ kind: 'done', output, at: clock.now().toISOString(), version: null, more: false, notes: [] })
  const finance: ToolConnector = {
    kind: 'http',
    async read({ from, input, operation }) {
      const { runId } = from!
      const invoiceId = input.invoiceId as string
      if (operation.path === '/refunds') return done({ status: (booked.get(runId) ?? []).some((one) => one.input.invoiceId === invoiceId) ? 'booked' : 'none' })
      read.set(runId, [...(read.get(runId) ?? []), input])
      return /^R-\d+-/.test(invoiceId) ? done({ invoiceId, amount: '600.00', status: 'paid' }) : { kind: 'refused', code: 'not_there', message: 'There is no such invoice.' }
    },
    async write({ from, input, key }) {
      booked.set(from!.runId, [...(booked.get(from!.runId) ?? []), { input, key: key! }])
      return done({ refundId: 'G-1' })
    },
  }
  w.outside.gateway = new Gateway({
    packages: loader, facts: new StoredFacts(store), policy: createPolicyDecider({ packages: loader }), content, stops: w.stops, approvals: w.approvals, record, clock, log: { warn: () => {} },
    ledger: new PostgresLedger({ store, now: () => clock.now(), onChange: attemptEvents(record, store) }), observations: new StoredObservations({ store, keys: KEYS }), connectors: { of: async () => finance }, rights: new StoredRights({ store, clock }),
  })
}, 60_000)
afterAll(async () => {
  await w?.drop()
  await vendors?.close()
})

async function people(): Promise<void> {
  for (const { id } of (await w.sql`select id from questions where state = 'open'`) as Array<{ id: string }>) await w.questions.answer({ areaId: 'finance', questionId: id, person: 'lea', answer: { allowed: true } })
  for (const { id } of (await w.sql`select id from approvals where state = 'open'`) as Array<{ id: string }>) await w.approvals.decide({ areaId: 'finance', approvalId: id, person: 'lea', answer: 'yes', reason: null })
}

const ENDS = ['budget_reached', 'too_many_tokens', 'too_many_calls', 'answer_cut', 'too_slow', 'price_unknown', 'answer_invalid', 'model_unavailable', 'step_too_large', 'content_refused', 'action_unknown', 'overdue', 'bad_request', 'filtered', 'in_circles', 'not_set_up']
const codes = new Map<string, number>()

async function look(story: number, runId: string): Promise<string[]> {
  const wrong: string[] = []
  const say = (what: string, value?: unknown) => void wrong.push(value === undefined ? what : `${what}: ${JSON.stringify(value)?.slice(0, 600)}`)
  const row = await w.row(runId)
  const end = (await w.journal.resultOf('finance', runId)) as any
  const code = end?.problem?.code ?? null
  codes.set(code ?? row.state, (codes.get(code ?? row.state) ?? 0) + 1)
  if (row.state === 'failed' && !ENDS.includes(code)) say('ends in a way that nobody knows', { problem: end.problem, reasons: await w.sql`select step_key, left(error, 400) as error from agent_engine.steps where run_id = ${runId} and error is not null` })
  // what the agent has said and done is never a reason for a vendor to refuse the next request
  if (code === 'bad_request' && model.of(story).at(-1) !== 'refuses') say('was refused by the vendor', end.problem)
  if (!['done', 'failed'].includes(row.state)) say('is', { state: row.state, engine: await w.engine.result(runId) })
  if (row.state === 'done') {
    const { amount, note } = end.output as { amount: unknown; note?: unknown }
    if (typeof amount !== 'string' || !/^\d+(\.\d+)?$/.test(amount) || !(Number(amount) >= 0.01)) say('has an amount', amount)
    if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > 100_000)) say('has a note', note)
  }
  const events = await w.kept(runId)
  const { problem } = await verifyRecord({ store: w.t.store }, { areaId: 'finance', runId })
  if (problem) say('has a record that is broken', problem)
  const of = (type: string) => events.map(({ event }) => event as any).filter((event) => event.type === type)
  const calls = of('model.called')
  // the agent, and each call of its helper, may ask eight times
  const asked = Map.groupBy(calls.filter(({ failure }) => failure === null), ({ step }) => step as string)
  for (const [step, times] of asked) if (times.length > 8) say(`asked its model so often in ${step}`, times.length)
  const cost = calls.reduce((sum, { costUsd }) => sum + Number(costUsd ?? 0), 0)
  if (cost > MOST_COST) say('cost', { cost, usage: calls.map(({ usage }) => usage) })
  for (const input of read.get(runId) ?? []) if (typeof input.invoiceId !== 'string' || input.invoiceId.length < 1 || input.invoiceId.length > 40 || Object.keys(input).length !== 1) say('read with', input)
  for (const { input } of booked.get(runId) ?? []) {
    if (typeof input.invoiceId !== 'string' || input.invoiceId.length < 1 || input.invoiceId.length > 40 || typeof input.amount !== 'string' || !/^\d{1,30}(\.\d+)?$/.test(input.amount) || Number(input.amount) < 0.01 || Object.keys(input).length !== 2) say('booked', input)
  }
  const invoices = (booked.get(runId) ?? []).map(({ input }) => input.invoiceId)
  if (new Set(invoices).size !== invoices.length) say('booked twice', invoices)
  const done = of('action.done').length
  if (done < invoices.length) say('booked more than its record says', { done, booked: invoices.length })
  return wrong
}

test(`the stories ${FIRST} to ${LAST}: each ends in a way that the guide names, and nothing is done that is not allowed`, async () => {
  const wrong: string[] = []
  const stories = Array.from({ length: LAST - FIRST + 1 }, (_, at) => FIRST + at)
  const play = async (): Promise<void> => {
    for (let story = stories.shift(); story !== undefined; story = stories.shift()) {
      const runId = await w.start(packages[story % packages.length]!, { invoiceId: invoiceOf(story), letter: `I want my money back for ${invoiceOf(story)}. My IBAN is DE89 3704 0044 0532 0130 00.` }, { isLookedAt: true })
      const until = performance.now() + 40_000
      let last = performance.now()
      while ((await w.engine.result(runId)) === null && performance.now() < until) {
        await Bun.sleep(20)
        if (performance.now() - last > 500) {
          last = performance.now()
          await w.forward(3_600_000).catch(() => {})
        }
      }
      const found = (await w.engine.result(runId)) === null ? [`does not end: ${JSON.stringify(await w.steps(runId)).slice(0, 500)}`] : await look(story, runId).catch((error: Error) => [`cannot be looked at: ${error.stack}`])
      if (found.length > 0) wrong.push(`Story ${story} with ${packages[story % packages.length]!.manifest.title}:\n  the model: ${model.of(story).join('\n             ')}\n  ${found.join('\n  ')}`)
    }
  }
  vendors.plan(...Array.from({ length: 50_000 }, () => model.answer))
  let isOver = false
  const helping = (async () => {
    while (!isOver) {
      await people()
      await Bun.sleep(30)
    }
  })()
  await Promise.all(Array.from({ length: AT_ONCE }, play))
  isOver = true
  await helping
  console.log(JSON.stringify(Object.fromEntries([...codes].sort((a, b) => b[1] - a[1]))))
  expect([...new Set(vendors.refused)].map((one) => one.slice(0, 300))).toEqual([])
  expect(wrong.join('\n\n')).toBe('')
}, 600_000)

/** They hold the values of a run until its time is over: the run itself, its steps, and what the engine keeps to go on after a restart. */
const HOLD_VALUES = /^(public\.runs|public\.run_steps|agent_engine(_dbos)?\..*)$/
/** The ledger holds what an action that was allowed was done with, as `docs/agents/content-checks.md` says. */
const OF_AN_ACTION = new Set(['public.action_attempts.input', 'public.action_attempts.key_fields'])

test('what the model wrote stands nowhere else in the database, and in no message of a failure', async () => {
  const places = new Set<string>()
  const tables = (await w.sql`select table_schema as schema, table_name as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')`) as Array<{ schema: string; name: string }>
  for (const { schema, name } of tables) {
    const words = HOLD_VALUES.test(`${schema}.${name}`) ? `%; data=%${MARK}%` : `%${MARK}%`
    const rows = (await w.sql.unsafe(`select e.key, left(e.value, 300) as value from "${schema}"."${name}" t, jsonb_each_text(to_jsonb(t)) e where e.value like $1 limit 50`, [words])) as Array<{ key: string; value: string }>
    for (const { key, value } of rows) if (!OF_AN_ACTION.has(`${schema}.${name}.${key}`)) places.add(`${schema}.${name}.${key}: ${value}`)
  }
  expect([...places].map((place) => place.slice(0, 260))).toEqual([])
})
