/**
 * The same clients in two systems that do not say the same (ONE-5, docs/agents/who-counts.md) on the local stack: a CRM and an ERP with made-up rows, and the three entries of the company map that
 * make one thing of them. How many records differ is put into the rows by hand here, so each number on the page can be held against it.
 */
import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import type { MapThingFields } from '@nexgile/platform-client'
import { setCompanyMap } from './company-map-ask.ts'
import { bodyOf, change, connect, inShop, openShop, setDatabases, type Shop } from './databases.ts'
import { signInAs, type TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'

export const CLIENTS = 300
/** The first ones of each kind. `onlyInCrm` are the last ones. */
export const PLANTED = { name: 20, spelling: 30, country: 12, countryEmpty: 5, inCharge: 40, newerInCrm: 30, onlyInCrm: 10 } as const
export const THING = 'client'

const text = (title: string, more: object = {}) => ({ type: 'string', title, agents_may: ['show', 'group', 'join'], ...more })
const from = (ref: string, place: string) => ({ source: { kind: 'database', ref, place }, owner: 'role:support-lead', valid: { from: '2026-12-01', until: null } })
const object = (id: string, title: string, source: string, table: string, key: string, fields: object) =>
  ({ id, title, description: `${title}, made up.`, table: `firm.${table}`, key: [key], questions: { connection: source, time_zone: 'Europe/Berlin', rows: [] }, fields, ...from(source, `firm.${table}`) })
const ENTRIES = (title: string, owner: string): Array<readonly ['object' | 'thing', { id: string }]> => [
  ['object', object('account', 'Account', 'crm', 'accounts', 'no', { no: text('Number'), name: text('Name'), country: text('Country'), in_charge: text('Person in charge'), updated_at: text('Changed', { format: 'date-time', agents_may: ['show'] }) })],
  ['object', object('debtor', 'Debtor', 'erp', 'debtors', 'kunnr', {
    kunnr: text('Number'), name1: text('Name'), country: text('Country'), in_charge: text('Person in charge'), credit: { type: 'string', format: 'decimal', currency: 'EUR', title: 'Credit limit', agents_may: ['show', 'add_up'] },
  })],
  ['thing', {
    id: THING, title, description: 'A company that buys from us.', leading: 'crm', leads: { name: 'crm', country: 'erp' },
    in: { crm: { object: 'account', key: 'no', strip: 'K-', zeros: 'none' }, erp: { object: 'debtor', key: 'kunnr', zeros: 'none', fields: { name: 'name1' } } }, ...from('crm', 'firm.accounts'), owner,
  } as { id: string }],
]
const P = PLANTED
/** One client has a name that is a formula, and another one signs that a page could take for its own. */
const ROWS = `
  create schema if not exists firm;
  create table firm.accounts (no text, name text, country text, in_charge text, updated_at timestamptz);
  create table firm.debtors (kunnr text, name1 text, country text, in_charge text, credit numeric(20, 2), changed_at timestamptz);
  insert into firm.accounts select 'K-' || lpad(n::text, 5, '0'), case n when 1 then '=1+1' when 2 then '<b>O''Hara "Größe" 🚚</b>' else 'Client ' || n || ' GmbH' end, 'DE', 'Person ' || n % 9, case when n <= ${P.newerInCrm} then timestamptz '2026-06-02' else timestamptz '2026-05-01' end from generate_series(1, ${CLIENTS}) n;
  insert into firm.debtors select lpad(n::text, 10, '0'), case when n <= ${P.name} then 'Other ' || n || ' AG' when n <= ${P.name + P.spelling} then 'CLIENT  ' || n || ' GMBH' else 'Client ' || n || ' GmbH' end,
    case when n <= ${P.country} then 'AT' when n <= ${P.country + P.countryEmpty} then null else 'DE' end, case when n <= ${P.inCharge} then 'Somebody else' else 'Person ' || n % 9 end, 1000, timestamptz '2026-06-01' from generate_series(1, ${CLIENTS - P.onlyInCrm}) n;
  grant usage on schema firm to public; grant select on all tables in schema firm to public;`

export interface TwoClients {
  shop: Shop
  ids: { crm: string; erp: string }
  fields(page: Page): Promise<MapThingFields>
  /** Until nobody counts any more. */
  counted(page: Page): Promise<MapThingFields>
}
/** Both switches are on, `editor` has written the three entries and the owner, who is responsible for the thing and signed in afterwards, has approved them. The records are counted. */
export async function twoClients(page: Page, org: TestOrg, editor: string, { title = 'Client' }: { title?: string } = {}): Promise<TwoClients> {
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true)])
  const shop = await openShop(`leads_${randomUUID().slice(0, 8)}`)
  await inShop(shop, ROWS)
  const ids = { crm: '', erp: '' }
  for (const [name, table] of [['crm', 'accounts'], ['erp', 'debtors']] as const) {
    const { id } = await connect(page.request, org, bodyOf(shop, { name: name.toUpperCase(), about: 'Made up.' }))
    await change(page.request, org, id, { seen: { schemas: [], tables: [{ schema: 'firm', name: table }] } })
    ids[name] = id
  }
  const params = { orgId: org.id, entryId: THING }
  const sources = async () => (await platformClient(page.request).call('companySources.list', { params: { orgId: org.id }, query: {} as never })).items.map(({ key }) => key).sort()
  // a database becomes a source of the map by itself, a moment later
  await expect.poll(sources, { timeout: 120_000, intervals: [1_000] }).toEqual(['crm', 'erp'])
  const entries = ENTRIES(title, `person:${org.owner.userId}`)
  await signInAs(page, editor, '/account')
  for (const [kind, content] of entries) await platformClient(page.request).call('companyMap.create', { params: { orgId: org.id }, body: { kind, content } as never })
  await signInAs(page, org.owner.email, '/account')
  for (const [kind, { id }] of entries) await approve(page, org, kind, id)
  const fields = (of: Page) => platformClient(of.request).call('companyMap.leads.get', { params })
  const counted = async (of: Page): Promise<MapThingFields> => {
    await expect.poll(async () => { const { isCounting, counted: done, why } = await fields(of); return !isCounting && (done !== null || why !== null) }, { timeout: 90_000, intervals: [500] }).toBe(true)
    return fields(of)
  }
  // the clock counts a new thing by itself, and not before five minutes when it came between two looks: who cannot wait presses "Count again"
  await platformClient(page.request).call('companyMap.leads.count', { params, body: {} })
  await counted(page)
  return { shop, ids, fields, counted }
}
export async function approve(page: Page, org: TestOrg, kind: string, entryId: string): Promise<void> {
  const client = platformClient(page.request)
  const params = { orgId: org.id, kind, entryId } as never
  const entry = await client.call('companyMap.get', { params })
  await client.call('companyMap.decide', { params, body: { decision: 'approve', seen: entry.digest, revision: entry.revision, note: '' } as never })
}
