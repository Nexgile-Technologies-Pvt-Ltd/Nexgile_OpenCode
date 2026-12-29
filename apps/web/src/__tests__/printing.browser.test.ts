/**
 * A page on paper (`printing.ts`): a list draws what it leaves out on the screen, and a long name that ends in "…" stands there whole,
 * in rows too that are drawn for the paper only. The screen has its short names again after it.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { pdfFile } from '../../../platform-api/src/doc-files/__tests__/pdf-files'
import { browserPage } from '../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/printing-entry.tsx'))

describe.skipIf(fixture.isMissing)('a page on paper', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  test('all rows with their whole names, and the short names on the screen again', () => fixture.open(async (page) => {
    const rows = page.locator('li')
    await rows.first().waitFor()
    const before = await rows.allTextContents()
    expect(before).toHaveLength(2)
    for (const one of before) expect(one).toMatch(/^Name \d .{70,}…$/)

    const paper = (await pdfFile(new Uint8Array(await page.pdf({ format: 'A4' })))).pages.map((one) => one.text).join(' ').replace(/\s+/g, ' ')
    for (const n of [1, 2, 3, 4]) expect(paper).toContain(`writes long names and its end ${n}`)
    // no name: what a `title` says else, and a text beside others, stay as they are
    expect(paper).toContain('A short name Open… 5 Name 5 of a…')
    await page.locator('li:nth-child(3)').waitFor({ state: 'detached' })
    expect(await rows.allTextContents()).toEqual(before)

    // and a second time, with a name that changes while the paper is made
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
    expect((await rows.allTextContents()).at(-1)).toEndWith('and its end 4')
    await page.getByRole('button').click()
    await page.locator('li[title$="that is new"]').waitFor()
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    await page.locator('li:nth-child(3)').waitFor({ state: 'detached' })
    expect(await rows.allTextContents()).toEqual(before)
  }), 60_000)
})
