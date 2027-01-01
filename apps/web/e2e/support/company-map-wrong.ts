/** "This is wrong" in a browser test (DRF-5, docs/cloud/company-map-wrong-answers.md): one company in two systems, and a map in which one number is wrong on purpose. */
import { randomUUID } from 'node:crypto'
import type { Browser, Locator, Page } from '@playwright/test'
import { ask as askIt, asked, call, ended, openAsk, pathOf, setCompanyMap } from './company-map-ask.ts'
import { approveAll, asPerson, sendDrafts } from './company-map.ts'
import { change, setDatabases } from './databases.ts'
import { expect, signInAs, type TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'
import { en } from './session-checks.ts'
import { CUSTOMERS, twoSources, type TwoSources } from './two-sources.ts'

export const words = (key: string, values?: Record<string, string | number>): string => en(`companyMap.wrong.${key}`, values)
export const EDITOR = 'editor@acme.test'
export const BILLED = 'How many customers did we bill?'
export const INVOICES = 'How many invoices did we send?'
/** Each customer has three invoices. */
export const ALL_INVOICES = CUSTOMERS * 3
const source = { kind: 'database', ref: 'erp', place: 'sales.invoices' }
/** It counts the invoices and says that these are the customers: that is the mistake. */
export const WRONG = { kind: 'number', content: { source, id: 'billed-customers', title: 'Billed customers', description: 'How many customers got an invoice.', object: 'invoice', formula: 'count()', day: 'sent_on' } } as const
const RIGHT = { kind: 'number', content: { source, id: 'invoices', title: 'Invoices', description: 'How many invoices were sent.', object: 'invoice', formula: 'count()', day: 'sent_on' } } as const
export const counts = (query: string) => call('count_with_map', { query, row: 'last', no_check: 'There is only one table of them.' })
/** What the model says to both questions. */
export const ANSWERS = [[BILLED, counts('SELECT billed_customers FROM invoice')], [INVOICES, counts('SELECT invoices FROM invoice')]] as const
/** The agent looks why an answer is wrong, and asks its model. */
export const isLook = (question: string): boolean => question.startsWith('The question was: ')

/** Both sources are open for everybody, an editor has written the two numbers, and the owner has approved them. */
export async function plantMistake(page: Page, org: TestOrg, { addMember, browser }: { addMember(org: TestOrg, email: string, role: 'editor'): Promise<unknown>; browser: Browser }): Promise<TwoSources> {
  const sources = await twoSources(page, org)
  await addMember(org, EDITOR, 'editor')
  for (const id of [sources.support, sources.erp]) await change(page.request, org, id, { audience: { of: 'everyone', people: [] } })
  await asPerson(browser, org, EDITOR, async (editor) => { expect(await sendDrafts(editor, org, [WRONG, RIGHT])).toMatchObject({ added: 2 }) })
  await approveAll(page, org, ['number/billed-customers', 'number/invoices'])
  return sources
}
export async function takeAway(page: Page, org: TestOrg, sources: TwoSources): Promise<void> {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  await sources.close()
}

export const openQuality = async (page: Page, org: Pick<TestOrg, 'slug'>, search = ''): Promise<void> => {
  await page.goto(`/o/${org.slug}/map/quality${search}`)
  await expect(page.locator('[data-quality-page]')).toBeVisible({ timeout: 60_000 })
}
/** A question that was asked before, opened again. */
export async function openBefore(page: Page, org: TestOrg, id: string): Promise<Locator> {
  await page.goto(pathOf(org, id))
  const one = asked(page).first()
  await ended(one, 'card')
  return one
}
export const button = (one: Locator): Locator => one.locator('[data-this-is-wrong]')
export const became = (one: Locator): Locator => one.locator('[data-answer-card] [data-wrong-state]')
export const dialog = (page: Page): Locator => page.locator('[data-settings-dialog="map-wrong"]')
export const wrongs = (page: Page): Locator => page.locator('[data-somebody-said] [data-wrong]')
const sourceKey = async (page: Page, org: TestOrg, name: string): Promise<string> => (await platformClient(page.request).call('companySources.list', { params: { orgId: org.id }, query: {} })).items.find((one) => one.name === name)!.key
export const known = async (page: Page, org: TestOrg, question: string, is: number): Promise<void> => {
  await platformClient(page.request).call('companyMap.quality.add', { params: { orgId: org.id }, body: { id: randomUUID(), question, known: { kind: 'number', is: String(is), also: [] }, sources: [await sourceKey(page, org, 'ERP')] } })
}
/** Somebody asks, and says what is right. */
export async function say(page: Page, org: TestOrg, { question = BILLED, said = '', right = '' }: { question?: string; said?: string; right?: string }): Promise<Locator> {
  await openAsk(page, org)
  const one = await askIt(page, question)
  await ended(one, 'card')
  await button(one).click()
  if (said) await dialog(page).locator('[data-wrong-words]').fill(said)
  if (right) await dialog(page).locator('[data-wrong-number]').fill(right)
  await dialog(page).locator('[data-send-wrong]').click()
  await expect(dialog(page)).toHaveCount(0)
  return one
}
