/** What the map asks about the keys of a part that lies in a system that is no database (CMP-2 over ACR-8): how many there are, which ones, and whether a rule makes two of them one. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import { type FakeBusiness, startFakeBusiness } from '../../../../../../../infra/dev/fake-business.ts'
import type { Answer, RowQuestions } from '@nexgile/agent-ontology/checks'
import { type DatabaseReader, SqlFailed, type TableDescription } from '@nexgile/agent-ontology/from-sql'
import { commonKeyMaker } from '@nexgile/agent-spec/key-rules'
import { ASKED_SYSTEMS } from '../../asked-systems.ts'
import { askingWith } from '../../asking.ts'
import type { Session } from '../../driver.ts'
import { APP_SYSTEMS } from '../../settings.ts'
import { NOW } from './compare.ts'
import { type AppConnection, CONNECTIONS } from './connections.ts'

let [apps, business] = [null as unknown as FakeApps, null as unknown as FakeBusiness]
beforeAll(async () => void ([apps, business] = await Promise.all([startFakeApps({ port: 0, now: () => NOW }), startFakeBusiness({ port: 0, now: () => NOW })])))
afterAll(() => Promise.all([apps.stop(), business.stop()]))
const never = new AbortController().signal
const valueOf = <T>(answer: Answer<T>): T => { if (!answer.ok) throw new Error(answer.why); return answer.value }

async function opened(connection: AppConnection): Promise<{ session: Session; reader: DatabaseReader; rows: RowQuestions; tableOf(name: string): Promise<TableDescription>; cells(table: string, field: string): (string | null)[] }> {
  const { settings, password, fetch, names, tables } = connection
  const system = ASKED_SYSTEMS[settings.system as 'salesforce']
  const session = await system.open(settings as never, { password } as never, never, { fetch, now: () => NOW, kept: new Map(), area: 'sales' })
  const asking = askingWith(session, system.title, never)
  const reader = system.reader(asking, 'crm')
  return {
    session, reader, rows: system.rows(asking),
    tableOf: async (name) => { const [found] = await reader.find([[names[name] ?? name]]); return (await reader.describe([found as never])).tables[0]! },
    cells: (name, field) => { const table = tables.find((one) => one.name === name)!; const at = table.fields.findIndex((one) => one.name === field); return table.rows.map((row) => row[at] ?? null) },
  }
}

describe.each([...APP_SYSTEMS])('%s', (system) => {
  let connection = null as unknown as AppConnection
  let it = null as unknown as Awaited<ReturnType<typeof opened>>
  beforeAll(async () => { connection = await CONNECTIONS[system]({ apps, business }); it = await opened(connection) })
  afterAll(() => it.session.destroy())
  const named = (field: string): string => connection.names[field] ?? field

  test('the key of a table, and a field that leads to another one and is empty now and then', async () => {
    const table = await it.tableOf('Opportunity')
    const keys = it.rows.keys!
    expect(valueOf(await keys.count({ table, columns: [named('Id')] }))).toEqual({ rows: 320, empty: 0, long: 0, keys: 320, isKey: true })
    const leads = it.cells('Opportunity', 'AccountId')
    const filled = leads.filter((one) => one !== null)
    expect(valueOf(await keys.count({ table, columns: [named('AccountId')] }))).toEqual({ rows: 320, empty: 320 - filled.length, long: 0, keys: new Set(filled).size, isKey: false })
    const all = valueOf(await keys.keys({ table, columns: [named('AccountId')] }, 1_000))
    expect([all.all, new Map(all.keys.map(({ key, rows }) => [key[0]!.toLowerCase(), rows]))]).toEqual([true, new Map([...Map.groupBy(filled, (one) => one.toLowerCase())].map(([one, rows]) => [one, rows.length]))])
    const few = valueOf(await keys.keys({ table, columns: [named('AccountId')] }, 3))
    expect([few.all, few.keys.length]).toEqual([false, 3])
    expect(valueOf(await keys.look({ table, columns: [named('Id')] }, 20))).toHaveLength(20)
  })

  test('the common key of each record, as our own program makes it', async () => {
    const table = await it.tableOf('Opportunity')
    const names = it.cells('Opportunity', 'Name')
    for (const rule of [{ capitals: true, before: ' ' }, { strip: 'Lamps', zeros: 4 }, { only: 'digits', zeros: 'none' }] as const) {
      const make = commonKeyMaker(['name'], rule)
      const ours = names.flatMap((name) => make([name]) ?? [])
      expect([rule, valueOf(await it.rows.keys!.joined({ table, columns: [named('Name')] }, { ...rule }))]).toEqual([rule, { rows: ours.length, same: ours.length - new Set(ours).size }])
      const wanted = [...new Set(ours)].slice(0, 5)
      expect([rule, valueOf(await it.rows.keys!.have({ table, fields: [{ field: 'name', column: named('Name') }], reading: rule }, [...wanted, 'nobody', "' or 1=1 --", '\u0000'])).size]).toEqual([rule, wanted.length])
    }
  })

  test('the records with some keys as marks alone, and the newest day of a field', async () => {
    const table = await it.tableOf('Opportunity')
    const [ids, days] = [it.cells('Opportunity', 'Id'), it.cells('Opportunity', 'CloseDate')]
    const found = valueOf(await it.rows.keys!.rows({ table, columns: [named('Id')] }, ids.slice(0, 7).map((one) => [one]), [named('Name')]))
    expect(found).toHaveLength(7)
    expect(JSON.stringify(found.map(({ values }) => values))).not.toMatch(/lamps|cables|tower/i)
    const last = days.reduce<string>((newest, day) => (day !== null && day <= '2026-06-30' && day > newest ? day : newest), '')
    expect(valueOf(await it.rows.keys!.newest(table, [named('CloseDate')], '2026-06-30'))).toEqual([last])
  })
})

test.each(['needs_calls', 'needs_condition'])('a question that is refused before it asks (%s) says that it is too much, and that is no fault of the entry', async (code) => {
  const connection = { query: () => Promise.reject(new SqlFailed(code, 'This needs more than 20 calls.')), service: { place: () => { throw new Error('not asked') }, ask: () => { throw new Error('not asked') } } }
  const table = { schema: 'main', name: 'Account', columns: [{ name: 'Id', kind: 'text', type: 'id' }], primaryKey: ['Id'], uniqueKeys: [] } as unknown as TableDescription
  for (const system of APP_SYSTEMS) expect([system, await ASKED_SYSTEMS[system].rows(connection).keys!.count({ table, columns: ['Id'] })]).toEqual([system, { ok: false, why: 'too_much' }])
})
