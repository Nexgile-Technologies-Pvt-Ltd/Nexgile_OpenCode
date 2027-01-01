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
export interface TwoSystems { shops: Shop[]; crm: string; erp: string }
/** The switches are on, and both systems can be asked. */
export async function twoSystems(page: Page, org: TestOrg): Promise<TwoSystems> {
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true)])
  const shops = await Promise.all(['crm', 'erp'].map((name) => openShop(`draft_${name}_${randomUUID().slice(0, 8)}`)))
  await Promise.all([inShop(shops[0]!, fill(CRM, shops[0]!)), inShop(shops[1]!, fill(ERP, shops[1]!))])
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
