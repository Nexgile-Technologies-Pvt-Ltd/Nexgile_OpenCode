/**
 * Budgets in the real program (ORG-2, #2054), as processes of their own: two of them share one budget, they are killed at moments that nobody
 * chose, and their database goes away. Never is more at work than the budget holds, every run comes to its end once, and nothing stays set aside.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, wordsOf } from './helpdesk.ts'
import { killAll, killProcess, startProcess, type OwnProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(240_000)

/** The agent of the example may use 0.20 euros for each message, 0.22 US dollars: three of them have room at once. */
const LIMIT = 0.7
const MOST_AT_ONCE = 3
const MESSAGES = 50

const world = new HelpdeskWorld()
let settings = ''
let t: TestInstallation
let line: Proxy
let people: TestCaller[]
let ada: TestCaller
const running = new Set<OwnProcess>()

beforeAll(async () => {
  t = await createInstallation((text) => (settings = world.settingsOfProcess(text).replace('    features: [chat]\n', `    features: [budgets, chat]\n    budgets:\n      help: { for: package, package: helpdesk, per: month, money: "${LIMIT}", atEnd: wait }\n      loop: { for: area, per: any_24_hours, money: "${LIMIT}", atEnd: wait }\n`)))
  const program = await t.start({ fetch: undefined })
  await helpdeskIn(program)
  people = await Promise.all(Array.from({ length: 10 }, (_, n) => addPerson(program, `Person ${n}`, { finance: ['employee'] })))
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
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
/** Asks as a browser does: the same request with the same key, until somebody answers it. */
async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const key = crypto.randomUUID()
  let got = 'nobody was there'
  for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(50)) {
    const program = [...running][Math.floor(Math.random() * running.size)]
    const answer = program && (await call({ url: program.url } as Program, who, method, `/api/v1/areas/finance${path}`, body, { 'idempotency-key': key }).catch(() => null))
    if (answer && answer.status < 300) return answer.body
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
    if (answer && answer.status < 500) break
  }
  throw new Error(`${method} ${path}: ${got}`)
}
const begin = (n: number) => ask(people[n % people.length]!, 'POST', '/conversations', { package: 'helpdesk', agent: 'refunds', text: `message ${n}` })
async function answered(n: number, { conversation }: { conversation: string }): Promise<any> {
  for (const last = Date.now() + 150_000; ; await Bun.sleep(150)) {
    const answer = (await ask(people[n % people.length]!, 'GET', `/conversations/${conversation}/messages?after=0&limit=2`)).messages[1]
    if (['answered', 'failed', 'stopped'].includes(answer.state)) return answer
    if (Date.now() > last) throw new Error(`No answer: ${JSON.stringify(answer)}. ${JSON.stringify([...running].flatMap(({ lines }) => lines.filter(({ level }) => level !== 'info').slice(-5)))}`)
  }
}
/** Both have the same runs, one by the month and one that rolls. */
const seen = async (): Promise<Array<{ used: string; held: string; waiting: number }>> => (await ask(ada, 'GET', '/budgets')).budgets.map(({ all }: any) => all)
/** What the database says beside the budget's own count. */
const atWork = async (): Promise<number> => ((await t.owner`select count(*)::int as n from runs where state in ('running', 'waiting')`) as [{ n: number }])[0].n

/** Looks at the budget while `work` goes on, and gives what `work` gives. */
async function watched<T>(work: Promise<T>): Promise<T> {
  let isOver = false
  const most = { atWork: 0, taken: 0 }
  const looking = (async () => {
    while (!isOver) {
      most.atWork = Math.max(most.atWork, await atWork())
      most.taken = Math.max(most.taken, ...(await seen()).map(({ used, held }) => Number(used) + Number(held)))
      await Bun.sleep(100)
    }
  })()
  try {
    return await work
  } finally {
    isOver = true
    await looking
    expect(most.atWork).toBeGreaterThan(1)
    expect(most.atWork).toBeLessThanOrEqual(MOST_AT_ONCE)
    expect(most.taken).toBeLessThanOrEqual(LIMIT + 1e-9)
  }
}
/** All that was used is in the record, and the count of the budget is the same. */
async function settled(runs: number): Promise<void> {
  await until('nothing is set aside any more', async () => (await seen()).every(({ held }) => Number(held) === 0))
  const budgets = await seen()
  const [{ sum, n }] = (await t.owner`select sum(cost_usd)::text as sum, count(*)::int as n from runs where state = 'done'`) as [{ sum: string; n: number }]
  expect([n, budgets.map(({ waiting }) => waiting)]).toEqual([runs, [0, 0]])
  for (const { used } of budgets) expect(Number(used)).toBeCloseTo(Number(sum), 9)
  expect(Number(sum)).toBeGreaterThan(0)
}

test(`two programs are killed again and again while ${MESSAGES} messages come in: never more than ${MOST_AT_ONCE} are answered at once, and all of them are`, async () => {
  world.script = async ({ asked }) => {
    await Bun.sleep(300)
    return `You said: ${asked.at(-1)!.split('\n')[0]}`
  }
  const calm = Date.now() + 15_000
  let kills = 0
  const loops = [0, 1].map(async (n) => {
    await Bun.sleep(n * 700)
    for (let program = await start(); ; program = await start()) {
      await Bun.sleep(300 + Math.random() * 2_000)
      // a slow machine takes longer for each start, and gets the same number of them
      if (Date.now() > calm && kills > 5) return
      running.delete(program)
      await killProcess(program)
      kills++
    }
  })
  const answers = await watched(Promise.all(Array.from({ length: MESSAGES }, async (_, n) => {
    await Bun.sleep(Math.random() * 8_000)
    return answered(n, await begin(n))
  })))
  await Promise.all(loops)
  expect(kills).toBeGreaterThan(5)
  expect(answers.map(wordsOf)).toEqual(Array.from({ length: MESSAGES }, (_, n) => `You said: message ${n}`))
  await settled(MESSAGES)
})

test('the database goes away while runs wait: nobody hears that they may begin, and they begin when it is back', async () => {
  let goOn = () => {}
  const waits = new Promise<void>((resolve) => (goOn = resolve))
  world.script = async () => (await waits, 'Here it is.')
  const taken = await Promise.all(Array.from({ length: 6 }, (_, n) => begin(n)))
  // what the messages before have used leaves room for two
  await until('two are at work', async () => (await atWork()) === 2)
  // each of them stands in the line of the first one that has no room for it
  expect((await seen()).reduce((all, { waiting }) => all + waiting, 0)).toBe(4)
  await line.fault('not_reachable')
  const [program] = running
  const away = await call({ url: program!.url } as Program, people[0]!, 'POST', '/api/v1/areas/finance/conversations', { package: 'helpdesk', agent: 'refunds', text: 'Is anybody there?' })
  expect([away.status, 'waitsFor' in (away.body.error ?? {})]).toEqual([503, false])
  await line.fault('none')
  goOn()
  const answers = await watched(Promise.all(taken.map((one, n) => answered(n, one))))
  expect(answers.map(wordsOf)).toEqual(Array(6).fill('Here it is.'))
  await settled(MESSAGES + 6)
})
