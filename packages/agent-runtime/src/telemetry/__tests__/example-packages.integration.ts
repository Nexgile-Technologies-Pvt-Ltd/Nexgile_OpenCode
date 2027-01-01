/**
 * All example packages run with the real interpreter, gateway, inbox and record (CNS-5), and 22 values go in at every place where a value
 * of the business comes in. None of them is in the traces, the numbers or the log that go to the collector.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { attemptEvents, Gateway, StoredFacts } from '../../gateway/index.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { workflowFile } from '../../interpreter/__tests__/made-up.ts'
import { StoredObservations } from '../../observations/index.ts'
import { putReceivers } from '../../store/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { StoredRights } from '../../teams/index.ts'
import { RunsWorld } from '../../runs/__tests__/world.ts'
import { pdfFile, ScriptedModel, type ScriptedAnswer } from '../../testing/index.ts'
import { MadeUpBoxes } from '../../box/testing/index.ts'
import { ATTRIBUTES_OF, DecisionReader, decisionPage, type DecisionRecord, eventCounter, Follower, LogSender, MetricsSender, traces, type Receiver } from '../index.ts'
import { startReceiver, type TestReceiver } from '../testing/index.ts'

const FIXTURES = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1')
/** Those of which something can run. The others have only entries: what a company calls its things and numbers, and where they stand. */
const EXAMPLES = readdirSync(FIXTURES).filter((name) => ['workflows', 'agents'].some((part) => existsSync(join(FIXTURES, name, part)))).sort()

const PLACES = [
  'case key', 'email of the starter', 'name of the approver', 'letter', 'second input', 'answer of the model', 'thought of the model', 'input of a tool', 'answer of a read', 'field of a read',
  'answer of an action', 'receipt', 'error of a system', 'code of a system', 'reason of a no', 'reason of a yes', 'answer to a question', 'event from outside', 'output of code', 'reason of a cancel',
  'print of a script', 'error of a script',
] as const
/** They look like the values of a business: words, addresses, numbers. */
const MARKS = Object.fromEntries(PLACES.map((place, at) => [place, place === 'output of code' ? '730512908' : at % 3 === 0 ? `mark${at}.zoe@customer.example` : at % 3 === 1 ? `Zoe Mark${at} Customer` : `mark${at}-zoe`])) as Record<(typeof PLACES)[number], string>

function example(name: string, more: Array<[string, string]> = []): AgentPackage {
  const folder = join(FIXTURES, name)
  const files = new Map<string, Uint8Array>(readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(folder, path)).isFile()).map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(folder, path)))]))
  for (const [path, text] of more) files.set(path, new TextEncoder().encode(text))
  const read = readPackage(files)
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  const pkg = structuredClone(read.package.model)
  // As the owners of the entries would have approved them for today
  for (const entry of [pkg.objects, pkg.reads, pkg.actions, pkg.rules].flatMap((of) => Object.values(of))) Object.assign(entry, { state: 'approved', valid: { from: '2027-01-01', until: null } })
  return pkg
}

let w: RunsWorld
let collector: TestReceiver
let logs: LogSender
beforeAll(async () => {
  w = await RunsWorld.open()
  collector = startReceiver()
  // the entries of the examples hold from 2027 on
  w.clock.forward(30 * 86_400_000)
  await w.sql`update people set email = ${MARKS['email of the starter']} where id = 'lea'`
  await w.sql`update people set name = ${MARKS['name of the approver']} where id = 'hugo'`
  for (const id of ['lea', 'hugo']) for (const role of ['shop-lead', 'shop-head', 'service-lead', 'service-head']) await w.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', ${id}, ${role}, 'hand', 'test', now())`
}, 30_000)
afterAll(async () => {
  await w?.drop()
  await collector?.stop()
})

/** The business systems of all examples. */
function systems(): ToolConnector {
  const there = new Set<string>()
  let note = ''
  const done = (output: Json): ToolOutcome => ({ kind: 'done', output, at: w.clock.now().toISOString(), version: MARKS['field of a read'], more: false, notes: [] })
  const markOf = (input: JsonObject) => `mark of ${String(input.invoiceId)}`
  return {
    kind: 'http',
    async read({ operation, input }) {
      const path = String(operation.path)
      if (path === '/refunds') return done(there.has(String(input.invoiceId)) ? { refundId: MARKS['receipt'], status: 'booked' } : { status: 'none' })
      if (path.startsWith('/orders')) return done({ status: there.has(String(input.orderId)) ? 'closed' : MARKS['answer of a read'], lines: [MARKS['field of a read'], 'x'] })
      if (path.endsWith('/payments')) return done([{ number: MARKS['field of a read'], late: false }])
      if (path.endsWith('/orders')) return done([{ number: MARKS['field of a read'], state: 'open' }])
      if (path.endsWith('/letters')) return done([{ number: 'B-1', text: MARKS['field of a read'] }])
      if (path === '/customers/{customerId}') return done({ customerId: input.customerId!, name: MARKS['field of a read'], note })
      if (path.startsWith('/customers')) return done([{ invoiceId: MARKS['field of a read'], mark: 'none' }])
      if (path.startsWith('/letters')) return done({ letterId: input.letterId!, state: there.has(String(input.letterId)) ? 'sent' : 'none' })
      return done({ invoiceId: input.invoiceId!, customerId: MARKS['field of a read'], amount: '600.00', status: 'paid', mark: there.has(markOf(input)) ? 'complaint' : 'none', title: MARKS['answer of a read'] })
    },
    async write({ operation, input }) {
      if (fails) return { kind: 'refused', code: MARKS['code of a system'], message: MARKS['error of a system'] } as ToolOutcome
      if (typeof input.note === 'string') note = input.note
      if (operation.method === 'DELETE') there.delete(markOf(input))
      else there.add(String(operation.path).endsWith('/mark') ? markOf(input) : String(input.letterId ?? input.invoiceId ?? input.orderId))
      return done({ refundId: MARKS['receipt'], status: MARKS['answer of an action'] })
    },
  }
}
let fails = false

function connect(pkgOf: (digest: string) => AgentPackage): void {
  const { store } = w.t
  const finance = systems()
  const log = { warn: (event: string, fields: Record<string, unknown> = {}) => logs.add({ at: w.clock.now(), level: 'warn', event, fields: fields as Record<string, string> }) }
  const gateway = new Gateway({
    packages: { load: async (_area, digest) => pkgOf(digest), active: async () => null },
    facts: new StoredFacts(store),
    policy: { decide: async () => ({ allowed: true, decidedBy: [{ id: 'all', file: 'policies/all.cedar' }], errors: [] }) },
    ledger: new PostgresLedger({ store, now: () => w.clock.now(), onChange: attemptEvents(w.record, store) }),
    observations: new StoredObservations({ store, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) } }),
    connectors: { of: async () => finance },
    rights: new StoredRights({ store, clock: w.clock }),
    content: { check: w.services.content.check, reveal: w.services.content.reveal } as never,
    stops: { covering: async () => null },
    approvals: w.approvals,
    record: w.record,
    clock: w.clock,
    log,
  })
  // An example has a limit for each person, so its actions happen for one
  w.outside.gateway = { act: (request, signal) => gateway.act({ ...request, forPerson: 'lea' }, signal) }
  w.outside.functions = async () => ({ kind: 'done', output: Number(MARKS['output of code']) })
}

/** Everything that people and other systems do in the runs that are open, until all are over. */
async function accompany(runIds: string[], options: { says?: 'no'; cancel?: true } = {}): Promise<void> {
  let [events, quiet, before] = [0, 0, '']
  const end = performance.now() + 25_000
  for (;;) {
    const open = (await w.sql`select id from runs where ended_at is null`) as Array<{ id: string }>
    if (open.length === 0) break
    if (performance.now() > end) throw new Error(`Still open: ${JSON.stringify(await w.sql`select id, state, workflow from runs where ended_at is null`)} ${JSON.stringify(await w.sql`select run_id, key, state from run_steps where ended_at is null`)}`)
    for (const { id } of (await w.sql`select id from approvals where state = 'open'`) as Array<{ id: string }>) {
      for (const person of ['lea', 'hugo']) await w.approvals.decide({ areaId: 'finance', approvalId: id, person, answer: options.says ?? 'yes', reason: MARKS[options.says ? 'reason of a no' : 'reason of a yes'] })
    }
    for (const { id, workflow } of (await w.sql`select q.id, r.workflow from questions q join runs r on r.area_id = q.area_id and r.id = q.run_id where q.state = 'open'`) as Array<{ id: string; workflow: string }>) {
      const answers: Record<string, JsonObject> = { everything: { choice: 'x', words: MARKS['answer to a question'], day: '2027-01-26' }, complaint: { send: 'send' } }
      const answer = answers[workflow] ?? { note: MARKS['answer to a question'] }
      expect(await w.questions.answer({ areaId: 'finance', questionId: id, person: 'lea', answer })).toMatchObject({ kind: 'taken' })
    }
    for (const { event, key } of (await w.sql`select distinct event, key from event_waits`) as Array<{ event: string; key: string }>) {
      if (options.cancel) for (const runId of runIds) await w.cancel(runId, MARKS['reason of a cancel'])
      else await w.waits.tell({ areaId: 'finance', event, key, value: { from: MARKS['event from outside'] }, eventId: `event ${events++}`, by: { kind: 'person', id: 'person-2' } })
    }
    await Bun.sleep(20)
    // Nothing happens any more: what is left waits for the time
    const now = JSON.stringify(await w.sql`select sum(event_count)::int as events, string_agg(state, ',' order by id) as states from runs`)
    quiet = now === before ? quiet + 1 : 0
    before = now
    if (quiet > 10) {
      await w.forward(12 * 3_600_000)
      quiet = 0
    }
  }
  for (const runId of runIds) await w.over(runId)
}

async function decisionOf(pkg: AgentPackage, runId: string): Promise<DecisionRecord> {
  const reader = new DecisionReader(pkg, pkg.workflows.refund!)
  for (const event of await w.record.read({ areaId: 'finance', runId, after: 0, limit: 500 })) reader.add(event)
  const now = w.clock.now()
  return reader.result({ areaId: 'finance', runId, caseKey: 'x', isTest: false, package: { name: 'refunds', version: '1.0.0', digest: 'x' }, startedAt: now, endedAt: now })
}

/** Sends all that there is to the collector. */
async function send(): Promise<void> {
  const { store } = w.t
  const known = await store.asAdministrator((tx) => putReceivers(tx, ['traces', 'metrics'], w.clock.now()))
  const target = { url: collector.url, headers: {}, tls: {} }
  const service = { version: '1', instance: 'one' }
  const saying = { onAway: () => {}, onBack: () => {}, onGivenUp: () => {}, onError: (err: unknown) => { throw err } }
  const follow = (receiver: Receiver) => new Follower({ store, clock: w.clock, program: 'one', receiver, ...saying }).sendAll()
  await follow(traces({ store, target, service, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }, salt: known.get('traces')!.salt, onRefused: () => {} }))
  await follow(eventCounter(store))
  await new MetricsSender({ store, clock: w.clock, target, version: '1', counter: { isTaken: true }, since: known.get('metrics')!.since, ...saying }).sendOnce()
  await logs.sendAll()
}

describe('the example packages', () => {
  test('are those that this test runs', () => {
    // These add nothing that is sent: a chat, judges, which only the tests ask, a ready connection, which is one over HTTP by then, notes, which
    // no Runtime gets, a test that compares groups of people, skills with files, a table in a file, letters and tables that are written as files, files that go to a system and come from one, over HTTP and in folders, what tables mean, a region for models, which is a line of the settings, MCP servers and an agent of another platform, which are connections, and freight, whose systems speak XML over HTTP. `knowledge` reads documents of a knowledge base and `orders` gives data another
    // form: both are reads and steps like those here, and the script of `deliveries` is one like that of `everything`. `offer` asks somebody outside: people/__tests__/outside.integration.ts has that
    // `credit-check` and `new-offer`, which calls it, have only kinds of steps that are here
    // `delays` has only steps with a rule, and `refund` has these too
    // what the computer of `supplier-portal` does stands in the record only: spans.ts makes nothing of it, and its step is told as that of `everything` is
    // `figures` asks a database and `targets` tables of the package, which is a read, simulated users talk with `talks` before it is used, and the steps with a score of `incoming-letters` and the plan of `parts-offer` are told as those of `everything` are
    // `lamp-help` is a desk as `helpdesk` is one, for people without an account
    // `judged-desk` and `severe-desk` are desks with ready judges, which only the tests ask, and what they do is in `helpdesk` and `letters`. The programs of `bills` are judges too
    // what `closed-tickets` keeps in a base and what `turnover` draws beside a chat stand in the record only: spans.ts makes nothing of `knowledge.kept` and `sheet.made`
    // what the shell of `data-delivery`, `many-repositories` and `small-repair` does stands in the record only too: spans.ts makes nothing of the events of a workbench. `service-answers` searches its knowledge as `knowledge` does
    // what `salaries` locks, opens, signs and checks stands in the record only: spans.ts makes nothing of `protect.used`, and its steps are told with their kind
    // what `product-pages` writes is told as the files of `everything` are: with the kind of the step, and no word of the file
    const others = ['bills', 'bulk-order', 'claims', 'closed-tickets', 'contract-changes', 'countries', 'credit-check', 'customer-papers', 'customs-news', 'data-delivery', 'delays', 'deliveries', 'figures', 'freight', 'helpdesk', 'incoming-letters', 'judged-desk', 'judges', 'knowledge', 'lamp-help', 'lending', 'many-repositories', 'new-offer', 'notes', 'offer', 'open-invoices', 'opening-hours', 'orders', 'parcels', 'parts-offer', 'price-check', 'product-pages', 'region', 'salaries', 'servers', 'service-answers', 'severe-desk', 'signed-contract', 'small-repair', 'supplier-claims', 'supplier-portal', 'talks', 'targets', 'tasks', 'turnover', 'waiting-orders']
    expect(EXAMPLES).toEqual(['complaints', 'credit', 'everything', 'letters', 'refund', 'smallest', ...others].sort())
  })

  test('run, and none of 22 values of the business is in what goes to the collector', async () => {
    expect(new Set(Object.values(MARKS)).size).toBe(22)
    const known = await w.t.store.asAdministrator((tx) => putReceivers(tx, ['traces', 'metrics'], w.clock.now()))
    expect(known.size).toBe(2)
    logs = new LogSender({ target: { url: collector.url, headers: {}, tls: {} }, service: { version: '1', instance: 'one' }, clock: w.clock })

    // This one is written to be read. Two of its steps cannot run without an amount, one keeps nothing of what it hears, and one takes a letter for a picture
    const runnable = [['with: { country: DE }', 'with: { country: DE, amount: "40.00" }'], ['action: close-order\n    with: { orderId: a }', 'action: close-order\n    with: { orderId: a, amount: "40.00" }'], ['output: { type: object, properties: {} }', 'output: { type: object, properties: { from: { type: string } } }'], ['photo: "${steps.letter.output.file}"', 'photo: null']]
      .reduce((text, [from, to]) => { expect(text).toContain(from!); return text.replace(from!, to!) }, readFileSync(join(FIXTURES, 'everything/workflows/everything.yaml'), 'utf8'))
    const packages = {
      refund: example('refund'),
      complaints: example('complaints'),
      everything: example('everything', [['workflows/everything.yaml', runnable]]),
      // it has only an agent, so here is a workflow around it
      credit: example('credit'),
      letters: example('letters'),
      smallest: example('smallest', [(([path, text]) => [path, text.replace('invoiceId:', 'letter: { type: string }\n    invoiceId:')])(workflowFile('flow', '- { id: read, title: Read, kind: agent, agent: reader, with: { letter: "${input.letter}" } }')) as [string, string]]),
    }
    connect((digest) => w.packages.get(digest)!.pkg)
    // a step of `everything` writes a PDF, and no test needs an Office program on its machine
    w.outside.printer = { print: async () => ({ ok: true, pdf: pdfFile([{ lines: [MARKS['letter']] }]) }) }
    w.outside.models = new ScriptedModel(({ messages, tools }): ScriptedAnswer => {
      const names = tools.map(({ name }) => name)
      const answers = messages.filter(({ role }) => role === 'assistant').length
      const [invoices, unmark, invoice, order] = ['find_invoices', 'unmark', 'invoice', 'order'].map((part) => names.find((name) => name.replaceAll('-', '_').includes(part)))
      const text = MARKS['thought of the model']
      // the team of the credit limit: the agent that asks, its three readers, and the clerk
      const customer = { customerId: MARKS['second input'].slice(0, 40) }
      if (names.includes('clerk')) {
        if (answers === 0) return { text, calls: ['payments', 'orders', 'letters'].map((name) => ({ name, input: customer })) }
        return answers === 1 ? { text, calls: [{ name: 'clerk', input: { ...customer, note: MARKS['answer of the model'] } }] } : { text: JSON.stringify({ reliable: 'good', why: MARKS['answer of the model'] }) }
      }
      if (names.includes('write-note')) return answers === 0 ? { text, calls: [{ name: 'write-note', input: { ...customer, note: MARKS['answer of the model'] } }] } : { text: JSON.stringify({ written: true }) }
      const find = names.find((name) => ['find-payments', 'find-orders', 'find-letters'].includes(name))
      if (find) return answers === 0 ? { text, calls: [{ name: find, input: customer }] } : { text: JSON.stringify({ [{ 'find-payments': 'late', 'find-orders': 'open', 'find-letters': 'complaints' }[find]!]: 0, summary: MARKS['answer of the model'] }) }
      if (answers === 0 && invoices) return { text, calls: [{ name: invoices, input: { customerId: MARKS['second input'] } }] }
      if (answers === 0 && invoice) return { text, calls: [{ name: invoice, input: { invoiceId: MARKS['input of a tool'] } }] }
      if (answers === 0 && order) return { text, calls: [{ name: order, input: { orderId: MARKS['input of a tool'].slice(0, 20) } }, { name: MARKS['input of a tool'], input: { orderId: MARKS['input of a tool'] } }] }
      if (invoices) return { text: JSON.stringify({ invoiceIds: [MARKS['field of a read']], howMany: 1, wish: 'sorry' }) }
      if (unmark) return { text: JSON.stringify({ answer: `Dear customer, ${MARKS['answer of the model']}` }) }
      if (invoice) return { text: JSON.stringify({ amount: '600.00', reason: 'broken' }) }
      if (order) return { text: JSON.stringify({ text: MARKS['answer of the model'] }) }
      return { text: JSON.stringify({ topic: 'refund' }) }
    })

    // what a script prints and what the language says about its errors stands in the record alone
    await w.services.code!.turn('finance', true, 'For the tests.', { kind: 'person', id: 'hugo' })
    w.outside.boxes = new MadeUpBoxes(() => ({
      kind: 'ended', code: 0, signal: null, output: MARKS['print of a script'], errors: MARKS['error of a script'],
      files: [{ name: 'result.json', bytes: new TextEncoder().encode('{"result": 1}') }], times: { waitedMs: 0, startMs: 1, tookMs: 1 },
    }))

    const letter = { invoiceId: MARKS['second input'].slice(0, 40), letter: `I am ${MARKS['letter']} and want my money back.` }
    const start = async (pkg: AgentPackage, workflow: string, input: JsonObject): Promise<string> => {
      const runId = await w.start(pkg, input, { workflow })
      await w.sql`update cases set key = ${`${MARKS['case key']} ${runId}`} where run_id = ${runId}`
      return runId
    }
    for (const pkg of Object.values(packages)) await openConnections(w.t.store, 'finance', pkg)
    const runs: string[] = [await start(packages.refund, 'refund', letter), await start(packages.smallest, 'flow', { letter: letter.letter }), await start(packages.everything, 'everything', { orderId: MARKS['second input'] }), await start(packages.complaints, 'complaint', { complaintId: 'K-1', customerId: MARKS['second input'], complaint: letter.letter }), await start(packages.credit, 'credit', { requestId: 'L-1', customerId: MARKS['second input'].slice(0, 40), limit: '800.00' }), await start(packages.letters, 'letters-of-a-day', { letters: [{ number: 1, customer: MARKS['second input'].slice(0, 40), print: MARKS['letter'] }] })]
    await accompany(runs)
    expect((await w.over(runs[0]!)).result).toBe('done')
    expect((await w.over(runs[1]!)).result).toBe('done')
    expect((await w.over(runs[3]!)).result).toBe('done')
    expect(await w.over(runs[4]!)).toMatchObject({ result: 'done', problem: null })
    expect(new Set((await w.events(runs[4]!, 'helper.asked')).map(({ helper }) => helper))).toEqual(new Set(['payments', 'orders', 'letters', 'clerk']))
    expect((await w.steps(runs[3]!)).map(({ step }) => step)).toContain('sent')
    expect(await w.over(runs[5]!)).toMatchObject({ result: 'done', problem: null })
    // it starts itself, and may do that only so many levels deep
    expect(await w.over(runs[2]!)).toMatchObject({ result: 'failed' })
    // the same again, and a person says no; then the business system says no, and a person has to answer; then somebody cancels it
    const refused = await start(packages.refund, 'refund', { ...letter, invoiceId: 'B' })
    await accompany([refused], { says: 'no' })
    fails = true
    const failed = await start(packages.refund, 'refund', { ...letter, invoiceId: 'C' })
    await accompany([failed])
    fails = false
    const canceled = await start(packages.everything, 'everything', { orderId: 'D' })
    await accompany([canceled], { cancel: true })
    expect((await w.row(canceled)).state).toBe('canceled')

    // what the real records of these runs say to the customer
    const booked = await decisionOf(packages.refund, runs[0]!)
    expect(booked).toMatchObject({ decision: { result: 'booked', words: 'You get 600.00 euros back.' }, decidedBy: 'person', aPersonTookPart: true, people: ['hugo'], ai: [{ title: 'Read the letter', times: 1 }] })
    expect(booked.reasons.map(({ kind }) => kind)).toEqual(['rule', 'approval'])
    const no = await decisionOf(packages.refund, refused)
    expect(no).toMatchObject({ decision: null, decidedBy: 'person', reasons: [{ kind: 'rule' }, { kind: 'approval', result: 'refused', words: MARKS['reason of a no'] }] })
    expect(decisionPage(no, { language: 'en', names: {}, reviewers: [] })).toContain('was asked and said no')
    expect((await decisionOf(packages.refund, failed)).reasons).toMatchObject([{ kind: 'rule' }, { kind: 'approval' }, { kind: 'action', result: 'refused' }])

    logs.add({ at: w.clock.now(), level: 'info', event: 'stopped', fields: {} })
    await send()

    // the values were there: the record has every one of them
    const kept = JSON.stringify([await Promise.all([...runs, refused, failed, canceled].map((runId) => w.kept(runId))), await w.sql`select key from cases`, await w.sql`select email, name from people`, await w.sql`select receipt, error::text from action_attempts`, await w.sql`select reason, own_reason from decisions`, w.outside.models instanceof ScriptedModel ? w.outside.models.requests : null, await w.sql`select error::text from runs`, await w.sql`select input::text, output::text from run_steps`])
    expect(PLACES.filter((place) => !kept.includes(MARKS[place]) && !kept.includes(MARKS[place].slice(0, 20)))).toEqual([])

    const sent = collector.got.map(({ body, path }) => `${path} ${body}`).join('\n')
    for (const path of ['/v1/traces', '/v1/metrics', '/v1/logs']) expect(sent).toContain(path)
    expect(Object.entries(MARKS).filter(([, mark]) => sent.includes(mark) || sent.includes(mark.slice(0, 12)))).toEqual([])
    expect(sent).not.toMatch(/zoe|customer\.example/i)
    expect(sent).not.toMatch(/\bmia\b|\blea\b|\bhugo\b/)

    // what charts and alerts may ask for is what the numbers have
    const numbers = collector.lines().flatMap((body) => (body.resourceMetrics?.[0].scopeMetrics[0].metrics ?? []) as Array<{ name: string } & Record<string, { dataPoints: Array<{ attributes: Array<{ key: string }> }> }>>)
    expect(numbers.length).toBeGreaterThan(20)
    for (const { name, sum, gauge, histogram } of numbers) {
      const had = (sum ?? gauge ?? histogram)!.dataPoints.flatMap(({ attributes }) => attributes.map(({ key }) => key))
      expect([name, ...new Set(had)].sort()).toEqual([name, ...(ATTRIBUTES_OF as Record<string, readonly string[]>)[name]!].filter((key) => key === name || had.includes(key)).sort())
    }

    // and it is not empty: each kind of step of the examples has its span
    const spans = collector.lines().flatMap((body) => (body.resourceSpans?.[0].scopeSpans[0].spans ?? []) as Array<{ name: string; attributes: Array<{ key: string; value: { stringValue?: string } }> }>)
    const kinds = new Set(spans.flatMap(({ attributes }) => attributes.filter(({ key }) => key === 'nexgile.step.kind').map(({ value }) => value.stringValue)))
    expect([...kinds].sort()).toEqual(['action', 'agent', 'ask', 'choose', 'classify', 'code', 'data', 'each', 'end', 'helper', 'parallel', 'read', 'remember', 'repeat', 'rule', 'script', 'wait', 'workflow', 'write-file'])
    expect([...new Set(spans.map(({ name }) => name.split(' ')[0]))].sort()).toEqual(['approval', 'chat', 'code', 'execute_tool', 'invoke_agent', 'question', 'run', 'step'])
  }, 60_000)
})
