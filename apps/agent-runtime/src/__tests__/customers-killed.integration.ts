/**
 * The six systems for customers (CNX-8) with the real program as processes of its own: two of them open tickets and write notes at once, and are
 * killed and stopped again and again, also in the moment in which a system has done its work and the answer is still on its way. Each ticket and
 * each note is there once afterwards, and each run is done.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { DEV_ENTRA, type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../infra/dev/fake-apps/desk.ts'
import { DEV_DYNAMICS } from '../../../../infra/dev/fake-apps/dynamics.ts'
import { DEV_SALESFORCE } from '../../../../infra/dev/fake-apps/salesforce.ts'
import type { Program } from '../program.ts'
import { cable } from './cable.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { CUSTOMER_FILES, SYSTEM_NAMES, type SystemName } from './customer-files.ts'
import { activate } from './orders.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(300_000)

const AREA = '/api/v1/areas/finance'
const KILLS = Number(process.env.KILLS ?? 52)
/** So many for each system. */
const ORDERS = 10
const KEYS: Readonly<Record<SystemName, string>> = {
  zendesk: deskToken('zendesk', 'mia'), freshdesk: deskToken('freshdesk', 'mia'), hubspot: deskToken('hubspot', 'mia'), intercom: deskToken('intercom', 'mia'),
  salesforce: DEV_SALESFORCE.clientSecret, dynamics: DEV_ENTRA.connections.clientSecret,
}
const SETTINGS: Readonly<Record<SystemName, object>> = {
  zendesk: { sign_in: 'key', fields: { site: 'acme' } }, freshdesk: { sign_in: 'key', fields: { site: 'acme' } }, hubspot: { sign_in: 'key' }, intercom: { sign_in: 'key', fields: { region: 'api' } },
  salesforce: { sign_in: { program: { client_id: DEV_SALESFORCE.clientId } }, fields: { site: DEV_SALESFORCE.site } },
  dynamics: { sign_in: { program: { client_id: DEV_ENTRA.connections.clientId } }, fields: { environment: DEV_DYNAMICS.environment, tenant: DEV_DYNAMICS.tenant } },
}
const secretOf = (name: SystemName): string => `KEY_OF_${name.toUpperCase()}`

/** The way to the systems. Half of the calls take a while to get there, and half of the answers a while to come back, so that a kill meets both. */
function slowLine(to: string) {
  const cut = { before: 0, after: 0 }
  let open = 0
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1', idleTimeout: 0,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const [body, isWrite, isFirst] = [await request.arrayBuffer(), request.method !== 'GET', Math.random() < 0.5]
      const wait = Math.random() * 400
      if (isWrite) open++
      try {
        if (isFirst) await Bun.sleep(wait)
        // the program is dead, and what it has not sent yet never arrives
        if (request.signal.aborted) return (isWrite && cut.before++, new Response())
        const answer = await fetch(`${to}${pathname}${search}`, { method: request.method, headers: request.headers, redirect: 'manual', ...(isWrite && { body }) })
        const [text, headers] = [await answer.arrayBuffer(), new Headers(answer.headers)]
        if (!isFirst) await Bun.sleep(wait)
        if (request.signal.aborted && isWrite) cut.after++
        for (const name of ['content-encoding', 'content-length']) headers.delete(name)
        return new Response(answer.status === 204 ? null : text, { status: answer.status, headers })
      } finally {
        if (isWrite) open--
      }
    },
  })
  return { url: server.url.origin, cut, isBusy: () => open > 0, close: () => server.stop(true) }
}

let apps: FakeApps
let line: ReturnType<typeof slowLine>
let t: TestInstallation
let text = ''
let otto: TestCaller
/** The customer of a ticket. In Intercom it is the conversation that the note goes to: each order has its own. */
let customerOf: Readonly<Record<SystemName, (at: number) => string>>
const running = new Set<OwnProcess>()

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  line = slowLine(apps.url)
  const first = (name: SystemName, list: string) => (apps.state(name) as Record<string, Array<Record<string, string>>>)[list]![0]!
  const [contact, person, client] = [first('hubspot', 'contacts').id!, first('salesforce', 'contacts').Id!, first('dynamics', 'contacts').id!]
  for (let at = 0; at < ORDERS; at++) await apps.do('intercom', 'write', { customer: 'kim', subject: `Order ${at}`, text: `It is about order ${at}.` })
  const talks = new Map((apps.state('intercom').conversations as Array<{ id: string; subject: string }>).map(({ id, subject }) => [subject, id]))
  customerOf = { zendesk: () => 'kim@kunde.test', freshdesk: () => 'kim@kunde.test', hubspot: () => contact, intercom: (at) => talks.get(`Order ${at}`)!, salesforce: () => person, dynamics: () => client }
  const connections = SYSTEM_NAMES.map((name) => `      ${name}: ${JSON.stringify({ kind: 'app', settings: { app: name, ...SETTINGS[name], made_up: line.url }, secret: { env: secretOf(name) }, test: true })}\n`).join('')
  t = await createInstallation((sound) => (text = sound.replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    features: [connections]\n    connections:\n${connections}    roles:\n      administrator: { people: [owner@acme.test] }\n`)))
  for (const name of SYSTEM_NAMES) t.env[secretOf(name)] = KEYS[name]
  const program = await t.start({ fetch: undefined, env: t.env })
  await activate(program, { ...workflow(), ...CUSTOMER_FILES })
  const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const name of SYSTEM_NAMES) expect([name, (await call(program, ada, 'PUT', `${AREA}/identities/workflow/orders/${name}`, { sponsor: ada.id, until, connections: { [name]: name } })).status]).toEqual([name, 200])
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  await program.stop()
}, 60_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await line?.close()
  await apps?.stop()
})

async function start(): Promise<OwnProcess> {
  const program = await startProcess(t, text)
  running.add(program)
  return program
}
/** Asks as a careful program does: the same again until somebody answers it. */
async function order(name: SystemName, title: string, customer: string): Promise<void> {
  const key = crypto.randomUUID()
  for (const last = Date.now() + 120_000; Date.now() < last; await Bun.sleep(50)) {
    const program = [...running][Math.floor(Math.random() * running.size)]
    const answer = program && (await call({ url: program.url } as Program, otto, 'POST', `${AREA}/workflows/${name}/runs`, { input: { title, customer } }, { 'idempotency-key': key }).catch(() => null))
    if (!answer || answer.status >= 500) continue
    if (answer.status >= 400) throw new Error(`${title}: ${answer.status} ${JSON.stringify(answer.body)}`)
    return
  }
  throw new Error(`Nobody has answered: ${title}`)
}
/** `done`, or what is wrong. */
const statesOf = async (): Promise<Record<string, string>> =>
  Object.fromEntries(((await t.owner`select c.key, r.state, r.error ->> 'message' as wrong from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id`) as Array<{ key: string; state: string; wrong: string | null }>).map(({ key, state, wrong }) => [key, wrong ?? state]))
const isOver = (state: string | undefined) => state !== undefined && !['queued', 'running', 'waiting'].includes(state)
/** How often a ticket with this title is there, and how often its note. */
function thereAre(name: SystemName, title: string): { tickets: number; notes: number } {
  const state = apps.state(name) as Record<string, unknown>
  const tickets = ((state.tickets ?? state.cases) as Array<Record<string, unknown>>).filter((one) => [one.subject, one.title, one.Subject].includes(title)).length
  return { tickets, notes: JSON.stringify(state).split(`Note of ${title}.`).length - 1 }
}

test(`two programs are killed ${KILLS} times while they open tickets in six systems and write notes on them: each is there once, and each run is done`, async () => {
  const orders = SYSTEM_NAMES.flatMap((name) => Array.from({ length: ORDERS }, (_, at) => ({ name, title: `${name} ${String(at).padStart(2, '0')}`, customer: customerOf[name](at) })))
  let falls = 0
  let working = true
  const loops = [0, 400].map(async (wait) => {
    await Bun.sleep(wait)
    for (let program = await start(); ; program = await start()) {
      await Bun.sleep(200 + Math.random() * 300)
      // most of them fall while something is on its way
      for (const last = Date.now() + 1_500; !line.isBusy() && Date.now() < last; ) await Bun.sleep(5)
      await Bun.sleep(Math.random() * 100)
      if (!working && falls >= KILLS) return
      running.delete(program)
      await killProcess(program, falls++ % 4 === 3 ? 'SIGTERM' : 'SIGKILL')
    }
  })
  await Promise.all(orders.map(async ({ name, title, customer }) => (await Bun.sleep(Math.random() * KILLS * 600), order(name, title, customer))))
  working = false
  await Promise.all(loops)
  const wanted = Object.fromEntries(orders.map(({ title }) => [title, 'done']))
  let states = await statesOf()
  for (const last = Date.now() + 90_000; !orders.every(({ title }) => isOver(states[title])) && Date.now() < last; states = await statesOf()) await Bun.sleep(300)
  const unknown = (await t.owner`select to_jsonb(a) as one from action_attempts a where state = 'unknown'`).map(({ one }: { one: { action: string; problem: unknown } }) => one)
  expect({ states, unknown }).toEqual({ states: wanted, unknown: [] })
  expect(orders.map(({ name, title }) => ({ title, ...thereAre(name, title) }))).toEqual(orders.map(({ name, title }) => ({ title, tickets: name === 'intercom' ? 0 : 1, notes: 1 })))
  // else nothing was tried
  console.log(`${falls} falls, ${orders.length} runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
  expect(falls).toBeGreaterThanOrEqual(KILLS)
  expect(line.cut.before + line.cut.after).toBeGreaterThan(KILLS / 10)
})

test('the database is away for 30 seconds while tickets are opened: each one and its note are there once afterwards', async () => {
  const orders = SYSTEM_NAMES.filter((name) => name !== 'intercom').flatMap((name) => ['a', 'b'].map((at) => ({ name, title: `away ${name} ${at}`, customer: customerOf[name](0) })))
  const way = await cable(t.env.DB_URL!)
  for (const program of [...running]) {
    running.delete(program)
    await killProcess(program, 'SIGTERM')
  }
  const cut = await startProcess({ ...t, env: { ...t.env, DB_URL: way.through(t.env.DB_URL!), DB_OWNER_URL: way.through(t.env.DB_OWNER_URL!) } }, text)
  running.add(cut)
  try {
    const taken = orders.map(({ name, title, customer }) => order(name, title, customer))
    // something is on its way to a system in this moment
    for (const last = Date.now() + 20_000; !line.isBusy() && Date.now() < last; ) await Bun.sleep(5)
    way.cut()
    await Bun.sleep(30_000)
    way.mend()
    await Promise.all(taken)
    let states = await statesOf()
    for (const last = Date.now() + 90_000; !orders.every(({ title }) => isOver(states[title])) && Date.now() < last; states = await statesOf()) await Bun.sleep(300)
    expect(orders.map(({ name, title }) => ({ title, state: states[title], ...thereAre(name, title) }))).toEqual(orders.map(({ title }) => ({ title, state: 'done', tickets: 1, notes: 1 })))
    expect(cut.child.exitCode).toBeNull()
  } finally {
    running.delete(cut)
    await killProcess(cut, 'SIGTERM')
    way.close()
    await start()
  }
})

test('no key is in the log of a program or in a table afterwards', async () => {
  const log = JSON.stringify([...running].flatMap(({ lines }) => lines))
  const tables = (await t.owner`select table_schema as s, table_name as n from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema') and table_type = 'BASE TABLE'`) as Array<{ s: string; n: string }>
  for (const secret of new Set(Object.values(KEYS))) {
    expect(log).not.toContain(secret)
    for (const { s, n } of tables) expect([n, (await t.owner.unsafe(`select count(*)::int as n from "${s}"."${n}" x where x::text like $1`, [`%${secret}%`]))[0].n]).toEqual([n, 0])
  }
  for (const program of [...running]) await killProcess(program, 'SIGTERM')
})
