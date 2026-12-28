/**
 * A list of models (MDL-2, #2030) in the real program, as a process of its own, with three made-up models that somebody switches off: every run ends
 * well as long as one of them answers, and nobody waits for one that is known to be away. Then the program is killed again and again in the middle,
 * the database goes away, and a person stops the area: nothing is lost, and no refund is booked twice. `RUNS=100 KILLS=50 AWAY_MS=30000` say how much.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { madeUpPart } from '@nexgile/agent-runtime/releases/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import type { Program } from '../program.ts'
import { bookingFiles, type OutsideOfBookings, startOutsideOfBookings } from './agent-things.ts'
import { cable } from './cable.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

const RUNS = Number(process.env.RUNS ?? 100)
const KILLS = Number(process.env.KILLS ?? 6)
const AWAY_MS = Number(process.env.AWAY_MS ?? 3_000)
setDefaultTimeout(120_000 + KILLS * 15_000 + AWAY_MS)

const AREA = '/api/v1/areas/finance'
type Which = 'first' | 'second' | 'third'
const MODELS: Record<Which, string> = { first: 'large', second: 'medium', third: 'small' }
/** What a model does now. `slow`: it takes the question and writes nothing for a while. */
const does: Record<Which, 'answers' | 'is away' | 'slow'> = { first: 'answers', second: 'answers', third: 'answers' }
/** Every question that came to one of them, in its order, without the tests of the models. */
const asked: Array<{ which: Which; at: number; text: string }> = []

/** The answer of each refund by its `Idempotency-Key`: whoever asks once more with the same key gets the same, and nothing is booked again. */
const byKey = new Map<string, Promise<{ status: number; text: string }>>()
let sentAgain = 0

let settings = ''
let bookings: OutsideOfBookings
let outside: Bun.Server<undefined>
let t: TestInstallation
let olga: TestCaller
let ada: TestCaller
let running: OwnProcess

const TOOL_CALL = `${[{ choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'c', type: 'function', function: { name: 'note', arguments: '{"word":"ready"}' } }] }, finish_reason: null }] }, { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }, { choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } }]
  .map((piece) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'made-up', ...piece })}\n\n`).join('')}data: [DONE]\n\n`

beforeAll(async () => {
  bookings = startOutsideOfBookings()
  outside = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 60,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const { origin } = outside.url
      if (pathname.startsWith('/issuer')) return Response.json({ issuer: `${origin}/issuer`, authorization_endpoint: `${origin}/issuer/authorize`, token_endpoint: `${origin}/issuer/token`, jwks_uri: `${origin}/issuer/keys` })
      const body = request.method === 'GET' ? null : await request.text()
      const which = (Object.keys(MODELS) as Which[]).find((one) => pathname.startsWith(`/${one}/`))
      const pass = () => fetch(`${bookings.origin}${pathname}${search}`, { method: request.method, headers: { 'content-type': 'application/json' }, body })
      if (!which && request.method === 'POST') {
        const key = request.headers.get('idempotency-key')
        if (!key) return Response.json({ error: 'A refund needs an Idempotency-Key.' }, { status: 400 })
        if (byKey.has(key)) sentAgain++
        else byKey.set(key, pass().then(async (response) => ({ status: response.status, text: await response.text() })))
        const { status, text } = await byKey.get(key)!
        return new Response(text, { status, headers: { 'content-type': 'application/json' } })
      }
      if (!which) return pass()
      const isTest = body!.includes('"note"')
      if (!isTest) asked.push({ which, at: performance.now(), text: body! })
      if (does[which] === 'is away') return Response.json({ error: { message: 'Down for maintenance' } }, { status: 503 })
      if (does[which] === 'slow') await Bun.sleep(8_000)
      if (isTest) return new Response(TOOL_CALL, { headers: { 'content-type': 'text/event-stream' } })
      // a model needs a moment, so that a kill meets one that is at work
      await Bun.sleep(20 + Math.random() * 60)
      return fetch(`${bookings.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    },
  })
  const { origin } = outside.url
  const model = (which: Which) => `connection: ${which}, model: ${MODELS[which]}, prices: { input: "3.00", output: "15.00" }`
  const connection = (which: Which, labels: string) => `    ${which}: { kind: openai-compatible, address: "${origin}/${which}/v1", key: none, labels: [${labels}] }\n`
  t = await createInstallation((text) =>
    (settings = `${withFeatures('models')(text)}models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n${connection('first', 'eu')}${connection('second', '')}${connection('third', 'eu')}  areas:\n    finance:\n      main: { ${model('first')}, slowAfter: 2, next: [{ ${model('second')} }, { ${model('third')} }] }\nnetwork: { noProxy: [127.0.0.1] }\n`
      .replace('https://sign-in.example.com', `${origin}/issuer`)
      // nobody answers there
      .replace('https://studio.example.com', 'http://127.0.0.1:1')
      .replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    connections:\n      ledgerly: { kind: http, settings: { url: "${origin}/ledgerly", sign_in: none } }\n    roles:\n      administrator: { people: [owner@acme.test] }\n`)),
  )
  // what an administrator does once, in a program that ends before the first run begins
  const program = await t.start({ env: t.env, fetch: undefined, parts: () => [] })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  for (const name of ['bookings', 'private']) {
    const limit = '{ sum_of: "${input.amount}", currency: EUR, max: "900000.00", per: day, for: agent }'
    const files = bookingFiles({ name, limit })
    if (name === 'private') files.set('agents/refund-booker.yaml', new TextEncoder().encode(`${new TextDecoder().decode(files.get('agents/refund-booker.yaml')).trimEnd()}\nmodel_labels: [eu]\n`))
    const read = readPackage(files)
    if (!read.ok) throw new Error('The package is broken')
    const part = (which: Which, more = {}) => madeUpPart(read.package.model, { main: MODELS[which] }, new Date(), { models: { main: { name: MODELS[which], version: null, values: { thinking: 'off' as const } } }, ...more })
    const releaseId = await installedRelease(program, { files, tested: { parts: [part('first'), ...(name === 'private' ? [] : [part('second', { reserveFor: 'main' })]), part('third', { reserveFor: 'main' })] } })
    const result = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })
    expect(result).toMatchObject({ kind: 'active' })
    const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    expect(await program.runtime.identities.put('finance', { kind: 'agent', id: 'refund-booker', package: name, sponsor: olga.id, until, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: ada.id })).not.toMatchObject({ kind: 'refused' })
  }
  await program.stop()
  running = await startProcess(t, settings)
  for (const which of Object.keys(MODELS)) {
    const { body } = await call(ada, 'POST', `${AREA}/models/test`, { connection: which, model: MODELS[which as Which], prices: { input: '3.00', output: '15.00' } })
    expect(body).toMatchObject({ state: 'over', test: { problem: null } })
  }
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await outside?.stop(true)
  await bookings?.stop()
})
beforeEach(async () => {
  for (const which of Object.keys(does) as Which[]) does[which] = 'answers'
  asked.length = 0
  bookings.booked.clear()
  bookings.arrived = 0
  sentAgain = 0
  // what a test before this one has found out about a model
  await t.owner`delete from model_states`
})

const call = (person: TestCaller, method: string, path: string, body?: unknown) => callProgram({ url: running.url } as Program, person, method, path, body)
/** Of a run that somebody has started already, the same comes back. */
async function startRun(invoiceId: string, pkg = 'bookings'): Promise<string> {
  const { status, body } = await call(olga, 'POST', `${AREA}/workflows/mail/runs`, { package: pkg, input: { invoiceId, amount: '10.00' } })
  if (![200, 201].includes(status)) throw new Error(`${status} ${JSON.stringify(body)}`)
  return body.runId
}
const states = async (prefix: string): Promise<Record<string, number>> =>
  Object.fromEntries((await t.owner`select r.state, count(*)::int as n from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key like ${`${prefix}-%`} group by 1`).map(({ state, n }: { state: string; n: number }) => [state, n]))
const allDone = (prefix: string, count: number, ms = 90_000) => until(`${count} runs are done`, async () => ((await states(prefix)).done ?? 0) === count, ms).catch(async (error: Error) => {
  throw new Error(`${error.message}: ${JSON.stringify(await states(prefix))} ${JSON.stringify(running.lines.filter(({ level }) => level === 'error').slice(-3))}`)
})
const times = (which: Which) => asked.filter((one) => one.which === which).map(({ at }) => at)
/** The time between one question to a model and the next one, in seconds. */
const pauses = (which: Which) => times(which).slice(1).map((at, index) => (at - times(which)[index]!) / 1000)
/** One second, then 5, 15 and 60: nobody asks a model that is away before its pause is over, and then only one does. */
function expectOnePerPause(which: Which): void {
  const least = [1, 5, 15, 60, 120, 300]
  expect(pauses(which).filter((pause, index) => pause < least[Math.min(index, 5)]! - 0.2)).toEqual([])
}
/** Each refund once, and in the record of each run one call of the tool that did it. */
async function expectBookedOnce(prefix: string, count: number, mayAskAgain = false): Promise<void> {
  expect([bookings.booked.size, bookings.arrived]).toEqual([count, count])
  // only a program that ends or loses the line may ask once more, with the key of before
  if (!mayAskAgain) expect(sentAgain).toBe(0)
  const [{ n }] = await t.owner`select count(*)::int as n from (select r.id from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id join run_events e on e.area_id = r.area_id and e.run_id = r.id where c.key like ${`${prefix}-%`} and e.type = 'action.done' group by r.id having count(*) = 1) one`
  expect(n).toBe(count)
}

test(`the first two of three models are off: ${RUNS} of ${RUNS} runs end well, nobody asks the two again before their pause is over, and the costs say who answered`, async () => {
  Object.assign(does, { first: 'is away', second: 'is away' })
  // the first run finds out, and all others profit from it
  await startRun('ONE-0')
  await allDone('ONE', 1)
  const began = performance.now()
  await Promise.all(Array.from({ length: RUNS - 1 }, (_, i) => startRun(`ONE-${i + 1}`)))
  await allDone('ONE', RUNS)
  console.log(`${RUNS - 1} runs in ${Math.round(performance.now() - began)} ms. The first model was asked ${times('first').length} times, the second one ${times('second').length} times, the third one ${times('third').length} times.`)
  expectOnePerPause('first')
  expectOnePerPause('second')
  expect(times('third')).toHaveLength(RUNS * 2)
  await expectBookedOnce('ONE', RUNS)

  const { models } = (await call(olga, 'GET', `${AREA}/costs`)).body
  expect(models.map(({ connection, model, calls }: { connection: string; model: string; calls: number }) => [connection, model, calls])).toEqual([['third', 'small', RUNS * 2]])
  // and the page of the models says it to whoever asks why
  const { roles } = (await call(olga, 'GET', `${AREA}/models`)).body
  expect(roles[0].models.map(({ model, away }: { model: string; away: { reason: string } | null }) => [model, away?.reason ?? null])).toEqual([['large', 'away'], ['medium', 'away'], ['small', null]])

  // they are back: after the pause the first one does its work again
  Object.assign(does, { first: 'answers', second: 'answers' })
  await t.owner`update model_states set next_try_at = now()`
  await startRun('BACK-1')
  await allDone('BACK', 1)
  await startRun('BACK-2')
  await allDone('BACK', 2)
  expect(asked.slice(-2).map(({ which }) => which)).toEqual(['first', 'first'])
})

test('a slow one is left alone, and one after the other steps in', async () => {
  does.first = 'slow'
  await startRun('SLOW-1')
  await allDone('SLOW', 1)
  await Promise.all([2, 3, 4].map((n) => startRun(`SLOW-${n}`)))
  await allDone('SLOW', 4)
  expect(times('first')).toHaveLength(1)
  expect(times('third')).toEqual([])
  await expectBookedOnce('SLOW', 4)
})

test('an agent that may only use models of the EU never reaches another one, also when all of them are away', async () => {
  does.first = 'is away'
  const runId = await startRun('EU-1', 'private')
  await allDone('EU', 1)
  expect([...new Set(asked.map(({ which }) => which))]).toEqual(['first', 'third'])
  does.third = 'is away'
  await startRun('EU-2', 'private')
  await until('both were asked', () => times('third').length > 2)
  await Bun.sleep(1_500)
  expect(times('second')).toEqual([])
  // it waits, and goes on when one of its own is back
  expect(await states('EU')).toMatchObject({ done: 1 })
  does.third = 'answers'
  await allDone('EU', 2)
  expect(times('second')).toEqual([])
  const { events } = (await call(olga, 'GET', `${AREA}/runs/${runId}/events`)).body
  const calls = events.filter(({ event }: { event: { type: string } }) => event.type === 'model.called')
  expect(calls[0].event.passedOver.map(({ connection, reason }: { connection: string; reason: string }) => [connection, reason])).toEqual([['first', 'away'], ['second', 'not_for_agent']])
})

test(`killed ${KILLS} times in the middle while the first model is away: nothing is lost, no refund is booked twice, and the next program knows that it is away`, async () => {
  does.first = 'is away'
  const count = 50
  // the first run finds out that the model is away, before the first kill
  await startRun('KILL-0')
  await allDone('KILL', 1)
  const waiting = Array.from({ length: count - 1 }, (_, i) => `KILL-${i + 1}`)
  let met = 0
  for (let kill = 0; kill < KILLS; kill++) {
    const some = waiting.splice(0, Math.ceil(count / KILLS))
    const starting = some.map((one) => startRun(one).catch(() => waiting.push(one)))
    await Bun.sleep(Math.random() * 700)
    const { running: atWork = 0, queued = 0 } = await states('KILL')
    if (atWork + queued > 0) met++
    await killProcess(running)
    await Promise.all(starting)
    running = await startProcess(t, settings)
  }
  await Promise.all(waiting.map((one) => startRun(one)))
  await allDone('KILL', count, 120_000)
  console.log(`${KILLS} kills, ${met} of them with runs at work. The first model was asked ${times('first').length} times, the others ${times('second').length + times('third').length} times for ${count * 2} answers. ${sentAgain} refunds were sent once more with the key of before.`)
  await expectBookedOnce('KILL', count, true)
  // the state of a model is in the database, so a program that starts does not begin to ask it anew
  expectOnePerPause('first')
})

test(`the database is away for ${AWAY_MS / 1000} seconds in the middle: the same program goes on by itself, and nothing happens twice`, async () => {
  const way = await cable(t.env.DB_URL!)
  await killProcess(running, 'SIGTERM')
  const straight = { DB_URL: t.env.DB_URL!, DB_OWNER_URL: t.env.DB_OWNER_URL! }
  try {
    running = await startProcess({ ...t, env: { ...t.env, DB_URL: way.through(straight.DB_URL), DB_OWNER_URL: way.through(straight.DB_OWNER_URL) } }, settings)
    does.first = 'is away'
    await Promise.all(Array.from({ length: 20 }, (_, i) => startRun(`CUT-${i}`)))
    await until('models are at work', () => times('second').length > 5)
    way.cut()
    await Bun.sleep(AWAY_MS)
    way.mend()
    await allDone('CUT', 20, 120_000)
    await expectBookedOnce('CUT', 20, true)
    expect(running.child.exitCode).toBeNull()
  } finally {
    await killProcess(running, 'SIGTERM')
    way.close()
    running = await startProcess(t, settings)
  }
})

test('a person pauses the area while a model of the list is at work: nothing new begins, and after the end of the stop each run goes on once', async () => {
  does.first = 'is away'
  await Promise.all(Array.from({ length: 20 }, (_, i) => startRun(`STOP-${i}`)))
  await until('models are at work', () => times('second').length > 3)
  const { status, body } = await call(olga, 'POST', `${AREA}/stops`, { covers: 'area', form: 'pause', reason: 'Look at this first' })
  expect([status, body.error]).toEqual([201, undefined])
  // what was on its way comes back, and after that nobody asks anything
  await Bun.sleep(1_500)
  const [questions, refunds] = [asked.length, bookings.arrived]
  await Bun.sleep(1_500)
  expect([asked.length, bookings.arrived]).toEqual([questions, refunds])
  expect((await states('STOP')).done ?? 0).toBeLessThan(20)
  expect((await call(olga, 'DELETE', `${AREA}/stops/${body.stop.stopId}`, { reason: 'It is good' })).status).toBe(204)
  await allDone('STOP', 20)
  await expectBookedOnce('STOP', 20)
})
