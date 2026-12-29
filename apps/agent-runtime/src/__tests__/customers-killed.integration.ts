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
import { cable } from './cable.ts'
import { CUSTOMER_FILES, SYSTEM_NAMES, type SystemName } from './customer-files.ts'
import { FallingPrograms, type SlowLine, slowLine } from './falling-programs.ts'

setDefaultTimeout(300_000)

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

let apps: FakeApps
let line: SlowLine
/** The customer of a ticket. In Intercom it is the conversation that the note goes to: each order has its own. */
let customerOf: Readonly<Record<SystemName, (at: number) => string>>
let programs: FallingPrograms

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  line = slowLine(apps.url)
  const first = (name: SystemName, list: string) => (apps.state(name) as Record<string, Array<Record<string, string>>>)[list]![0]!
  const [contact, person, client] = [first('hubspot', 'contacts').id!, first('salesforce', 'contacts').Id!, first('dynamics', 'contacts').id!]
  for (let at = 0; at < ORDERS; at++) await apps.do('intercom', 'write', { customer: 'kim', subject: `Order ${at}`, text: `It is about order ${at}.` })
  const talks = new Map((apps.state('intercom').conversations as Array<{ id: string; subject: string }>).map(({ id, subject }) => [subject, id]))
  customerOf = { zendesk: () => 'kim@kunde.test', freshdesk: () => 'kim@kunde.test', hubspot: () => contact, intercom: (at) => talks.get(`Order ${at}`)!, salesforce: () => person, dynamics: () => client }
  const systems = Object.fromEntries(SYSTEM_NAMES.map((name) => [name, { settings: SETTINGS[name], key: KEYS[name] }]))
  programs = await FallingPrograms.open(line, systems, { ...workflow(), ...CUSTOMER_FILES })
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

/** How often a ticket with this title is there, and how often its note. */
function thereAre(name: SystemName, title: string): { tickets: number; notes: number } {
  const state = apps.state(name) as Record<string, unknown>
  const tickets = ((state.tickets ?? state.cases) as Array<Record<string, unknown>>).filter((one) => [one.subject, one.title, one.Subject].includes(title)).length
  return { tickets, notes: JSON.stringify(state).split(`Note of ${title}.`).length - 1 }
}

test(`two programs are killed ${KILLS} times while they open tickets in six systems and write notes on them: each is there once, and each run is done`, async () => {
  const orders = SYSTEM_NAMES.flatMap((name) => Array.from({ length: ORDERS }, (_, at) => ({ name, title: `${name} ${String(at).padStart(2, '0')}`, customer: customerOf[name](at) })))
  const falls = await programs.fallWhile(KILLS, () => Promise.all(orders.map(async ({ name, title, customer }) => (await Bun.sleep(Math.random() * KILLS * 600), programs.order(name, { title, customer })))))
  const wanted = Object.fromEntries(orders.map(({ title }) => [title, 'done']))
  const states = await programs.whenOver(orders.map(({ title }) => title))
  const unknown = await programs.unknown()
  expect({ states, unknown }).toEqual({ states: wanted, unknown: [] })
  expect(orders.map(({ name, title }) => ({ title, ...thereAre(name, title) }))).toEqual(orders.map(({ name, title }) => ({ title, tickets: name === 'intercom' ? 0 : 1, notes: 1 })))
  // else nothing was tried
  console.log(`${falls} falls, ${orders.length} runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
  expect(falls).toBeGreaterThanOrEqual(KILLS)
  expect(line.cut.before + line.cut.after).toBeGreaterThan(KILLS / 10)
})

test('the database is away for 30 seconds while tickets are opened: each one and its note are there once afterwards', async () => {
  const orders = SYSTEM_NAMES.filter((name) => name !== 'intercom').flatMap((name) => ['a', 'b'].map((at) => ({ name, title: `away ${name} ${at}`, customer: customerOf[name](0) })))
  const { env } = programs.t
  const way = await cable(env.DB_URL!)
  await programs.stopAll()
  const cut = await programs.start({ DB_URL: way.through(env.DB_URL!), DB_OWNER_URL: way.through(env.DB_OWNER_URL!) })
  try {
    const taken = orders.map(({ name, title, customer }) => programs.order(name, { title, customer }))
    // something is on its way to a system in this moment
    for (const last = Date.now() + 20_000; !line.isBusy() && Date.now() < last; ) await Bun.sleep(5)
    way.cut()
    await Bun.sleep(30_000)
    way.mend()
    await Promise.all(taken)
    const states = await programs.whenOver(orders.map(({ title }) => title))
    expect(orders.map(({ name, title }) => ({ title, state: states[title], ...thereAre(name, title) }))).toEqual(orders.map(({ title }) => ({ title, state: 'done', tickets: 1, notes: 1 })))
    expect(cut.child.exitCode).toBeNull()
  } finally {
    await programs.end(cut, 'SIGTERM')
    way.close()
    await programs.start()
  }
})

test('no key is in the log of a program or in a table afterwards', async () => {
  expect(await programs.keysSeen()).toEqual([])
  await programs.stopAll()
})
