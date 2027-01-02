/**
 * A stop with everything real around it: fifty runs on the engine, the gateway with its ledger, and the connector that calls the made-up
 * finance system over HTTP. What this system wrote into its own log says whether something began after the stop.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { DEV_LEDGERLY, type FakeBusiness, type SeenCall, startFakeBusiness } from '../../../../../infra/dev/fake-business.ts'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { connectorsOf, type Connectors } from '../../connectors/index.ts'
import type { ActionRequest, RunEvent, Stops } from '../../contracts/index.ts'
import { attemptEvents, Gateway, StoredFacts } from '../../gateway/index.ts'
import { packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { sentKey } from '../../ledger/key.ts'
import { StoredRunRecord, verifyRecord } from '../../record/index.ts'
import { RunsWorld } from '../../runs/__tests__/world.ts'
import { openStore, putConnection, type Store } from '../../store/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { StoredRights } from '../../teams/index.ts'
import { ScriptedModel } from '../../testing/index.ts'
import { startProxy } from '../../testing/proxy.ts'
import { type NewStop, type StoppedBy, StoredStops } from '../index.ts'

const RUNS = 50
/** So many that no run is done when the first calls are repeated. */
const REFUNDS = 10
/** What the issue allows. */
const MOST_MS = 5_000
const otto: StoppedBy = { kind: 'person', id: 'otto' }

let w: RunsWorld
let business: FakeBusiness
let connectors: Connectors
let gateway: Gateway
let pkg: AgentPackage
beforeAll(async () => {
  ;[w, business] = await Promise.all([RunsWorld.open(), startFakeBusiness({ port: 0 })])
  const { t: { store }, record, stops } = w
  await store.inArea('finance', tx => putConnection(tx, { name: 'ledgerly', kind: 'http', settings: { url: business.urls.ledgerly, sign_in: { header: 'X-Api-Key' }, at_once: 50 }, secret: 'ledgerly', by: 'otto', at: new Date() }))
  connectors = connectorsOf({ store, secretOf: async () => ({ value: DEV_LEDGERLY.apiKeys.clerk, old: null }) })
  pkg = paysBack()
  await openConnections(store, 'finance', pkg)
  gateway = gatewayWith(store, record, stops)
  w.outside.gateway = gateway
}, 60_000)

/** The questions of runs that got the answer "nothing is stopped", with the moment at which each was asked. */
const wentOn: Array<{ runId: string; at: number }> = []
const noting = (stops: Stops): Stops => ({
  covering: async (question, place) => {
    const at = Date.now()
    const stop = await stops.covering(question, place)
    if (stop === null && question.runId !== undefined) wentOn.push({ runId: question.runId, at })
    return stop
  },
})

/** Only the policies are made up here: they allow everything, so that a stop alone holds something back. */
function gatewayWith(store: Store, record: StoredRunRecord, stops: Stops): Gateway {
  const { clock } = w
  const notHere = () => Promise.reject(new Error('This test reads nothing that a decision rests on.'))
  return new Gateway({
    packages: w.packageSource, facts: new StoredFacts(store), stops: noting(stops), connectors, content: w.services.content, approvals: w.approvals, record, clock,
    policy: { decide: async () => ({ allowed: true, decidedBy: [{ id: 'may', file: 'policies/may.cedar' }], errors: [] }) }, observations: { keep: notHere, answers: notHere, compare: notHere, noteFiles: notHere, lastFile: notHere }, rights: new StoredRights({ store, clock }),
    ledger: new PostgresLedger({ store, now: () => clock.now(), onChange: attemptEvents(record, store) }), log: { warn: (event, details) => void w.warnings.push(`${event} ${JSON.stringify(details)}`) },
  })
}
afterAll(async () => {
  await gateway?.idle()
  await connectors?.close()
  await w?.drop()
  await business?.stop()
})

/** Each run pays back several invoices, one after the other. */
function paysBack(): AgentPackage {
  const entry = `state: approved
source: { kind: service, ref: ledgerly }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`
  const made = packageWith(
    workflowFile('pay-back', `- { id: all, title: All, kind: each, at_once: 1, items: "\${input.list}", max: 10, steps: [{ id: pay, title: Pay, kind: action, action: pay-back, with: { invoiceId: "\${item}", amount: "10.00", currency: EUR } }] }`),
    workflowFile('ask-payer', '- { id: work, title: Work, kind: agent, agent: payer, with: { invoiceId: "${input.invoiceId}" } }'),
    ['agents/payer.yaml', `id: payer
title: Pays invoices back
role: You pay an invoice back.
instructions: Pay it back. When you cannot, say so.
model: main
mode: act
tools: [action:pay-back, action:pay-back-by-hand]
input: { type: object, properties: { invoiceId: { type: string } }, required: [invoiceId] }
output: { type: object, properties: { said: { type: string } }, required: [said] }
budget: { money: { amount: "1.00", currency: EUR } }
max_model_calls: 5
`],
    ['ontology/reads/list-refunds.yaml', `id: list-refunds
title: The refunds of an invoice
connection: ledgerly
call: { method: GET, path: /refunds }
input: { type: object, properties: { invoiceId: { type: string } }, required: [invoiceId] }
output: { type: object, properties: { items: { type: array, items: { type: object, properties: { id: { type: string } }, required: [id] } } }, required: [items] }
${entry}`],
    ...['pay-back', 'pay-back-by-hand'].map((id): [string, string] => [`ontology/actions/${id}.yaml`, `id: ${id}
title: Pay an invoice back
object: invoice
connection: ledgerly
call: { method: POST, path: /refunds }
input: { type: object, properties: { invoiceId: { type: string }, amount: { type: string, format: decimal, currency: EUR }, currency: { type: string, enum: [EUR] } }, required: [invoiceId, amount, currency] }
output: { type: object, properties: { id: { type: string } }, required: [id] }
effect: final
undo: null
key: ["\${input.invoiceId}"]
key_sent_as: { header: Idempotency-Key }
check: { read: list-refunds, expect: "len(\${output.items}) == 1", late: 2s }
limit: { count_of: actions, max: 100000, per: day, for: area }
approval: { when: never, reason: This is a test. }
${entry}`]),
  )
  // The entries of the example hold from 2027 on
  return JSON.parse(JSON.stringify(made).replaceAll('2027-01-01', '2026-01-01')) as AgentPackage
}

/** The calls that change something, in the log of the finance system. */
const payments = (): SeenCall[] => business.calls.filter(({ method, path }) => method === 'POST' && path === '/refunds')
const refundsAt = async (invoiceId: string): Promise<number> => {
  const response = await fetch(`${business.urls.ledgerly}/refunds?invoiceId=${invoiceId}`, { headers: { 'x-api-key': DEV_LEDGERLY.apiKeys.readOnly } })
  return ((await response.json()) as { items: unknown[] }).items.length
}
async function newInvoices(count: number): Promise<string[]> {
  return Promise.all(Array.from({ length: count }, async () => {
    const response = await fetch(`${business.urls.ledgerly}/invoices`, { method: 'POST', headers: { 'x-api-key': DEV_LEDGERLY.apiKeys.clerk, 'content-type': 'application/json' }, body: JSON.stringify({ customerId: 'cus-1001', total: '100.00', currency: 'EUR' }) })
    return ((await response.json()) as { id: string }).id
  }))
}
/** What the ledger has of these runs. */
const attempts = async (runs: readonly string[]) => (await w.sql`select run_id as "runId", id, state, sends as sent from action_attempts where run_id = any(${w.sql.array([...runs], 'TEXT')})`) as Array<{ runId: string; id: string; state: string; sent: number }>
const states = async (runs: readonly string[]): Promise<Record<string, number>> => Object.fromEntries(((await w.sql`select state, count(*)::int as n from runs where id = any(${w.sql.array([...runs], 'TEXT')}) group by state`) as Array<{ state: string; n: number }>).map(({ state, n }) => [state, n]))
const count = <T>(all: readonly T[], of: (one: T) => string): Record<string, number> => all.reduce<Record<string, number>>((sum, one) => ({ ...sum, [of(one)]: (sum[of(one)] ?? 0) + 1 }), {})

/**
 * Payments, first ones and repeated ones, that came after a person asked for the stop and that it should have held back: the gateway had not
 * asked for stops since the call before of this run, or only when the stop held already. One that had its answer in time may arrive a moment later.
 */
async function beganAgainst({ askedAt, holdsFrom }: SetStop, runs: readonly string[]): Promise<SeenCall[]> {
  const rows = (await w.sql`select key, run_id as "runId" from action_attempts where run_id = any(${w.sql.array([...runs], 'TEXT')})`) as Array<{ key: string; runId: string }>
  const runOf = new Map(rows.map(({ key, runId }) => [sentKey(key), runId]))
  const all = payments().flatMap(({ key, at, ...call }) => (runOf.has(key!) ? [{ ...call, key, at, runId: runOf.get(key!)!, arrived: Date.parse(at) }] : []))
  return all.filter(({ runId, seq, arrived }) => {
    if (arrived <= askedAt) return false
    // a run pays one after the other
    const before = all.findLast((other) => other.runId === runId && other.seq < seq)?.arrived ?? 0
    return !wentOn.some((one) => one.runId === runId && one.at >= before && one.at <= holdsFrom)
  })
}
/** Whether something is on its way for the second time at this moment. */
const isRepeating = (calls: readonly SeenCall[]): boolean => new Set(calls.map(({ key }) => key)).size < calls.length

/** Fifty runs in the middle of their work, with calls that are out, lost or answered with an error. */
async function atWork(): Promise<{ runs: string[]; invoices: string[][] }> {
  for (const { stopId } of await w.stops.open('finance')) await w.switches.lift('finance', stopId, 'The test before is over.', otto)
  business.clearFaults()
  const all = await newInvoices(RUNS * REFUNDS)
  const invoices = Array.from({ length: RUNS }, (_, at) => all.slice(at * REFUNDS, (at + 1) * REFUNDS))
  const before = payments().length
  // each answer takes a moment, so that there are always calls on their way
  business.fault({ fault: 'slow', ms: 150, times: 100_000, method: 'POST', path: '/refunds' })
  const begin = (list: string[]) => w.start(pkg, { list }, { workflow: 'pay-back' })
  // the first one installs the release
  const runs = [await begin(invoices[0]!), ...(await Promise.all(invoices.slice(1).map(begin)))]
  await w.until(() => payments().length - before >= RUNS * 2, 'the runs to be at work')
  business.clearFaults()
  for (const fault of ['error_500', 'lost_answer', 'error_500'] as const) business.fault({ fault, times: 4, method: 'POST', path: '/refunds' })
  business.fault({ fault: 'slow', ms: 150, times: 100_000, method: 'POST', path: '/refunds' })
  await w.until(() => payments().slice(before).filter(({ fault }) => fault !== 'slow').length >= 12, 'the faults to happen')
  await w.until(() => isRepeating(payments().slice(before)), 'a call to be repeated')
  return { runs, invoices }
}
interface SetStop {
  stopId: string
  /** By the clock of this machine, as in the log of the finance system: that of the runs is on another day. */
  askedAt: number
  /** When the person had the answer. From then on nobody is told that nothing is stopped. */
  holdsFrom: number
}
async function stopAll(form: NewStop['form']): Promise<SetStop> {
  const askedAt = Date.now()
  const set = await w.switches.set('finance', { covers: 'area', id: null, form, reason: 'Odd amounts.' }, otto)
  if (set.kind === 'refused') throw new Error(set.message)
  return { stopId: set.stop.stopId, askedAt, holdsFrom: Date.now() }
}
/** The numbers for a person who runs this. */
const sayEnds = (late: number[], all: ReadonlyArray<{ state: string; sent: number }>): string =>
  `${late.length} payments arrived after somebody asked for the stop, the last one ${Math.max(0, ...late)} ms after it. Attempts: ${JSON.stringify(count(all, ({ state, sent }) => (state === 'failed' ? `failed, sent ${sent} times` : state)))}`
const eventsOf = (events: RunEvent[], type: 'run.stopped' | 'run.continued') => events.flatMap(event => (event.type === type ? [{ person: event.person, reason: event.reason }] : []))

test(`${RUNS} runs at work and a stop of the area: nothing begins any more, no call is lost, and each invoice is paid back once`, async () => {
  const { runs, invoices } = await atWork()
  const stop = await stopAll('pause')
  await w.until(async () => (await states(runs)).paused === RUNS, 'all runs to wait')
  const atRest = payments()
  const late = atRest.map(({ at }) => Date.parse(at) - stop.askedAt).filter(ms => ms > 0)
  const all = await attempts(runs)
  const ended = count(all, ({ state }) => state)
  console.log(`pause: ${sayEnds(late, all)}`)
  expect(Math.max(0, ...late)).toBeLessThan(MOST_MS)
  expect(await beganAgainst(stop, runs)).toEqual([])
  // every call that was out has its end: nothing is open, and what the ledger calls done is what the finance system has booked
  expect(Object.keys(ended).filter(state => !['done', 'failed', 'unknown'].includes(state))).toEqual([])
  const booked = async () => (await Promise.all(invoices.flat().map(refundsAt))).reduce((sum, one) => sum + one, 0)
  expect(ended.done).toBe(await booked())
  expect(ended.done).toBeLessThan(RUNS * REFUNDS)

  // it stays quiet, whatever goes round, and a run that starts now does nothing either
  const [invoice] = await newInvoices(1)
  const another = await w.start(pkg, { list: [invoice!] }, { workflow: 'pay-back' })
  await w.until(async () => (await w.row(another)).state === 'paused', 'the new run to wait')
  for (let round = 0; round < 3; round++) await w.keeper.round()
  expect(payments()).toHaveLength(atRest.length)

  expect(await w.switches.lift('finance', stop.stopId, 'Repaired.', otto)).toBe('lifted')
  await w.until(async () => (await w.keeper.round(), (await states([...runs, another])).done === RUNS + 1), 'all runs to be done')
  expect(await Promise.all([...invoices.flat(), invoice!].map(refundsAt))).toEqual(Array(RUNS * REFUNDS + 1).fill(1))
  for (const runId of [...runs, another]) {
    const events = await w.events(runId)
    expect(eventsOf(events, 'run.stopped')).toEqual([{ person: 'otto', reason: 'Odd amounts.' }])
    expect(eventsOf(events, 'run.continued')).toEqual([{ person: 'otto', reason: 'Repaired.' }])
    expect((await verifyRecord({ store: w.t.store }, { areaId: 'finance', runId })).problem).toBeNull()
  }
}, 120_000)

test(`${RUNS} runs at work and a stop that ends them: no payment begins, and every call that was out has its result in the record`, async () => {
  const { runs, invoices } = await atWork()
  const stop = await stopAll('end')
  await w.until(async () => (await w.keeper.round(), (await states(runs)).canceled === RUNS), 'all runs to end')
  await gateway.idle()
  const atRest = payments()
  const late = atRest.map(({ at }) => Date.parse(at) - stop.askedAt).filter(ms => ms > 0)
  const all = await attempts(runs)
  const ended = count(all, ({ state }) => state)
  console.log(`end: ${sayEnds(late, all)}`)
  expect(Math.max(0, ...late)).toBeLessThan(MOST_MS)
  expect(await beganAgainst(stop, runs)).toEqual([])
  expect(Object.keys(ended).filter(state => !['done', 'failed', 'unknown'].includes(state))).toEqual([])
  const booked = await Promise.all(invoices.flat().map(refundsAt))
  expect(booked.filter(times => times > 1)).toEqual([])
  expect(ended.done).toBe(booked.filter(times => times === 1).length)
  for (const runId of runs) {
    const events = await w.events(runId)
    expect(events.filter(({ type }) => type === 'run.finished')).toHaveLength(1)
    // the record of the run says of each payment what became of it
    const told = events.flatMap(event => (event.type === 'action.done' ? [event.receipt] : []))
    expect(told.toSorted()).toEqual(all.filter(one => one.runId === runId && one.state === 'done').map(({ id }) => id).toSorted())
  }
  expect(await w.switches.lift('finance', stop.stopId, 'Over.', otto)).toBe('lifted')
  await w.keeper.round()
  expect(payments()).toHaveLength(atRest.length)
}, 120_000)

test('one tool is stopped: the agent reads why, does its work with the other one, and reports it', async () => {
  for (const { stopId } of await w.stops.open('finance')) await w.switches.lift('finance', stopId, 'The test before is over.', otto)
  business.clearFaults()
  const [invoiceId] = await newInvoices(1)
  const input = { invoiceId: invoiceId!, amount: '10.00', currency: 'EUR' }
  const models = new ScriptedModel([{ calls: [{ name: 'pay-back', input }] }, { calls: [{ name: 'pay-back-by-hand', input }] }, '{"said":"Somebody stopped pay-back, so I took the other way."}'])
  w.outside.models = models
  const stop = await w.switches.set('finance', { covers: 'tool', id: 'pay-back', form: 'pause', reason: 'Odd amounts.' }, otto)
  const before = payments().length
  const runId = await w.start(pkg, { invoiceId: invoiceId! }, { workflow: 'ask-payer' })
  expect(await w.over(runId)).toMatchObject({ result: 'done' })
  expect(JSON.stringify(models.requests[1]!.messages.at(-1))).toContain('A person stopped this. Do not try it another way.')
  expect(await w.events(runId, 'action.refused')).toMatchObject([{ problem: { code: 'stopped', details: { covers: 'tool', id: 'pay-back', by: 'otto', reason: 'Odd amounts.' } } }])
  expect(await w.events(runId, 'action.done')).toHaveLength(1)
  expect([payments().length - before, await refundsAt(invoiceId!)]).toEqual([1, 1])
  if (stop.kind !== 'refused') await w.switches.lift('finance', stop.stop.stopId, 'Repaired.', otto)
}, 30_000)

test('the database is away: the gateway cannot ask for stops, so nothing is paid, also when it goes directly before the call', async () => {
  business.clearFaults()
  const runId = await w.start(pkg, { list: [] }, { workflow: 'pay-back' })
  await w.over(runId)
  const scope = { areaId: 'finance', runId, caseId: (await w.row(runId)).caseId, releaseDigest: [...w.packages].find(([, known]) => known.pkg === pkg)![0] }
  const invoices = await newInvoices(3)
  // The gateway asks first of all, and once more when the key is taken, directly before the call. A way of its own for each, because the
  // store waits five seconds for a database
  const ways = await Promise.all(invoices.map(async (invoiceId, goesAt) => {
    const url = new URL(w.t.ownerUrl)
    const way = await startProxy({ host: url.hostname, port: Number(url.port) }, Buffer.from('nothing is counted'))
    Object.assign(url, { hostname: '127.0.0.1', port: String(way.port) })
    const store = await openStore({ url: String(url), objects: w.t.store.objects, allowOwner: true, connections: 2 })
    const record = new StoredRunRecord({ store, clock: w.clock, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) } })
    const stops = new StoredStops({ store, record, clock: w.clock })
    let asked = 0
    const onThisWay = gatewayWith(store, record, { covering: async question => (++asked === goesAt && (await way.fault('not_reachable')), await stops.covering(question)) })
    const request: ActionRequest = { scope, requestKey: `pay-${goesAt}`, tool: { kind: 'action', id: 'pay-back' }, input: { invoiceId, amount: '10.00', currency: 'EUR' }, agentId: null, forPerson: null, observationIds: [] }
    return { way, store, asked: () => asked, pay: () => onThisWay.act(request) }
  }))
  try {
    await ways[0]!.way.fault('not_reachable')
    const calls = business.calls.length
    const refused = await Promise.all(ways.map(({ pay }) => pay()))
    expect(ways.map(({ asked }) => asked())).toEqual([0, 1, 2])
    expect(refused).toMatchObject(Array(3).fill({ kind: 'refused', code: 'unavailable' }))
    expect(business.calls).toHaveLength(calls)
    await Promise.all(ways.map(({ way }) => way.fault('none')))
    expect((await Promise.all(ways.map(({ pay }) => pay()))).map(({ kind }) => kind)).toEqual(['done', 'done', 'done'])
    expect(await Promise.all(invoices.map(refundsAt))).toEqual([1, 1, 1])
  } finally {
    await Promise.all(ways.map(async ({ store, way }) => (await store.close(), await way.close())))
  }
}, 60_000)
