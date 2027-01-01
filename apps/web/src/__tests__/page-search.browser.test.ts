/**
 * Ctrl+F of the browser finds each row of a long list, also those that are out of view (`useWhole` in `printing.ts`): the lists, trees and
 * tables of Specs draw only what is in view, and "0 of 0" was the answer for a requirement two screens further down.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../shell/__tests__/fixtures/browser-page'
import type { KeysWhileDrawnPage } from '../specs/components/__tests__/fixtures/keys-while-drawn-entry'
import type { TreeRowsPage } from '../specs/contents/__tests__/fixtures/tree-rows-entry'

const SPECS = join(import.meta.dir, '../specs')
const finds = (page: Page, words: string) => page.evaluate((text) => {
  getSelection()!.removeAllRanges()
  return (window as unknown as { find(words: string): boolean }).find(text)
}, words)

/** What is out of view is found after the keys of the search and not before, and all of it. */
async function findsAll(page: Page, words: (n: number) => string, count: number): Promise<void> {
  await page.getByText(words(1), { exact: true }).first().waitFor()
  await page.waitForTimeout(300)
  expect(await finds(page, words(count)), 'before').toBe(false)
  await page.keyboard.press('Control+f')
  for (const n of [1, Math.round(count / 2), count]) expect(await finds(page, words(n)), words(n)).toBe(true)
  const text = (await page.locator('body').innerText()).replace(/\s+/g, ' ')
  expect(Array.from({ length: count }, (_, n) => words(n + 1)).filter((one) => !text.includes(one))).toEqual([])
}

const tables = await browserPage(join(SPECS, '__tests__/fixtures/print-rows-entry.tsx'))
const features = await browserPage(join(SPECS, 'components/__tests__/fixtures/keys-while-drawn-entry.tsx'))
const files = await browserPage(join(SPECS, 'contents/__tests__/fixtures/tree-rows-entry.tsx'))
const rows = await browserPage(join(SPECS, '__tests__/fixtures/row-list-entry.tsx'))

const ALL = [tables, features, files, rows]

describe.skipIf(tables.isMissing)("the browser's own search", () => {
  beforeAll(async () => void (await Promise.all(ALL.map((one) => one.start()))), 180_000)
  afterAll(async () => void (await Promise.all(ALL.map((one) => one.stop()))), 30_000)

  const boxed = '[data-table-region], [data-places-matrix] { width: 700px; height: 400px; overflow: auto; position: relative } [role="row"] { display: flex }'
  test('the table of work items', () => tables.open(async (page) => {
    await page.addStyleTag({ content: boxed })
    await findsAll(page, (n) => `Item number ${n} here`, 150)
  }), 60_000)
  test('the matrix of features and places', () => tables.open(async (page) => {
    await page.evaluate(() => { location.hash = '#places' })
    await page.reload()
    await page.addStyleTag({ content: boxed })
    await findsAll(page, (n) => `Feature number ${n} here`, 40)
    expect(await finds(page, 'Shop number 12 there')).toBe(true)
  }), 60_000)
  test('the tree of features', () => features.open(async (page) => {
    await page.waitForFunction(() => 'show' in window)
    await page.evaluate(() => (window as unknown as KeysWhileDrawnPage).show('features', 400))
    await findsAll(page, (n) => `Row ${n}`, 400)
  }), 60_000)
  test('the tree of files and of skills', () => files.open(async (page) => {
    await page.waitForFunction(() => 'draw' in window)
    await page.evaluate(() => (window as unknown as TreeRowsPage).draw(Array.from({ length: 400 }, (_, n) => `Row ${n + 1}`)))
    await findsAll(page, (n) => `Row ${n}`, 400)
  }), 60_000)
  test('rows of one line', () => rows.open(async (page) => {
    await page.evaluate(() => { location.hash = '#600' })
    await page.reload()
    await findsAll(page, (n) => `Row ${n}`, 600)
  }), 60_000)
})
