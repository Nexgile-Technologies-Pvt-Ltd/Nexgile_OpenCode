/**
 * QAL (#1865): Specs for a person who asked the system for less motion (`prefers-reduced-motion: reduce`), where a movement can make ill.
 * Every page as it opens is looked at in `specs-every-page.e2e.ts`; here is what happens on them:
 *
 * - A page and a panel that wait for a slow answer, a menu, a dialog, an item beside the list, the notice of an error, and on a phone the
 *   menu of the project: nothing slides, turns, grows or goes round for ever (`support/less-motion.ts`).
 * - A comment, a change and the fields of a theme that somebody goes to are there at once.
 *
 * The last part does some of it with the motion of before, and sees it: so the eyes of this test are open.
 */
import type { Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { buildBigProject } from './support/big-project.ts'
import { watchMotion } from './support/less-motion.ts'
import { pressTool } from './support/own-bar.ts'
import { openPanel } from './support/side-panel.ts'
import { clientOf, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const COMBINED = /\/download\/combined\?/
const SLOW_MS = 700

test('with less motion nothing slides, turns or goes round, whatever opens, waits or is gone to; without it the same is seen to move', async ({ browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(COMBINED)
  const { team, project, specs, themes, documents, editor } = await buildBigProject(browser, specsTeam)
  // beside the change at the end of the text one at its start, so that the bar leads from one to the other
  await clientOf(team, editor).call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: documents.requirements! }, body: { kind: 'replace', anchor: { quote: { exact: 'say so beside the item' } }, text: 'say so beside the item, with both prices' } })
  const page: Page = team.owner.page
  const base = specsPaths.project(team.orgSlug, project.key)
  const moved = await watchMotion(page)
  const all: string[] = []
  const look = async (what: string) => { all.push(...(await moved()).map((one) => `${what}: ${one}`)) }

  const menuOnAPhone = async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openShown(page, team, `${base}/items`, page.locator('[data-project-menu-open]'))
    await page.locator('[data-project-menu-open]').click()
    await expect(page.locator('[data-project-menu-drawer]')).toBeVisible()
    await look('the menu of a project on a phone')
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 1280, height: 720 })
  }
  const goToAComment = async () => {
    await openShown(page, team, `${base}/s/${specs[0]!.slug}/requirements`, page.locator('[data-change-card]').first())
    await openPanel(page, 'comments')
    await page.locator('[data-comment-thread-item] button').first().click()
    await expect(page.locator('[data-comment-thread-view]').first()).toBeVisible()
    await look('a comment that somebody goes to')
  }

  await openShown(page, team, `${base}/items`, page.locator('.work-title').first())
  await page.locator('[data-page-bar-menu]').click()
  await expect(page.locator('[data-page-bar-entries]')).toBeVisible()
  await look('the menu of a page')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-page-bar-entries]')).toHaveCount(0)
  await pressTool(page, '[data-new-item-open]')
  await expect(page.locator('[data-new-item-title]')).toBeVisible()
  await look('a dialog')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-new-item-title]')).toHaveCount(0)
  await openShown(page, team, `${base}/items?sheet=item:${project.key}-18`, page.locator('[data-item-sheet-text="ready"]'))
  await look('an item beside the list')

  await page.route('**/api/v1/**', async (route) => {
    if (route.request().method() === 'GET' && !route.request().url().includes('stream')) await new Promise((resolve) => setTimeout(resolve, SLOW_MS))
    await route.fallback()
  })
  await openShown(page, team, `${base}/tests`, page.locator('#main h1').first())
  await look('a page that waits')
  await page.unroute('**/api/v1/**')

  await openShown(page, team, `${base}/requirements`, page.locator('#main h1').first())
  await page.route(COMBINED, (route) => route.fulfill({ status: 429, headers: { 'content-type': 'application/json', 'retry-after': '120' }, body: JSON.stringify({ error: { code: 'rate_limited', message: 'x', requestId: 'req_e2e' } }) }))
  await pressTool(page, '[data-combined-download="complete"]')
  await expect(page.locator('[data-sonner-toast][data-type="error"]').filter({ hasText: en('specs.project.errors.rateLimited', { seconds: 120 }) })).toBeVisible()
  await look('the notice of an error')
  await page.unroute(COMBINED)

  await goToAComment()
  const change = page.locator('[data-change-card]').first()
  const first = await change.getAttribute('data-change-card')
  await page.locator('[data-dock-next]').click({ timeout: 10_000 })
  await expect(change).not.toHaveAttribute('data-change-card', first!)
  await look('a change that somebody goes to')
  await openShown(page, team, `${base}/feedback/themes/${themes[0]}`, page.locator('[data-desk-theme-menu]').first())
  await page.locator('[data-desk-theme-menu]').first().click()
  await page.locator('[data-desk-action="fields"]').click()
  await expect(page.locator('[data-desk-more="open"]')).toBeVisible()
  await look('the fields of a theme')

  await menuOnAPhone()
  expect(all).toEqual([])

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await menuOnAPhone()
  await goToAComment()
  for (const seen of [/^the menu of a project on a phone: moves for/, /^the menu of a project on a phone: goes round for ever/, /^a comment that somebody goes to: scrolls in a slide/]) {
    expect(all.some((one) => seen.test(one)), `${seen} in:\n${all.join('\n')}`).toBe(true)
  }
})
