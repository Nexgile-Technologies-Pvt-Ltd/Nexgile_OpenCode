/**
 * Changing the company map in its graph (GRF-2, docs/cloud/company-map-graph.md) on the local stack: a small map of the made-up company, which has its customers in two sources, and what
 * somebody does in the picture.
 */
import { type Browser, expect, type Locator, type Page } from '@playwright/test'
import { noMapTours } from './company-map-ask.ts'
import { approveAll, readEntry, sendDrafts } from './company-map.ts'
import { bodyOf, change, connect, inShop, type Shop } from './databases.ts'
import { signInAs, type TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'
import { en } from './session-checks.ts'
import { steady } from './waits.ts'

const source = (connection: string, place: string) => ({ kind: 'database', ref: connection, place })
const object = (connection: string, id: string, title: string, table: string, fields: Record<string, object>, key = ['id']) => ({
  kind: 'object' as const, content: { id, title, table, key, questions: { connection, rows: [], time_zone: 'Europe/Berlin' }, fields, source: source(connection, table) },
})
const text = (title: string) => ({ type: 'string', title, agents_may: ['show', 'group'] })
/** A column with the number of something: links go over it, so tables may be brought together by it. */
const numberOf = (title: string) => ({ type: 'string', title, agents_may: ['show', 'group', 'join'] })
/** Buyers and orders of the shop, the same people once more as clients of the help desk, and what people ask there. */
export const SMALL_MAP = [
  object('company', 'buyer', 'Buyer', 'shop.customers', { id: numberOf('Number'), name: { type: 'string', title: 'Name', personal: true }, country: text('Country'), kind: text('Kind') }),
  object('company', 'shop-order', 'Shop order', 'shop.orders', { id: numberOf('Number'), customer_id: numberOf('Buyer number'), state: text('State'), total: { type: 'string', format: 'decimal', title: 'Total', agents_may: ['show', 'add_up'] } }),
  object('company', 'parcel', 'Parcel', 'stock.deliveries', { id: numberOf('Number'), order_id: numberOf('Order number'), carrier: text('Carrier') }),
  object('support', 'client', 'Client', 'help.clients', { client_no: numberOf('Client number'), name: { type: 'string', title: 'Name', personal: true }, country: text('Country') }, ['client_no']),
  object('support', 'ticket', 'Ticket', 'help.tickets', { id: numberOf('Number'), customer_id: numberOf('Client'), topic: text('Topic') }),
  { kind: 'link' as const, content: { id: 'bought', title: 'was bought by', from: { object: 'shop-order', fields: ['customer_id'] }, to: { object: 'buyer', fields: ['id'] }, many: 'from', source: source('company', 'shop.orders') } },
  { kind: 'number' as const, content: { id: 'turnover', title: 'Turnover', description: 'The totals of all orders.', object: 'shop-order', formula: 'sum(total)', unit: 'EUR', source: source('company', 'shop.orders') } },
  { kind: 'number' as const, content: { id: 'buyers', title: 'Number of buyers', description: 'Everybody who has bought something.', object: 'buyer', formula: 'count()', unit: 'people', source: source('company', 'shop.customers') } },
  { kind: 'word' as const, content: { id: 'takings', title: 'Takings', description: 'What comes in.', stands_for: { number: 'turnover' }, source: { kind: 'person', ref: 'Olivia' } } },
  // what somebody knows, and no system: it is the one entry for who may ask none of them
  { kind: 'word' as const, content: { id: 'working-day', title: 'Working day', description: 'Monday to Friday, without the holidays.', source: { kind: 'person', ref: 'Olivia' } } },
]
/** The help desk writes the number of a customer as `C-00042`, and knows the first thousand of them. It is a source of its own. */
export async function connectHelpDesk(page: Page, org: TestOrg, shop: Shop): Promise<string> {
  await inShop(shop, "create table help.clients as select 'C-' || lpad(id::text, 5, '0') as client_no, name, country from shop.customers where id <= 1000")
  await inShop(shop, 'alter table help.clients add primary key (client_no)')
  await inShop(shop, `grant select on help.clients to ${shop.user}`)
  const { id } = await connect(page.request, org, bodyOf(shop, { name: 'support', about: 'Who asked us for help, and what about.' }))
  await change(page.request, org, id, { seen: { schemas: ['help'], tables: [] } })
  return id
}
/** All of it counts: its one person is alone in the organisation, and approves what they wrote. */
export async function smallMap(page: Page, org: TestOrg, more: Parameters<typeof sendDrafts>[2] = []): Promise<void> {
  await sendDrafts(page, org, [...SMALL_MAP, ...more])
  const client = platformClient(page.request)
  const { entries } = await client.call('companyMap.list', { params: { orgId: org.id }, query: { state: 'open', limit: 100 } } as never) as { entries: Array<{ kind: 'word'; id: string; revision: number; digest: string }> }
  const first = entries.filter(({ kind }) => (kind as string) === 'object')
  for (const some of [first, entries.filter((one) => !first.includes(one))]) await approveAll(page, org, some.map(({ kind, id }) => `${kind}/${id}`))
}
/** The number of the version that counts, as its owner sees it. */
export const versionOf = async (page: Page, org: TestOrg): Promise<number> => (await platformClient(page.request).call('companyMap.list', { params: { orgId: org.id }, query: {} } as never) as { version: { number: number | null } | null }).version?.number ?? 0
export { readEntry }

// ── the picture ──

const say = (key: string, values?: Record<string, string | number>): string => en(`companyMap.graph.edit.${key}`, values)
export const word = say
export const graphPath = (org: Pick<TestOrg, 'slug'>, query = ''): string => `/o/${org.slug}/map/graph${query && `?${query}`}`
export const box = (page: Page, key: string): Locator => page.locator(`[data-stop="${key}"]`)
export const changes = (page: Page): Locator => page.locator('[data-map-changes]')
export const save = (page: Page): Locator => page.locator('[data-desk-save]')
export const dialog = (page: Page, name: 'link' | 'join' | 'split' | 'out' | 'new' | 'change' | 'compare'): Locator => page.locator(`[data-settings-dialog="map-${name}"]`)
/** Nothing flies any more. */
export const rests = async (page: Page): Promise<void> => {
  await steady(() => page.locator('[data-stop]').first().evaluate((one) => one.parentElement?.style.transform), 150, { what: 'the picture' })
}
export async function openGraph(page: Page, org: Pick<TestOrg, 'slug'>, query = ''): Promise<void> {
  await page.goto(graphPath(org, query))
  await expect(page.locator('[data-stop]').first()).toBeVisible({ timeout: 30_000 })
  await rests(page)
}
export async function middle(page: Page, key: string): Promise<{ x: number; y: number; width: number; height: number }> {
  const { x, y, width, height } = (await box(page, key).boundingBox())!
  return { x: x + width / 2, y: y + height / 2, width, height }
}
/** The menu of a box, with the right button of the mouse. */
export async function menuOf(page: Page, key: string, act?: string): Promise<void> {
  const { x, y } = await middle(page, key)
  await page.mouse.click(x, y, { button: 'right' })
  await expect(page.locator(`[data-map-menu="${key}"]`)).toBeVisible()
  if (act) await page.locator(`[data-map-menu] [data-entry-act="${act}"]`).click()
}
/** From the small circle at the side of one box to another box. */
export async function draw(page: Page, from: string, to: string): Promise<void> {
  const [start, end] = [await middle(page, from), await middle(page, to)]
  await page.mouse.move(start.x, start.y)
  await page.mouse.move(start.x + start.width / 2, start.y, { steps: 3 })
  await page.mouse.down()
  await page.mouse.move((start.x + end.x) / 2, (start.y + end.y) / 2, { steps: 4 })
  await page.mouse.move(end.x, end.y, { steps: 4 })
  await page.mouse.up()
}
/** Another name, in place. */
export async function rename(page: Page, key: string, name: string): Promise<void> {
  await menuOf(page, key, 'name')
  await page.locator('[data-name-title]').fill(name)
  await page.locator('[data-name-save]').click()
  await expect(page.locator('[data-name-form]')).toHaveCount(0)
}
/** Another person on the graph, in a browser of their own. */
export async function asOther(browser: Browser, org: TestOrg, email: string, use: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  try {
    const page = await context.newPage()
    await signInAs(page, email, '/account')
    await noMapTours(page, org)
    await page.goto(graphPath(org))
    await expect(page.locator('[data-stop]').first()).toBeVisible({ timeout: 30_000 })
    await rests(page)
    await use(page)
  } finally {
    await context.close()
  }
}
