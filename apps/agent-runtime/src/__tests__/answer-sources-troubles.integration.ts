/**
 * What happens around the question whether each sentence of an answer rests on a source (SAF-5): the database goes away for half a minute while a model
 * compares the sentences and people are asked, and somebody stops the area in the middle of it. Each letter goes out once, without the sentence that stands
 * nowhere, one person is asked once about it, and nothing leaves while the area is stopped.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { asksForSources } from '@nexgile/agent-runtime/testing'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import type { OwnProcess } from './own-process.ts'
import { LETTER, ORDER, RULES, sourcedLetters, writesFromSources } from './sourced-letters.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(180_000)
const letters = new KilledLetters()
let program: OwnProcess
let proxy: ReturnType<typeof startTcpProxy>
/** How often the model was asked about the sentences of an answer, and how long it takes for that. */
let looks = 0
let lookMs = 300
const input = { to: 'Ada Example', address: 'Example Street 1, 24103 Kiel' }
const letter = 'My order 4711 did not come. Please send my money within two days.'
beforeAll(async () => {
  const writes = writesFromSources()
  await letters.open({
    area: '    features: [answer_sources]\n',
    files: sourcedLetters(),
    writes: async (asked) => {
      if (asksForSources(asked.system)) {
        looks += 1
        await Bun.sleep(lookMs)
      }
      return writes(asked)
    },
    knows: { '/orders/4711': ORDER, '/rules': RULES },
    says: { answer: 'without' },
    input,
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

const WITHOUT = LETTER.replace(' The money is there within two days.', '')
const sent = () => letters.given.map(({ number }) => number).toSorted()
/** What the record of a run says about the sentences, and how often a person was asked. */
const toldOf = async (run: string) => {
  const events = (await letters.t.owner`select details from run_events where type = 'sentences.checked' and run_id = ${run} order by number`) as Array<{ details: any }>
  const questions = (await letters.t.owner`select state from questions where run_id = ${run}`) as Array<{ state: string }>
  return [...events.map(({ details: { became, held, claims } }) => `${became} ${held}/${claims}`), ...questions.map(({ state }) => state)]
}
const ONCE = ['asks 2/3', 'taken_out 2/2', 'answered']

test('50 letters, and PostgreSQL is away for half a minute while sentences are compared and a person is asked: each goes out once, without the sentence that no source says', async () => {
  await letters.through(program, (i) => `${letter} This is letter ${i}.`, async () => {
    await until('some are on their way', () => letters.runs.size >= 12 && letters.given.length > 0 && looks > 4, 30_000)
    proxy.down()
    const before = letters.given.length
    await Bun.sleep(30_000)
    // what the post office had been given already could still be answered, and nothing new leaves without its line in the record
    expect(letters.given.length - before).toBeLessThanOrEqual(6)
    proxy.up()
  })
  expect(program.child.exitCode).toBeNull()
  const all = Array.from({ length: LETTERS }, (_, i) => `L-${i}`)
  expect(sent()).toEqual(all.toSorted())
  for (const { body } of letters.given) expect(body.text).toBe(WITHOUT)
  for (const number of all) expect([number, await toldOf(letters.runs.get(number)!)]).toEqual([number, ONCE])
})

test('somebody stops the area while the sentences are compared: the letter stays here until that is taken away, then a person is asked once, and it goes out once', async () => {
  const before = looks
  lookMs = 1_500
  const { body: { runId } } = (await letters.ask(program, '/workflows/reply/runs', { method: 'POST', body: { input: { ...input, number: 'S-1', letter } } }))!
  await until('the model compares the sentences', () => looks > before, 30_000)
  const { body: { stop } } = (await letters.ask(program, '/stops', { method: 'POST', body: { covers: 'area', id: null, form: 'pause', reason: 'We look at the letters.' } }))!
  await Bun.sleep(4_000)
  expect(sent()).not.toContain('S-1')
  lookMs = 0
  expect((await letters.ask(program, `/stops/${stop.stopId}`, { method: 'DELETE', body: { reason: 'They are right.' } }))!.status).toBe(204)
  await letters.yesTo(program, runId)
  expect(letters.given.filter(({ number }) => number === 'S-1').map(({ body }) => body.text)).toEqual([WITHOUT])
  expect(await toldOf(runId)).toEqual(ONCE)
})
