/**
 * The list of the runs as a file (SEE-2, #2195), with the real program as processes of its own: 100,000 rows in time and with little memory, and programs
 * that are killed at any moment while they make one.
 */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { randomFrom } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, type TestCaller } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { recordedRun } from './recorded-run.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const RUNS = Number(process.env.SPEED_RUNS ?? 120_000)
const [ROWS, KILLS] = [100_000, 50]
let t: TestInstallation
let ada: TestCaller
const settings = withFeatures('runs')(SOUND)

beforeAll(async () => {
  t = await createInstallation(withFeatures('runs'))
  const program = await t.start({ parts: () => [] })
  ada = await addPerson(program, 'Ada', { finance: ['auditor'] })
  const id = await recordedRun(program, { at: new Date(Date.now() - 3_600_000) })
  await program.stop()
  // the same run again and again, each a second older, with a cost and tokens of its own
  await t.owner.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    const [{ case_id: caseId }] = await sql`select case_id from runs where id = ${id}`
    const [run, of] = [`'run-' || lpad(n::text, 7, '0')`, `'case-' || lpad(n::text, 7, '0')`]
    /** The row with this id once for each number, with these other values. What the database calculates by itself stays out. */
    const again = async (table: string, [column, value]: readonly [string, string], changes: Record<string, string>): Promise<void> => {
      const [{ names }] = await sql`select string_agg(column_name, ', ' order by ordinal_position) as names from information_schema.columns where table_schema = 'public' and table_name = ${table} and is_generated = 'NEVER'`
      await sql.unsafe(`insert into ${table} (${names}) select ${names} from (select (jsonb_populate_record(o, jsonb_build_object(${Object.entries(changes).map(([name, made]) => `'${name}', ${made}`).join(', ')}))).* from ${table} o, generate_series(1, ${RUNS}) n where o.${column} = '${value}') made`)
    }
    await again('cases', ['id', caseId], { id: of, key: `'INV-' || n`, run_id: run })
    await again('runs', ['id', id], { id: run, case_id: of, created_at: `o.created_at - n * interval '1 second'` })
    await again('run_facts', ['run_id', id], { run_id: run, case_id: of, at: `o.at - n * interval '1 second'`, cost_usd: '(n * 7919::bigint % 100003) / 1000.0', tokens_in: 'n % 5000', tokens_out: 'n % 300', worked_ms: 'n * 31 % 60000' })
    await sql`delete from run_facts where run_id = ${id}`
  })
  await t.owner`analyze`
}, 240_000)
// one that a test left behind when it failed would make the file of the next test
afterEach(killAll)
afterAll(async () => {
  killAll()
  await t?.drop()
})

const FILES = '/api/v1/areas/finance/run-files'
const COLUMNS = ['name', 'agent', 'version', 'begun', 'worked', 'cost', 'tokens', 'tools', 'state', 'started_by']
const ask = async (program: OwnProcess, method: string, path = '', body?: unknown): Promise<any> => {
  const answer = await fetch(`${program.url}${FILES}${path}`, { method, headers: { ...ada.headers, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${await answer.text()}`)
  return answer.json()
}
/** In MB: what the kernel says that the process has in memory now. */
async function memoryOf({ child }: OwnProcess): Promise<number> {
  const status = await Bun.file(`/proc/${child.pid}/status`).text()
  return Number(/^VmRSS:\s+(\d+) kB$/m.exec(status)![1]) / 1024
}
async function linesOf(program: OwnProcess, id: string): Promise<string[]> {
  const answer = await fetch(`${program.url}${FILES}/${id}/content`, { headers: ada.headers })
  expect(answer.status).toBe(200)
  return (await answer.text()).split('\r\n').slice(1, -1)
}
const meant = (order: 'newest' | 'dearest'): string[] => {
  const numbers = Array.from({ length: RUNS }, (_, n) => n + 1)
  const cost = (n: number): number => (n * 7919) % 100003
  return (order === 'newest' ? numbers : numbers.sort((a, b) => cost(b) - cost(a) || a - b)).slice(0, ROWS).map((n) => `run-${String(n).padStart(7, '0')}`)
}

test.skipIf(process.platform !== 'linux')(`100,000 of ${RUNS} rows are a file in less than a minute, by time and by a number, and the program does not grow with them`, async () => {
  const program = await startProcess(t, settings)
  /** The most memory that the program has had so far. */
  let top = 0
  /** How much more memory than ever before the program had at most until the file was ready: it may give back what it holds in reserve, and takes it again then. */
  const made = async (body: object): Promise<{ ms: number; more: number; file: any }> => {
    const before = Math.max(top, await memoryOf(program))
    const began = performance.now()
    const { id } = await ask(program, 'POST', '', body)
    for (let most = 0; ; await Bun.sleep(50)) {
      most = Math.max(most, await memoryOf(program))
      const file = await ask(program, 'GET', `/${id}`)
      expect(file.state).not.toBe('failed')
      if (file.state !== 'done') continue
      top = Math.max(top, most)
      return { ms: performance.now() - began, more: most - before, file }
    }
  }
  // the program is warm, and has what it needs for a small one
  await made({ filter: { case: 'case-0000001' }, columns: COLUMNS })
  const small = await made({ filter: { dearerThanUsd: '90' }, columns: COLUMNS })
  // the first one takes what a program holds in reserve from then on. With all rows in its memory at once it would be far more, and with the second one again
  for (const [sort, order, most] of [['at', 'newest', 220], ['cost', 'dearest', 80]] as const) {
    const { ms, more, file } = await made({ columns: COLUMNS, sort })
    console.log(`[speed] a file of ${file.written} rows of ${RUNS} by ${sort}: ${(ms / 1000).toFixed(1)} s, ${(file.bytes / 1e6).toFixed(1)} MB, ${more.toFixed(0)} MB more memory at most (${small.more.toFixed(0)} MB for ${small.file.written} rows)`)
    expect([file.rows, file.written, file.isCut]).toEqual([ROWS, ROWS, RUNS > ROWS])
    expect(ms).toBeLessThan(60_000)
    expect(more).toBeLessThan(most)
    const began = performance.now()
    expect((await linesOf(program, file.id)).map((line) => line.split(',')[0]!)).toEqual(meant(order))
    console.log(`[speed] it was read in ${((performance.now() - began) / 1000).toFixed(1)} s`)
  }
  await killProcess(program, 'SIGTERM')
}, 300_000)

test.skipIf(process.platform !== 'linux')(`25 of ${RUNS} runs are drawn by lot in less than a minute, out of all of them, and they are those that the word gives`, async () => {
  const program = await startProcess(t, settings)
  const before = await memoryOf(program)
  const began = performance.now()
  const { id } = await ask(program, 'POST', '', { columns: ['name'], lot: { count: 25, word: 'spring tide 7' } })
  let [file, most] = [await ask(program, 'GET', `/${id}`), before]
  for (; file.state !== 'done'; file = await ask(program, 'GET', `/${id}`), most = Math.max(most, await memoryOf(program))) {
    expect(file.state).not.toBe('failed')
    await Bun.sleep(50)
  }
  const ms = performance.now() - began
  console.log(`[speed] 25 of ${RUNS} runs by lot: ${(ms / 1000).toFixed(1)} s, ${(most - before).toFixed(0)} MB more memory at most`)
  const all = Array.from({ length: RUNS }, (_, n) => `run-${String(n + 1).padStart(7, '0')}`)
  const sha = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('hex')
  expect(file.lot).toMatchObject({ count: 25, of: RUNS, digest: sha(all.map((one) => `${one}\n`).join('')) })
  const drawn = all.map((one) => [sha(`spring tide 7:${one}`), one] as const).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, 25).map(([, one]) => one)
  expect((await linesOf(program, id)).map((line) => line.split(',')[0]!).sort()).toEqual(drawn.sort())
  expect(ms).toBeLessThan(60_000)
  expect(most - before).toBeLessThan(220)
  await killProcess(program, 'SIGTERM')
}, 120_000)

test(`a file is whole, with no line lost and none twice, when the program that makes it is killed ${KILLS} times`, async () => {
  const { below } = randomFrom(2195)
  let program = await startProcess(t, settings)
  const { id } = await ask(program, 'POST', '', { columns: ['name', 'cost'], sort: 'cost' })
  let kills = 0
  const seen = new Set<number>()
  for (let file = await ask(program, 'GET', `/${id}`); file.state !== 'done'; file = await ask(program, 'GET', `/${id}`)) {
    expect(file.state).not.toBe('failed')
    seen.add(file.written)
    if (kills === KILLS) {
      await Bun.sleep(50)
      continue
    }
    await Bun.sleep(below(120))
    await killProcess(program)
    kills++
    // the half minute after which another program may go on is over
    await t.owner`update run_files set taken_until = now() where id = ${id}::text::uuid and state = 'working'`
    program = await startProcess(t, settings)
  }
  console.log(`[kills] ${kills} programs were killed. The file stood at ${seen.size} different places then`)
  expect(kills).toBe(KILLS)
  // it was killed in the middle of it, and not only before and after
  expect(seen.size).toBeGreaterThan(5)
  const lines = await linesOf(program, id)
  expect(lines.map((line) => line.split(',')[0]!)).toEqual(meant('dearest'))
  const [row] = await t.owner`select (select count(*) from run_file_parts where file_id = ${id}::text::uuid)::int as parts, parts as said, written from run_files where id = ${id}::text::uuid`
  expect(row).toEqual({ parts: 100, said: 100, written: ROWS })
  await killProcess(program, 'SIGTERM')
}, 600_000)

test('of two programs at the same time only one makes a file, whichever of them was asked, and both give it', async () => {
  const [first, second] = [await startProcess(t, settings), await startProcess(t, settings)]
  const asked = await Promise.all([ask(first, 'POST', '', { columns: ['name', 'cost'], sort: 'cost' }), ask(second, 'POST', '', { columns: ['name', 'state'] })])
  for (const { id } of asked) {
    let file = await ask(first, 'GET', `/${id}`)
    for (; file.state !== 'done'; file = await ask(first, 'GET', `/${id}`)) {
      expect(file.state).not.toBe('failed')
      await Bun.sleep(100)
    }
    expect([file.rows, file.written]).toEqual([ROWS, ROWS])
    // nobody took from the other one what it was at
    expect(await t.owner`select takes, (select count(*) from run_file_parts where file_id = id)::int as parts from run_files where id = ${id}::text::uuid`).toEqual([{ takes: 1, parts: 100 }] as never)
  }
  expect((await linesOf(second, asked[0].id)).map((line) => line.split(',')[0]!)).toEqual(meant('dearest'))
  expect((await linesOf(first, asked[1].id)).map((line) => line.split(',')[0]!)).toEqual(meant('newest'))
  await Promise.all([killProcess(first, 'SIGTERM'), killProcess(second, 'SIGTERM')])
}, 300_000)
