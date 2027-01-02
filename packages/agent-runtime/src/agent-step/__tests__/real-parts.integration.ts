/**
 * An agent step with the real parts of the Runtime: the durable engine, the gateway with its ledger, the record, questions, approvals,
 * hidden values and the model client on PostgreSQL and HTTP, in processes that are killed after each saved step. `real-worker.ts` says
 * what is made up.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { join } from 'node:path'
import { migrateEngine, PostgresEngine, type RunResult } from '../../engine/index.ts'
import { StoredRunRecord, verifyRecord } from '../../record/index.ts'
import { addTestRelease, addTestRun, createTestStore, openConnections, type TestStore } from '../../store/testing/index.ts'
import type { JsonObject, RunEvent } from '../../contracts/index.ts'
import { getRun, sha256 } from '../../store/index.ts'
import { known } from '../../testing/index.ts'
import type { AgentStepResult } from '../index.ts'
import { examplePackage, ALL_RUNS_ENDED, KEYS, type RealWorkerSettings, STARTED_AT } from './real-worker.ts'

type Call = [name: string, input: unknown]
/** What the model says next about an invoice, by the number of its answers so far. */
const script = (invoiceId: string): Array<{ calls: Call[] } | { text: string }> => [
  { calls: [['get-invoice', { invoiceId }], ['refund-allowed', { amount: '600.00', status: 'paid' }], ['read-skill', { name: 'refund-letters' }]] },
  { calls: [['pay-everything', { amount: '1000000.00' }]] },
  { calls: [['goodwill', { invoiceId }]] },
  { calls: [['book-refund', { invoiceId, amount: '600.00' }]] },
  { text: '{"amount":"0.00","reason":"late"}' },
  { text: '{"amount":"600.00","reason":"late"}' },
]
/** Six model calls with their events, a read, two rules (one with a question before it), a refusal, and an action that needs a yes. */
const STEPS = 6 * 2 + 1 + 1 + 2 + 1 + 2

let t: TestStore
let sql: SQL
const asked: Array<{ messages: Array<{ role: string; content: unknown }>; tools: Array<{ function: { name: string } }> }> = []
const model = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request) {
    const body = (await request.json()) as (typeof asked)[number]
    asked.push(body)
    const next = script(/R-(never|kept|lost)-\d+/.exec(JSON.stringify(body.messages))![0])[body.messages.filter(({ role }) => role === 'assistant').length]!
    const delta =
      'text' in next
        ? { role: 'assistant', content: next.text }
        : { role: 'assistant', tool_calls: next.calls.map(([name, input], index) => ({ index, id: `call_${name}`, type: 'function', function: { name, arguments: JSON.stringify(input) } })) }
    const piece = (value: object) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'made-up', ...value })}\n\n`
    return new Response(
      piece({ choices: [{ index: 0, delta, finish_reason: null }] }) +
        piece({ choices: [{ index: 0, delta: {}, finish_reason: 'text' in next ? 'stop' : 'tool_calls' }] }) +
        piece({ choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 } }) +
        'data: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    )
  },
})

beforeAll(async () => {
  t = await createTestStore()
  await openConnections(t.store, 'finance', examplePackage())
  await migrateEngine({ databaseUrl: t.ownerUrl })
  sql = new SQL(t.ownerUrl, { max: 2 })
  await sql.unsafe(`
    create table trial_runs (run_id text primary key, name text not null, scope jsonb not null);
    create table trial_steps (seq bigserial, run_id text, key text, times int not null default 1, primary key (run_id, key));
    create table trial_deaths (run_id text primary key);
    create table trial_bookings (invoice text not null, key text primary key, asked int not null default 1);
    insert into people (id, issuer, subject, email, name, created_at) values ('ada', 'https://id.example.com', 'ada', 'ada@acme.test', 'Ada', now());
    insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', 'ada', 'finance-lead', 'hand', 'test', now());
  `)
})
afterAll(async () => {
  await model.stop(true)
  await sql?.close()
  await t?.drop()
})

/** What the runs that are not over did last, for the message of a failure. */
const open = () => sql`
  select r.name, s.status, (select key from trial_steps where run_id = r.run_id order by seq desc limit 1) as last,
    exists (select 1 from trial_deaths d where d.run_id = r.run_id) as died,
    (select string_agg(a.id || ' ' || a.state || ' ' || a.signal_due::text || ' ' || a.digest, ', ') from approvals a where a.run_id = r.run_id) as approvals
  from trial_runs r left join agent_engine_dbos.workflow_status s on s.workflow_uuid = r.run_id where s.status is null or s.status not in ('SUCCESS', 'ERROR')`

test(`the same output, messages and record, whether or not the process is killed, at each of the ${STEPS} saved steps`, async () => {
  const names = ['never-0', ...(['kept', 'lost'] as const).flatMap((when) => Array.from({ length: STEPS }, (_, i) => `${when}-${i + 1}`))]
  const releaseId = await addTestRelease(t.store, 'finance')
  const runs = await Promise.all(
    names.map(async (name) => {
      const runId = await addTestRun(t.store, 'finance', { releaseId, at: STARTED_AT })
      const { caseId } = (await t.store.inArea('finance', (tx) => getRun(tx, runId)))!
      const scope = { areaId: 'finance', runId, caseId, releaseDigest: sha256('refunds 1.0.0') }
      await sql`insert into trial_runs (run_id, name, scope) values (${runId}, ${name}, ${JSON.stringify(scope)}::text::jsonb)`
      return { name, scope }
    }),
  )

  let processes = 0
  const began = Date.now()
  const lane = async (): Promise<void> => {
    for (let ended = false; !ended; ) {
      const settings: RealWorkerSettings = { url: t.ownerUrl, folder: t.folder, model: `http://127.0.0.1:${model.port}/v1`, workerId: `worker-${++processes}`, began }
      const worker = Bun.spawn([process.execPath, join(import.meta.dir, 'real-worker.ts'), JSON.stringify(settings)], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
      // a busy machine is slow, and that is no mistake: only what stands still is
      const still = { done: -1, since: Date.now() }
      const late = setInterval(async () => {
        const [{ done }] = await sql`select coalesce(sum(times), 0)::int as done from trial_steps`.catch(() => [still])
        if (done !== still.done) Object.assign(still, { done, since: Date.now() })
        else if (Date.now() - still.since > 30_000) worker.kill('SIGTERM')
      }, 1_000)
      const [out, err] = await Promise.all([new Response(worker.stdout).text(), new Response(worker.stderr).text(), worker.exited])
      clearInterval(late)
      ended = out.includes(ALL_RUNS_ENDED)
      if (!ended && worker.signalCode !== 'SIGKILL') throw new Error(`The worker ended by itself, or nothing went on for 30 seconds:\n${out}\n${err}\n${JSON.stringify(await open(), null, 1)}`)
    }
  }
  // two processes at a time, which also take over the runs of each other
  await Promise.all([lane(), lane()])
  // every stop has happened. Two can hit one process in the same moment
  expect(Number((await sql`select count(*)::int as n from trial_deaths`)[0].n)).toBe(names.length - 1)
  expect(processes).toBeGreaterThan(names.length / 2)
  expect(Number((await sql`select count(*)::int as n from trial_steps where run_id = ${runs[0]!.scope.runId}`)[0].n)).toBe(STEPS)

  const engine = new PostgresEngine({ databaseUrl: t.ownerUrl, objects: t.store.objects, workerId: 'reads-only' })
  await engine.open()
  const record = new StoredRunRecord({ store: t.store, clock: { now: () => new Date() }, keys: KEYS })
  const ends = await Promise.all(
    runs.map(async ({ name, scope }) => {
      const result = (await engine.result(scope.runId)) as Extract<RunResult, { status: 'done' }>
      if (result.status !== 'done') throw new Error(`${name}: ${JSON.stringify(result)}`)
      const kept = await record.read({ areaId: 'finance', runId: scope.runId, after: 0, limit: 200 })
      expect(await verifyRecord({ store: t.store }, scope)).toMatchObject({ events: kept.length, problem: null })
      const { use, costUsd, ...rest } = result.output as unknown as AgentStepResult
      return { name, rest, use, costUsd, events: kept.map(({ event }) => known(event)) }
    }),
  )
  await engine.close()

  // What is another one in each run: the invoice, numbers of the Runtime, the letters in the sign of a hidden value, and so each digest of a
  // text that holds one of them: the request, and the mark around data
  const plain = (value: unknown, name: string): JsonObject => {
    const words = JSON.stringify(value).replaceAll(`R-${name}`, 'R-1').replaceAll(/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/g, 'id')
    return JSON.parse(words.replaceAll(/\[iban 1 \w+\]/g, '[iban 1]').replaceAll(/"countedFor":"\w+"/g, '"countedFor":""').replaceAll(/data-[\da-f]{16}/g, 'data')) as JsonObject
  }
  const [never, ...stopped] = ends
  expect(plain(never!.rest, never!.name)).toMatchObject({ kind: 'done', output: { amount: '600.00', reason: 'late' }, receipts: ['id'], observationIds: ['obs-id'] })
  // Each read is an observation of its own. One that the process did not live to save is done again, and the record has both
  const isSecondRead = (event: RunEvent, at: number, all: RunEvent[]): boolean =>
    event.type === 'action.done' && event.requestKey === 'read-letter/tool-1' && all.findIndex((other) => other.type === event.type && other.requestKey === event.requestKey) < at
  // What one answer of the model asks for goes on side by side, so either can be written first. Here the rule stands before the others of its turn
  const story = (events: RunEvent[]): string[] => {
    let turn = 0
    const place = (type: string): number => (type === 'model.called' ? 0 : type === 'rule.decided' ? 1 : 2)
    return events.filter((event, at, all) => !isSecondRead(event, at, all)).map(({ type }) => ({ type, turn: type === 'model.called' ? ++turn : turn }))
      .sort((a, b) => a.turn - b.turn || place(a.type) - place(b.type)).map(({ type }) => type)
  }
  expect(story(never!.events)).toEqual([
    'content.checked', 'model.called', 'rule.decided', 'action.asked', 'action.done',
    'model.called', 'action.asked', 'action.refused',
    'model.called', 'rule.decided', 'question.asked', 'question.answered',
    'model.called', 'action.asked', 'approval.asked', 'approval.said', 'approval.decided', 'action.done',
    'model.called', 'model.called',
  ])
  for (const one of stopped) {
    expect({ name: one.name, ...plain(one.rest, one.name) }).toEqual({ name: one.name, ...plain(never!.rest, never!.name) })
    expect({ name: one.name, events: story(one.events) }).toEqual({ name: one.name, events: story(never!.events) })
  }
  for (const { name, use, costUsd, events } of ends) {
    // 1,000 tokens at 3 dollars and 100 at 15 dollars for a million, six times
    const paid = events.reduce((sum, event) => sum + (event.type === 'model.called' ? Math.round(Number(event.costUsd) * 1e9) : 0), 0)
    expect({ name, paid, modelCalls: use.modelCalls, toolCalls: use.toolCalls }).toEqual({ name, paid: 27_000_000, modelCalls: 6, toolCalls: 6 })
    // a call that was cut off with its program, whichever run stopped it, is none of the agent, and counts with the most that it can have used
    const isCut = use.unsaid > 0
    expect({ name, isMore: [use.cost > 27_000_000, use.tokens > 6_600, Number(costUsd) > 0.027] }).toEqual({ name, isMore: [isCut, isCut, isCut] })
    const isOfRun = new RegExp(`R-${name}(?!\\d)`)
    const left = asked.filter(({ messages }) => isOfRun.test(JSON.stringify(messages))).length
    expect({ name, isCounted: left >= 6 && left <= use.modelCalls + use.unsaid }).toEqual({ name, isCounted: true })
  }

  // each refund is booked once, and no call went out twice when the process stopped beside it
  const [booked] = await sql`select count(*)::int as bookings, count(distinct invoice)::int as invoices from trial_bookings`
  expect({ ...booked }).toEqual({ bookings: names.length, invoices: names.length })
  // the model never got the number of the account. Four digits alone can stand in a mark of the data, which is made by chance
  expect(JSON.stringify(asked)).not.toMatch(/3704 ?0044/)
  expect(new Set(asked.flatMap(({ tools }) => tools.map((tool) => tool.function.name)))).toEqual(new Set(['get-invoice', 'refund-allowed', 'goodwill', 'book-refund', 'read-skill']))
}, 180_000)
