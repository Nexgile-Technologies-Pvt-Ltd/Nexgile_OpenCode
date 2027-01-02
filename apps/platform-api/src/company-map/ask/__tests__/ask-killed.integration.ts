/**
 * USE-10 (#2474): the real program is killed (`kill -9`) at another moment of a question in each round. The person's page sends the same question once more, with its id, to the
 * next program. Each question gets one answer, stands once in the list, and what the model had worked out before the kill is not worked out again.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { acceptLegalDocuments, authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE } from '../../../../test/helpers/two-orgs.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { type AskWorld, askWorld } from './ask-world.ts'

/** `KILLS=30` and `AWAY_SECONDS=30` for the long run. */
const AWAY_SECONDS = Math.min(60, Math.max(1, Number(process.env.AWAY_SECONDS ?? 2)))
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 6)))
const NAME = 'direct/scripted-0a1b2c3d'
/** Some of a second of work for the database. */
const SQL = 'select count(*) as n from sales.orders a cross join (select 1 from sales.orders limit 2000) b'
const CHECK = 'select 2000 * count(*) as n from sales.orders'
const PAIRS = '10000000'

let w: AskWorld
let model: ReturnType<typeof Bun.serve>
let spare: Promise<{ process: PlatformProcess; port: number }>
/** How often the model was asked each question. */
const asked = new Map<string, number>()

const start = async (url = w.w.t.url) => {
  const process = spawnOnDb(url, { PLATFORM_ROLE: 'api', PLATFORM_PUBLIC_URL: BASE, PLATFORM_RATE_LIMIT_FACTOR: '1000', PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(','), PLATFORM_DIRECT_MODEL_FAKE_URL: `http://127.0.0.1:${model.port}/v1` })
  return { process, port: (await process.waitForListening(60_000)).publicPort }
}
/** Null: the program went away before it answered. */
async function ask(port: number, id: string, question: string) {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}${w.at()}`, { method: 'POST', headers: { ...authHeaders(w.P.editor, BASE), 'content-type': 'application/json' }, body: JSON.stringify({ id, question }) })
    const got = w.read(answer.status, await answer.text(), id)
    return got.answer || got.error || got.status !== 200 ? got : null
  } catch {
    return null
  }
}
function numbers(seed: number): () => number {
  let at = seed
  return () => {
    at = (at + 0x6d2b79f5) | 0
    let t = Math.imul(at ^ (at >>> 15), 1 | at)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

beforeAll(async () => {
  w = await askWorld()
  w.w.clock.now = Date.now()
  await w.w.t.admin`update org_ai_connections set models = ${[NAME]}::jsonb, default_model = ${NAME} where org_id = ${w.A}`
  await w.x.change(w.sales.id, { limits: { seconds: 60, rows: 10, bytes: 1e14, personDayBytes: 1e14, asksWithoutEstimate: true } })
  model = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(req) {
      const { messages } = (await req.json()) as { messages: Array<{ role: string; content: string | Array<{ text: string }> }> }
      const last = messages.at(-1)!.content
      const question = typeof last === 'string' ? last : last.map(({ text }) => text).join('')
      asked.set(question, (asked.get(question) ?? 0) + 1)
      await Bun.sleep(250)
      const chunk = (choice: object, usage?: object) => `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'made-up', choices: [{ index: 0, ...choice }], ...(usage && { usage }) })}\n\n`
      const args = JSON.stringify({ source: 'shop', sql: SQL, check_sql: CHECK, row: 'last', unit: 'pairs' })
      return new Response(chunk({ delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'count', arguments: args } }] } }) + chunk({ delta: {}, finish_reason: 'tool_calls' }, { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }) + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  spare = start()
  const { port } = await spare
  await acceptLegalDocuments(`http://127.0.0.1:${port}`, w.P.editor.cookie, { headers: { origin: BASE } })
}, 120_000)
afterAll(async () => {
  ;(await spare?.catch(() => null))?.process.kill('SIGKILL')
  model?.stop(true)
  await w?.close()
}, 60_000)

test(`${KILLS} kills while a question is answered: each has one answer, stands once in the list, and is not worked out again when it was before`, async () => {
  const next = numbers(Number(process.env.KILLS_FROM ?? 2474))
  const { port } = await spare
  // a program that has just begun is slower
  await ask(port, Bun.randomUUIDv7(), 'How many pairs at first?')
  const begun = performance.now()
  expect((await ask(port, Bun.randomUUIDv7(), 'How many pairs without a kill?'))?.answer?.card?.value).toBe(PAIRS)
  const takes = performance.now() - begun
  let [cut, goneOn, again] = [0, 0, 0]
  for (let round = 1; round <= KILLS; round++) {
    const now = await spare
    spare = start()
    const [id, question] = [Bun.randomUUIDv7(), `How many pairs in round ${round}?`]
    const first = ask(now.port, id, question)
    await Bun.sleep(next() * takes * 1.1)
    now.process.kill('SIGKILL')
    const before = await first
    const other = await spare
    const [kept] = (await w.rows()).filter((row) => row.id === id)
    if (!before) {
      cut += 1
      // twenty seconds later, for the question and for what the program that is gone was asking the source
      await w.w.t.admin`update company_map_asked set held_until = now() - interval '1 second' where held_until is not null`
      await w.w.t.admin`update data_questions set seen_at = seen_at - interval '20 seconds' where state = 'running'`
    }
    const got = await ask(other.port, id, question)
    expect([round, got?.answer?.card?.value ?? got]).toEqual([round, PAIRS])
    if (kept?.plan) {
      goneOn += 1
      expect([round, asked.get(question)]).toEqual([round, 1])
    } else {
      again += asked.get(question)! - 1
      expect(asked.get(question)).toBeLessThanOrEqual(2)
    }
  }
  const rows = await w.rows()
  console.info(`[use-10] ${KILLS} kills within ${Math.round(takes * 1.1)} ms: ${cut} questions were cut, ${goneOn} went on from how they were counted, ${again} were asked of the model once more`)
  expect(rows).toHaveLength(KILLS + 2)
  expect(new Set(rows.map(({ state, held_by }) => `${state} ${held_by}`))).toEqual(new Set(['card null']))
  expect((await w.list(w.P.editor, 'limit=100')).items).toHaveLength(KILLS + 2)
  expect(cut).toBeGreaterThan(KILLS / 4)
  // on a busy machine a program needs half a minute until it answers
}, 60_000 + KILLS * 45_000)

test(`PostgreSQL of the platform is away for ${AWAY_SECONDS} seconds in the middle of a question: it goes on when it is back, with one answer and one question to the model`, async () => {
  const own = new URL(w.w.t.url)
  const proxy = startTcpProxy({ host: own.hostname, port: Number(own.port || 5432) })
  own.host = `127.0.0.1:${proxy.port}`
  const next = numbers(Number(process.env.KILLS_FROM ?? 2474))
  const program = await start(own.href)
  const { port } = program
  try {
    await ask(port, Bun.randomUUIDv7(), 'How many pairs before it goes away?')
    const begun = performance.now()
    await ask(port, Bun.randomUUIDv7(), 'How many pairs while it is there?')
    const takes = performance.now() - begun
    for (let round = 1; round <= 4; round++) {
      const [id, question] = [Bun.randomUUIDv7(), `How many pairs while it is away, ${round}?`]
      let got = ask(port, id, question)
      await Bun.sleep(next() * takes)
      proxy.down()
      await Bun.sleep(AWAY_SECONDS * 1000)
      proxy.up()
      // whoever had no answer, because it was gone before the question was written down, asks again as the page does
      for (const wait of [500, 3_000, 10_000]) {
        if ((await got)?.answer) break
        await Bun.sleep(wait)
        got = ask(port, id, question)
      }
      const answer = await got
      expect([round, answer?.answer?.card?.value ?? answer]).toEqual([round, PAIRS])
      expect([round, asked.get(question)]).toEqual([round, 1])
      expect([round, (await w.rows()).filter((row) => row.id === id).map(({ state, held_by }) => [state, held_by])]).toEqual([round, [['card', null]]])
    }
  } finally {
    program.process.kill('SIGKILL')
    proxy.stop()
  }
}, 60_000 + AWAY_SECONDS * 8_000)
