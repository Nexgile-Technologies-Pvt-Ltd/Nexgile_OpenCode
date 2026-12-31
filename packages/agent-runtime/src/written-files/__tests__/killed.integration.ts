/**
 * An agent that writes files, in processes that are killed right before and right after each saved step (FIL-4): every version is there once, none is
 * missing, and no bytes lie where no row leads.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ALL_RUNS_ENDED, examplePackage, KEYS, type RealWorkerSettings, STARTED_AT } from '../../agent-step/__tests__/real-worker.ts'
import type { AgentStepResult } from '../../agent-step/index.ts'
import { migrateEngine, PostgresEngine, type RunResult } from '../../engine/index.ts'
import { StoredRunRecord, verifyRecord } from '../../record/index.ts'
import { getRun, sha256 } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, openConnections, type TestStore } from '../../store/testing/index.ts'
import { known } from '../../testing/index.ts'

const file = (name: string, kind: string, text: string) => ['write-file', { name, kind, text }] as const
const turnover = (total: string) => ['write-turnover', { month: '2026-12-01', total }] as const
const SCRIPT: Array<{ calls: Array<readonly [name: string, input: unknown]> } | { text: string }> = [
  { calls: [file('Letter', 'pdf', 'one')] },
  // two files of one answer with the same name are two versions
  { calls: [file('Notes', 'md', 'a'), file('Notes', 'md', 'b')] },
  { calls: [file('Letter', 'pdf', 'two'), file('Notes', 'md', 'b')] },
  // the first JSON does not fit its shape, and what came of it is there until it is written
  { calls: [file('Page', 'html', '# One'), turnover('a lot')] },
  { calls: [turnover('10.00'), file('Notes', 'md', 'c')] },
  { calls: [file('Page', 'html', '# Two'), turnover('12.50')] },
  { text: '{"amount":"600.00","reason":"late"}' },
]
const WRITTEN = [
  'Letter.docx 1', 'Letter.pdf 1', 'Notes.md 1', 'Notes.md 2', 'Letter.docx 2', 'Letter.pdf 2', 'Notes.md 2 again', 'Page.html 1', 'Turnover.json not written', 'Turnover.json 1', 'Notes.md 3', 'Page.html 2', 'Turnover.json 2',
]
const LEFT = ['Letter.docx 1', 'Letter.docx 2', 'Letter.pdf 1', 'Letter.pdf 2', 'Notes.md 1', 'Notes.md 2', 'Notes.md 3', 'Page.html 1', 'Page.html 2', 'Turnover.json 1', 'Turnover.json 2']
/** Seven calls of the model with their events, and eleven calls of tools. Before and after each step, that are 50 places. */
const STEPS = 7 * 2 + 11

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
})
afterAll(async () => {
  await model.stop(true)
  await sql?.close()
  await t?.drop()
})

test('whenever the process is killed, each version of a file is there once, and the record says what is there', async () => {
  const places = (['kept', 'lost'] as const).flatMap((when) => Array.from({ length: STEPS }, (_, i) => `${when}-${i + 1}`))
  const names = ['never-0', ...places]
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
      const settings: RealWorkerSettings = { url: t.ownerUrl, folder: t.folder, model: `http://127.0.0.1:${model.port}/v1`, workerId: `worker-${++processes}`, began, writesFiles: true }
      const worker = Bun.spawn([process.execPath, join(import.meta.dir, '../../agent-step/__tests__/real-worker.ts'), JSON.stringify(settings)], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
      const late = setTimeout(() => worker.kill('SIGTERM'), 60_000)
      const [out, err] = await Promise.all([new Response(worker.stdout).text(), new Response(worker.stderr).text(), worker.exited])
      clearTimeout(late)
      ended = out.includes(ALL_RUNS_ENDED)
      if (!ended && worker.signalCode !== 'SIGKILL') throw new Error(`The worker ended by itself, or nothing went on:\n${out}\n${err}`)
    }
  }
  await Promise.all([lane(), lane(), lane()])
  expect(Number((await sql`select count(*)::int as n from trial_deaths`)[0].n)).toBe(places.length)
  expect(Number((await sql`select count(*)::int as n from trial_steps where run_id = ${runs[0]!.scope.runId}`)[0].n)).toBe(STEPS)

  const engine = new PostgresEngine({ databaseUrl: t.ownerUrl, objects: t.store.objects, workerId: 'reads-only' })
  await engine.open()
  const record = new StoredRunRecord({ store: t.store, clock: { now: () => STARTED_AT }, keys: KEYS })
  for (const { name, scope } of runs) {
    const result = (await engine.result(scope.runId)) as Extract<RunResult, { status: 'done' }>
    const { output, use } = result.output as unknown as AgentStepResult & { output: unknown }
    expect({ name, output, tools: use.toolCalls }).toEqual({ name, output: { amount: '600.00', reason: 'late' }, tools: 11 })
    const kept = (await record.read({ areaId: 'finance', runId: scope.runId, after: 0, limit: 200 })).map(({ event }) => known(event))
    expect(await verifyRecord({ store: t.store }, scope)).toMatchObject({ events: kept.length, problem: null })
    const said = kept.flatMap((event) => (event.type === 'file.written' ? [event] : []))
    const all = kept.flatMap((event) => (event.type === 'file.written' ? [`${event.name} ${event.version}${event.isNew ? '' : ' again'}`] : event.type === 'file.not_written' ? [`${event.name} not written`] : []))
    expect({ name, said: all }).toEqual({ name, said: WRITTEN })
    const rows = (await sql`select id, name, version, newer, state from files where run_id = ${scope.runId} order by name, version`) as Array<{ id: string; name: string; version: number; newer: string | null; state: string }>
    const [there, gone] = [rows.filter(({ state }) => state !== 'gone'), rows.filter(({ state }) => state === 'gone')]
    expect({ name, rows: there.map((row) => `${row.name} ${row.version}`) }).toEqual({ name, rows: LEFT })
    expect({ name, gone: gone.map((row) => row.name) }).toEqual({ name, gone: ['[deleted]'] })
    expect(there.every(({ state }) => state === 'ready')).toBe(true)
    expect(there.map(({ newer }) => newer)).toEqual(there.map(({ name: of }, at) => (there[at + 1]?.name === of ? there[at + 1]!.id : null)))
    expect(new Set(said.map((event) => event.file))).toEqual(new Set(there.map(({ id }) => id)))
  }
  await engine.close()
  // bytes of an attempt that did not count lie at most in the folder of a file that is there, and go with it
  const stored = readdirSync(t.folder, { recursive: true, encoding: 'utf8' }).filter((path) => path.includes('file-') && statSync(join(t.folder, path)).isFile())
  const named = ((await sql`select id from files`) as Array<{ id: string }>).map(({ id }) => id)
  expect(stored.filter((path) => !named.some((id) => path.includes(id)))).toEqual([])
}, 240_000)
