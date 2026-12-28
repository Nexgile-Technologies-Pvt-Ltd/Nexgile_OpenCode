/** What an administrator gives to the Runtime (`secret: stored`), with the real tables and the real record of the area. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { readRuntimeKeys } from '../../record/index.ts'
import { deleteConnection, listAreaEvents, putConnection, putSecret } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock } from '../../testing/index.ts'
import { AreaSecrets, KeptSecrets, MOST_BYTES } from '../index.ts'

const [NEW, OLD] = [{ id: 'k-2027', key: Buffer.alloc(32, 7).toString('base64') }, { id: 'k-2026', key: Buffer.alloc(32, 6).toString('base64') }]
const KEYS = readRuntimeKeys([NEW, OLD])
const OLIVIA = { kind: 'person', id: 'olivia' } as const

let t: TestStore
let sql: SQL
const clock = new ManualClock(new Date('2027-03-01T09:00:00Z'))
const make = (keys = KEYS) => new KeptSecrets({ store: t.store, clock, keys })
const read = (name: string, area = 'finance') => new AreaSecrets({ store: t.store, clock, keys: KEYS, env: {}, services: {}, log: { warn: () => {} } }).look(area, name)
const inFinance = <T>(run: Parameters<typeof t.store.inArea<T>>[1]) => t.store.inArea('finance', run)
const events = async () => (await inFinance((tx) => listAreaEvents(tx))).filter(({ type }) => type.startsWith('connection.')).reverse()

beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 1 })
})
afterAll(async () => {
  await sql.close()
  await t.drop()
})
beforeEach(async () => {
  await sql.unsafe('delete from connections; delete from secrets')
  await inFinance(async (tx) => {
    const at = clock.now()
    const person = { authorize_url: 'https://desk.example.com/a', token_url: 'https://desk.example.com/t', client_id: 'agents' }
    await putConnection(tx, { name: 'ledger', kind: 'http', settings: { url: 'https://ledger.example.com', sign_in: 'bearer' }, secret: 'ledger', by: 'settings', at })
    await putConnection(tx, { name: 'desk', kind: 'http', settings: { url: 'https://desk.example.com', sign_in: { person } }, secret: 'desk', by: 'settings', at })
    await putConnection(tx, { name: 'crm', kind: 'mcp', settings: { url: 'https://crm.example.com', sign_in: 'bearer' }, secret: 'crm', by: 'settings', at })
    await putSecret(tx, { name: 'crm', source: 'vault', reference: 'kv/crm#key', by: 'settings', at })
    await putConnection(tx, { name: 'open', kind: 'mcp', settings: { url: 'https://open.example.com', sign_in: 'none' }, by: 'settings', at })
  })
})

test('a value goes in, holds at once, and what is shown says only who gave it and when', async () => {
  const kept = make()
  const none = { source: 'stored', kept: null } as const
  expect(await kept.list('finance')).toEqual({
    connections: [
      { name: 'crm', kind: 'mcp', pausedAt: null, isOfPeople: false, secret: { source: 'vault', kept: null }, functionSecrets: [] },
      { name: 'desk', kind: 'http', pausedAt: null, isOfPeople: true, secret: none, functionSecrets: [] },
      { name: 'ledger', kind: 'http', pausedAt: null, isOfPeople: false, secret: none, functionSecrets: [] },
      { name: 'open', kind: 'mcp', pausedAt: null, isOfPeople: false, secret: null, functionSecrets: [] },
    ],
    unused: [],
  })
  expect(await kept.put('finance', 'ledger', 'first-MARKER', OLIVIA)).toEqual({ kind: 'kept', wasCut: false })
  expect(await read('ledger')).toEqual({ value: 'first-MARKER', wasCut: false })
  await clock.advance(60_000)
  // what a person copies out of a file often ends with a line break
  expect(await kept.put('finance', 'ledger', 'second-MARKER\r\n', { kind: 'person', id: 'adam' })).toEqual({ kind: 'kept', wasCut: true })
  expect(await read('ledger')).toEqual({ value: 'second-MARKER', wasCut: false })
  const shown = await kept.list('finance')
  expect(shown.connections[2]).toEqual({ name: 'ledger', kind: 'http', pausedAt: null, isOfPeople: false, secret: { source: 'stored', kept: { changedBy: 'adam', changedAt: clock.now(), hasOldKey: false } }, functionSecrets: [] })

  const written = await events()
  expect(written.map(({ type, actor, details }) => [type, actor, details])).toEqual([
    ['connection.secret_stored', OLIVIA, { connection: 'ledger', version: 1 }],
    ['connection.secret_stored', { kind: 'person', id: 'adam' }, { connection: 'ledger', version: 2 }],
  ])
  const rows = await sql`select *, encode(ciphertext, 'escape') as bytes from secrets`
  expect(JSON.stringify([shown, written, rows])).not.toContain('MARKER')
})

test('a value for a connection that has none, needs none, or has it elsewhere is refused, and nothing changes', async () => {
  const kept = make()
  const before = await kept.list('finance')
  for (const [name, value, code, words] of [
    ['nothing', 'x', 'no_connection', 'The area has no connection "nothing".'],
    ['open', 'x', 'not_stored', 'signs in without a secret'],
    ['crm', 'x', 'not_stored', 'The settings of the installation say where the secret of "crm" lies.'],
    ['ledger', '', 'not_usable', 'is empty'],
    ['ledger', '\n\r\n', 'not_usable', 'is empty'],
    ['ledger', 'é'.repeat(MOST_BYTES / 2) + 'x', 'not_usable', 'has more than 64 KB'],
  ] as const) {
    const refused = await kept.put('finance', name, value, OLIVIA)
    expect(refused).toMatchObject({ kind: 'refused', code })
    expect((refused as { message: string }).message).toContain(words)
  }
  // the connection belongs to one area
  expect(await kept.put('sales', 'ledger', 'x', OLIVIA)).toMatchObject({ code: 'no_connection' })
  expect(await kept.list('finance')).toEqual(before)
  expect((await kept.list('sales')).connections).toEqual([])
  expect(await kept.put('finance', 'ledger', 'x'.repeat(MOST_BYTES), OLIVIA)).toMatchObject({ kind: 'kept' })
})

test('it is forgotten when an administrator says so, also while a connection needs it, and a place of the settings is not touched', async () => {
  const kept = make()
  await kept.put('finance', 'ledger', 'leaked', OLIVIA)
  const before = (await events()).length
  expect(await kept.remove('sales', 'ledger', OLIVIA)).toBe(false)
  expect(await kept.remove('finance', 'ledger', OLIVIA)).toBe(true)
  await expect(read('ledger')).rejects.toMatchObject({ code: 'not_there' })
  expect(await kept.remove('finance', 'ledger', OLIVIA)).toBe(false)
  expect(await kept.remove('finance', 'crm', OLIVIA)).toBe(false)
  expect((await kept.list('finance')).connections[0]).toMatchObject({ name: 'crm', secret: { source: 'vault' } })
  expect((await events()).slice(before).map(({ type, details }) => [type, details])).toEqual([['connection.secret_removed', { connection: 'ledger' }]])
})

test('an administrator sees which values still need an old key, and which ones no connection needs any more', async () => {
  await make(readRuntimeKeys([OLD])).put('finance', 'ledger', 'of last year', OLIVIA)
  await make().put('finance', 'desk', 'of this year', OLIVIA)
  const secretOf = async (name: string) => (await make().list('finance')).connections.find((one) => one.name === name)?.secret?.kept?.hasOldKey
  expect([await secretOf('ledger'), await secretOf('desk')]).toEqual([true, false])
  await make().put('finance', 'ledger', 'of last year', OLIVIA)
  expect(await secretOf('ledger')).toBe(false)

  await inFinance(async (tx) => {
    await deleteConnection(tx, 'ledger')
    await deleteConnection(tx, 'crm')
  })
  // the place of the settings is no value that lies here
  expect((await make().list('finance')).unused).toEqual([{ name: 'ledger', changedBy: 'olivia', changedAt: clock.now(), hasOldKey: false }])
  expect(await make().remove('finance', 'ledger', OLIVIA)).toBe(true)
  expect((await make().list('finance')).unused).toEqual([])
})
