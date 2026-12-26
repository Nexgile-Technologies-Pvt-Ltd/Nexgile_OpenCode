/**
 * A long list on paper (Ctrl+P, "Save as PDF"), in Chromium: on the screen only the rows in view are drawn, and the paper
 * used to have those and an empty place below them. The PDF holds each row once, and the screen has its few rows again.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'
import { pdfFile } from '../../../../platform-api/src/doc-files/__tests__/pdf-files'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/print-rows-entry.tsx'))
const upTo = (count: number) => Array.from({ length: count }, (_, n) => n + 1)
const numbers = (text: string, words: RegExp) => [...new Set([...text.matchAll(words)].map((m) => Number(m[1])))].sort((a, b) => a - b)

async function printed(page: Page): Promise<string> {
  const file = await pdfFile(new Uint8Array(await page.pdf({ format: 'A3', landscape: true })))
  return file.pages.map((p) => p.text).join(' ').replace(/\s+/g, ' ')
}
/** What of the page's own styles the list needs: its size, and the rules for paper. */
async function dress(page: Page): Promise<void> {
  await page.addStyleTag({ content: '[data-table-region], [data-places-matrix] { width: 700px; height: 400px; overflow: auto; position: relative } [role="row"] { display: flex }' })
  await page.addStyleTag({ path: join(import.meta.dir, '../../print.css') })
}

describe.skipIf(fixture.isMissing)('a long list on paper', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  test('each work item of the table is on it, also when the list was scrolled; afterwards the screen has its few rows', async () => {
    await fixture.open(async (page) => {
      await dress(page)
      await page.getByText('Item number 1 here').waitFor()
      const drawn = () => page.locator('[role="row"]').count()
      await page.waitForFunction(() => document.querySelectorAll('[role="row"]').length < 60)
      expect(numbers(await printed(page), /Item number (\d+) here/g)).toEqual(upTo(150))
      await page.waitForFunction(() => document.querySelectorAll('[role="row"]').length < 60)
      await page.locator('[data-table-region]').evaluate((grid) => { grid.scrollTop = 3_000 })
      await page.getByText('Item number 90 here').waitFor()
      expect(numbers(await printed(page), /Item number (\d+) here/g)).toEqual(upTo(150))
      expect(await drawn()).toBeLessThan(60)
    })
  }, 60_000)

  test('the matrix of the places has each feature and each place', async () => {
    await fixture.open(async (page) => {
      await page.evaluate(() => { location.hash = '#places' })
      await page.reload()
      await dress(page)
      await page.getByText('Feature number 1 here').waitFor()
      await page.waitForFunction(() => document.querySelectorAll('[role="row"]').length < 40)
      const text = await printed(page)
      expect(numbers(text, /Feature number (\d+) here/g)).toEqual(upTo(40))
      expect(numbers(text, /Shop number (\d+) there/g)).toEqual(upTo(12))
    })
  }, 60_000)
})
