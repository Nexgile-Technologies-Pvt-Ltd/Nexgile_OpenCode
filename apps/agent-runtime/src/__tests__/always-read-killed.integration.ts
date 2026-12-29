/**
 * Texts that an agent reads at every call (LIB-3, #2078) in the real program, as a process of its own: the model gets the same instructions at each
 * call of each run, also of a run that another copy goes on with. Then both copies are killed again and again in the middle, the database goes away,
 * and a person stops the area: nothing is lost, and no refund is booked twice.
 * `KILLS=50 AWAY_MS=30000` say how much.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { alwaysReadWords } from '@nexgile/agent-spec/always-read'
import type { Program } from '../program.ts'
import { bookingFiles, forBookings, type OutsideOfBookings, startOutsideOfBookings } from './agent-things.ts'
import { cable } from './cable.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const KILLS = Number(process.env.KILLS ?? 6)
const AWAY_MS = Number(process.env.AWAY_MS ?? 3_000)
setDefaultTimeout(120_000 + KILLS * 15_000 + AWAY_MS)

const AREA = '/api/v1/areas/finance'
const BODIES = { 'house-rules': 'Never promise a date.\nNever name another customer.', tone: 'Write short sentences. Say what happens next.', 'lost-parcels': 'Ask the carrier first, and book only what it does not pay.' }
/** What stands first in the instructions, as the format says it: Studio counts these very words, and a test there reads them too. */
const ALWAYS = alwaysReadWords([{ name: 'tone', body: BODIES.tone }, { name: 'house-rules', body: BODIES['house-rules'] }])

interface Message { role: string; content: unknown }
/** Every call of the model: which invoice, and its instructions, word for word. */
const calls: Array<{ invoiceId: string; told: string; tools: string[]; opened: string | null }> = []
/** The answer of each refund by its `Idempotency-Key`. */
const byKey = new Map<string, Promise<{ status: number; text: string }>>()

let settings = ''
let bookings: OutsideOfBookings
let outside: Bun.Server<undefined>
let t: TestInstallation
let olga: TestCaller
let copies: OwnProcess[] = []

/** One after the other: each writes the settings that it reads. */
async function startCopies(count: number): Promise<OwnProcess[]> {
  const started: OwnProcess[] = []
  while (started.length < count) started.push(await startProcess(t, settings))
  return started
}

/** The model opens the third text, books, and answers. */
function modelSays({ messages, tools = [] }: { messages: Message[]; tools?: Array<{ function: { name: string } }> }): Response | null {
  const invoiceId = /invoiceId\W+([\w-]+)/.exec(JSON.stringify(messages.filter(({ role }) => role !== 'system')))?.[1] ?? ''
  const answers = messages.filter(({ role }) => role === 'tool')
  const told = messages.filter(({ role }) => role === 'system').map(({ content }) => (typeof content === 'string' ? content : JSON.stringify(content))).join('\n')
  calls.push({ invoiceId, told, tools: tools.map((tool) => tool.function.name).sort(), opened: answers.length === 0 ? null : JSON.stringify(answers[0]!.content) })
  if (answers.length > 0) return null
  const delta = { role: 'assistant', tool_calls: [{ index: 0, id: 'open_1', type: 'function', function: { name: 'read-skill', arguments: JSON.stringify({ name: 'lost-parcels' }) } }] }
  return stream({ choices: [{ index: 0, delta, finish_reason: null }] }, { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })
}
const stream = (...pieces: object[]): Response =>
  new Response(`${[...pieces, { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 } }].map((piece) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'made-up', ...piece })}\n\n`).join('')}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })

beforeAll(async () => {
  bookings = startOutsideOfBookings()
  outside = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 60,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const body = request.method === 'GET' ? null : await request.text()
      const pass = (text = body) => fetch(`${bookings.origin}${pathname}${search}`, { method: request.method, headers: { 'content-type': 'application/json' }, body: text })
      if (pathname.endsWith('/chat/completions')) {
        const asked = JSON.parse(body!) as { messages: Message[]; tools?: Array<{ function: { name: string } }> }
        const own = modelSays(asked)
        // a model needs a moment, so that a kill meets one that is at work
        await Bun.sleep(20 + Math.random() * 60)
        if (own) return own
        // what it opened is behind it: the made-up one books when it has no answer of a tool yet
        const isOpen = asked.messages.filter(({ role }) => role === 'tool').length === 1
        return pass(JSON.stringify({ ...asked, messages: isOpen ? asked.messages.filter(({ role }) => role !== 'tool' && role !== 'assistant') : asked.messages }))
      }
      if (request.method !== 'POST') return pass()
      const key = request.headers.get('idempotency-key')
      if (!key) return Response.json({ error: 'A refund needs an Idempotency-Key.' }, { status: 400 })
      if (!byKey.has(key)) byKey.set(key, pass().then(async (response) => ({ status: response.status, text: await response.text() })))
      const { status, text } = await byKey.get(key)!
      return new Response(text, { status, headers: { 'content-type': 'application/json' } })
    },
  })
  t = await createInstallation((text) => (settings = forBookings(outside.url.origin)(text)))
  // what an administrator does once, in a program that ends before the first run begins
  const program = await t.start({ env: t.env, fetch: undefined, parts: () => [] })
  olga = await addPerson(program, 'Olga', { finance: ['operator', 'administrator'] })
  const files = bookingFiles({ limit: '{ sum_of: "${input.amount}", currency: EUR, max: "900000.00", per: day, for: agent }' })
  const encoder = new TextEncoder()
  for (const [name, body] of Object.entries(BODIES)) files.set(`skills/${name}/SKILL.md`, encoder.encode(`---\nname: ${name}\ndescription: Made up for a test\n---\n\n${body}\n`))
  const agent = 'agents/refund-booker.yaml'
  files.set(agent, encoder.encode(`${new TextDecoder().decode(files.get(agent))}always_read: [tone, house-rules]\nskills: [lost-parcels]\n`))
  const releaseId = await installedRelease(program, { files })
  expect(await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })).toMatchObject({ kind: 'active' })
  const lastDay = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  const identity = { kind: 'agent' as const, id: 'refund-booker', package: 'bookings', sponsor: olga.id, until: lastDay, connections: { ledgerly: 'ledgerly' } }
  expect(await program.runtime.identities.put('finance', identity, { kind: 'person', id: olga.id })).not.toMatchObject({ kind: 'refused' })
  await program.stop()
  copies = await startCopies(2)
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await outside?.stop(true)
  await bookings?.stop()
})
beforeEach(() => {
  calls.length = 0
  bookings.booked.clear()
  bookings.arrived = 0
})

const call = (method: string, path: string, body?: unknown, copy = 0) => callProgram({ url: copies[copy]!.url } as Program, olga, method, path, body)
/** Of a run that somebody has started already, the same comes back. */
async function startRun(invoiceId: string, copy = 0): Promise<void> {
  const { status, body } = await call('POST', `${AREA}/workflows/mail/runs`, { package: 'bookings', input: { invoiceId, amount: '10.00' } }, copy)
  if (![200, 201].includes(status)) throw new Error(`${status} ${JSON.stringify(body)}`)
}
const names = (word: string, count: number) => Array.from({ length: count }, (_, i) => `${word}-${i}`)
const states = async (word: string): Promise<Record<string, number>> =>
  Object.fromEntries((await t.owner`select r.state, count(*)::int as n from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key like ${`${word}-%`} group by 1`).map(({ state, n }: { state: string; n: number }) => [state, n]))
const allDone = (word: string, count: number) => until(`${count} runs are done`, async () => ((await states(word)).done ?? 0) === count, 120_000).catch(async (error: Error) => {
  throw new Error(`${error.message}: ${JSON.stringify(await states(word))} ${JSON.stringify(copies.flatMap(({ lines }) => lines.filter(({ level }) => level === 'error')).slice(-3))}`)
})

/** Each refund once, and at every call the same instructions, with both texts in their order before everything else. */
async function expectRight(word: string, count: number): Promise<void> {
  expect([...bookings.booked.keys()].sort()).toEqual(names(word, count).sort())
  expect(bookings.arrived).toBe(count)
  const [{ done }] = await t.owner`select count(*)::int as done from run_events e join runs r on r.area_id = e.area_id and r.id = e.run_id join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key like ${`${word}-%`} and e.type = 'action.done'`
  expect(done).toBe(count)
  expect(new Set(calls.map(({ invoiceId }) => invoiceId)).size).toBe(count)
  const told = new Set(calls.map((one) => one.told))
  expect(told.size).toBe(1)
  const [words] = [...told] as [string]
  expect(words.startsWith(`${ALWAYS}\n\n`)).toBe(true)
  expect(words.slice(ALWAYS.length)).toContain('Book the refund that is asked for.')
  // the third one is offered, and stands nowhere until the agent opens it
  expect(words).toContain('lost-parcels')
  expect(words).not.toContain(BODIES['lost-parcels'])
  expect(calls.filter(({ opened }) => opened !== null && !opened.includes(BODIES['lost-parcels'])).map(({ opened }) => opened)).toEqual([])
  expect(new Set(calls.map(({ tools }) => tools.join())).size).toBe(1)
}

test('two texts always and one when it is needed: the same words at each call, in both copies of the program', async () => {
  await Promise.all(names('ONE', 20).map((one, index) => startRun(one, index % 2)))
  await allDone('ONE', 20)
  await expectRight('ONE', 20)
  // three calls for each run: it opens the text, it books, it answers
  expect(calls).toHaveLength(60)
  // what it was told stays in the record, and nothing of it in the log
  const said = copies.flatMap(({ lines }) => lines).map((line) => JSON.stringify(line)).join('\n')
  for (const body of Object.values(BODIES)) expect(said).not.toContain(body.split('\n')[0]!)
})

test(`killed ${KILLS} times in the middle: nothing is lost, nothing is booked twice, and nobody is told something else`, async () => {
  const count = 50
  const waiting = names('KILL', count)
  let met = 0
  for (let kill = 0; kill < KILLS; kill++) {
    const starting = waiting.splice(0, Math.ceil(count / KILLS)).map((one) => startRun(one).catch(() => waiting.push(one)))
    await Bun.sleep(Math.random() * 700)
    const { running = 0, queued = 0 } = await states('KILL')
    if (running + queued > 0) met++
    // the copy that takes the requests, and every third time both
    const gone = kill % 3 === 2 ? copies : copies.slice(0, 1)
    await Promise.all(gone.map((copy) => killProcess(copy)))
    await Promise.all(starting)
    copies = [...copies.slice(gone.length), ...(await startCopies(gone.length))]
  }
  await Promise.all(waiting.map((one) => startRun(one)))
  await allDone('KILL', count)
  console.log(`${KILLS} kills, ${met} of them with runs at work, ${calls.length} calls of the model`)
  await expectRight('KILL', count)
})

test(`the database is away for ${AWAY_MS / 1000} seconds in the middle: the same program goes on by itself`, async () => {
  const way = await cable(t.env.DB_URL!)
  await Promise.all(copies.map((copy) => killProcess(copy, 'SIGTERM')))
  try {
    copies = [await startProcess({ ...t, env: { ...t.env, DB_URL: way.through(t.env.DB_URL!), DB_OWNER_URL: way.through(t.env.DB_OWNER_URL!) } }, settings)]
    await Promise.all(names('CUT', 20).map((one) => startRun(one)))
    await until('the model is at work', () => calls.length > 5)
    way.cut()
    await Bun.sleep(AWAY_MS)
    way.mend()
    await allDone('CUT', 20)
    await expectRight('CUT', 20)
    expect(copies[0]!.child.exitCode).toBeNull()
  } finally {
    await Promise.all(copies.map((copy) => killProcess(copy, 'SIGTERM')))
    way.close()
    copies = await startCopies(2)
  }
})

test('a person pauses the area in the middle: nobody asks the model, and after the stop each run goes on once', async () => {
  await Promise.all(names('STOP', 20).map((one) => startRun(one)))
  await until('the model is at work', () => calls.length > 3)
  const { status, body } = await call('POST', `${AREA}/stops`, { covers: 'area', form: 'pause', reason: 'Look at this first' })
  expect([status, body.error]).toEqual([201, undefined])
  await Bun.sleep(1_500)
  const before = [calls.length, bookings.arrived]
  await Bun.sleep(1_500)
  expect([calls.length, bookings.arrived]).toEqual(before)
  expect((await call('DELETE', `${AREA}/stops/${body.stop.stopId}`, { reason: 'It is good' })).status).toBe(204)
  await allDone('STOP', 20)
  await expectRight('STOP', 20)
})
