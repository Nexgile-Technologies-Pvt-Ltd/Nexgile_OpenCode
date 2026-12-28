/**
 * Easy requests at a cheaper model (MDL-3, #2031) in the real program, as a process of its own, with two made-up models: who does which request, and that
 * the smaller one starts no action. Then the program is killed again and again in the middle, the database goes away, the smaller model does not answer,
 * and a person stops the area: nothing is lost, no refund is booked twice, no step goes down again, and what was saved is what the record says.
 * `KILLS=50 AWAY_MS=30000` say how much.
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

const KILLS = Number(process.env.KILLS ?? 6)
const AWAY_MS = Number(process.env.AWAY_MS ?? 3_000)
setDefaultTimeout(120_000 + KILLS * 15_000 + AWAY_MS)

const AREA = '/api/v1/areas/finance'
type Which = 'large' | 'small'
/** What the number of an invoice says about its request. `EASY`: the smaller model answers it. All others book a refund, whoever answers. */
const KINDS = {
  EASY: { kind: 'one_fact', sure: 92 },
  WANTS: { kind: 'one_fact', sure: 95 },
  SHAPE: { kind: 'small_talk', sure: 88 },
  HARD: { kind: 'conflict', sure: 97 },
  UNSURE: { kind: 'one_fact', sure: 79 },
} as const
type Kind = keyof typeof KINDS
const ALL = Object.keys(KINDS) as Kind[]

let isSmallAway = false
/** Every question that came to one of them, in its order. */
const asked: Array<{ which: Which; isLevel: boolean; kind: Kind }> = []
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

const says = (text: string): Response => {
  const pieces = [{ choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }] }, { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }, { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 } }]
  return new Response(`${pieces.map((piece) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'made-up', ...piece })}\n\n`).join('')}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
}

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
      const pass = (path = pathname) => fetch(`${bookings.origin}${path}${search}`, { method: request.method, headers: { 'content-type': 'application/json' }, body })
      if (!pathname.endsWith('/chat/completions')) {
        if (request.method !== 'POST') return pass()
        const key = request.headers.get('idempotency-key')
        if (!key) return Response.json({ error: 'A refund needs an Idempotency-Key.' }, { status: 400 })
        if (byKey.has(key)) sentAgain++
        else byKey.set(key, pass().then(async (response) => ({ status: response.status, text: await response.text() })))
        const { status, text } = await byKey.get(key)!
        return new Response(text, { status, headers: { 'content-type': 'application/json' } })
      }
      const which = (JSON.parse(body!) as { model: Which }).model
      const isLevel = body!.includes('You sort requests to an assistant by their kind.')
      const kind = ALL.find((one) => body!.includes(`${one}-`))!
      asked.push({ which, isLevel, kind })
      // a model needs a moment, so that a kill meets one that is at work
      await Bun.sleep(20 + Math.random() * 60)
      if (which === 'small' && isSmallAway) return Response.json({ error: { message: 'Down for maintenance' } }, { status: 503 })
      if (isLevel) return says(JSON.stringify(KINDS[kind]))
      if (which === 'small' && kind === 'EASY') return says('{"booked":false}')
      if (which === 'small' && kind === 'SHAPE') return says('{"booked":"perhaps"}')
      return pass('/v1/chat/completions')
    },
  })
  const { origin } = outside.url
  t = await createInstallation((text) =>
    (settings = `${withFeatures('models')(text)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    house: { kind: openai-compatible, address: "${origin}/v1", key: none }
  areas:
    finance:
      main:
        connection: house
        model: large
        prices: { input: "3.00", output: "15.00" }
        levels: { easy: { connection: house, model: small, prices: { input: "0.10", output: "0.40" } } }
network: { noProxy: [127.0.0.1] }
`
      .replace('https://sign-in.example.com', `${origin}/issuer`)
      // nobody answers there
      .replace('https://studio.example.com', 'http://127.0.0.1:1')
      .replace('    roles:\n', `    connections:\n      ledgerly: { kind: http, settings: { url: "${origin}/ledgerly", sign_in: none } }\n    roles:\n`)),
  )
  // what an administrator does once, in a program that ends before the first run begins
  const program = await t.start({ env: t.env, fetch: undefined, parts: () => [] })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  const limit = '{ sum_of: "${input.amount}", currency: EUR, max: "900000.00", per: day, for: agent }'
  // the second one never ran its tests with the smaller model
  for (const name of ['bookings', 'untested']) {
    const files = bookingFiles({ name, limit })
    const read = readPackage(files)
    if (!read.ok) throw new Error('The package is broken')
    const model = (name: Which) => ({ name, version: null, values: { thinking: 'off' as const } })
    const part = madeUpPart(read.package.model, { main: 'large' }, new Date(), { models: { main: model('large') } })
    const levels = [{ role: 'main', models: { normal: model('large'), easy: model('small') }, sureFrom: 0.8, requests: { easy: 5, normal: 5, hard: 0 }, firstRunAt: new Date(), lastRunAt: new Date(), results: part.results }]
    const releaseId = await installedRelease(program, { files, tested: { parts: [part], ...(name === 'bookings' && { levels }) } })
    expect(await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })).toMatchObject({ kind: 'active' })
    const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    expect(await program.runtime.identities.put('finance', { kind: 'agent', id: 'refund-booker', package: name, sponsor: olga.id, until, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: ada.id })).not.toMatchObject({ kind: 'refused' })
  }
  await program.stop()
  running = await startProcess(t, settings)
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await outside?.stop(true)
  await bookings?.stop()
})
beforeEach(async () => {
  isSmallAway = false
  asked.length = 0
  bookings.booked.clear()
  bookings.arrived = 0
  sentAgain = 0
  await t.owner`delete from model_states`
})

const call = (person: TestCaller, method: string, path: string, body?: unknown) => callProgram({ url: running.url } as Program, person, method, path, body)
/** Of a run that somebody has started already, the same comes back. */
async function startRun(invoiceId: string, pkg = 'bookings'): Promise<string> {
  const { status, body } = await call(olga, 'POST', `${AREA}/workflows/mail/runs`, { package: pkg, input: { invoiceId, amount: '10.00' } })
  if (![200, 201].includes(status)) throw new Error(`${status} ${JSON.stringify(body)}`)
  return body.runId
}
const states = async (suffix: string): Promise<Record<string, number>> =>
  Object.fromEntries((await t.owner`select r.state, count(*)::int as n from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key like ${`%-${suffix}-%`} group by 1`).map(({ state, n }: { state: string; n: number }) => [state, n]))
const allDone = (suffix: string, count: number, ms = 90_000) => until(`${count} runs are done`, async () => ((await states(suffix)).done ?? 0) === count, ms).catch(async (error: Error) => {
  throw new Error(`${error.message}: ${JSON.stringify(await states(suffix))} ${JSON.stringify(running.lines.filter(({ level }) => level === 'error').slice(-3))}`)
})

interface Story {
  key: string
  levels: Array<{ level: string; by: string; why: string }>
  /** The models that answered, in their order, without those that only said how hard the request is. */
  models: string[]
  refunds: number
}
/** What the record says of each run. */
async function storiesOf(suffix: string): Promise<Map<string, Story>> {
  const rows = await t.owner`
    select c.key, e.type, e.details from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id join run_events e on e.area_id = r.area_id and e.run_id = r.id
    where c.key like ${`%-${suffix}-%`} and e.type in ('model.level', 'model.called', 'action.done') order by c.key, e.number`
  const stories = new Map<string, Story>()
  for (const { key, type, details } of rows as Array<{ key: string; type: string; details: any }>) {
    const story = stories.get(key) ?? { key, levels: [], models: [], refunds: 0 }
    stories.set(key, story)
    if (type === 'model.level') story.levels.push({ level: details.level, by: details.by, why: details.why })
    if (type === 'model.called' && details.level !== 'decides' && details.failure === null) story.models.push(details.model.model)
    if (type === 'action.done') story.refunds++
  }
  return stories
}

/**
 * Each request where it belongs, each refund once, and no step that went down again. `mayAskAgain`: the database was away, so a question to the smaller
 * model can end without an answer. The model of the role then does the easy request too, and it books, as it does for all others here.
 */
async function expectRight(suffix: string, count: number, mayAskAgain = false): Promise<Map<string, Story>> {
  const stories = await storiesOf(suffix)
  expect(stories.size).toBe(count)
  for (const { key, levels, models, refunds } of stories.values()) {
    const kind = key.split('-')[0] as Kind
    const isLeftToLarge = mayAskAgain && levels.some(({ why }) => why === 'not_said' || why === 'no_answer')
    expect([key, refunds, levels]).toEqual([key, kind === 'EASY' && !isLeftToLarge ? 0 : 1, levels])
    // a step begins once, and after the model of the role nobody asks the smaller one again
    const order = levels.map(({ level }) => level)
    expect([key, levels.filter(({ by }) => by === 'rule' || by === 'model').length]).toEqual([key, 1])
    expect([key, order.lastIndexOf('easy') < (order.indexOf('normal') === -1 ? order.length : order.indexOf('normal'))]).toEqual([key, true])
    expect([key, models.lastIndexOf('small') < (models.indexOf('large') === -1 ? models.length : models.indexOf('large'))]).toEqual([key, true])
  }
  const refunds = [...stories.values()].reduce((sum, story) => sum + story.refunds, 0)
  expect([bookings.booked.size, bookings.arrived]).toEqual([refunds, refunds])
  if (!mayAskAgain) expect(sentAgain).toBe(0)
  await expectSumsOfRecord()
  return stories
}
/** What the page says was saved is what the single calls say, to the last digit. */
async function expectSumsOfRecord(): Promise<{ savedUsd: number; decidesUsd: number }> {
  const [{ saved, steps }] = await t.owner`
    select trim_scale(coalesce(sum(coalesce((details ->> 'normalUsd')::numeric, 0) - case when type = 'model.called' then (details ->> 'costUsd')::numeric else 0 end - coalesce((details ->> 'lostUsd')::numeric, 0)), 0))::text as saved,
      count(*) filter (where type = 'model.level' and details ->> 'by' in ('rule', 'model'))::int as steps
    from run_events where area_id = 'finance' and (type = 'model.level' or (type = 'model.called' and details ? 'level'))`
  const { roles } = (await call(ada, 'GET', `${AREA}/models`)).body
  const { month } = roles.find(({ role }: { role: string }) => role === 'main').levels
  expect(month.savedUsd).toBe(saved)
  expect(month.steps.easy + month.steps.normal + month.steps.hard).toBe(steps)
  return { savedUsd: Number(saved), decidesUsd: Number(month.decidesUsd) }
}
/** Of each kind the same number, in a mix. */
const mixOf = (suffix: string, count: number): string[] => Array.from({ length: count }, (_, i) => `${ALL[i % ALL.length]}-${suffix}-${i}`)

test('each request goes where it belongs, the smaller model starts no action, and the record says who answered and why', async () => {
  await Promise.all(mixOf('ONE', 20).map((one) => startRun(one)))
  await allDone('ONE', 20)
  const stories = await expectRight('ONE', 20)
  const of = (kind: Kind) => [...stories.values()].filter(({ key }) => key.startsWith(kind)).map(({ levels, models }) => ({ levels, models }))
  const said = (kind: string) => ({ level: 'easy', by: 'model', why: kind })
  const moved = (why: string) => ({ level: 'normal', by: 'moved', why })
  const four = <T>(value: T): T[] => [value, value, value, value]
  expect(of('EASY')).toEqual(four({ levels: [said('one_fact')], models: ['small'] }))
  // it wanted to book, so the model of the role begins anew and does it
  expect(of('WANTS')).toEqual(four({ levels: [said('one_fact'), moved('changes')], models: ['small', 'large', 'large'] }))
  expect(of('SHAPE')).toEqual(four({ levels: [said('small_talk'), { level: 'easy', by: 'again', why: 'shape' }, moved('shape')], models: ['small', 'small', 'large', 'large'] }))
  expect(of('HARD')).toEqual(four({ levels: [{ level: 'normal', by: 'model', why: 'conflict' }], models: ['large', 'large'] }))
  expect(of('UNSURE')).toEqual(four({ levels: [{ level: 'normal', by: 'model', why: 'unsure' }], models: ['large', 'large'] }))
  // the question how hard a request is goes to the smaller model alone
  expect(asked.filter(({ isLevel, which }) => isLevel && which === 'large')).toEqual([])
  expect(asked.filter(({ isLevel }) => isLevel)).toHaveLength(20)
})

test('a release whose tests did not run with the smaller model never asks it', async () => {
  await Promise.all(['EASY-NEVER-1', 'WANTS-NEVER-2'].map((one) => startRun(one, 'untested')))
  await allDone('NEVER', 2)
  expect([...new Set(asked.map(({ which }) => which))]).toEqual(['large'])
  expect([...(await storiesOf('NEVER')).values()].flatMap(({ levels }) => levels)).toEqual([])
})

test('the smaller model is away: everything goes to the model of the role, and nobody waits', async () => {
  isSmallAway = true
  const began = performance.now()
  await Promise.all(mixOf('AWAY', 10).map((one) => startRun(one)))
  await allDone('AWAY', 10)
  expect(performance.now() - began).toBeLessThan(20_000)
  const stories = [...(await storiesOf('AWAY')).values()]
  expect(stories.flatMap(({ models }) => models).filter((model) => model !== 'large')).toEqual([])
  expect(stories.map(({ levels }) => levels.at(-1)!.level)).toEqual(stories.map(() => 'normal'))
  // nobody was there to say that a request is easy, so a refund was booked for each
  expect([bookings.booked.size, bookings.arrived]).toEqual([10, 10])
  await expectSumsOfRecord()
})

test(`killed ${KILLS} times in the middle: nothing is lost, no refund is booked twice, no step goes down again, and the sums are those of the record`, async () => {
  const count = 50
  const waiting = mixOf('KILL', count)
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
  console.log(`${KILLS} kills, ${met} of them with runs at work. ${sentAgain} refunds were sent once more with the key of before`)
  await expectRight('KILL', count, true)
})

test(`the database is away for ${AWAY_MS / 1000} seconds in the middle: the same program goes on by itself, and nothing happens twice`, async () => {
  const way = await cable(t.env.DB_URL!)
  await killProcess(running, 'SIGTERM')
  const straight = { DB_URL: t.env.DB_URL!, DB_OWNER_URL: t.env.DB_OWNER_URL! }
  try {
    running = await startProcess({ ...t, env: { ...t.env, DB_URL: way.through(straight.DB_URL), DB_OWNER_URL: way.through(straight.DB_OWNER_URL) } }, settings)
    await Promise.all(mixOf('CUT', 20).map((one) => startRun(one)))
    await until('models are at work', () => asked.length > 5)
    way.cut()
    await Bun.sleep(AWAY_MS)
    way.mend()
    await allDone('CUT', 20, 120_000)
    await expectRight('CUT', 20, true)
    expect(running.child.exitCode).toBeNull()
  } finally {
    await killProcess(running, 'SIGTERM')
    way.close()
    running = await startProcess(t, settings)
  }
})

test('a person pauses the area in the middle: nothing new begins, and after the end of the stop each run goes on once', async () => {
  await Promise.all(mixOf('STOP', 20).map((one) => startRun(one)))
  await until('models are at work', () => asked.length > 3)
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
  await expectRight('STOP', 20)
})
