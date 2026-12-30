/** In Chromium: the heading of a page takes the focus when it comes, but not from what the person opened while the page was on its way (SHL-6). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { browserPage } from './fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/page-heading-entry.tsx'))
type Shown = 'page' | 'late' | 'sheet'

/** Who has the focus once the heading is there; `from` had it before, since the page before (`left`) or since this one was asked for. */
async function after(from: string, shown: Shown, left = false): Promise<string> {
  let has = ''
  await fixture.open(async (page) => {
    await page.locator('#button').waitFor()
    await page.locator(`#${from}`).focus()
    if (left) await page.evaluate(() => window.history.pushState(null, '', '/next'))
    await page.evaluate((what) => (window as unknown as { show(what: string): void }).show(what), shown)
    await page.locator('h1').waitFor()
    await page.evaluate(() => new Promise((done) => setTimeout(() => done(null), 200)))
    has = await page.evaluate(() => document.activeElement!.id)
  })
  return has
}

describe.skipIf(fixture.isMissing)('the heading of a page', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  test.each(['page', 'late'] as const)('%s: takes the focus from a button, not from a field, a menu, the agent or the button that it was closed to', async (shown) => {
    expect(await Promise.all(['button', 'field', 'entry', 'drawer', 'agent'].map((from) => after(from, shown)))).toEqual([shown, 'field', 'entry', 'drawer', 'agent'])
  }, 60_000)

  test('it takes the focus from the entry of a menu or the link of an answer that led to it, and from the agent’s button of the page before', async () => {
    expect(await Promise.all(['entry', 'cited', 'agent'].map((from) => after(from, 'late', true)))).toEqual(['late', 'late', 'late'])
  }, 60_000)

  test('it takes the focus inside the sheet that it stands in', async () => {
    expect(await after('row', 'sheet')).toBe('late')
  }, 60_000)
})
