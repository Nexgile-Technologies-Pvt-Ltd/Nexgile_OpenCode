/**
 * #2231: a page that is there while just one of its readings fails. What is missing is said, with Retry: never "there is none", and no waiting without end.
 * Each of the 471 readings of 111 pages was refused once by hand (1 January 2027); here stand the places that told something else. The list of suggested
 * changes is in `specs-review-dock.e2e.ts`, the panel Depth in `specs-page-cases.e2e.ts`.
 */
import { en } from '../support/session-checks.ts'
import { buildBigProject } from './support/big-project.ts'
import { expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'
import { closeGuests } from './support/specs-guests.ts'

test.afterEach(closeGuests)

test('the runs of an automation and the list beside the design text: each says that it could not be read, and Retry brings it', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const shop = await buildBigProject(browser, specsTeam)
  const { team } = shop
  const { page } = team.owner
  const base = specsPaths.project(team.orgSlug, shop.project.key)
  await page.setViewportSize({ width: 1440, height: 900 })
  team.owner.consoleGuard.allow(/status of 500/)
  const places = [
    { path: `/automations/${shop.automationId}`, reading: /\/automations\/[^/]+\/runs(\?|$)/, part: '[data-automation-runs]', wrong: en('specs.automations.runs.empty'), there: '[data-automation-run]' },
    { path: '/design?view=text', reading: /\/design-map(\?|$)/, part: '[data-frame-part="tree"]', wrong: en('specs.designMap.loading'), there: '[data-map-tree]' },
  ]
  for (const { path, reading, part, wrong, there } of places) {
    await page.route(reading, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x' } } }))
    await openShown(page, team, `${base}${path}`, page.locator('#main h1, #main h2').first())
    const here = page.locator(part).first()
    await expect(here.locator('[data-specs-problem]'), path).toBeVisible({ timeout: 20_000 })
    await expect(here, path).not.toContainText(wrong)
    await page.unroute(reading)
    await here.getByRole('button', { name: en('specs.project.retry'), exact: true }).click()
    await expect(here.locator('[data-specs-problem]'), path).toHaveCount(0, { timeout: 20_000 })
    await expect(here.locator(there).first(), path).toBeVisible()
  }
})
