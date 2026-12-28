/**
 * An agent that calculates, in processes that are killed right before and right after each saved step (SBX-3). Its programs write a table with
 * the time in it, so a program that ran twice gives another file: only one of them may be left.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { join } from 'node:path'
import { ALL_RUNS_ENDED, examplePackage, KEYS, type RealWorkerSettings, STARTED_AT } from '../../agent-step/__tests__/real-worker.ts'
import type { AgentStepResult } from '../../agent-step/index.ts'
import { MadeUpBoxes } from '../../box/testing/index.ts'
import { CodeDesk } from '../../code/index.ts'
import { migrateEngine, PostgresEngine, type RunResult } from '../../engine/index.ts'
import { StoredRunRecord, verifyRecord } from '../../record/index.ts'
import { StoredStops } from '../../stops/index.ts'
import { getRun, sha256 } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, openConnections, type TestStore } from '../../store/testing/index.ts'
import { known } from '../../testing/index.ts'

const FIRST = 'import json, time\namount = json.load(open("answers/1-get-invoice.json"))["amount"]\nopen("sum.csv", "w").write(f"amount;at\\n{amount};{time.time_ns()}\\n")\nopen("notes.txt", "w").write(amount)\nprint("first", amount)'
const SECOND = 'print("second", open("notes.txt").read(), len(open("sum.csv").readlines()))'
const THIRD = 'import time\nopen("sum.csv", "w").write(f"total;at\\n600;{time.time_ns()}\\n")\nprint("third")'
type Call = [name: string, input: unknown]
const SCRIPT: Array<{ calls: Call[] } | { text: string }> = [
  { calls: [['get-invoice', { invoiceId: 'R' }]] },
  // two programs of one answer run one after the other, in the same folder
  { calls: [['calculate', { code: FIRST }], ['calculate', { code: SECOND }]] },
  { calls: [['calculate', { code: THIRD }]] },
  { text: '{"amount":"600.00","reason":"late"}' },
]

let t: TestStore
let sql: SQL
const model = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request) {
    const { messages } = (await request.json()) as { messages: Array<{ role: string }> }
    const next = SCRIPT[messages.filter(({ role }) => role === 'assistant').length]!
    const delta = 'text' in next
      ? { role: 'assistant', content: next.text }
      : { role: 'assistant', tool_calls: next.calls.map(([name, input], index) => ({ index, id: `call_${name}_${index}`, type: 'function', function: { name, arguments: JSON.stringify(input) } })) }
    const piece = (value: object) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'made-up', ...value })}\n\n`
    return new Response(
      piece({ choices: [{ index: 0, delta, finish_reason: null }] }) + piece({ choices: [{ index: 0, delta: {}, finish_reason: 'text' in next ? 'stop' : 'tool_calls' }] }) +
        piece({ choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 } }) + 'data: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    )
  },
})

const clock = { now: () => STARTED_AT }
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
  `)
  const record = new StoredRunRecord({ store: t.store, clock, keys: KEYS })
  const desk = new CodeDesk({ store: t.store, clock, record, stops: new StoredStops({ store: t.store, record, clock }), content: null as never, boxes: new MadeUpBoxes(() => ({ result: null })), isHere: () => true })
  await desk.turn('finance', true, 'For the tests.', { kind: 'person', id: 'hugo' })
})
afterAll(async () => {
  await model.stop(true)
  await sql?.close()
  await t?.drop()
})

/** Four calls of the model with their events, a read, and three programs with four steps each. */
const STEPS = 4 * 2 + 1 + 3 * 4

test('whenever the process is killed, each program counts once, its files are there once, and the next program finds the folder as it was', async () => {
  const names = ['never-0', ...(['kept', 'lost'] as const).flatMap((when) => Array.from({ length: STEPS }, (_, i) => `${when}-${i + 1}`)), ...Array.from({ length: 50 - 1 - 2 * STEPS }, (_, i) => `lost-${1 + i * 3}`)]
  const releaseId = await addTestRelease(t.store, 'finance')
  const runs = await Promise.all(names.map(async (name) => {
    const runId = await addTestRun(t.store, 'finance', { releaseId, at: STARTED_AT })
    const { caseId } = (await t.store.inArea('finance', (tx) => getRun(tx, runId)))!
    const scope = { areaId: 'finance', runId, caseId, releaseDigest: sha256('refunds 1.0.0') }
    await sql`insert into trial_runs (run_id, name, scope) values (${runId}, ${name}, ${JSON.stringify(scope)}::text::jsonb)`
    return { name, scope }
  }))
  let processes = 0
  const began = Date.now()
  const lane = async (): Promise<void> => {
    for (let ended = false; !ended; ) {
      const settings: RealWorkerSettings = { url: t.ownerUrl, folder: t.folder, model: `http://127.0.0.1:${model.port}/v1`, workerId: `worker-${++processes}`, began, calculates: true }
      const worker = Bun.spawn([process.execPath, join(import.meta.dir, '../../agent-step/__tests__/real-worker.ts'), JSON.stringify(settings)], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
      const late = setTimeout(() => worker.kill('SIGTERM'), 40_000)
      const [out, err] = await Promise.all([new Response(worker.stdout).text(), new Response(worker.stderr).text(), worker.exited])
      clearTimeout(late)
      ended = out.includes(ALL_RUNS_ENDED)
      if (!ended && worker.signalCode !== 'SIGKILL') throw new Error(`The worker ended by itself, or nothing went on:\n${out}\n${err}`)
    }
  }
  await Promise.all([lane(), lane()])
  expect(Number((await sql`select count(*)::int as n from trial_deaths`)[0].n)).toBe(names.length - 1)
  expect(Number((await sql`select count(*)::int as n from trial_steps where run_id = ${runs[0]!.scope.runId}`)[0].n)).toBe(STEPS)

  const engine = new PostgresEngine({ databaseUrl: t.ownerUrl, objects: t.store.objects, workerId: 'reads-only' })
  await engine.open()
  const record = new StoredRunRecord({ store: t.store, clock, keys: KEYS })
  for (const { name, scope } of runs) {
    const result = (await engine.result(scope.runId)) as Extract<RunResult, { status: 'done' }>
    const { output, use } = result.output as unknown as AgentStepResult & { output: unknown }
    expect({ name, output, tools: use.toolCalls }).toEqual({ name, output: { amount: '600.00', reason: 'late' }, tools: 4 })
    const kept = (await record.read({ areaId: 'finance', runId: scope.runId, after: 0, limit: 200 })).map(({ event }) => known(event))
    expect(await verifyRecord({ store: t.store }, scope)).toMatchObject({ events: kept.length, problem: null })
    const story = kept.flatMap((event) => (event.type.startsWith('code.') || event.type === 'file.made' ? [`${event.type} ${(event as { requestKey: string }).requestKey.split('/').at(-1)}`] : []))
    expect({ name, story }).toEqual({ name, story: [
      'code.asked tool-2', 'code.ended tool-2', 'code.kept tool-2', 'file.made tool-2', 'code.asked tool-3', 'code.ended tool-3', 'code.kept tool-3', 'code.asked tool-4', 'code.ended tool-4', 'code.kept tool-4', 'file.made tool-4',
    ] })
    // people get one table: that of the last program that counts, whatever a lost one has left behind
    const made = kept.flatMap((event) => (event.type === 'file.made' ? [event.file] : []))
    const now = (await sql`select id from files where run_id = ${scope.runId} and newer is null`) as Array<{ id: string }>
    expect({ name, now: now.map(({ id }) => id) }).toEqual({ name, now: [made.at(-1)!] })
  }
  await engine.close()
}, 170_000)
