/**
 * WLK-5 in the browser: **What is new in Specs** (docs/specs/whats-new.md), the page that says in plain words, with pictures, what the switch
 * `specs.full_depth` brought and what happens to the projects that there are.
 *
 * - Help has it beside every page of Specs, for whoever reads it, and nowhere else; it opens in a tab of its own, so the work stays where it is.
 * - Each picture arrives and has words for who cannot see it; the page does not jump and nothing scrolls sideways, also on a phone and in the dark.
 * - With the switch off for the organisation Help does not name it, and what the page describes is gone.
 */
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { NEEDS_LOCAL_STACK, localStack } from '../support/notifications.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const VIEWER = 'viewer@acme.test'

test.skip(!localStack(), NEEDS_LOCAL_STACK)

test('Help beside a page of Specs opens what is new, with its pictures; at every width nothing is wider than the window; off it is not named', async ({ page, browser, consoleGuard, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  await createProject(team, { name: 'The shop', key: 'SHOP', visibility: 'organisation' })
  const help = page.locator('[data-help-menu]')
  const entry = page.locator('[data-help-entry="whatsNew"]')
  const home = specsPaths.project(team.orgSlug, 'SHOP')

  await openShown(page, team, home, help)
  await help.click()
  await expect(entry).toHaveText(en('specs.whatsNew.help'))
  const [guide] = await Promise.all([page.context().waitForEvent('page'), entry.click()])
  await expect(guide.getByRole('heading', { level: 1 })).toHaveText('What is new in Specs')
  await expect(page).toHaveURL(new RegExp(`${home}$`))

  const pictures = guide.locator('article img, main img')
  const count = await pictures.count()
  expect(count).toBeGreaterThanOrEqual(8)
  for (const [width, height, colorScheme] of [[1440, 900, 'light'], [768, 1024, 'dark'], [390, 844, 'light'], [320, 640, 'light']] as const) {
    await guide.setViewportSize({ width, height })
    await guide.emulateMedia({ colorScheme })
    // the room of a picture is there before the picture is
    const tall = await guide.evaluate(() => document.querySelector('main')!.scrollHeight)
    for (let i = 0; i < count; i++) {
      await pictures.nth(i).scrollIntoViewIfNeeded()
      await expect.poll(() => pictures.nth(i).evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
      expect((await pictures.nth(i).getAttribute('alt'))!.length).toBeGreaterThan(30)
    }
    expect(await guide.evaluate(() => document.querySelector('main')!.scrollHeight)).toBe(tall)
    expect(await sideways(guide)).toEqual([])
  }
  await expectNoSeriousViolations(guide)
  await guide.close()

  // who only reads has it too, on a page of the project as on its home
  const victor = team.people[VIEWER]!.page
  await openShown(victor, team, `${home}/features`, victor.locator('[data-help-menu]'))
  await victor.locator('[data-help-menu]').click()
  await expect(victor.locator('[data-help-entry="whatsNew"]')).toBeVisible()

  // a page that is open while the switch goes off may still ask for a number that is only there with it
  consoleGuard.allow(/\/features\/numbers/)
  team.people[VIEWER]!.consoleGuard.allow(/\/features\/numbers/)
  try {
    await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
    await openShown(page, team, home, help)
    await help.click()
    await expect(page.locator('[data-help-link]').first()).toBeVisible()
    await expect(entry).toHaveCount(0)
  } finally {
    await setFlag('specs.full_depth', '--remove-deny-org', team.orgSlug)
  }
  await openShown(page, team, home, help)
  await help.click()
  await expect(entry).toBeVisible()
})
