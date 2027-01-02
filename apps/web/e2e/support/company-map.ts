/**
 * The page of the company map (CMP-4, docs/cloud/company-map-entries.md) on the local stack: the made-up company is connected, and its people write entries with the forms of the page.
 * `askable` of `company-map-ask.ts` turns the switches on and connects the company. Nothing here needs a model or a workspace.
 */
import { type Browser, expect, type Locator, type Page } from '@playwright/test'
import type { CompanyMapEntry, CompanyMapKind } from '@nexgile/platform-client'
import { noMapTours } from './company-map-ask.ts'
import { signInAs, type TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'
import { en } from './session-checks.ts'

export const entriesPath = (org: Pick<TestOrg, 'slug'>, query = ''): string => `/o/${org.slug}/map/entries${query && `?${query}`}`
export const row = (page: Page, key: string): Locator => page.locator(`[data-map-row="${key}"]`)
export const rows = (page: Page): Promise<string[]> => page.locator('[data-map-row]').evaluateAll((all) => all.map((one) => one.getAttribute('data-map-row')!))
export const card = (page: Page): Locator => page.locator('[data-entry-card]')
export const decide = (page: Page, what: string): Locator => page.locator(`[data-decide="${what}"]`)
export const openForm = (page: Page, what: string): Locator => page.locator(`[data-open="${what}"]`)
export const done = (page: Page): Locator => page.locator('[data-map-done]')
/** The page says what was done: above the next entry, or in place of it when nothing is left to decide. */
export const hasDecided = (page: Page): Promise<void> => expect(done(page).or(page.getByText(en('studio.map.start.nothing'))).first()).toBeVisible()
export const field = (page: Page, name: string): Locator => page.locator(`[data-write="${name}"]`)

/** The list stands. */
export async function openEntries(page: Page, org: Pick<TestOrg, 'slug'>, query = ''): Promise<void> {
  await page.goto(entriesPath(org, query))
  await expect(page.locator('[data-company-entries][data-ready]')).toBeVisible({ timeout: 60_000 })
}
export async function openEntry(page: Page, org: Pick<TestOrg, 'slug'>, key: string): Promise<void> {
  await openEntries(page, org, `entry=${key}`)
  await expect(card(page)).toBeVisible()
}
export const readEntry = (page: Page, org: TestOrg, key: string): Promise<CompanyMapEntry> => {
  const [kind, entryId] = key.split('/') as [CompanyMapKind, string]
  return platformClient(page.request).call('companyMap.get', { params: { orgId: org.id, kind, entryId } })
}

/** A page of its own for another person, on the list of the map. */
export async function asPerson(browser: Browser, org: TestOrg, email: string, use: (page: Page) => Promise<unknown>, query = ''): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  try {
    const page = await context.newPage()
    await signInAs(page, email, '/account')
    await noMapTours(page, org)
    await page.goto(entriesPath(org, query))
    await use(page)
  } finally {
    await context.close()
  }
}

// ── what a program found ──

/** The orders of the made-up company, and what their totals are, as a program would send them. */
export const ORDER = {
  id: 'shop-order', title: 'Shop order', description: 'What somebody bought in our shop.', table: 'shop.orders', key: ['id'], questions: { connection: 'company', rows: [], time_zone: 'Europe/Berlin' },
  fields: {
    id: { type: 'string', title: 'Number' }, state: { type: 'string', title: 'State', enum: ['paid', 'refunded', 'open', 'cancelled'], agents_may: ['show', 'group'] },
    total: { type: 'string', format: 'decimal', title: 'Total', agents_may: ['show', 'add_up'] }, ordered_at: { type: 'string', format: 'date-time', title: 'Ordered', agents_may: ['show', 'group'] },
  },
}
export const TURNOVER = { id: 'turnover', title: 'Turnover', description: 'The totals of all orders.', object: 'shop-order', formula: 'sum(total)', unit: 'EUR', day: 'ordered_at' }
export const fromCompany = (place: string) => ({ kind: 'database', ref: 'company', place })
/** What a program found, put into the map by a person. */
export const sendDrafts = (page: Page, org: TestOrg, entries: ReadonlyArray<{ kind: CompanyMapKind; content: Record<string, unknown>; area?: string; open?: ReadonlyArray<{ kind: 'question' | 'guess' | 'warning'; code: string; field?: string; risk: 'low' | 'middle' | 'high'; text: string; reason?: string; evidence?: { sure?: number; keys?: { found: number; of: number }; examples?: ReadonlyArray<{ here: string; there: string; common: string }> } }> }>) =>
  platformClient(page.request).call('companyMap.drafts', { params: { orgId: org.id }, body: { from: 'e2e', owner: 'role:sales-head', valid: { from: '2027-01-01', until: null }, entries: entries.map(({ content, ...one }) => ({ ...one, content: { source: fromCompany(String(content.table ?? 'shop.orders')), ...content } })) as never } })
/** One after the other, by the person whose page it is: each of them is a version. */
export const approveAll = async (page: Page, org: TestOrg, keys: readonly string[]) => {
  for (const key of keys) {
    const { digest: seen, revision, kind, id: entryId } = await readEntry(page, org, key)
    await platformClient(page.request).call('companyMap.decide', { params: { orgId: org.id, kind, entryId }, body: { decision: 'approve', seen, revision } })
  }
}

// ── writing ──

/** Somebody types a few letters and takes what is proposed. */
export async function pick(page: Page, place: string, letters: string, name: string | RegExp): Promise<void> {
  const box = page.locator(`[data-entry-picker="${place}"] input`).last()
  await box.click()
  await box.pressSequentially(letters)
  await page.getByRole('option', { name }).first().click()
  await expect(page.locator("[data-entry-option]")).toHaveCount(0)
}
/** The form of a kind is open, and says what the entry is called. */
export async function begin(page: Page, org: Pick<TestOrg, 'slug'>, kind: CompanyMapKind, title: string, description = ''): Promise<void> {
  await openEntries(page, org)
  await page.locator('[data-map-new]').first().click()
  await page.locator(`[data-make="${kind}"]`).click()
  await expect(page.locator(`[data-new-entry="${kind}"]`)).toBeVisible()
  await field(page, 'title').fill(title)
  if (description) await field(page, 'description').fill(description)
}
/** What was typed is an entry now, with its page open. `name`: what it is called there, which for a link says its two ends too. */
export async function saveDraft(page: Page, name: string): Promise<string> {
  await page.locator('[data-write-save="draft"]').click()
  await expect(done(page)).toContainText(en('companyMap.write.saved', { name }), { timeout: 20_000 })
  await expect(card(page).getByRole('heading', { level: 2 })).toHaveText(name)
  return new URL(page.url()).searchParams.get('entry')!
}
/** One line of what a rule, a question to a system or an action needs or gives back: what people call it, and what can stand in it. */
export async function addData(page: Page, side: 'input' | 'output', title: string, type: string): Promise<void> {
  await page.locator(`[data-add-data="${side}"]`).click()
  const lines = page.locator(`[data-data-fields="${side}"]`)
  await lines.locator('[data-data-title]').last().fill(title)
  await lines.locator('[data-data-type]').last().selectOption(type)
}
