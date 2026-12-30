/**
 * Conversations (#1983) in the real program, as processes of their own: they are stopped and killed again and again while people write, two of
 * them work at once, and their database goes away. No message is lost, none is answered twice, and no refund is booked twice. Whoever reads an
 * answer while it is written (#1984) has all of it at its end, and nothing twice.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, type Says, wordsOf } from './helpdesk.ts'
import { killAll, killProcess, startProcess, type OwnProcess } from './own-process.ts'
import { TalkWindow } from './talk-window.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(180_000)

const world = new HelpdeskWorld()
let settings = ''
let t: TestInstallation
let line: Proxy
let people: TestCaller[]
/** Those that answer now. */
const running = new Set<OwnProcess>()

beforeAll(async () => {
  t = await createInstallation((text) => (settings = world.settingsOfProcess(text)))
  const program = await t.start({ fetch: undefined })
  await helpdeskIn(program, { change: { 'ontology/actions/book-refund.yaml': ['max: "2000.00"', 'max: "20000.00"'] } })
  people = await Promise.all(Array.from({ length: 10 }, (_, n) => addPerson(program, `Person ${n}`, { finance: ['employee'] })))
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
  await world.stop()
})

async function start(): Promise<OwnProcess> {
  const program = await startProcess(t, settings)
  running.add(program)
  return program
}
async function end(program: OwnProcess, signal: 'SIGKILL' | 'SIGTERM'): Promise<void> {
  // while it stops it still answers what it has taken: who asks now may get either
  if (signal === 'SIGKILL') running.delete(program)
  const gone = setTimeout(() => running.delete(program), 200)
  await killProcess(program, signal)
  clearTimeout(gone)
  running.delete(program)
}

/** Asks as a browser does: the same request with the same key, until somebody answers it. */
async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const key = crypto.randomUUID()
  const last = Date.now() + 90_000
  let got = 'nobody was there'
  while (Date.now() < last) {
    const program = [...running][Math.floor(Math.random() * running.size)]
    const answer = program && (await call({ url: program.url } as Program, who, method, `/api/v1/areas/finance${path}`, body, { 'idempotency-key': key }).catch(() => null))
    if (answer && answer.status < 500) {
      if (answer.status >= 400) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
      return answer.body
    }
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
    await Bun.sleep(50)
  }
  throw new Error(`Nobody has answered ${method} ${path}: ${got}`)
}
const begin = async (who: TestCaller, text: string): Promise<string> => (await ask(who, 'POST', '/conversations', { package: 'helpdesk', agent: 'refunds', text })).conversation
const messagesOf = async (who: TestCaller, conversation: string): Promise<any[]> => (await ask(who, 'GET', `/conversations/${conversation}/messages?after=0&limit=100`)).messages
/** Waits until every message of the conversation has its answer, and says yes to what is asked in the meantime. */
async function answered(who: TestCaller, conversation: string): Promise<any[]> {
  for (const last = Date.now() + 90_000; ; await Bun.sleep(150)) {
    const messages = await messagesOf(who, conversation)
    const open = messages.flatMap(({ parts }) => parts).filter(({ kind, state }) => kind === 'approval' && state === 'open')
    for (const { id } of open) await ask(who, 'POST', `/approvals/${id}/decide`, { answer: 'yes' })
    if (messages.every(({ role, state }) => role === 'person' || !['in_line', 'works', 'waits', 'held'].includes(state))) return messages
    if (Date.now() > last) throw new Error(`No answer: ${JSON.stringify(messages.at(-1))}. ${JSON.stringify([...running].flatMap(({ lines }) => lines.filter(({ level }) => level !== 'info').slice(-5)))}`)
  }
}
/**
 * Stops or kills one program after the other, at a moment that nobody chose, and starts it again. After `forMs` they stay: another program takes
 * over the work of a killed one only when it has said nothing for ten seconds. Gives how often one fell.
 */
async function whileFalling<T>(programs: number, signals: ReadonlyArray<'SIGKILL' | 'SIGTERM'>, forMs: number, work: (whenFallen: (times: number) => Promise<void>) => Promise<T>): Promise<{ result: T; falls: number }> {
  const calm = Date.now() + forMs
  let falls = 0
  const whenFallen = async (times: number) => {
    while (falls < times) await Bun.sleep(50)
  }
  const loops = Array.from({ length: programs }, async (_, n) => {
    await Bun.sleep(n * 700)
    for (let program = await start(); ; program = await start()) {
      await Bun.sleep(200 + Math.random() * 1_500)
      // on a slow machine a program needs so long to start that the time alone would leave too few falls
      if (Date.now() > calm && falls > 5) return program
      await end(program, signals[falls++ % signals.length]!)
    }
  })
  try {
    return { result: await work(whenFallen), falls }
  } finally {
    for (const program of await Promise.all(loops)) await end(program, 'SIGTERM')
  }
}

test('the program is stopped and killed again and again while 200 messages come in: each of them is there once, in its order, with one answer', async () => {
  world.script = ({ asked }) => `You said: ${asked.at(-1)!.split('\n')[0]}`
  const texts = (n: number) => Array.from({ length: 10 }, (_, m) => `message ${m} of conversation ${n}`)
  const { result, falls } = await whileFalling(1, ['SIGTERM', 'SIGTERM', 'SIGKILL'], 15_000, () => Promise.all(Array.from({ length: 20 }, async (_, n) => {
    const who = people[n % 10]!
    const [first, ...others] = texts(n)
    const conversation = await begin(who, first!)
    for (const text of others) {
      await Bun.sleep(Math.random() * 2_000)
      await ask(who, 'POST', `/conversations/${conversation}/messages`, { text })
    }
    return answered(who, conversation)
  })))
  expect(falls).toBeGreaterThan(3)
  for (const [n, messages] of result.entries()) expect(messages.map(wordsOf)).toEqual(texts(n).flatMap((text) => [text, `You said: ${text}`]))
  expect((await t.owner`select count(*)::int as n from conversations`)[0]).toEqual({ n: 20 })
  // each answer has heard all that was said before it
  for (const { asked, said } of world.heard) expect(said).toEqual(asked.slice(0, -1).map((text) => `You said: ${text.split('\n')[0]}`))
})

test('two programs work at once, and are killed at random places while 50 refunds are asked for, agreed to and booked: each is booked once', async () => {
  world.script = ({ asked, answers }): Says => {
    const invoiceId = /INV-\d+/.exec(asked.at(-1)!)![0]
    return answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId } } : answers.length === 1 ? { tool: 'book-refund', input: { invoiceId, amount: '10.00' } } : `Booked ${invoiceId}.`
  }
  const invoices = Array.from({ length: 50 }, (_, n) => `INV-${n + 100}`)
  for (const invoiceId of invoices) world.invoices.set(invoiceId, { invoiceId, customerId: 'C-1', amount: '10.00', status: 'paid' })
  const { result, falls } = await whileFalling(2, ['SIGKILL'], 15_000, () => Promise.all(invoices.map(async (invoiceId, n) => {
    const who = people[n % 10]!
    await Bun.sleep(Math.random() * 8_000)
    return answered(who, await begin(who, `Please pay ${invoiceId} back.`))
  })))
  expect(falls).toBeGreaterThan(5)
  expect(result.map((messages) => wordsOf(messages.at(-1)))).toEqual(invoices.map((invoiceId) => `Booked ${invoiceId}.`))
  for (const messages of result) expect(messages.at(-1).parts.filter(({ kind }: { kind: string }) => kind === 'tool')).toMatchObject([{ tool: { id: 'get-invoice' }, state: 'read' }, { tool: { id: 'book-refund' }, state: 'done' }])
  expect(world.refunds.map(({ invoiceId }) => invoiceId).toSorted()).toEqual(invoices.toSorted())
})

/** A page that stays open on this conversation, at whichever program there is. */
function pageOn(who: TestCaller, conversation: string): TalkWindow {
  const page = new TalkWindow(() => ({ url: [...running][Math.floor(Math.random() * running.size)]!.url }), who, `/api/v1/areas/finance/conversations/${conversation}/events?after=0`)
  void page.stay()
  return page
}
async function untilOver(page: TalkWindow): Promise<void> {
  for (const last = Date.now() + 90_000; !page.isOver(); await Bun.sleep(100)) if (Date.now() > last) throw new Error(`The page has heard of no end: ${JSON.stringify(page.types())}`)
}

test('two programs are killed at random places while 50 answers are written and read: each page has the whole answer at its end, and nothing twice', async () => {
  let written = 0
  // each time that a model is asked it writes something else
  world.script = () => ({ pieces: [`Answer ${++written}: `, ...Array.from({ length: 30 }, (_, n) => `word${n} `), 'end.'], everyMs: 60 })
  const { result, falls } = await whileFalling(2, ['SIGKILL'], 15_000, () => Promise.all(Array.from({ length: 50 }, async (_, n) => {
    const who = people[n % 10]!
    await Bun.sleep(Math.random() * 12_000)
    const conversation = await begin(who, `Question ${n}`)
    const page = pageOn(who, conversation)
    const messages = await answered(who, conversation)
    await untilOver(page)
    page.close()
    return { page, messages }
  })))
  expect(falls).toBeGreaterThan(5)
  for (const { page, messages } of result) {
    expect(messages.map(({ state }) => state)).toEqual([undefined, 'answered'])
    expect(wordsOf(messages[1])).toMatch(/^Answer \d+: (?:word\d+ ){30}end\.$/)
    expect(page.text()).toBe(wordsOf(messages[1])!)
    expect(page.types()).toEqual(['turn.began', 'turn.ended answered'])
  }
})

test('two programs are killed while people stop their answers: each one ends, no word comes behind that, and no run stays open', async () => {
  world.script = () => ({ pieces: Array.from({ length: 200 }, (_, n) => `word${n} `), everyMs: 50 })
  const { result, falls } = await whileFalling(2, ['SIGKILL', 'SIGTERM'], 12_000, (whenFallen) => Promise.all(Array.from({ length: 30 }, async (_, n) => {
    const who = people[n % 10]!
    await Bun.sleep(Math.random() * 6_000)
    // an answer that is stopped is over at once: on a slow machine all of them would be, before the programs fell often enough
    if (n >= 20) await whenFallen(4)
    const conversation = await begin(who, `Question ${n}`)
    const page = pageOn(who, conversation)
    await Bun.sleep(Math.random() * 4_000)
    const { turns } = await ask(who, 'POST', `/conversations/${conversation}/stop`, {})
    const messages = await messagesOf(who, conversation)
    await untilOver(page)
    return { who, conversation, page, turns, messages }
  })))
  expect(falls).toBeGreaterThan(3)
  const program = await start()
  for (const last = Date.now() + 60_000; ; await Bun.sleep(500)) {
    const [{ n }] = (await t.owner`select count(*)::int as n from runs where ended_at is null`) as [{ n: number }]
    if (n === 0) break
    if (Date.now() > last) throw new Error(`${n} runs are still open`)
  }
  for (const { who, conversation, page, messages } of result) {
    expect(page.types()).toEqual(['turn.began', 'turn.ended stopped'].slice(page.types().length === 1 ? 1 : 0))
    const [, answer] = await messagesOf(who, conversation)
    // what was there at that moment is what is there now
    expect([answer.state, wordsOf(answer)]).toEqual(['stopped', wordsOf(messages[1])])
    expect(page.text()).toBe(wordsOf(answer) ?? '')
    page.close()
  }
  await end(program, 'SIGTERM')
})

test('the database is away for 30 seconds in the middle of an answer: it goes on by itself, is there once, and the page that reads it has no hole', async () => {
  const text = Array.from({ length: 30 }, (_, n) => `word${n}`).join(' ')
  let asked = 0
  world.script = () => (asked++ === 0 ? { pieces: text.match(/\S+ ?/g)!, everyMs: 100 } : 'It is paid.')
  const program = await start()
  const conversation = await begin(people[0]!, 'Is INV-1 paid?')
  const page = new TalkWindow(() => program, people[0]!, `/api/v1/areas/finance/conversations/${conversation}/events`)
  void page.stay()
  while (!page.text().includes('word5')) await Bun.sleep(10)
  await line.fault('not_reachable')
  // who writes in the meantime is told so, and the same request gets through later
  const answer = await call({ url: program.url } as Program, people[0]!, 'POST', `/api/v1/areas/finance/conversations/${conversation}/messages`, { text: 'Are you there?' })
  expect(answer.status).toBe(503)
  const later = ask(people[0]!, 'POST', `/conversations/${conversation}/messages`, { text: 'And INV-2?' })
  await Bun.sleep(30_000)
  await line.fault('none')
  await later
  expect((await answered(people[0]!, conversation)).map(wordsOf)).toEqual(['Is INV-1 paid?', text, 'And INV-2?', 'It is paid.'])
  while (!page.isOver(2)) await Bun.sleep(20)
  expect([page.text(), page.text(2), page.types().at(-1)]).toEqual([text, 'It is paid.', 'turn.ended answered'])
  page.close()
  await end(program, 'SIGTERM')
})
