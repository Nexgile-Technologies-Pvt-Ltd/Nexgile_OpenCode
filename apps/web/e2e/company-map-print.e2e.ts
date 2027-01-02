/**
 * The company map on paper (Ctrl+P, "Save as PDF", `apps/web/src/print.css`): an answer that somebody takes to a meeting, an entry and the list. Everything that the page says is there, no word is cut off,
 * and nothing is that only helps on a screen. The picture of the map has a sheet of its own (`company-map-graph.e2e.ts`).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { pdfFile } from '../../platform-api/src/doc-files/__tests__/pdf-files.ts'
import { ask, call, ended, openAsk, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { WIDE } from './support/databases-page.ts'
import { setDatabases } from './support/databases.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'
import { TURNOVER_BY_REGION, TURNOVER_IN_ALL, twoSources, type TwoSources } from './support/two-sources.ts'

const A4 = { format: 'A4', printBackground: true, margin: { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' } } as const
/** `PRINT_TO=<folder>` keeps the files for somebody who looks at them. */
const KEEP = process.env.PRINT_TO
let sources: TwoSources | undefined
test.beforeEach(({ browserName }) => {
  test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not')
  test.skip(browserName !== 'chromium', 'Playwright makes a PDF in Chromium only')
})
test.afterEach(async ({ page, org }) => {
  if (!sources) return
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  await sources.close()
  sources = undefined
})

async function paperOf(page: Page, name: string): Promise<{ sheets: number; text: string }> {
  const bytes = new Uint8Array(await page.pdf(A4))
  if (KEEP) { mkdirSync(KEEP, { recursive: true }); writeFileSync(join(KEEP, `${name}.pdf`), bytes) }
  const file = await pdfFile(bytes)
  return { sheets: file.pages.length, text: file.pages.map((p) => p.text).join(' ').replace(/\s+/g, ' ') }
}

const QUESTION = 'What did customers with an open complaint buy from us?'
const day = new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(new Date())

test('an answer on paper has its question, its number, its sources with the day and its plan, and neither a button nor what somebody asked before', async ({ page, org, scriptedModel }) => {
  test.setTimeout(240_000)
  sources = await twoSources(page, org)
  await useModel(org, await scriptedModel(() => call('count_with_map', { query: TURNOVER_IN_ALL, check_query: TURNOVER_BY_REGION, row: 'last', unit: 'EUR', checked_how: 'As the sum of the regions' })))
  await page.setViewportSize(WIDE)
  await openAsk(page, org)
  await ended(await ask(page, 'What did the people who complained and are mine alone buy?'), 'card')
  await openAsk(page, org)
  const one = await ask(page, QUESTION)
  await ended(one, 'card')
  const number = (await one.locator('[data-answer-number]').innerText()).trim()
  // on the screen the earlier question stands beside the answer, and the time has no day
  await expect(page.locator('[data-ask-page] aside')).toContainText('mine alone')
  await expect(one.locator('[data-answer-from]')).toContainText('today')

  const { text } = await paperOf(page, 'ask')
  for (const said of [QUESTION, number, en('dataAnswer.from.title'), 'Support', 'ERP', day]) expect(text, `the sheet says "${said}"`).toContain(said)
  expect(text, 'what somebody asked before is theirs alone').not.toContain('mine alone')
  for (const key of ['companyMap.ask.see.title', 'companyMap.ask.placeholder', 'companyMap.ask.afterPlaceholder', 'companyMap.ask.keep', 'companyMap.ask.goOn', 'dataAnswer.asFile', 'dataAnswer.workedOut', 'dataAnswer.question', 'companyMap.facts.new']) {
    expect(text, `"${en(key)}" helps on a screen only`).not.toContain(en(key))
  }

  // who opens the plan and the question wants them on the sheet
  await one.locator('[data-worked-out-of]').click()
  await expect(one.locator('[data-worked-out] [data-step]').first()).toBeVisible()
  await one.locator('[data-answer-statement] summary').click()
  await expect(one.locator('[data-answer-statement]:not([data-print-hide]) pre').first()).toBeVisible()
  const open = (await paperOf(page, 'ask-open')).text
  for (const said of [number, 'Support: Complaint', 'ERP: Invoice', en('dataAnswer.question'), 'sum(i.amount)']) expect(open, `the sheet says "${said}"`).toContain(said)

  // the page that somebody keeps of it, with when it comes to them alone
  await one.locator('[data-keep-page]').click()
  await one.locator('[data-open-page]').click({ timeout: 30_000 })
  await expect(page.locator('[data-page-answer="now"] [data-answer-number]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-change-page], [data-each-monday]')).toHaveCount(2)
  const keptPage = (await paperOf(page, 'kept')).text
  for (const said of [QUESTION, number, en('dataAnswer.from.title'), day]) expect(keptPage, `the sheet says "${said}"`).toContain(said)
  for (const key of ['web.data.page.delete', 'web.data.answer.eachMonday', 'web.data.answer.again']) expect(keptPage, `"${en(key)}" helps on a screen only`).not.toContain(en(key))
})

test('an entry and the list on paper have everything that they say, without the buttons', async ({ page, org }) => {
  test.setTimeout(180_000)
  sources = await twoSources(page, org)
  await page.setViewportSize(WIDE)
  await page.goto(`/o/${org.slug}/map/entries?entry=object%2Finvoice`)
  await expect(page.locator('[data-entry-fact]').first()).toBeVisible()
  await expect(page.locator('[data-decide], [data-open="give"]').first()).toBeVisible()
  const { text } = await paperOf(page, 'entry')
  for (const said of ['Invoice', 'What a customer has to pay.', 'sales.invoices', 'With tax. In EUR.', 'Sales head']) expect(text, `the sheet says "${said}"`).toContain(said)
  for (const key of ['companyMap.back', 'companyMap.facts.new', 'studio.map.decide.give', 'studio.map.decide.stop']) expect(text, `"${en(key)}" helps on a screen only`).not.toContain(en(key))

  await page.goto(`/o/${org.slug}/map/entries`)
  const rows = page.locator('[data-map-list] [data-map-row]')
  await expect(rows.first()).toBeVisible()
  const list = (await paperOf(page, 'list')).text
  for (const said of ['Turnover', 'Customer', 'Account', 'Complaint', 'Debtor', 'Invoice']) expect(list, `the sheet says "${said}"`).toContain(said)
  for (const key of ['companyMap.find.words', 'companyMap.facts.new']) expect(list, `"${en(key)}" helps on a screen only`).not.toContain(en(key))
  // a list that leaves something out says so
  await page.goto(`/o/${org.slug}/map/entries?search=Invoice`)
  await expect(page.locator('[data-map-filters] input[type="search"]')).toHaveValue('Invoice')
  await expect(rows.filter({ hasText: 'Complaint' })).toHaveCount(0)
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('[data-map-filters] input[type="search"]')).toBeVisible()
  await page.emulateMedia({ media: null })
})
