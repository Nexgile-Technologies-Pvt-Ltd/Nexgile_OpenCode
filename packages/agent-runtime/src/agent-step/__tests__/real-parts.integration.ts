/**
 * An agent step with the real parts of the Runtime: the durable engine, the record, questions, hidden values and the model client on
 * PostgreSQL and HTTP, in processes that are killed after each saved step. Made up are the model behind its address and the business system.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { join } from 'node:path'
import { migrateEngine, PostgresEngine, type RunResult } from '../../engine/index.ts'
import { StoredRunRecord, verifyRecord } from '../../record/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { getRun, sha256 } from '../../store/index.ts'
import type { AgentStepResult } from '../index.ts'
import { ALL_RUNS_ENDED, KEYS, type RealWorkerSettings } from './real-worker.ts'

type Call = [name: string, input: unknown]
/** What the model says next, by the number of its answers so far. */
const SCRIPT: Array<{ calls: Call[] } | { text: string }> = [
  { calls: [['get-invoice', { invoiceId: 'R-1' }], ['refund-allowed', { amount: '40.00', status: 'paid' }], ['read-skill', { name: 'refund-letters' }]] },
  { calls: [['pay-everything', { amount: '1000000.00' }]] },
  { calls: [['goodwill', { invoiceId: 'R-1' }]] },
  { calls: [['book-refund', { invoiceId: 'R-1', amount: '40.00' }]] },
  { text: '{"amount":"0.00","reason":"late"}' },
  { text: '{"amount":"40.00","reason":"late"}' },
]
/** Six model calls with their events, a read, two rules (one with a question before it), a refusal and an action. */
const STEPS = 6 * 2 + 1 + 1 + 2 + 1 + 1

let t: TestStore
let sql: SQL
const asked: Array<{ messages: Array<{ role: string; content: unknown }>; tools: Array<{ function: { name: string } }> }> = []
const model = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request) {
    const body = (await request.json()) as (typeof asked)[number]
    asked.push(body)
    const next = SCRIPT[body.messages.filter(({ role }) => role === 'assistant').length]!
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
  await migrateEngine({ databaseUrl: t.ownerUrl })
  sql = new SQL(t.ownerUrl, { max: 2 })
  await sql.unsafe(`
    create table trial_runs (run_id text primary key, name text not null, scope jsonb not null);
    create table trial_steps (seq bigserial, run_id text, key text, times int not null default 1, primary key (run_id, key));
    create table trial_deaths (run_id text primary key);
    create table trial_bookings (run_id text, request_key text, asked int not null default 1, primary key (run_id, request_key));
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
    exists (select 1 from trial_deaths d where d.run_id = r.run_id) as died
  from trial_runs r left join agent_engine_dbos.workflow_status s on s.workflow_uuid = r.run_id where s.status is null or s.status not in ('SUCCESS', 'ERROR')`

test(`the same output, messages and record, whether or not the process is killed, at each of the ${STEPS} saved steps`, async () => {
  const names = ['never-0', ...(['kept', 'lost'] as const).flatMap((when) => Array.from({ length: STEPS }, (_, i) => `${when}-${i + 1}`))]
  const releaseId = await addTestRelease(t.store, 'finance')
  const runs = await Promise.all(
    names.map(async (name) => {
      const runId = await addTestRun(t.store, 'finance', { releaseId })
      const { caseId } = (await t.store.inArea('finance', (tx) => getRun(tx, runId)))!
      const scope = { areaId: 'finance', runId, caseId, releaseDigest: sha256('refunds 1.0.0') }
      await sql`insert into trial_runs (run_id, name, scope) values (${runId}, ${name}, ${JSON.stringify(scope)}::text::jsonb)`
      return { name, scope }
    }),
  )

  let processes = 0
  const lane = async (): Promise<void> => {
    for (let ended = false; !ended; ) {
      const settings: RealWorkerSettings = { url: t.ownerUrl, folder: t.folder, model: `http://127.0.0.1:${model.port}/v1`, workerId: `worker-${++processes}` }
      const worker = Bun.spawn([process.execPath, join(import.meta.dir, 'real-worker.ts'), JSON.stringify(settings)], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
      const late = setTimeout(() => worker.kill('SIGTERM'), 30_000)
      const [out, err] = await Promise.all([new Response(worker.stdout).text(), new Response(worker.stderr).text(), worker.exited])
      clearTimeout(late)
      ended = out.includes(ALL_RUNS_ENDED)
      if (!ended && worker.signalCode !== 'SIGKILL') throw new Error(`The worker ended by itself, or nothing went on for 30 seconds:\n${out}\n${err}\n${JSON.stringify(await open(), null, 1)}`)
    }
  }
  // two processes at a time, which also take over the runs of each other
  await Promise.all([lane(), lane()])
  // every stop has happened. Two can hit one process in the same moment
  expect(Number((await sql`select count(*)::int as n from trial_deaths`)[0].n)).toBe(names.length - 1)
  expect(processes).toBeGreaterThan(names.length / 2)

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
      return { name, rest, use, costUsd, events: kept.map(({ event }) => event) }
    }),
  )
  await engine.close()

  const [never, ...stopped] = ends
  expect(never!.rest).toMatchObject({ kind: 'done', output: { amount: '40.00', reason: 'late' }, receipts: ['receipt of read-letter/tool-5'], observationIds: ['receipt of read-letter/tool-1'] })
  expect(never!.events.map(({ type }) => type)).toEqual([
    'content.checked', 'model.called', 'rule.decided', 'model.called', 'action.asked', 'action.refused', 'model.called', 'question.asked',
    'question.answered', 'rule.decided', 'model.called', 'model.called', 'model.called',
  ])
  for (const one of stopped) {
    // The sign of a hidden value has letters of its own in each case, and the digest of a request that holds it is another one
    const plain = (value: unknown) => JSON.parse(JSON.stringify(value).replaceAll(/\[iban 1 \w+\]/g, '[iban 1]').replaceAll(/"countedFor":"\w+"/g, '"countedFor":""'))
    expect({ name: one.name, ...plain(one.rest) }).toEqual({ name: one.name, ...plain(never!.rest) })
    expect(one.costUsd).toBe(never!.costUsd)
    expect({ ...one.use, activeMs: 0 }).toEqual({ ...never!.use, activeMs: 0 })
    expect(one.events.map(({ type }) => type)).toEqual(never!.events.map(({ type }) => type))
  }
  // 1,000 tokens at 3 dollars and 100 at 15 dollars for a million, six times
  expect(never!.costUsd).toBe('0.027')

  // each booking is one, however often it was asked for
  const [booked] = await sql`select count(*)::int as bookings, count(distinct run_id)::int as runs from trial_bookings`
  expect({ ...booked }).toEqual({ bookings: names.length, runs: names.length })
  // the model never got the number of the account
  expect(JSON.stringify(asked)).not.toContain('3704')
  expect(new Set(asked.flatMap(({ tools }) => tools.map((tool) => tool.function.name)))).toEqual(new Set(['get-invoice', 'refund-allowed', 'goodwill', 'book-refund', 'read-skill']))
}, 180_000)
