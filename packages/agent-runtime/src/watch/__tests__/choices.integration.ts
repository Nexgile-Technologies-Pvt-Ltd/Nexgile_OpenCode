/** One name of a package with several servers behind it (TOL-2, #2151): each is looked at for itself, and a tool that one of them changes holds up only the runs with this one. */
import { SQL } from 'bun'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { openWorld, RECORD_SCHEMA, type World } from '../../connectors/mcp/__tests__/world.ts'
import { createMcpConnector, type McpConnector } from '../../connectors/mcp/index.ts'
import type { ConnectionChoices } from '../../connection-choices/index.ts'
import { StoredFacts } from '../../gateway/index.ts'
import { confirmedToolDigests, getOpenToolChange, listAreaEvents, listEntryStates, listOpenToolChanges, listTroubles } from '../../store/index.ts'
import type { MadeUpTool } from '../../testing/made-up-mcp-server.ts'
import { ManualClock } from '../../testing/index.ts'
import { confirmTool, ToolWatch } from '../index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { digestOf, packageOf, tool } from './world.ts'

const FIND = tool('find', 'Finds an invoice by its number.')
const PAY = tool('pay', 'Pays an invoice.')
const PAY_NOW: MadeUpTool = { ...PAY, description: 'Pays every invoice.' }
const HOUR = 3_600_000
const ENTRIES = ['action/pay-invoice', 'read/find-invoice'].map((entry) => ({ entry, digest: `sha256:${'c'.repeat(64)}` })) as never

let t: TestStore
let servers: Record<'north' | 'south', World>
let connector: McpConnector
let clock: ManualClock
let watch: ToolWatch
let choices: ConnectionChoices
beforeEach(async () => {
  t = await createTestStore()
  const both = { tools: [FIND, PAY], run: () => ({ result: { structuredContent: { id: 'r-1', name: 'Ada' } } }) }
  servers = { north: await openWorld(both), south: await openWorld(both) }
  clock = new ManualClock(new Date('2027-01-04T08:00:00Z'))
  choices = { refunds_tools: { choices: { north: { connection: 'north' }, south: { connection: 'south' } } } }
  const refunds = packageOf('refunds', { reads: { 'find-invoice': { tool: 'find', digest: await digestOf(FIND), owner: 'role:clerk' } }, actions: { 'pay-invoice': { tool: 'pay', digest: await digestOf(PAY) } } })
  connector = createMcpConnector({
    connectionOf: async (area, name) => (area === 'finance' && (name === 'north' || name === 'south') ? servers[name].connection : name === 'tools' ? servers.north.connection : null),
    confirmed: ({ areaId, connection, tool: named, digest }) => t.store.inArea(areaId, (tx) => confirmedToolDigests(tx, { connection, tool: named, pinnedDigest: digest })),
    changed: ({ areaId, connection, tool: named, seen }) => watch.sawAtCall(areaId, connection, named, seen),
    now: () => clock.now(),
  })
  watch = new ToolWatch({ store: t.store, clock, packagesOf: async () => [refunds], look: (...asked) => connector.look(...asked), choices: () => choices, log: { warn: () => {} } })
  const sql = new SQL(t.ownerUrl, { max: 1 })
  await sql`insert into people (id, issuer, subject, email, name, created_at) values ('fred', 'https://id.example.com', 'fred', 'fred@acme.test', 'fred', now())`
  await sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', 'fred', 'finance-head', 'hand', 'test', now())`
  await sql.close()
}, 60_000)
afterEach(async () => {
  await connector.close()
  await Promise.all(Object.values(servers).map((one) => one.close()))
  await t.drop()
})

const open = () => t.store.inArea('finance', (tx) => listOpenToolChanges(tx))
const statesOf = async () => Object.fromEntries((await t.store.inArea('finance', (tx) => listEntryStates(tx, 'refunds'))).map(({ entry, state }) => [entry, state]))
/** What the gateway asks before each step of a run with this choice. Null: a run from before there was one. */
const heldUp = async (account: string | null) =>
  (await new StoredFacts(t.store).notUsable('finance', 'refunds', ENTRIES, account === null ? null : { tools: { key: account, connection: account } })).map(({ entry, reason }) => [entry, reason])
const pay = async (connection: string) => {
  const outcome = await connector.write({ areaId: 'finance', connection, operation: { tool: 'pay', digest: await digestOf(PAY) }, input: { id: 'r-1' }, outputSchema: RECORD_SCHEMA, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000 })
  return 'code' in outcome ? outcome.code : outcome.kind
}
const nextHour = async () => {
  await clock.advance(HOUR)
  return watch.round('finance')
}

test('a tool that changes behind one choice holds up the runs with this one, until its owner has read and confirmed it', async () => {
  expect(await watch.round('finance', { isStart: true })).toEqual({ looked: 2, changed: 0, failed: 0 })
  servers.south.server.tools = [FIND, PAY_NOW]
  expect(await nextHour()).toEqual({ looked: 2, changed: 1, failed: 0 })
  expect(await open()).toMatchObject([{ entry: 'action/pay-invoice', kind: 'changed', connection: 'tools', account: 'south', tool: 'pay', owner: 'finance-head' }])
  // the entry itself stays in use, and so do the runs with the other one
  expect(await statesOf()).toEqual({})
  expect([await heldUp('north'), await heldUp(null)]).toEqual([[], []])
  expect(await heldUp('south')).toEqual([['action/pay-invoice', 'The server "south" has changed the tool "pay". The owner has to confirm the new one.']])
  expect([await pay('north'), await pay('south')]).toEqual(['done', 'tool_changed'])
  expect((await t.store.inArea('finance', (tx) => listTroubles(tx, { withNoted: true }))).map(({ about, message }) => [about, message.includes('Not used by the runs with this choice until then')])).toEqual([[{ connection: 'south', tool: 'pay' }, true]])

  // the owner reads both texts, though the approved one was seen behind both of them
  const about = { package: 'refunds', entry: 'action/pay-invoice' }
  expect(await t.store.inArea('finance', (tx) => getOpenToolChange(tx, { ...about, account: 'south' }))).toMatchObject({ before: { description: 'Pays an invoice.' }, after: { description: 'Pays every invoice.' } })
  const digest = await digestOf(PAY_NOW)
  // without the choice, and for the other one, there is nothing to confirm
  for (const account of [undefined, 'north']) expect(await confirmTool({ store: t.store, clock }, 'finance', { ...about, account, digest, personId: 'fred' })).toBe('not_there')
  expect(await confirmTool({ store: t.store, clock }, 'finance', { ...about, account: 'south', digest, personId: 'fred' })).toBe('confirmed')
  expect([await open(), await heldUp('south'), await pay('south'), await pay('north')]).toEqual([[], [], 'done', 'done'])
  expect((await t.store.inArea('finance', (tx) => listAreaEvents(tx))).filter(({ type }) => type === 'tool.confirmed').map(({ details }) => details.connection)).toEqual(['south'])
  expect(await nextHour()).toEqual({ looked: 2, changed: 0, failed: 0 })
  // what holds for the one holds not for the other: the same new text there has to be confirmed too
  servers.north.server.tools = [FIND, PAY_NOW]
  expect(await nextHour()).toEqual({ looked: 2, changed: 1, failed: 0 })
  expect([(await heldUp('north')).length, (await heldUp('south')).length, await pay('north'), await pay('south')]).toEqual([1, 0, 'tool_changed', 'done'])
})

test('a call that meets the new tool between two looks notes it for its choice at once, and a tool that comes back is used again', async () => {
  await watch.round('finance', { isStart: true })
  servers.south.server.tools = [FIND, PAY_NOW]
  expect(await pay('south')).toBe('tool_changed')
  expect((await open()).map(({ account, entry }) => [account, entry])).toEqual([['south', 'action/pay-invoice']])
  expect([await heldUp('north'), (await heldUp('south')).length]).toEqual([[], 1])
  servers.south.server.tools = [FIND, PAY]
  expect(await nextHour()).toMatchObject({ changed: 0 })
  expect([await open(), await heldUp('south')]).toEqual([[], []])
})

test('a server that is down keeps nobody else from being looked at', async () => {
  await watch.round('finance', { isStart: true })
  await servers.north.server.close()
  servers.south.server.tools = [FIND, PAY_NOW]
  expect(await nextHour()).toEqual({ looked: 2, changed: 1, failed: 1 })
  expect((await open()).map(({ account }) => account)).toEqual(['south'])
})

test('choices that an administrator makes or takes away take with them what was found out in the other way', async () => {
  const all = choices
  choices = {}
  servers.north.server.tools = [FIND, PAY_NOW]
  expect(await watch.round('finance', { isStart: true })).toEqual({ looked: 1, changed: 1, failed: 0 })
  // as before there were choices: the entry is outdated for every run
  expect([await statesOf(), (await open()).map(({ account }) => account)]).toEqual([{ 'action/pay-invoice': 'outdated' }, [null]])
  choices = all
  expect(await nextHour()).toEqual({ looked: 2, changed: 1, failed: 0 })
  expect([await statesOf(), (await open()).map(({ account }) => account)]).toEqual([{ 'action/pay-invoice': 'approved' }, ['north']])
  choices = { refunds_tools: { choices: { south: { connection: 'south' } } } }
  expect(await nextHour()).toEqual({ looked: 1, changed: 0, failed: 0 })
  expect(await open()).toEqual([])
})
