/**
 * An agent that draws while something fails, in the real program as a process of its own (FIL-6, #2027): the program is killed while the provider draws, there are
 * two copies, PostgreSQL is away for 30 seconds, somebody presses Stop. Each run has its pictures once, and what was paid for stands in its record. The many places
 * at which a program can be killed are in `packages/agent-runtime/src/written-files/__tests__/pictures-killed.integration.ts`.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { isMarked } from '@nexgile/agent-runtime/pictures'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { call } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { activeDrawing, AREA, DRAWING_ENV, type Drawing, type DrawingDesk, forDrawing, startDrawing } from './pictures-desk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(200_000)
/** So long PostgreSQL is away. */
const AWAY = Number(process.env.AWAY_MS ?? 30_000)

let t: TestInstallation
let line: Proxy
let copies: OwnProcess[]
let drawing: Drawing
let desk: DrawingDesk
let settings = ''
beforeAll(async () => {
  drawing = startDrawing()
  t = await createInstallation((text) => (settings = forDrawing(drawing)(text)))
  Object.assign(t.env, DRAWING_ENV)
  const first = await t.start({ env: t.env, fetch: undefined, parts: () => [] })
  desk = await activeDrawing(first)
  await first.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
  copies = [await startProcess(t, settings), await startProcess(t, settings)]
})
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
  await drawing?.stop()
})
beforeEach(() => {
  drawing.vendors.reset()
  drawing.heard.length = 0
})

async function ask(method: string, path: string, body?: unknown, copy = copies.at(-1)!): Promise<any> {
  const answer = await call({ url: copy.url } as Program, desk.olga, method, `${AREA}${path}`, body)
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
let count = 0
const begin = async (topic: string, copy = copies.at(-1)!): Promise<string> => (await ask('POST', '/workflows/training-page/runs', { input: { page: `O-${++count}`, topic } }, copy)).runId
/** The pictures of the run and what it paid for them, once it waits for somebody or is over. */
async function atRest(runId: string) {
  for (const last = Date.now() + 120_000; ; await Bun.sleep(100)) {
    const run = await ask('GET', `/runs/${runId}`)
    if (run.endedAt === null && run.waitsFor.length === 0) {
      if (Date.now() > last) throw new Error(`The run ${runId} goes nowhere: ${JSON.stringify(run)}`)
      continue
    }
    const { files } = await ask('GET', `/runs/${runId}/files`)
    const events: any[] = (await ask('GET', `/runs/${runId}/events?limit=200`)).events.map(({ event }: any) => event)
    const written = events.filter(({ type }) => type === 'file.written')
    expect(written.map(({ file }) => file).toSorted()).toEqual(files.map(({ id }: any) => id).toSorted())
    for (const { id } of files) {
      const answer = await fetch(`${copies.at(-1)!.url}${AREA}/files/${id}/content`, { headers: desk.olga.headers })
      expect([answer.status, isMarked(new Uint8Array(await answer.arrayBuffer()))]).toEqual([200, true])
    }
    const paid = events.filter(({ type, role }) => type === 'model.called' && role === 'picture').map(({ failure, costUsd }) => [failure, costUsd])
    return { state: run.state as string, cost: Number(run.costUsd), names: files.map(({ name }: any) => name) as string[], paid, events }
  }
}
const names = (topic: string) => [1, 2].map((number) => `${topic} ${number}.png`)
const draws = (number: number) => until('the provider draws', async () => drawing.vendors.asked.length >= number)

test('the copy that waits for the provider is killed: the other one asks again, and the two pictures are there once', async () => {
  drawing.vendors.next.push({ afterMs: 4_000 })
  const [first, second] = copies as [OwnProcess, OwnProcess]
  const runId = await begin('A shelf', first)
  await draws(1)
  await Promise.all([killProcess(first), killProcess(second)])
  copies = [await startProcess(t, settings), await startProcess(t, settings)]
  const run = await atRest(runId)
  expect([run.names, run.paid, drawing.vendors.asked.length]).toEqual([names('A shelf'), [[null, '0.1']], 2])
  // as with every model, the run shows what the provider has told; the lost call counts for the limits of the agent (`pictures-killed.integration.ts`)
  expect(run.cost).toBeCloseTo(0.109, 6)
})

test(`PostgreSQL is away for ${AWAY / 1000} seconds while the provider draws: the run goes on, and each picture is there once`, async () => {
  drawing.vendors.next.push({ afterMs: 2_000 }, { afterMs: 2_000 })
  const runs = [await begin('A cart'), await begin('A ladder')]
  await draws(2)
  await line.fault('not_reachable')
  await Bun.sleep(AWAY)
  await line.fault('none')
  const ends = await Promise.all(runs.map(atRest))
  expect(ends.map((run) => run.names)).toEqual([names('A cart'), names('A ladder')])
  expect(ends.map(({ paid }) => paid)).toEqual([[[null, '0.1']], [[null, '0.1']]])
})

test('Stop for the area while the provider draws, as a pause: what was paid for is kept, nothing new is asked for, and then it goes on', async () => {
  drawing.vendors.next.push({ afterMs: 1_500 })
  const runId = await begin('DRAW {"name":"One","words":"A box."} DRAW {"name":"Two","words":"A sack."}')
  await draws(1)
  const { stop } = await ask('POST', '/stops', { covers: 'area', form: 'pause', reason: 'We look at it' })
  const later = await begin('A scale')
  await Bun.sleep(4_000)
  expect(drawing.vendors.asked.map(({ words }) => words)).toEqual(['A box.'])
  expect((await ask('GET', `/runs/${runId}/files`)).files.map(({ name }: any) => name)).toEqual(['One.png'])
  await ask('DELETE', `/stops/${stop.stopId}`, { reason: 'It is fine' })
  expect((await atRest(runId)).names).toEqual(['One.png', 'Two.png'])
  expect((await atRest(later)).names).toEqual(names('A scale'))
  expect(drawing.vendors.asked).toHaveLength(3)
})

test('Stop for the run while the provider draws, for good: the run ends, and nothing is asked for again', async () => {
  drawing.vendors.next.push({ afterMs: 1_500 })
  const runId = await begin('A hook')
  await draws(1)
  await ask('POST', '/stops', { covers: 'run', id: runId, form: 'end', reason: 'Enough' })
  const run = await atRest(runId)
  await Bun.sleep(3_000)
  expect(run.state).toBe('canceled')
  expect(drawing.vendors.asked).toHaveLength(1)
})

test('neither the key nor what the area hides leaves for anywhere: not to the provider, and not into the database or the log', async () => {
  const runId = await begin('DRAW {"words":"A letter with the account DE89 3704 0044 0532 0130 00 on it, flat style."}')
  const { names, events } = await atRest(runId)
  expect(names).toEqual(['Picture.png'])
  expect(drawing.vendors.asked[0]!.words).toBe('A letter with the account … on it, flat style.')
  expect(JSON.stringify(events)).not.toContain('0532 0130')
  const tables = (await t.owner`select table_schema as s, table_name as n from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')`) as Array<{ s: string; n: string }>
  const holds: string[] = []
  for (const { s, n } of tables) {
    const [{ found }] = (await t.owner.unsafe(`select count(*)::int as found from "${s}"."${n}" t where t::text like $1`, [`%${DRAWING_ENV.PICTURE_KEY}%`])) as [{ found: number }]
    if (found > 0) holds.push(`${s}.${n}`)
  }
  expect(holds).toEqual([])
  expect(copies.flatMap(({ lines }) => lines).filter((one) => /made-up-key|0532 0130/.test(JSON.stringify(one)))).toEqual([])
})
