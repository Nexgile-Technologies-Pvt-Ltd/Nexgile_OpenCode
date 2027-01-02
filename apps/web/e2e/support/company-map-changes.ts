/**
 * A source that changes (CMP-8, docs/cloud/company-map-changes.md) on the local stack: a made-up ERP in the stack's PostgreSQL, connected in Cowork, with entries of the company map that rest on
 * its tables. A test renames a column as the owner of the ERP would, and has the source read again.
 */
import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import type { CompanyMapKind } from '@nexgile/platform-client'
import { readEntry } from './company-map.ts'
import { sourcesOf } from './company-sources.ts'
import { bodyOf, change, connect, inShop, openShop, type Shop } from './databases.ts'
import { signedInRequestContext, type TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'
import { en } from './session-checks.ts'

export const words = (key: string, values?: Record<string, string | number>): string => en(`companyMap.changes.${key}`, values)
/** The tables of an ERP as the older ones call them. `more`: so many columns in a table of its own, for lists that are long. */
const erpTables = (more: number): string => `
  create schema dbo;
  create table dbo."KNA1" ("KUNNR" varchar(20) primary key, "NAME1" varchar(200), "LAND1" varchar(3), "ORT01" varchar(80));
  insert into dbo."KNA1" select 'C' || n, 'Customer ' || n, (array['DE', 'FR', 'US'])[1 + n % 3], 'Town ' || n from generate_series(1, 60) n;
  create table dbo."INVOICE_OLD" ("ID" bigint primary key, "CUSTOMER" varchar(20), "AMOUNT" numeric(12, 2), "BOOKED" date);
  insert into dbo."INVOICE_OLD" select n, 'C' || (1 + n % 60), n * 10, date '2026-12-01' + n % 28 from generate_series(1, 200) n;
  ${more > 0 ? `create table dbo."WIDE" ("ID" bigint primary key, ${Array.from({ length: more }, (_, n) => `"F${n + 1}" varchar(${n + 10})`).join(', ')});` : ''}
  ${GRANT}`
const GRANT = 'grant usage on schema dbo to public; grant select on all tables in schema dbo to public; analyze;'

export interface Erp { shop: Shop; connectionId: string; /** What the map calls it. */ source: string }
/** Both switches are on already. The ERP is connected, and its tables may be seen, also those that are made later. */
export async function connectErp(page: Page, org: TestOrg, { more = 0, name = 'ERP', through = (shop) => Promise.resolve(shop) }: { more?: number; name?: string; /** Where Cowork reaches it, such as over a line that a test can cut. */ through?: (shop: Shop) => Promise<Shop> } = {}): Promise<Erp> {
  const shop = await openShop(`erp_${randomUUID().slice(0, 8)}`)
  await inShop(shop, erpTables(more))
  const { id: connectionId } = await connect(page.request, org, bodyOf(await through(shop), { name, about: 'Made up.' }))
  await change(page.request, org, connectionId, { seen: { schemas: ['dbo'], tables: [] } })
  const source = name.toLowerCase().replaceAll(' ', '-')
  await expect.poll(async () => (await sourcesOf(page.request, org)).map(({ key }) => key), { timeout: 120_000, intervals: [1_000] }).toContain(source)
  return { shop, connectionId, source }
}
/** What the owner of the ERP does there. */
export const inErp = ({ shop }: Erp, statement: string): Promise<string> => inShop(shop, `${statement}; ${GRANT}`)

const OWNER = { owner: 'role:finance-lead', valid: { from: '2026-12-01', until: null } }
const inSource = (source: string, table: string) => ({ source: { kind: 'database', ref: source, place: `dbo.${table}` }, questions: { connection: source, rows: [] }, ...OWNER })
const text = (title: string, column: string) => ({ type: 'string', title, column, agents_may: ['show', 'group'] })
export const customerOf = (source: string, id = 'customer') => ({
  id, title: 'Customer', description: 'Who buys from us.', table: 'dbo.KNA1', key: ['number'], ...inSource(source, 'KNA1'),
  fields: { number: text('Number', 'KUNNR'), name: text('Name', 'NAME1'), country: text('Country', 'LAND1') },
})
export const CUSTOMER = customerOf('erp')
export const INVOICE = {
  id: 'invoice', title: 'Invoice', description: 'What we ask a customer to pay.', table: 'dbo.INVOICE_OLD', key: ['number'], ...inSource('erp', 'INVOICE_OLD'),
  fields: {
    number: { type: 'integer', title: 'Number', column: 'ID', agents_may: ['show'] }, customer: text('Customer', 'CUSTOMER'),
    amount: { type: 'string', format: 'decimal', currency: 'EUR', title: 'Amount', column: 'AMOUNT', agents_may: ['show', 'add_up'] }, day: { type: 'string', format: 'date', title: 'Day', column: 'BOOKED', agents_may: ['show', 'group'] },
  },
}
export const numberOf = (id: string, title: string, object: string, formula: string, more: object = {}) =>
  ({ id, title, description: `Made up: ${title}.`, object, formula, unit: 'count', source: { kind: 'person', ref: 'someone' }, ...OWNER, ...more })
/** An object with one field for each of the many columns. */
export const wide = (columns: number) => ({
  id: 'wide', title: 'Wide', description: 'So many columns.', table: 'dbo.WIDE', key: ['number'], ...inSource('erp', 'WIDE'),
  fields: { number: { type: 'integer', title: 'Number', column: 'ID', agents_may: ['show'] }, ...Object.fromEntries(Array.from({ length: columns }, (_, n) => [`f${n + 1}`, text(`Field ${n + 1}`, `F${n + 1}`)])) },
})

/** Written by whoever is signed in on the page, and approved by the admin: nobody approves what they wrote, but in a personal space there is nobody else (`by`). `isChange`: they are in the map already. */
export async function approved(page: Page, org: TestOrg, entries: ReadonlyArray<readonly [CompanyMapKind, { id: string; [field: string]: unknown }]>, by = 'admin@acme.test', isChange = false): Promise<void> {
  const { request } = await signedInRequestContext(by)
  try {
    for (const [kind, content] of entries) {
      const known = isChange ? await readEntry(page, org, `${kind}/${content.id}`) : null
      if (known) await platformClient(page.request).call('companyMap.change', { params: { orgId: org.id, kind, entryId: content.id }, body: { revision: known.revision, content } as never })
      else await platformClient(page.request).call('companyMap.create', { params: { orgId: org.id }, body: { kind, content } as never })
      const { digest: seen, revision, problems } = await readEntry(page, org, `${kind}/${content.id}`)
      expect(problems, content.id).toEqual([])
      await platformClient(request).call('companyMap.decide', { params: { orgId: org.id, kind, entryId: content.id }, body: { decision: 'approve', seen, revision } })
    }
  } finally {
    await request.dispose()
  }
}
/** `approved`, or `outdated` with the reason that people read. */
export const stateOf = async (page: Page, org: TestOrg, key: string): Promise<string> => {
  const { state, outdated } = await readEntry(page, org, key)
  return state === 'outdated' ? `outdated: ${outdated!.reason}` : state
}
/** The source is read again, and the map has compared it. */
export async function readAgain(page: Page, org: TestOrg, source = 'erp'): Promise<void> {
  const client = platformClient(page.request)
  const params = { orgId: org.id, source }
  const readAt = async () => (await client.call('companyMap.sourceChanges', { params: { orgId: org.id }, query: { source } })).items[0]
  const before = (await readAt())?.readAt
  await client.call('companyMap.lookAgain', { params, body: {} })
  await expect.poll(async () => { const now = await readAt(); return now !== undefined && now.readAt !== before && !now.isBeingRead }, { timeout: 90_000, intervals: [500] }).toBe(true)
}

// ── the page ── (while one source is open, the list of all stands behind it, hidden)
export const box = (page: Page, source = 'erp') => page.locator(`[data-changes-of="${source}"]`).filter({ visible: true })
export const line = (page: Page, text: string) => box(page).locator('[data-change], [data-new-table]').filter({ hasText: text })
export const answer = (page: Page, text: string, is: 'again' | 'same' | 'right') => line(page, text).locator(`[data-answer="${is}"]`)
export const said = (page: Page) => page.locator('[data-changes-done]').filter({ visible: true })
