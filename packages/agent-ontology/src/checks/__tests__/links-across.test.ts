/** Links to a thing that lies in another source, held against made-up rows (ONE-2, #2442). The map is the example of the package format. */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { memorySource, type Row } from '../../across/__tests__/worlds.ts'
import type { BusinessMap, EntryContent, MapEntry } from '../../entry/index.ts'
import { ConnectionLost } from '../../from-sql/index.ts'
import { memoryDatabase, table, type MadeTable } from '../../from-sql/__tests__/memory-database.ts'
import { checkMap, type CheckOptions, type DatabaseToCheck, type RowQuestions } from '../index.ts'

const FOLDER = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/one-customer/ontology')
const AT = '2027-01-02T08:00:00.000Z'
const MAP: BusinessMap = {
  removed: [],
  entries: (['object', 'link', 'thing'] as const).flatMap((kind) => readdirSync(join(FOLDER, `${kind}s`)).map((file): MapEntry => {
    const { state: _, approved: _a, ...content } = Bun.YAML.parse(readFileSync(join(FOLDER, `${kind}s`, file), 'utf8')) as EntryContent
    return { kind, content, state: 'draft', writtenBy: { kind: 'program', name: 'test' }, writtenAt: AT }
  })),
}
/** The same map, with one entry changed. */
const withEntry = (key: string, change: (content: EntryContent) => EntryContent): BusinessMap => ({ ...MAP, entries: MAP.entries.map((entry) => (`${entry.kind}/${entry.content.id}` === key ? { ...entry, content: change(structuredClone(entry.content)) } : entry)) })

const pad = (n: number, length: number) => String(n).padStart(length, '0')
const CUSTOMERS = Array.from({ length: 200 }, (_, at) => 1_003 + at * 37 + (at % 5))
const ORDERS = Array.from({ length: 120 }, (_, at) => 45_000_123 + at * 13)
const account = (n: number): Row => ({ account_no: `C-${pad(n, 6)}`, account_name: `Name ${n}`, country: 'DE', key_account: 'false', account_manager: null })
const kna1 = (n: number): Row => ({ KUNNR: pad(n, 10), NAME1: `Name ${n}`, LAND1: 'DE', KLIMK: '10.00', VWERK: n % 2 === 0 ? '1000' : '2000', VKBUR: null })

type Rows = Record<string, Row[]>
const made = (place: string, shape: Record<string, string>, data: Row[]): MadeTable => table(place, shape, { data })
/** Each source with its tables. `rows`: other rows for some of them. */
function sources(rows: Rows = {}): Record<string, MadeTable[]> {
  const of = (place: string, usual: () => Row[]) => rows[place] ?? usual()
  return {
    crm: [made('public.accounts', { account_no: 'text', account_name: 'text', country: 'text', key_account: 'boolean', account_manager: 'text?' }, of('crm.accounts', () => CUSTOMERS.map(account)))],
    erp: [
      made('dbo.KNA1', { KUNNR: 'text', NAME1: 'text', LAND1: 'text', KLIMK: 'decimal', VWERK: 'integer', VKBUR: 'text?' }, of('erp.KNA1', () => [...CUSTOMERS.slice(20), 90_001, 90_002, 90_003].map(kna1))),
      made('dbo.INVOICES', { INVNO: 'integer', CUSTNO: 'integer', XBLNR: 'text', POSREF: 'text', LAND1: 'text', NETWR: 'decimal', STATE: 'text', FKDAT: 'date' },
        of('erp.INVOICES', () => Array.from({ length: 400 }, (_, at) => ({ INVNO: String(at + 1), CUSTNO: String(CUSTOMERS[20 + (at % 180)]), XBLNR: `so-00${ORDERS[at % 120]}/26`, POSREF: at % 3 === 0 ? 'all' : '10.0', LAND1: 'DE', NETWR: '5.00', STATE: 'open', FKDAT: '2026-12-01' })))),
      made('dbo.VBAP', { VBELN: 'text', POSNR: 'text', LAND1: 'text', WERKS: 'text', ZOLLB: 'decimal' }, of('erp.VBAP', () => ORDERS.map((n) => ({ VBELN: pad(n, 10), POSNR: '000010', LAND1: 'DE', WERKS: '1000', ZOLLB: '1.00' })))),
      made('dbo.T001W', { WERKS: 'text', NAME1: 'text', LAND1: 'text' }, of('erp.T001W', () => [{ WERKS: '1000', NAME1: 'Hamburg', LAND1: 'DE' }, { WERKS: '2000', NAME1: 'Linz', LAND1: 'AT' }])),
    ],
    support: [made('support.clients', { ref: 'text', name: 'text', country: 'text', happy: 'integer' }, of('support.clients', () => CUSTOMERS.slice(0, 60).map((n, at) => ({ ref: at % 2 === 0 ? `c${n}` : `C ${n}`, name: `Name ${n}`, country: 'DE', happy: '4' }))))],
    freight: [
      made('public.parcels', { ref: 'text', country: 'text', depot: 'text', cost: 'decimal', currency: 'text', sent_on: 'date' }, of('freight.parcels', () => ORDERS.map((n) => ({ ref: `de/${n}-10 (urgent)`, country: 'DE', depot: 'Depot DE/Hamburg (hall 3)*', cost: '12.50', currency: 'EUR', sent_on: '2026-12-02' })))),
      made('public.depots', { town: 'text', country: 'text', open_until: 'text' }, of('freight.depots', () => [{ town: 'Hamburg', country: 'DE', open_until: '18:00' }, { town: 'LINZ', country: 'AT', open_until: '18:00' }])),
    ],
  }
}
const noRows: RowQuestions = { fill: async () => ({ ok: false, why: 'failed' }), twice: async () => ({ ok: false, why: 'failed' }), partners: async () => ({ ok: false, why: 'failed' }), number: async () => ({ ok: false, why: 'failed' }) }
const database = (name: string, tables: MadeTable[]): DatabaseToCheck => ({ reader: memoryDatabase(tables), rows: { ...noRows, keys: { ...memorySource(name, tables.map((one) => ({ table: one, rows: one.data as Row[] }))).ask, have: async () => ({ ok: false, why: 'failed' }) } } })
const databasesFrom = (all: Record<string, MadeTable[]>) => new Map(Object.entries(all).map(([name, tables]) => [name, database(name, tables)]))

async function check(map = MAP, { rows, databases = databasesFrom(sources(rows)), ...more }: Partial<CheckOptions> & { rows?: Rows } = {}) {
  const looks = await checkMap({ map, databases, today: '2027-01-02', only: ({ kind, content }) => kind === 'thing' || (kind === 'link' && ['customer-plant', 'invoice-customer', 'invoice-order-line', 'plant-parcel'].includes(content.id)), ...more })
  const said = (key: string) => Object.fromEntries(looks.get(key)!.results.map(({ name, outcome, note }) => [name, note === undefined ? outcome : `${outcome}: ${note}`]))
  return { looks, said }
}

describe('a link to a thing in another source', () => {
  test('each value finds its thing by the rules of both sides', async () => {
    const { looks, said } = await check()
    for (const id of ['customer-plant', 'invoice-customer', 'invoice-order-line', 'plant-parcel']) expect([id, said(`link/${id}`)]).toEqual([id, { partner: 'passed', 'how many': 'passed' }])
    expect(looks.get('link/invoice-customer')!.link).toEqual({ rows: 180, found: 180, several: 0 })
  })
  test('values that lead to nothing are counted, and more than one in ten of them are wrong', async () => {
    const invoices = (wrong: number): Rows => ({ 'erp.INVOICES': Array.from({ length: 100 }, (_, at) => ({ INVNO: String(at), CUSTNO: String(at < wrong ? 700_000 + at : CUSTOMERS[at]), XBLNR: '', POSREF: '', LAND1: 'DE', NETWR: '1', STATE: at < wrong ? 'open' : 'paid', FKDAT: '2026-12-01' })) })
    expect((await check(MAP, { rows: invoices(10) })).said('link/invoice-customer').partner).toBe('passed: 10 of 100 keys of invoice (10%) find no partner in crm.')
    expect((await check(MAP, { rows: invoices(11) })).said('link/invoice-customer').partner).toBe('failed: 11 of 100 keys of invoice (11%) find no partner in crm.')
  })
  test('a number that got a new one is found no more, and the finding says how many invoices still have the old one', async () => {
    // the first ones of the CRM were typed in twice, and the second row names the other one
    const map = withEntry('object/account', (object) => ({ ...object, fields: { ...(object.fields as object), now: { type: 'string', nullable: true, column: 'merged_into' } } }))
    const moved = { ...map, entries: map.entries.map((entry) => (`${entry.kind}/${entry.content.id}` === 'thing/customer' ? { ...entry, content: { ...entry.content, in: { ...(entry.content.in as object), crm: { ...(entry.content.in as { crm: object }).crm, moved_to: 'now' } } } as EntryContent } : entry)) }
    const ask = async (old: number, more: Partial<DatabaseToCheck['rows']['keys']> = {}) => {
      const all = sources({ 'erp.INVOICES': Array.from({ length: 100 }, (_, at) => ({ INVNO: String(at), CUSTNO: String(CUSTOMERS[at]), XBLNR: '', POSREF: '', LAND1: 'DE', NETWR: '1', STATE: 'paid', FKDAT: '2026-12-01' })) })
      all.crm = [made('public.accounts', { account_no: 'text', account_name: 'text', country: 'text', key_account: 'boolean', account_manager: 'text?', merged_into: 'text?' }, CUSTOMERS.map((n, at) => ({ ...account(n), merged_into: at < old ? `C-${pad(CUSTOMERS[150]!, 6)}` : null })))]
      const databases = databasesFrom(all)
      const { rows, ...erp } = databases.get('erp')!
      databases.set('erp', { ...erp, rows: { ...rows, keys: { ...rows.keys!, have: async (_, keys) => ({ ok: true, value: new Set(keys.filter((key) => CUSTOMERS.slice(0, 100).includes(Number(key)))) }), ...more } } })
      return (await check(moved, { databases })).said('link/invoice-customer').partner
    }
    expect(await ask(0)).toBe('passed')
    expect(await ask(1)).toBe('passed: 1 key of invoice is the old number of a row in crm that got a new one. Nothing is found under an old number.')
    expect(await ask(10)).toBe('passed: 10 keys of invoice are old numbers of rows in crm that got a new one. Nothing is found under an old number.')
    expect(await ask(11)).toBe('failed: 11 keys of invoice are old numbers of rows in crm that got a new one. Nothing is found under an old number.')
    expect(await ask(3, { have: async () => { throw new ConnectionLost('10.0.0.7 is gone') } })).toBe('not_run: The database does not answer any more.')
  })
  test('an entry that says "one for one" is wrong when two rows mean the same thing', async () => {
    const { said } = await check(withEntry('link/invoice-customer', (link) => ({ ...link, many: 'none' })))
    expect(said('link/invoice-customer')['how many']).toBe('failed: 180 keys of crm are meant by more than one row of invoice. This entry says that there is only one.')
  })
  test('a thing that is not in the map, and a field that no part has', async () => {
    expect((await check(withEntry('link/invoice-customer', (link) => ({ ...link, to: { thing: 'buyer' } })))).said('link/invoice-customer')).toEqual({ partner: 'failed: The thing "buyer" is not in the map.' })
    expect((await check(withEntry('link/customer-plant', (link) => ({ ...link, from: { thing: 'customer', fields: ['depot'] } })))).said('link/customer-plant')).toEqual({ partner: 'failed: No part of "Customer" has "depot".' })
  })
  test('a source that is away or that nobody named says so, without its address, and no key stands in what is said', async () => {
    const away = databasesFrom(sources())
    away.set('erp', { ...away.get('erp')!, reader: memoryDatabase([], { failAfter: 0, error: () => new ConnectionLost('10.0.0.7 is gone') }) })
    expect((await check(MAP, { databases: away })).said('link/invoice-customer')).toEqual({ partner: 'not_run: "Invoices" cannot be looked at. The database does not answer any more.' })
    const { crm: _, ...without } = sources()
    expect((await check(MAP, { databases: databasesFrom(without) })).said('link/invoice-customer')).toEqual({ partner: 'not_run: Nobody said where the database "crm" is.' })
    const stops = databasesFrom(sources())
    const { rows } = stops.get('crm')!
    stops.set('crm', { ...stops.get('crm')!, rows: { ...rows, keys: { ...rows.keys!, keys: async () => { throw new ConnectionLost('10.0.0.7 is gone') } } } })
    const later = (await check(MAP, { databases: stops })).said('link/invoice-customer')
    expect(later.partner).toBe('not_run: crm could not be looked at. The database does not answer any more.')
    const { looks } = await check()
    const said = JSON.stringify([...looks].map(([, { digest: __, ...look }]) => look))
    for (const n of CUSTOMERS) expect(said).not.toContain(String(n))
  })
})

test('a map without things says the same as before, with a way to ask for keys and without one', async () => {
  const old: BusinessMap = { ...MAP, entries: MAP.entries.filter(({ kind, content }) => kind === 'object' && content.id === 'account') }
  const one = { crm: sources().crm! }
  const [withKeys, without] = [databasesFrom(one), databasesFrom(one)]
  without.set('crm', { reader: without.get('crm')!.reader, rows: noRows })
  const look = async (databases: ReadonlyMap<string, DatabaseToCheck>) => JSON.stringify([...(await checkMap({ map: old, databases, today: '2027-01-02' }))])
  expect(await look(withKeys)).toBe(await look(without))
})
