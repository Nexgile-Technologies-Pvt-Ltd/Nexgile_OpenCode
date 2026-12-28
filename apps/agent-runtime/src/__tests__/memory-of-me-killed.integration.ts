/**
 * Deleting together, in the real program as a process of its own (#2082): it is killed at a random moment again and again, a second program works
 * on the same thing, and the database goes away. Every entry goes once, none that has to stay goes, and it is over without anybody pressing again.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(600_000)

/** How often the program is killed. The numbers of the plan are for 50 (`KILLS=50`). */
const KILLS = Number(process.env.KILLS ?? 6)
/** How long the database is away. Tried once with 30 seconds too. */
const AWAY_MS = Number(process.env.AWAY_MS ?? 5_000)
const ENTRIES = 12_000
let t: TestInstallation
let settings = ''
let line: Proxy
let mia: TestCaller
let olga: TestCaller
let now: OwnProcess | null = null

beforeAll(async () => {
  t = await createInstallation((text) => (settings = withFeatures('memory')(text).replace(/^( {4})timeZone: /gm, '$1memory: { people: { employee_id: { group: "staff-*" } } }\n$1timeZone: ').replace('https://sign-in.example.com', 'http://127.0.0.1:1').replace('https://studio.example.com', 'http://127.0.0.1:1')))
  const program = await t.start({ fetch: undefined, parts: () => [] })
  mia = await addPerson(program, 'Mia', {}, { groups: ['staff-mia'] })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  await program.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
}, 60_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
}, 60_000)

/** So many entries about Mia with 40 agents, every hundredth with a version before it, and as many about somebody else. The first agent's memory has to stay. */
async function remember(round: number): Promise<void> {
  await t.owner`delete from legal_holds`
  await t.owner`delete from agent_memories`
  await t.owner`insert into agent_memories (area_id, id, package, agent, field, subject, last_number) select 'finance', 'memory-' || who || '-' || i, 'travel', 'agent-' || i, 'employee_id', who, 1000 from unnest(array['mia', 'max']) who, generate_series(1, 40) i`
  await t.owner`insert into agent_memory_entries (area_id, memory_id, number, version, text, person, reason, written_at, until) select 'finance', 'memory-' || who || '-' || 1 + n % 40, n, 1, 'Entry ' || n, 'p', 'r', now() - interval '1 day', now() + interval '1 year' from unnest(array['mia', 'max']) who, generate_series(1, ${ENTRIES}::int) n`
  await t.owner`insert into agent_memory_entries (area_id, memory_id, number, version, text, person, reason, written_at, until) select 'finance', 'memory-mia-' || 1 + n % 40, n, 2, 'Put right ' || n, 'p', 'r', now(), now() + interval '1 year' from generate_series(1, ${ENTRIES}::int) n where n % 100 = 0`
  await t.owner`insert into legal_holds (area_id, id, kind, target, reason, person, at) values ('finance', ${`hold-${round}`}, 'memory', 'memory-mia-1', 'A case.', 'p', now())`
  // as PostgreSQL does it by itself, within a minute of so many rows
  await t.owner`analyze agent_memories, agent_memory_entries, agent_memory_state`
}
const ask = (caller: TestCaller, method: string, path: string, body?: unknown) => call({ url: now!.url } as Program, caller, method, `/api/v1/areas/finance${path}`, body)
const left = async () => {
  const [row] = (await t.owner`select count(*) filter (where memory_id like 'memory-mia-%' and memory_id <> 'memory-mia-1')::int as mine, count(*) filter (where memory_id = 'memory-mia-1')::int as held, count(*) filter (where memory_id like 'memory-max-%')::int as others from agent_memory_entries`) as [{ mine: number; held: number; others: number }]
  return row
}
/** How many entries each deletion had, as the record of the area says it. */
const deletions = async () => ((await t.owner`select details from area_events where type = 'memory.deleted_together' order by number`) as Array<{ details: { entries: number } }>).map(({ details }) => details.entries)
const HELD = ENTRIES / 40
/** Of the entries that stay, those with an earlier version have two rows: n % 40 = 0 and n % 100 = 0. */
const HELD_ROWS = HELD + ENTRIES / 200
async function untilOver(): Promise<void> {
  for (const last = Date.now() + 60_000; (await t.owner`select 1 from agent_memory_deletions where done_at is null`).length > 0; await Bun.sleep(100)) if (Date.now() > last) throw new Error(`Not over: ${JSON.stringify(await left())}`)
}

test(`somebody deletes ${ENTRIES} entries about themselves, and the program is killed at a random moment, ${KILLS} times: it goes on alone, once, and what has to stay stays`, async () => {
  const cut: number[] = []
  for (let round = 0; round < KILLS; round++) {
    await remember(round)
    now ??= await startProcess(t, settings)
    const before = (await ask(mia, 'GET', '/my-memory')).body
    expect([round, before.count, before.held, before.agents]).toEqual([round, ENTRIES, HELD, 40])
    // the answer may never come: the program is gone in the middle
    const answer = ask(mia, 'POST', '/my-memory/delete').catch(() => null)
    await Bun.sleep(Math.random() * 3_000)
    await killProcess(now)
    await answer
    cut.push((await left()).mine)
    now = await startProcess(t, settings)
    // it was killed before anything was written: whoever presses again gets it done
    if ((await deletions()).length === round) expect((await ask(mia, 'POST', '/my-memory/delete')).body.held).toBe(HELD)
    // for everybody it is gone from the first moment on, however many rows are left
    expect((await ask(mia, 'GET', '/my-memory')).body).toMatchObject({ count: HELD, held: HELD, agents: 1 })
    await untilOver()
    expect([round, await left()]).toEqual([round, { mine: 0, held: HELD_ROWS, others: ENTRIES }])
    expect((await ask(olga, 'GET', '/memory-growth')).body).toMatchObject({ deletions: [] })
  }
  expect(await deletions()).toEqual(Array.from({ length: KILLS }, () => ENTRIES - HELD))
  // it was killed in the middle at least once, or this test says nothing
  console.log(`rows that were left when the program was killed: ${cut.join(', ')}`)
  expect(cut.some((rows) => rows > 0)).toBe(true)
}, 60_000 + KILLS * 45_000)

test('the database goes away in the middle, and a second program works on the same: it is over, once', async () => {
  await remember(1_000)
  now ??= await startProcess(t, settings)
  const second = await startProcess(t, settings)
  const answer = ask(mia, 'POST', '/my-memory/delete').catch(() => null)
  await Bun.sleep(150)
  await line.fault('not_reachable')
  await Bun.sleep(AWAY_MS)
  await line.fault('none')
  await answer
  for (const last = Date.now() + 60_000; ; await Bun.sleep(200)) {
    const { body } = await ask(mia, 'GET', '/my-memory').catch(() => ({ body: null }))
    // before the database went away nothing was written, or all of it
    if (body?.count === ENTRIES) await ask(mia, 'POST', '/my-memory/delete').catch(() => null)
    if (body?.count === HELD) break
    if (Date.now() > last) throw new Error(JSON.stringify(body))
  }
  await untilOver()
  expect(await left()).toEqual({ mine: 0, held: HELD_ROWS, others: ENTRIES })
  await killProcess(second, 'SIGTERM')
})
