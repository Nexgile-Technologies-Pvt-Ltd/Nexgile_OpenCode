/**
 * QAL (#1865): Specs with a contrast theme of the system (Windows; `forced-colors: active`), where the browser leaves out backgrounds and
 * shadows. Every page as it opens is looked at in `specs-every-page.e2e.ts`; here is what opens on them, in a dark and in a light theme:
 *
 * - A menu, a dialog with a button that is still locked, an item beside the list, a list that is still read, the search, and the notice of an error.
 * - A change in a document with its card, the bar that walks through the changes, and the bar at chosen words.
 *
 * In each, marks are still there, what is chosen looks chosen, and words and signs can be read (`support/high-contrast.ts`). Firefox has the
 * mode too, but Playwright switches it on in Chromium only; Safari has none.
 */
import type { Page } from '@playwright/test'
import { lostInHighContrast } from '@nexgile/ui/high-contrast'
import { en } from '../support/session-checks.ts'
import { buildBigProject } from './support/big-project.ts'
import { pressTool } from './support/own-bar.ts'
import { editorContent } from './support/spec-editor.ts'
import { expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const ITEMS = /\/work-items\?/
const COMBINED = /\/download\/combined\?/

for (const colorScheme of ['dark', 'light'] as const) {
  test(`with a ${colorScheme} contrast theme what opens on a page can be read, and what is chosen or locked is seen`, async ({ browser, browserName, specsTeam, consoleGuard }) => {
    test.skip(browserName !== 'chromium', 'Playwright switches this mode on in Chromium only')
    test.setTimeout(180_000)
    consoleGuard.allow(COMBINED)
    const { team, project, specs } = await buildBigProject(browser, specsTeam)
    const page: Page = team.owner.page
    const base = specsPaths.project(team.orgSlug, project.key)
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    const lost: string[] = []
    const look = async (what: string) => {
      if (process.env.NEXGILE_PICTURES) {
        await page.emulateMedia({ forcedColors: 'active' })
        await page.screenshot({ path: `${process.env.NEXGILE_PICTURES}/${colorScheme}-${what.replace(/\W+/g, '-')}.png` })
      }
      lost.push(...(await lostInHighContrast(page, { stops: 0 })).map((one) => `${what}: ${one}`))
    }

    await openShown(page, team, `${base}/items`, page.locator('.work-title').first())
    await page.locator('[data-page-bar-menu]').click()
    await expect(page.locator('[data-page-bar-entries]')).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await look('the menu of a page')
    await page.keyboard.press('Escape')
    await pressTool(page, '[data-new-item-open]')
    await expect(page.locator('[data-new-item-title]')).toBeVisible()
    await look('a dialog')
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-new-item-title]')).toHaveCount(0)
    await openShown(page, team, `${base}/items?sheet=item:${project.key}-18`, page.locator('[data-item-sheet-text="ready"]'))
    await look('an item beside the list')

    // a list that takes long: its rows are drawn as bars
    let answer = () => {}
    const isAnswered = new Promise<void>((resolve) => (answer = resolve))
    await page.route(ITEMS, async (route) => {
      await isAnswered
      await route.fallback()
    })
    await openShown(page, team, `${base}/items`, page.locator('[data-specs-skeleton]').first())
    await look('a list that is still read')
    answer()
    await expect(page.locator('[data-specs-skeleton]')).toHaveCount(0)
    await page.unroute(ITEMS)

    await openShown(page, team, `${base}/requirements`, page.locator('#main h1').first())
    await page.route(COMBINED, (route) => route.fulfill({ status: 429, headers: { 'content-type': 'application/json', 'retry-after': '120' }, body: JSON.stringify({ error: { code: 'rate_limited', message: 'x', requestId: 'req_e2e' } }) }))
    await pressTool(page, '[data-combined-download="complete"]')
    const notice = page.locator('[data-sonner-toast][data-type="error"]')
    await expect(notice.filter({ hasText: en('specs.project.errors.rateLimited', { seconds: 120 }) })).toBeVisible()
    await look('the notice of an error')
    // Alt+T goes to the notices, and each stop in one shows the focus
    await page.emulateMedia({ forcedColors: 'active' })
    await page.keyboard.press('Alt+KeyT')
    for (const stop of [notice, notice.locator('[data-close-button]')]) {
      await page.keyboard.press('Tab')
      await expect(stop).toBeFocused()
      await expect(stop).toHaveCSS('outline-style', 'solid')
    }
    await page.emulateMedia({ forcedColors: null })
    await page.unroute(COMBINED)

    await openShown(page, team, `${base}/s/${specs[0]!.slug}/requirements`, page.locator('[data-change-card]').first())
    await look('a change in a document')
    await editorContent(page).locator('[data-comment-marker]').first().click()
    await expect(editorContent(page).locator('[data-comment-marker][aria-pressed="true"]')).toHaveCount(1)
    await look('an open comment beside a document')
    await editorContent(page).locator('p', { hasText: 'Customers find their basket' }).first().dblclick({ position: { x: 40, y: 10 } })
    await expect(page.locator('[data-selection-menu]').first()).toBeVisible()
    await look('the bar at chosen words')
    expect(lost).toEqual([])
  })
}
