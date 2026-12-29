/**
 * An agent that has pictures made (FIL-6), in processes that are killed 52 times: right before and right after each saved step, right after the provider has
 * answered, and right after the pictures are kept. Every picture is there once, none is missing, and nothing is paid that no budget holds.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ALL_RUNS_ENDED, examplePackage, KEYS, type RealWorkerSettings, STARTED_AT } from '../../agent-step/__tests__/real-worker.ts'
import type { AgentStepResult } from '../../agent-step/index.ts'
import { migrateEngine, PostgresEngine, type RunResult } from '../../engine/index.ts'
import { isMarked } from '../../pictures/index.ts'
import { StoredRunRecord, verifyRecord } from '../../record/index.ts'
import { FileParts } from '../../files/index.ts'
import { type FileRow, getRun, listWritten, sha256 } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, openConnections, type TestStore } from '../../store/testing/index.ts'
import { known, startPictureVendors } from '../../testing/index.ts'

/** What the model asks for in each answer. The words name the run, so that the provider can say for whom it was asked. */
const SCRIPT = [[{ name: 'Way', number: 2 }], [{ name: 'Shelf', number: 1 }, { name: 'Way', number: 2 }]] as const
const KEPT = ['Shelf.png 1', 'Way 1.png 1', 'Way 1.png 2', 'Way 2.png 1', 'Way 2.png 2']
/** What the settings offer, three calls of the model with their events, and three calls of the provider. */
const STEPS = 1 + 3 * 2 + 3
const [PRICE, PICTURES, OWN_MODEL] = [0.05, 5, 3 * 0.0045]

let t: TestStore
let sql: SQL
const vendors = startPictureVendors()
const model = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request) {
    const body = await request.text()
    const { messages } = JSON.parse(body) as { messages: Array<{ role: string }> }
    const next = SCRIPT[messages.filter(({ role }) => role === 'assistant').length]
    const run = /R-([a-z]+-\d+-\d)/.exec(body)![1]!
    const delta = next
      ? { role: 'assistant', tool_calls: next.map(({ name, number }, index) => ({ index, id: `call_${name}_${index}`, type: 'function', function: { name: 'make-picture', arguments: JSON.stringify({ name, number, size: 'square', words: `${name} ${messages.length} of ${run}` }) } })) }
      : { role: 'assistant', content: '{"amount":"600.00","reason":"late"}' }
    const piece = (value: object) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'made-up', ...value })}\n\n`
    return new Response(
      piece({ choices: [{ index: 0, delta, finish_reason: null }] }) + piece({ choices: [{ index: 0, delta: {}, finish_reason: next ? 'tool_calls' : 'stop' }] }) +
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
  await Promise.all([model.stop(true), vendors.close()])
  await sql?.close()
  await t?.drop()
})

test('whenever the process is killed, each picture is there once with its mark, and the run has counted at least what the provider was asked for', async () => {
  const at = (when: string, times: number) => Array.from({ length: times }, (_, i) => `${when}-${i + 1}`)
  const places = [...at('kept', STEPS), ...at('lost', STEPS), ...at('drawn', 3), ...at('saved', 3)].flatMap((place) => [`${place}-1`, `${place}-2`])
  expect(places).toHaveLength(52)
  const names = ['never-0-1', ...places]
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
      const settings: RealWorkerSettings = { url: t.ownerUrl, folder: t.folder, model: `http://127.0.0.1:${model.port}/v1`, workerId: `worker-${++processes}`, began, draws: `${vendors.address}/v1` }
      const worker = Bun.spawn([process.execPath, join(import.meta.dir, '../../agent-step/__tests__/real-worker.ts'), JSON.stringify(settings)], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
      const late = setTimeout(() => worker.kill('SIGTERM'), 40_000)
      const [out, err] = await Promise.all([new Response(worker.stdout).text(), new Response(worker.stderr).text(), worker.exited])
      clearTimeout(late)
      ended = out.includes(ALL_RUNS_ENDED)
      if (!ended && worker.signalCode !== 'SIGKILL') throw new Error(`The worker ended by itself, or nothing went on:\n${out}\n${err}`)
    }
  }
  await Promise.all([lane(), lane()])
  expect(((await sql`select name from trial_runs where run_id not in (select run_id from trial_deaths) order by name`) as Array<{ name: string }>).map(({ name }) => name)).toEqual(['never-0-1'])
  expect(((await sql`select key from trial_steps where run_id = ${runs[0]!.scope.runId} order by seq`) as Array<{ key: string }>).map(({ key }) => key)).toHaveLength(STEPS)

  const engine = new PostgresEngine({ databaseUrl: t.ownerUrl, objects: t.store.objects, workerId: 'reads-only' })
  await engine.open()
  const record = new StoredRunRecord({ store: t.store, clock: { now: () => STARTED_AT }, keys: KEYS })
  const parts = new FileParts({ objects: t.store.objects, keys: KEYS })
  let more = 0
  for (const { name, scope } of runs) {
    const result = (await engine.result(scope.runId)) as Extract<RunResult, { status: 'done' }>
    const { output, use, costUsd } = result.output as unknown as AgentStepResult & { output: unknown }
    expect({ name, output, tools: use.toolCalls }).toEqual({ name, output: { amount: '600.00', reason: 'late' }, tools: 3 })
    const kept = (await record.read({ areaId: 'finance', runId: scope.runId, after: 0, limit: 200 })).map(({ event }) => known(event))
    expect(await verifyRecord({ store: t.store }, scope)).toMatchObject({ events: kept.length, problem: null })
    const files: FileRow[] = []
    for (const file of ['Shelf.png', 'Way 1.png', 'Way 2.png']) files.push(...(await t.store.inArea('finance', (tx) => listWritten(tx, { caseId: scope.caseId, name: file }))))
    expect({ name, files: files.map((file) => `${file.name} ${file.version}`) }).toEqual({ name, files: KEPT })
    for (const file of files) expect({ name, file: file.name, marked: isMarked((await parts.whole('finance', file))!) }).toEqual({ name, file: file.name, marked: true })
    // each has its line in the record, once, with the words that the provider got
    const said = kept.flatMap((event) => (event.type === 'file.written' && event.v === 2 ? [event] : []))
    expect({ name, said: said.map(({ file }) => file).sort() }).toEqual({ name, said: files.map(({ id }) => id).sort() })
    expect(said.every(({ drawn, isNew }) => isNew && drawn!.words!.endsWith(` of ${name}`))).toBe(true)
    // nobody paid for a picture that the run knows nothing of
    const asked = vendors.asked.filter(({ words }) => words.endsWith(` of ${name}`)).reduce((sum, { number }) => sum + number, 0)
    expect(asked).toBeGreaterThanOrEqual(PICTURES)
    more += asked - PICTURES
    expect({ name, isCounted: Number(costUsd) >= OWN_MODEL + asked * PRICE - 1e-9 }).toEqual({ name, isCounted: true })
  }
  await engine.close()
  console.log(`${places.length} deaths, ${names.length * PICTURES} pictures, ${more} of them asked for once more`)
  const stored = readdirSync(t.folder, { recursive: true, encoding: 'utf8' }).filter((path) => path.includes('file-') && statSync(join(t.folder, path)).isFile())
  const named = ((await sql`select id from files`) as Array<{ id: string }>).map(({ id }) => id)
  expect(named).toHaveLength(names.length * PICTURES)
  expect(stored.filter((path) => !named.some((id) => path.includes(id)))).toEqual([])
}, 170_000)
