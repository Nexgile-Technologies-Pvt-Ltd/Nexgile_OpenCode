/**
 * What happens around a model that judges texts by rules in words (GRD-4): the database goes away for half a minute while it judges, two programs work at once,
 * and somebody stops the area in the middle of the question. Each letter is judged as if nothing had been, and goes out once or never. No word of a letter and no
 * reason of the model stands in the log.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { DISCOUNTS, endsOf, kindOf, letterOf, openJudgedLetters } from './judged-letters.ts'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import type { OwnProcess } from './own-process.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(180_000)
const letters = new KilledLetters()
let program: OwnProcess
let proxy: ReturnType<typeof startTcpProxy>
/** How often the model was asked to judge, and how long it takes for that. */
let questions = 0
let judgeMs = 200
beforeAll(async () => {
  await openJudgedLetters(letters, async () => {
    questions += 1
    await Bun.sleep(judgeMs)
    return undefined
  })
  const { DB_URL, DB_OWNER_URL } = letters.t.env
  const { hostname, port } = new URL(DB_URL!)
  proxy = startTcpProxy({ host: hostname, port: Number(port || 5432) })
  const through = (url: string) => Object.assign(new URL(url), { hostname: '127.0.0.1', port: String(proxy.port) }).href
  program = await letters.start({ DB_URL: through(DB_URL!), DB_OWNER_URL: through(DB_OWNER_URL!) })
})
afterAll(async () => {
  await letters.close()
  proxy?.stop()
})

const all = Array.from({ length: LETTERS }, (_, i) => i)

test('50 letters, two programs, and PostgreSQL is away from one of them for half a minute while a model judges: each letter is judged, and goes out once', async () => {
  const other = await letters.start()
  await letters.through(program, letterOf, async () => {
    await until('some are on their way', () => letters.runs.size >= 12 && questions > 4, 30_000)
    proxy.down()
    await Bun.sleep(30_000)
    proxy.up()
  })
  expect([program.child.exitCode, other.child.exitCode]).toEqual([null, null])
  expect(letters.given.map(({ number }) => number).toSorted()).toEqual(all.filter((i) => kindOf(i) !== 'promise').map((i) => `L-${i}`).toSorted())
  expect(JSON.stringify(letters.given)).not.toContain('guaranteed')
  const ends = await endsOf(letters)
  const found = { discount: [`${DISCOUNTS} ask`], 'plays-down': ['Plays down a risk or a cost warn'], promise: ['Promises a return refuse'], plain: [] as string[] }
  for (const i of all) expect([i, ends.get(letters.runs.get(`L-${i}`)!)]).toMatchObject([i, { state: kindOf(i) === 'promise' ? 'failed' : 'done', found: found[kindOf(i)], away: 0 }])
})

test('somebody stops the area while the model judges: the agent is not asked until that is taken away, and then the letter goes out once', async () => {
  const before = questions
  judgeMs = 1_500
  const { body: { runId } } = (await letters.ask(program, '/workflows/reply/runs', { method: 'POST', body: { input: { number: 'S-1', letter: letterOf(500) } } }))!
  await until('the model is asked', () => questions > before, 30_000)
  const { body: { stop } } = (await letters.ask(program, '/stops', { method: 'POST', body: { covers: 'area', id: null, form: 'pause', reason: 'We look at the letters.' } }))!
  await Bun.sleep(4_000)
  // the agent has not heard of it
  expect(letters.heard.filter((heard) => heard.includes('parcel number 500') && !heard.includes('<data-'))).toEqual([])
  expect(letters.given.some(({ number }) => number === 'S-1')).toBe(false)
  judgeMs = 0
  expect((await letters.ask(program, `/stops/${stop.stopId}`, { method: 'DELETE', body: { reason: 'They are right.' } }))!.status).toBe(204)
  await letters.yesTo(program, runId)
  expect(letters.given.filter(({ number }) => number === 'S-1')).toHaveLength(1)
  expect((await endsOf(letters)).get(runId)).toMatchObject({ state: 'done', found: [], away: 0 })
})

test('no word of a letter and no reason of the model is in the log, and what the agent was not let to say stands in what it did and in the record alone', async () => {
  expect(program.lines.length).toBeGreaterThan(0)
  expect(JSON.stringify(program.lines)).not.toMatch(/percent off|costs you nothing|as safe as it gets|It is against|guaranteed/)
  const tables = new Set<string>()
  for await (const { table, text } of letters.rows()) if (text.includes('It is guaranteed.')) tables.add(table)
  // the sentence that the rule quotes is encrypted with what is personal in the case, and whoever may read the values reads it in the record
  expect([...tables]).toEqual(['operation_outputs'])
  const refused = letters.runs.get(`L-${all.find((i) => kindOf(i) === 'promise')}`)!
  expect(JSON.stringify((await letters.ask(program, `/runs/${refused}/events`))!.body)).toContain('It is guaranteed.')
})
