/**
 * A CRM that fills the memory of the agents, in the real program as a process of its own (REM-4, #2168): it is killed again and again while two copies of the
 * CRM send the same, another program corrects and deletes, and the database goes away. Whoever hears nothing sends the same again, as the libraries do. So
 * every text that the CRM has been told of stands there once, in its order, and none twice.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addKey, call, type TestCaller } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(600_000)

/** How often the program is killed. The numbers of the plan are for 50 (`KILLS=50`). */
const KILLS = Number(process.env.KILLS ?? 6)
/** How long the database is away. Tried once with 30 seconds too. */
const AWAY_MS = Number(process.env.AWAY_MS ?? 5_000)
const MANY = 100
let t: TestInstallation
let settings = ''
let line: Proxy
let crm: TestCaller
/** The programs that run now, each with another address. */
let now: OwnProcess[] = []

beforeAll(async () => {
  t = await createInstallation((text) => (settings = withFeatures('memory')(text).replace('https://sign-in.example.com', 'http://127.0.0.1:1').replace('https://studio.example.com', 'http://127.0.0.1:1')))
  const program = await t.start({ fetch: undefined, parts: () => [] })
  crm = await addKey(program, 'finance', 'memory', { memory: { read: ['customer'], write: ['customer'] } })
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

let lost = 0
/** Sends the same again until somebody answers it. */
async function ask(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  let got = 'nobody was there'
  for (const last = Date.now() + 120_000; Date.now() < last; await Bun.sleep(50)) {
    const one = now[Math.floor(Math.random() * now.length)]
    const answer = one && (await call({ url: one.url } as Program, crm, method, `/api/v1/areas/finance/memory-entries${path}`, body).catch(() => null))
    if (answer && answer.status < 500 && answer.status !== 429) return answer
    lost++
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
  }
  throw new Error(`${method} ${path}: ${got}`)
}
interface Sent {
  is: string
  key: string
  entry: { id: string; version: number }
}
const textOf = (round: number, n: number) => `Round ${round} of ${n}`

/** Sends round after round until `over` has ended, and gives how many rounds were answered. In each round every one of the hundred entries is new. */
async function roundsWhile(name: string, over: Promise<unknown>): Promise<{ rounds: number; corrected: number[]; deleted: number }> {
  let open = true
  void over.finally(() => (open = false)).catch(() => {})
  const corrected: number[] = []
  let rounds = 0
  let deleted = 0
  const send = async (round: number): Promise<Sent[]> => {
    const { status, body } = await ask('POST', '', { entries: Array.from({ length: MANY }, (_, n) => ({ owner: { customer: `${name}-${n % 20}` }, kind: 'agreement', text: textOf(round, n), key: `${name}-${n}`, source: 'CRM' })) })
    expect([status, body.entries?.filter(({ is }: Sent) => !['kept', 'changed', 'known'].includes(is))]).toEqual([200, []])
    return body.entries
  }
  const rest = over.then(() => {})
  while (open) {
    rounds++
    // two copies of the CRM send the same at the same moment, each until somebody answers
    const [one, two] = await Promise.all([send(rounds), send(rounds)])
    expect(one.map(({ entry }) => entry)).toEqual(two.map(({ entry }) => entry))
    // and one entry is corrected by hand over there: whoever does not hear the answer asks once more, and nothing is done twice
    const { entry } = one[rounds % 50]!
    const change = await ask('PUT', `/${entry.id}`, { version: entry.version, text: `Corrected in round ${rounds}` })
    expect([change.status, ['changed', 'known'].includes(change.body.is), change.body.entry?.version]).toEqual([200, true, entry.version + 1])
    corrected.push(rounds)
    const gone = await ask('DELETE', `/${one[50 + (rounds % 50)]!.entry.id}`)
    // 404: it was deleted before the program could say so
    expect([200, 204, 404]).toContain(gone.status)
    deleted++
  }
  await rest
  return { rounds, corrected, deleted }
}

/** How far the record of the area is. */
const recorded = async (): Promise<number> => (await t.owner`select coalesce(max(number), 0)::int as number from area_events where area_id = 'finance'`)[0].number

/** What the database has of it: each entry with all of its versions in their order. */
async function allOnce(name: string, since: number, { rounds, corrected, deleted }: Awaited<ReturnType<typeof roundsWhile>>): Promise<void> {
  const rows = (await t.owner`select m.subject, s.program_key as key, e.memory_id || '~' || e.number as id, e.version, e.text from agent_memory_entries e join agent_memories m on m.area_id = e.area_id and m.id = e.memory_id left join agent_memory_sent s on s.area_id = e.area_id and s.memory_id = e.memory_id and s.number = e.number where m.subject like ${`${name}-%`} order by e.memory_id, e.number, e.version`) as Array<{ subject: string; key: string | null; id: string; version: number; text: string }>
  const entries = [...Map.groupBy(rows, ({ id }) => id).values()]
  const byNumber = new Map<number, string[]>()
  for (const versions of entries) {
    expect(versions.map(({ version }) => version)).toEqual(versions.map((_, at) => at + 1))
    const n = Number(versions[0]!.key!.slice(name.length + 1))
    expect(versions[0]!.subject).toBe(`${name}-${n % 20}`)
    // no entry of the CRM stands there twice
    expect([n, byNumber.has(n)]).toEqual([n, false])
    byNumber.set(n, versions.map(({ text }) => text))
  }
  for (let n = 0; n < MANY; n++) {
    // since the last time that it was deleted, each round once, with the correction behind its round
    const lastGone = n < 50 ? 0 : Math.max(0, ...Array.from({ length: rounds }, (_, at) => at + 1).filter((round) => 50 + (round % 50) === n))
    const wanted = Array.from({ length: rounds - lastGone }, (_, at) => lastGone + at + 1).flatMap((round) => [textOf(round, n), ...(corrected.includes(round) && round % 50 === n ? [`Corrected in round ${round}`] : [])])
    expect([n, byNumber.get(n) ?? []]).toEqual([n, wanted])
  }
  // the record of the area has each round once, whoever wrote it, and each correction and deletion once
  const [told] = (await t.owner`select sum(coalesce((details->>'kept')::int, 0) + coalesce((details->>'changed')::int, 0)) filter (where type = 'memory.program_wrote')::int as wrote, count(*) filter (where type = 'memory.program_deleted')::int as deleted from area_events where area_id = 'finance' and number > ${since}`) as [{ wrote: number; deleted: number }]
  expect(told).toEqual({ wrote: rounds * MANY + corrected.length, deleted })
}

test(`a CRM sends a hundred entries again and again, and the program is killed at a random moment, ${KILLS} times: nothing stands there twice, and nothing is lost`, async () => {
  now = [await startProcess(t, settings)]
  const since = await recorded()
  const done = await roundsWhile('killed', (async () => {
    for (let n = 0; n < KILLS; n++) {
      await Bun.sleep(200 + Math.random() * 800)
      const [gone] = now.splice(0)
      await killProcess(gone!)
      now = [await startProcess(t, settings)]
    }
    await Bun.sleep(500)
  })())
  console.log(`${done.rounds} rounds, ${KILLS} kills, ${lost} times nobody answered`)
  expect(lost).toBeGreaterThan(0)
  await allOnce('killed', since, done)
}, 120_000 + KILLS * 20_000)

test('the database goes away in the middle, once for long and then often for a moment, while two copies of the program work side by side and one of them is killed: the same', async () => {
  now = [...now, await startProcess(t, settings)]
  const since = await recorded()
  const done = await roundsWhile('away', (async () => {
    await Bun.sleep(500)
    for (const [n, ms] of [AWAY_MS, ...Array.from({ length: 6 }, () => 200 + Math.random() * 1_000)].entries()) {
      await line.fault('not_reachable')
      await Bun.sleep(ms)
      // now and then one of them is killed while it waits
      const gone = n % 3 === 2 ? now.shift() : undefined
      if (gone) await killProcess(gone)
      await line.fault('none')
      if (gone) now = [...now, await startProcess(t, settings)]
      await Bun.sleep(500 + Math.random() * 1_000)
    }
  })())
  console.log(`${done.rounds} rounds, away for ${AWAY_MS} ms and six more times`)
  await allOnce('away', since, done)
}, 180_000 + AWAY_MS)
