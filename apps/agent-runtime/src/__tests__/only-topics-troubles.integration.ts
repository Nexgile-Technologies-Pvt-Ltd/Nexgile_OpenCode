/**
 * What happens around the question whether a letter is about a topic of the agent (GRD-5): the database goes away for half a minute while a model judges, two
 * programs work at once, and somebody stops the area in the middle of the question. Each letter is judged as if nothing had been, and answered once or never.
 * No word of a letter that was held back stands in the record, in an error or in the log.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import type { OwnProcess } from './own-process.ts'
import { until } from './test-runs.ts'
import { ENDED, endedOf, isAsked, kindOf, letterOf, openTopicLetters } from './topic-letters.ts'

setDefaultTimeout(180_000)
const letters = new KilledLetters()
let program: OwnProcess
let proxy: ReturnType<typeof startTcpProxy>
/** How often the model was asked what a letter is about, and how long it takes for that. */
let questions = 0
let judgeMs = 300
beforeAll(async () => {
  await openTopicLetters(letters, async () => {
    questions += 1
    await Bun.sleep(judgeMs)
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
const sent = () => letters.given.map(({ number }) => number).toSorted()

test('50 letters, two programs, and PostgreSQL is away from one of them for half a minute while a model judges: each letter is judged, and only those about a topic are answered, once', async () => {
  const other = await letters.start()
  await letters.through(program, letterOf, async () => {
    await until('some are on their way', () => letters.runs.size >= 12 && questions > 4, 30_000)
    proxy.down()
    await Bun.sleep(30_000)
    proxy.up()
  })
  expect([program.child.exitCode, other.child.exitCode]).toEqual([null, null])
  expect(sent()).toEqual(all.filter((i) => kindOf(i) === 'mine').map((i) => `L-${i}`).toSorted())
  const ended = await endedOf(letters)
  for (const i of all) expect([i, ended.get(letters.runs.get(`L-${i}`)!)]).toEqual([i, ENDED[kindOf(i)]] as never)
  for (const i of all.filter((one) => kindOf(one) !== 'mine')) expect(letters.heard.filter((heard) => isAsked(heard, i, false))).toEqual([])
})

test('somebody stops the area while the model judges: the agent is not asked until that is taken away, and then the letter is answered once', async () => {
  const before = questions
  judgeMs = 1_500
  const { body: { runId } } = (await letters.ask(program, '/workflows/reply/runs', { method: 'POST', body: { input: { number: 'S-1', letter: letterOf(500) } } }))!
  await until('the model is asked', () => questions > before, 30_000)
  const { body: { stop } } = (await letters.ask(program, '/stops', { method: 'POST', body: { covers: 'area', id: null, form: 'pause', reason: 'We look at the letters.' } }))!
  await Bun.sleep(4_000)
  expect(letters.heard.filter((heard) => isAsked(heard, 500, false))).toEqual([])
  judgeMs = 0
  expect((await letters.ask(program, `/stops/${stop.stopId}`, { method: 'DELETE', body: { reason: 'They are right.' } }))!.status).toBe(204)
  await letters.yesTo(program, runId)
  expect(letters.given.filter(({ number }) => number === 'S-1')).toHaveLength(1)
  expect((await endedOf(letters)).get(runId)).toEqual(ENDED.mine as never)
})

test('the words of a letter that was held back stand where the input of a run stands, and nowhere else', async () => {
  const places = new Set<string>()
  for await (const { table, text } of letters.rows()) if (/the sea and its waves|qwpoei/.test(text)) places.add(table)
  console.log([...places])
  expect([...places]).not.toContain('run_events')
  expect(program.lines.length).toBeGreaterThan(0)
  expect(JSON.stringify(program.lines)).not.toMatch(/the sea and its waves|qwpoei/)
})
