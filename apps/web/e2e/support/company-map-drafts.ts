/**
 * Drafts of the agent (DRF-1, docs/cloud/company-map-drafts.md) on the local stack: two made-up systems of one company in the stack's PostgreSQL, and a model that says what a test says.
 *
 * CRM: `accounts` and `deals`. ERP: `KNA1` and `CUST_ALL`, two tables of the same customers, and `VBAK` (orders). The agent cannot know which of the two counts, so it asks.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { CompanyMapDraftRun } from '@nexgile/platform-client'
import { setCompanyMap } from './company-map-ask.ts'
import { bodyOf, change, closeShop, connect, inShop, openShop, setDatabases, type Shop } from './databases.ts'
import { expect, type TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'
import { en } from './session-checks.ts'

export const words = (key: string, values?: Record<string, string | number>): string => en(`companyMap.agent.${key}`, values)
export const pathOf = (org: Pick<TestOrg, 'slug'>, rest = ''): string => `/o/${org.slug}/map/drafts${rest}`

const CUSTOMERS = 400
/** As the ERP writes a number: with zeros before it. */
const NUMBER = (n: string) => `lpad((77310000 + ${n} * 37)::text, 10, '0')`
const fill = (statements: string[], { user }: Shop) => ['create schema sys_co', ...statements, `grant usage on schema sys_co to ${user}`, `grant select on all tables in schema sys_co to ${user}`, 'analyze'].join('; ')
const CRM = [
  `create table sys_co.accounts (id text primary key, name text, city text)`,
  `insert into sys_co.accounts select 'C-' || (77310000 + n * 37), 'Lamp shop ' || n, (array['Berlin', 'Köln', 'Bremen'])[1 + n % 3] from generate_series(1, ${CUSTOMERS}) n`,
  `comment on table sys_co.accounts is 'Companies that buy from us'`,
  `create table sys_co.deals (id text primary key, belongs text, stage text)`,
  `insert into sys_co.deals select 'D' || n, 'C-' || (77310000 + (1 + (n * 7) % ${CUSTOMERS}) * 37), (array['open', 'won', 'lost'])[1 + n % 3] from generate_series(1, 600) n`,
]
const ERP = [
  `create table sys_co."KNA1" ("KUNNR" text primary key, "NAME1" text, "ORT01" text, "KTOKD" text)`,
  `insert into sys_co."KNA1" select ${NUMBER('n')}, upper('Lamp shop ' || n), (array['Berlin', 'Köln', 'Bremen'])[1 + n % 3], 'A' from generate_series(1, ${CUSTOMERS}) n`,
  `create table sys_co."CUST_ALL" ("KUNNR" text primary key, "NAME1" text, "ORT01" text)`,
  `insert into sys_co."CUST_ALL" select "KUNNR", "NAME1", "ORT01" from sys_co."KNA1" order by 1 limit 350`,
  `create table sys_co."VBAK" ("VBELN" text primary key, "KUNNR" text, "NETWR" numeric(38, 2))`,
  `insert into sys_co."VBAK" select lpad((5000000 + n)::text, 10, '0'), ${NUMBER('(1 + (n * 3) % 340)')}, n * 1.5 from generate_series(1, 700) n`,
]
/** Orders of half a year, and five views over them as a company has them: turnover of a month and of a year, the margin counted in two ways, and a place in a ranking (DRF-2). */
const ORDERS = 900
const MONTHS = 6
/** The first day of the month so many months before this one, as the database has it too. */
const monthBefore = (months: number): string => { const now = new Date(); return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1)).toISOString().slice(0, 10) }
const order = (n: number) => ({ month: n % MONTHS, state: ['done', 'open', 'cancelled', 'done'][Math.floor(n / MONTHS) % 4]!, net: 1_999 + ((n * 7_919) % 250_000), cost: 900 + ((n * 631) % 1_000) })
const MONTH = `to_char(ordered_on, 'YYYY-MM') as "MONAT"`
export const WITH_NUMBERS: readonly string[] = [
  `create table sys_co.sales_orders (id text primary key, ordered_on date, state text, net numeric(12, 2), cost numeric(12, 2))`,
  `insert into sys_co.sales_orders values ${Array.from({ length: ORDERS }, (_, n) => { const { month, state, net, cost } = order(n); return `('SO-${n}', date '${monthBefore(month)}' + ${month === 0 ? 0 : n % 27}, '${state}', ${net / 100}, ${cost / 100})` }).join(', ')}`,
  `create view sys_co.v_sales_month as select ${MONTH}, sum(net) as "UMSATZ_EUR" from sys_co.sales_orders where state <> 'cancelled' group by 1`,
  `create view sys_co.v_revenue as select extract(year from ordered_on)::int as year, sum(net) as "NET_REVENUE" from sys_co.sales_orders where not (state = 'cancelled') group by 1`,
  `create view sys_co.v_margin as select ${MONTH}, sum(net - cost) as "MARGE_EUR" from sys_co.sales_orders where state <> 'cancelled' group by 1`,
  `create view sys_co.v_margin_alt as select ${MONTH}, sum(net - cost) as "MARGE_EUR" from sys_co.sales_orders group by 1`,
  `create view sys_co.v_ranks as select id, rank() over (order by net desc) as place from sys_co.sales_orders`,
]
/** What each of them gives for the month before this one, in cents, counted without any SQL. */
export const NUMBERS = (() => {
  const all = Array.from({ length: ORDERS }, (_, n) => order(n)).filter(({ month }) => month === 1)
  const sum = (of: (one: (typeof all)[number]) => number, rows = all) => rows.reduce((whole, one) => whole + of(one), 0)
  const real = all.filter(({ state }) => state !== 'cancelled')
  return { turnover: sum(({ net }) => net, real), margin: sum(({ net, cost }) => net - cost, real), marginOfAll: sum(({ net, cost }) => net - cost) }
})()
/** The turnover of all months in cents, with and without the orders that were cancelled. */
export const TURNOVER = (() => {
  const all = Array.from({ length: ORDERS }, (_, n) => order(n))
  const sum = (rows: typeof all) => rows.reduce((whole, { net }) => whole + net, 0)
  return { real: sum(all.filter(({ state }) => state !== 'cancelled')), ofAll: sum(all) }
})()
export interface TwoSystems { shops: Shop[]; crm: string; erp: string }
/** What the orders are worth whose customer has an open deal in the CRM, and how many they are, counted without any SQL. */
export const OF_OPEN_DEALS = (() => {
  const open = new Set(Array.from({ length: 600 }, (_, at) => at + 1).filter((n) => n % 3 === 0).map((n) => 1 + ((n * 7) % CUSTOMERS)))
  const orders = Array.from({ length: 700 }, (_, at) => at + 1).filter((n) => open.has(1 + ((n * 3) % 340)))
  return { orders: orders.length, worth: orders.reduce((sum, n) => sum + n * 1.5, 0) }
})()
/** Both systems of the company, as databases that nobody has connected yet. */
export async function openSystems(moreInErp: readonly string[] = []): Promise<Shop[]> {
  const shops = await Promise.all(['crm', 'erp'].map((name) => openShop(`draft_${name}_${randomUUID().slice(0, 8)}`)))
  await Promise.all([inShop(shops[0]!, fill(CRM, shops[0]!)), inShop(shops[1]!, fill([...ERP, ...moreInErp], shops[1]!))])
  return shops
}
/** The switches are on, and both systems can be asked. */
export async function twoSystems(page: Page, org: TestOrg, moreInErp: readonly string[] = []): Promise<TwoSystems> {
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true)])
  const shops = await openSystems(moreInErp)
  const ids: string[] = []
  for (const [at, name] of ['CRM', 'ERP'].entries()) {
    const { id } = await connect(page.request, org, bodyOf(shops[at]!, { name }))
    await change(page.request, org, id, { seen: { schemas: ['sys_co'], tables: [] } })
    ids.push(id)
  }
  return { shops, crm: ids[0]!, erp: ids[1]! }
}
export async function closeSystems(page: Page, org: TestOrg, systems: TwoSystems | undefined): Promise<void> {
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  for (const shop of systems?.shops ?? []) await closeShop(shop)
}

export const card = (page: Page): Locator => page.locator('[data-run-card]')
export const openQuestion = (page: Page): Locator => page.locator('[data-asks] [data-question]')
export const group = (page: Page, title: string): Locator => page.locator('[data-group]').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
export const isIn = (page: Page, state: CompanyMapDraftRun['state']) => expect(card(page).locator('[data-run-state]')).toHaveAttribute('data-run-state', state, { timeout: 60_000 })

export const runOf = (page: Page): string => /\/run\/([0-9a-f-]{36})/.exec(page.url())![1]!
export const readRun = async (page: Page, org: TestOrg, runId: string): Promise<CompanyMapDraftRun> => platformClient(page.request).call('companyMap.draftRuns.get', { params: { orgId: org.id, runId } })
/** Opens the form and starts one. */
export async function begin(page: Page, org: TestOrg, { model = false }: { model?: boolean } = {}): Promise<string> {
  await page.goto(pathOf(org, '/new'))
  await expect(page.locator('[data-draft-source]')).toHaveCount(2, { timeout: 60_000 })
  if (!model) await page.locator('[data-draft-model]').selectOption({ label: words('form.noModel') })
  await page.locator('[data-begin-draft]').click()
  await expect(card(page)).toBeVisible({ timeout: 30_000 })
  return runOf(page)
}
