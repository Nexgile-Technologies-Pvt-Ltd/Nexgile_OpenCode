/** The made-up SAP as a source of numbers (ACR-8, #2463): services that a company has made for itself in both versions of OData, what they say about themselves, and what they refuse. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { type FakeApps, startFakeApps, type World } from '../../fake-apps.ts'
import { deskToken } from '../../fake-apps/desk.ts'
import { DEV_SAP } from '../../fake-apps/sap.ts'
import { ownPath } from '../../fake-apps/sap/own-services.ts'
import { ask } from './help.ts'

let apps: FakeApps
beforeAll(async () => { apps = await startFakeApps({ port: 0 }) })
afterAll(() => apps.stop())

const sets = (version: 2 | 4, more: Record<string, unknown> = {}) => ({
  Kunden: { key: ['Kunnr'], label: 'Kunde', fields: { Kunnr: { type: 'Edm.String', length: 10, label: 'Kundennummer', format: 'NonNegative' }, Region: { type: 'Edm.String', length: 3, format: 'UpperCase' } }, rows: [{ Kunnr: '4711', Region: 'N' }, { Kunnr: '4712' }] },
  Auftraege: {
    key: ['Vbeln'], ...more, refs: { Kunnr: { set: 'Kunden', to: 'Kunnr' } },
    fields: {
      Vbeln: { type: 'Edm.String', length: 10 }, Kunnr: { type: 'Edm.String', length: 10 }, Netwr: { type: 'Edm.Decimal', precision: 15, scale: 2, unit: 'Waerk', label: 'Nettowert' }, Waerk: { type: 'Edm.String', length: 5 }, Anzahl: { type: 'Edm.Int64' }, Notiz: { type: 'Edm.String', length: 80, filterable: false },
      Tag: version === 2 ? { type: 'Edm.DateTime', format: 'Date' } : { type: 'Edm.Date', nullable: true }, Status: { type: 'Edm.String', length: 4, only: 'single-value' },
    },
    rows: [{ Vbeln: '1', Kunnr: '4711', Netwr: '0.10', Waerk: 'EUR', Anzahl: '9007199254740993', Tag: '2026-06-30', Status: 'A' }, { Vbeln: '2', Kunnr: '4711', Netwr: '0.20', Waerk: 'EUR', Anzahl: '1', Status: 'B' }, { Vbeln: '3', Kunnr: '4712', Netwr: '-5.00', Waerk: 'USD', Anzahl: '2', Tag: '2026-07-01', Status: 'A' }],
  },
})
const worldOf = (version: 2 | 4, more = {}) => apps.openWorld({ sap: { services: { Z_SALES_SRV: { version, sets: sets(version, more) } } } })
const get = (world: World, version: 2 | 4, path: string, user: string = DEV_SAP.user, person = 'adam') =>
  ask(`${world.at(DEV_SAP.host)}${ownPath('Z_SALES_SRV', version)}${path}`, 'GET', undefined, { authorization: `Basic ${Buffer.from(`${user}:${deskToken('sap', person)}`).toString('base64')}`, 'sap-client': '100', accept: version === 4 ? 'application/json;IEEE754Compatible=true' : 'application/json' })
const query = (fields: Record<string, string>) => `?${Object.entries(fields).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')}`
const names = ({ body }: { body: any }, version: 2 | 4) => (version === 2 ? body.d.results : body.value).map((one: any) => one.Vbeln)

describe.each([2, 4] as const)('a service of the company in version %i', version => {
  it('says what it is like, counts, filters, sorts and gives pages', async () => {
    const world = worldOf(version)
    const { text, headers } = await get(world, version, '/$metadata')
    expect(headers.get('content-type')).toContain('xml')
    for (const part of ['EntitySet Name="Auftraege"', 'Nettowert', 'PropertyRef Name="Vbeln"', version === 2 ? 'sap:unit="Waerk"' : 'SAP__measures.ISOCurrency" Path="Waerk"', version === 2 ? 'sap:filter-restriction="single-value"' : 'SingleValue', version === 2 ? 'ReferentialConstraint' : 'ReferencedProperty="Kunnr"']) expect(text).toContain(part)
    expect((await get(world, version, '/Auftraege/$count')).text).toBe('3')
    const amount = (value: string) => (version === 2 ? `${value}M` : value)
    expect((await get(world, version, `/Auftraege/$count${query({ $filter: `Netwr gt ${amount('0.1')}` })}`)).text).toBe('1')
    expect(names(await get(world, version, `/Auftraege${query({ $orderby: 'Netwr desc', $top: '2' })}`), version)).toEqual(['2', '1'])
    expect(names(await get(world, version, `/Auftraege${query({ $orderby: 'Vbeln', $skip: '1', $top: '5' })}`), version)).toEqual(['2', '3'])
    // the day for "none" stands before every other one
    expect(names(await get(world, version, `/Auftraege${query({ $orderby: 'Tag', $filter: `Tag lt ${version === 2 ? "datetime'2026-07-01T00:00:00'" : '2026-07-01'}` })}`), version)).toEqual(['2', '1'])
    // small letters and zeros in front are made into what lies in the table
    expect((await get(world, version, `/Kunden/$count${query({ $filter: "Region eq 'n' and Kunnr eq '0000004711'" })}`)).text).toBe('1')
    expect((await get(world, version, `/Kunden/$count${query({ $filter: "startswith(Region,'n')" })}`)).text).toBe('1')
  })

  it('refuses what SAP refuses', async () => {
    const world = worldOf(version)
    const refused = async (path: string, fields: Record<string, string>) => (await get(world, version, `${path}${query(fields)}`)).status
    const wrong = version === 2 ? ['Netwr gt 0.1', 'Anzahl eq 1', 'Tag eq 2026-06-30', "contains(Kunnr,'1')", 'Kunnr eq null'] : ['Netwr gt 0.1M', 'Anzahl eq 1L', "Tag eq datetime'2026-06-30T00:00:00'", "substringof('1',Kunnr)", 'Kunnr eq null']
    for (const filter of [...wrong, `Netwr gt 0.123${version === 2 ? 'M' : ''}`, "Waerk eq 'EURODOLLAR'", "Notiz eq 'x'", "Status ne 'A'", "Status eq 'A' or Status eq 'B'", 'Gehalt gt 1', "Kunnr eq '1", "Kunnr eq '1' and"]) expect([filter, await refused('/Auftraege', { $filter: filter })]).toEqual([filter, 400])
    expect(await refused('/Auftraege', { $apply: 'aggregate($count as n)' })).toBe(501)
    expect(await refused('/Auftraege', { $search: 'x' })).toBe(400)
    expect(await refused('/Nobody', {})).toBe(404)
    expect((await get(worldOf(version, { counts: false }), version, '/Auftraege/$count')).status).toBe(501)
  })

  it('gives only as many rows at once as its server does, and to each person what this one may see', async () => {
    const world = worldOf(version, { page: 2 })
    const { body } = await get(world, version, '/Auftraege')
    expect([(version === 2 ? body.d.results : body.value).length, version === 2 ? typeof body.d.__next : typeof body['@odata.nextLink']]).toEqual([2, 'string'])
    await world.do('sap', 'see', { user: 'MIA', set: 'Auftraege', field: 'Waerk', values: ['USD'] })
    expect((await get(world, version, '/Auftraege/$count', 'MIA', 'mia')).text).toBe('1')
    await world.do('sap', 'change', { set: 'Auftraege', add: [{ Vbeln: '4', Waerk: 'USD' }], remove: [['1'], ['2']] })
    expect([(await get(world, version, '/Auftraege/$count', 'MIA', 'mia')).text, (await get(world, version, '/Auftraege/$count')).text]).toEqual(['2', '2'])
  })
})

it('version 4 adds up with all digits where the service says so', async () => {
  const world = worldOf(4, { sums: true })
  expect((await get(world, 4, '/$metadata')).text).toContain('SAP__aggregation.ApplySupported')
  const sums = async (apply: string) => (await get(world, 4, `/Auftraege${query({ $apply: apply })}`))
  expect((await sums("filter(Netwr gt 0)/groupby((Waerk),aggregate(Netwr with sum as Summe,$count as Zahl))")).body.value).toEqual([{ '@odata.id': null, Waerk: 'EUR', Summe: '0.30', Zahl: '2' }])
  expect((await sums('aggregate(Netwr with min as A,Anzahl with max as B)')).body.value).toEqual([{ '@odata.id': null, A: '-5.00', B: '9007199254740993' }])
  for (const wrong of ['groupby((Netwr))', 'aggregate(Waerk with sum as A)', 'filter(Netwr gt 0)', 'topcount(1,Netwr)']) expect([wrong, (await sums(wrong)).status]).toEqual([wrong, 400])
})

it('the services of a test are checked before they are there', () => {
  for (const services of [[], { x: {} }, { Z_A: { version: 3, sets: {} } }, { Z_A: { version: 2, sets: { A_SalesOrder: { key: ['A'], fields: { A: { type: 'Edm.String' } } } } } }, { Z_A: { version: 2, sets: { L: { key: ['A'], fields: { A: { type: 'Edm.Date' } } } } } }, { Z_A: { version: 2, sets: { L: { key: ['B'], fields: { A: { type: 'Edm.String' } } } } } }, { Z_A: { version: 2, sets: { L: { key: ['A'], fields: { A: { type: 'Edm.String' } }, rows: [{ A: 1 }] } } } }]) expect(() => apps.openWorld({ sap: { services } })).toThrow()
})
