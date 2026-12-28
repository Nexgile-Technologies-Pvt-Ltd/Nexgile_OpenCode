/**
 * Ready connections (CNX-3) with the real program as processes of its own: two of them work at once and are killed and stopped again and again,
 * and then their database goes away. Each run writes its task into the made-up Todoist once, and each task that somebody ticks off over there
 * starts one run, whether Todoist tells it or is asked.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { DEV_TODOIST, type FakeApps, startFakeApps, todoistSignature } from '../../../../infra/dev/fake-apps.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { TASK_FILES } from './task-files.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(240_000)

const AREA = '/api/v1/areas/finance'
const EVENTS = 'a secret for events that is long enough'
const TOKEN = DEV_TODOIST.personalToken('eddie')

let apps: FakeApps
let t: TestInstallation
let text = ''
let line: Proxy
let otto: TestCaller
/** Whose account the connection has: only events about it count. */
let eddie: string
const running = new Set<OwnProcess>()

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  t = await createInstallation((sound) => (text = sound.replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    features: [connections]
    connections:
      to-dos:
        kind: app
        settings: { app: todoist, sign_in: key, made_up: "${apps.url}" }
        secret: { env: TODOIST_KEY }
        events: { secret: { env: TODOIST_EVENTS } }
        test: true
    roles:
      administrator: { people: [owner@acme.test] }
`)))
  Object.assign(t.env, { TODOIST_KEY: TOKEN, TODOIST_EVENTS: EVENTS })
  const program = await t.start({ fetch: undefined, env: t.env })
  await activate(program, {
    ...TASK_FILES,
    ...workflow({ triggers: '- { id: ticked, kind: app, connection: to-dos, start: task-finished, version: "1", input: { order: "${output.title}" } }', key: '${input.order}' }),
  })
  const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  expect((await call(program, ada, 'PUT', `${AREA}/identities/workflow/orders/note`, { sponsor: ada.id, until, connections: { 'to-dos': 'to-dos' } })).status).toBe(200)
  eddie = (await call(program, ada, 'POST', `${AREA}/connections/to-dos/test`)).body.ready.look.account.id
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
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
  await apps?.stop()
})

async function start(): Promise<OwnProcess> {
  const program = await startProcess(t, text)
  running.add(program)
  return program
}
async function end(program: OwnProcess, signal: 'SIGKILL' | 'SIGTERM'): Promise<void> {
  running.delete(program)
  await killProcess(program, signal)
}
const anyone = (): OwnProcess | undefined => [...running][Math.floor(Math.random() * running.size)]

/** Asks as a careful program does: the same again until somebody answers it. What is refused is refused. */
async function again(what: string, ask: (url: string) => Promise<{ status: number; body: unknown }>): Promise<void> {
  for (const last = Date.now() + 120_000; Date.now() < last; await Bun.sleep(50)) {
    const program = anyone()
    const answer = program && (await ask(program.url).catch((error: Error) => { if (error.message.includes('toEqual')) throw error; return null }))
    if (!answer || answer.status >= 500) continue
    if (answer.status >= 400) throw new Error(`${what}: ${answer.status} ${JSON.stringify(answer.body)}`)
    return
  }
  throw new Error(`Nobody has answered: ${what}`)
}
const order = (title: string): Promise<void> => {
  const key = crypto.randomUUID()
  return again(title, (url) => call({ url } as Program, otto, 'POST', `${AREA}/workflows/note/runs`, { input: { order: title } }, { 'idempotency-key': key }))
}

interface Task { id: string; content: string; priority: number; completedAt: string }
const tasks = (): Task[] => apps.state('todoist').tasks
/** Somebody ticks a task off over there. `told`: Todoist sends its event until it is taken, and once more after that. */
async function tick(title: string, told: boolean): Promise<void> {
  await apps.do('todoist', 'add_task', { person: 'eddie', title })
  await apps.do('todoist', 'finish_task', { person: 'eddie', task: title })
  if (!told) return
  const { id, content, priority, completedAt } = tasks().find((task) => task.content === title)!
  const body = JSON.stringify({ event_name: 'item:completed', user_id: eddie, event_data: { id, content, priority, completed_at: completedAt } })
  const headers = { 'content-type': 'application/json', 'x-todoist-hmac-sha256': todoistSignature(body, EVENTS) }
  const send = () => again(title, async (url) => {
    const answer = await fetch(`${url}/api/v1/connection-events/finance.to-dos`, { method: 'POST', headers, body })
    if (answer.ok) expect([title, await answer.json()]).toEqual([title, { runs: 1 }])
    return { status: answer.status, body: '' }
  })
  await send()
  await send()
}

const written = (prefix: string): string[] => tasks().map(({ content }) => content).filter((title) => title.startsWith(prefix)).sort()
const runsOf = async (workflowId: string, prefix: string): Promise<Array<[key: string, state: string]>> =>
  ((await t.owner`select c.key, r.state from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.workflow = ${workflowId} and c.key like ${`${prefix}%`} order by c.key`) as Array<{ key: string; state: string }>).map(({ key, state }) => [key, state])
/** The next time of asking is five minutes away: nobody waits for it here. */
const askNow = () => t.owner`update app_starts set next_at = now()`
async function untilSame(what: string, read: () => Promise<unknown>, wanted: unknown, withinMs = 90_000): Promise<void> {
  let is: unknown
  for (const last = Date.now() + withinMs; !Bun.deepEquals((is = await read()), wanted); await Bun.sleep(200)) if (Date.now() > last) return expect({ what, is }).toEqual({ what, is: wanted } as never)
}
const names = (prefix: string, count: number): string[] => Array.from({ length: count }, (_, n) => `${prefix}${String(n).padStart(3, '0')}`)
const done = (titles: readonly string[]): Array<[string, string]> => titles.map((title) => [title, 'done'])

test('two programs are killed more than 50 times while they write 100 tasks and hear of 60: each task is there once, and each starts one run', async () => {
  const [orders, ticked] = [names('K-', 100), names('T-', 60)]
  let falls = 0
  let working = true
  const loops = [0, 400].map(async (wait) => {
    await Bun.sleep(wait)
    for (let program = await start(); ; program = await start()) {
      await Bun.sleep(100 + Math.random() * 900)
      if (!working && falls >= 52) return
      await end(program, falls++ % 4 === 3 ? 'SIGTERM' : 'SIGKILL')
    }
  })
  await Promise.all([
    ...orders.map(async (title) => (await Bun.sleep(Math.random() * 30_000), order(title))),
    // every third one is never told, and is found by asking
    ...ticked.map(async (title, n) => (await Bun.sleep(Math.random() * 30_000), tick(title, n % 3 > 0))),
    (async () => { for (let n = 0; n < 30; n++) { await Bun.sleep(1_000); await askNow() } })(),
  ])
  working = false
  await Promise.all(loops)
  await askNow()
  await untilSame('the runs that write', () => runsOf('note', 'K-'), done(orders))
  await untilSame('the runs that were started', () => runsOf('returns', 'T-'), done(ticked))
  expect(written('K-')).toEqual(orders)
  expect(falls).toBeGreaterThan(50)
  // what leaves twice carries the same number, so Todoist does it once
  console.log(`${falls} falls, ${orders.length} tasks written, ${ticked.length} runs started`)
})

test('the database is away for 30 seconds: what Todoist sends is not lost, nothing is written twice, and the programs go on by themselves', async () => {
  const [orders, ticked, silent] = [names('D-', 20), names('E-', 10), names('F-', 5)]
  while (running.size < 2) await start()
  const before = [...running]
  const work = [...orders.map(async (title) => (await Bun.sleep(Math.random() * 2_000), order(title))), ...ticked.map(async (title) => (await Bun.sleep(Math.random() * 3_000), tick(title, true)))]
  await Bun.sleep(700)
  await line.fault('not_reachable')
  await Promise.all(silent.map((title) => tick(title, false)))
  await Bun.sleep(30_000)
  await line.fault('none')
  await Promise.all(work)
  await askNow()
  await untilSame('the runs that write', () => runsOf('note', 'D-'), done(orders))
  await untilSame('the runs that were told', () => runsOf('returns', 'E-'), done(ticked))
  await untilSame('the runs that nobody told', () => runsOf('returns', 'F-'), done(silent))
  expect(written('D-')).toEqual(orders)
  expect([...running]).toEqual(before)
  expect(before.map(({ child }) => child.exitCode)).toEqual([null, null])
})

test('no secret is in the log of a program or in a table afterwards', async () => {
  const log = JSON.stringify([...running].flatMap(({ lines }) => lines))
  const tables = (await t.owner`select table_schema as s, table_name as n from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema') and table_type = 'BASE TABLE'`) as Array<{ s: string; n: string }>
  expect(tables.length).toBeGreaterThan(50)
  for (const secret of [TOKEN, EVENTS]) {
    expect(log).not.toContain(secret)
    for (const { s, n } of tables) expect([n, (await t.owner.unsafe(`select count(*)::int as n from "${s}"."${n}" x where x::text like $1`, [`%${secret}%`]))[0].n]).toEqual([n, 0])
  }
  for (const program of [...running]) await end(program, 'SIGTERM')
})
