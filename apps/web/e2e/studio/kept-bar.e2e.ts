/**
 * A bar that stays in the window while the page is scrolled (src/studio/kept-bar.ts), on the local stack: what the keyboard comes to never lies behind it, wherever
 * the page stands just now. At the bottom with the table of a project that somebody has changed, at the top with its topics. And nothing moves while somebody
 * writes in the bar.
 */
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNeverBehindTheBar, leaveStudio, openStudio, setGaps } from './support/studio.ts'
import { checked, tablesPath } from './support/tables.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'saf', true)
  await page.setViewportSize({ width: 900, height: 520 })
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setGaps(page.request, org, 'saf', false)
  await leaveStudio(page, org)
})

test('at the bottom: a table that somebody has changed', async ({ page, org }) => {
  // so low that the field below the table can lie behind the bar, whichever parts are on
  await page.setViewportSize({ width: 900, height: 440 })
  const project = await makeProject(page.request, org, 'Deliveries', example('delays'))
  await page.goto(tablesPath(org, project, { rule: 'delay-points' }))
  await checked(page)
  await page.locator('[data-table-tool="add-row"]').click()
  const bar = page.locator('[data-kept-bar]')
  await expect(bar).toBeVisible()
  await expectNeverBehindTheBar(page, page.locator('[data-value-field="orders"]'))

  const scrolled = () => page.locator('[data-has-kept-bar]').evaluate((box) => box.scrollTop)
  await page.locator('[data-has-kept-bar]').evaluate((box) => box.scrollTo({ top: 90, behavior: 'instant' }))
  const message = bar.getByRole('textbox')
  await message.evaluate((field: HTMLElement) => field.focus())
  await message.pressSequentially('One more row')
  expect(await scrolled()).toBe(90)
})

test('at the top: topics that nobody has saved', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Deliveries', example('delays'))
  await page.goto(`${projectPath(org, project)}/map?view=content`)
  await page.locator('[data-rules-card="sense"]').getByRole('switch').click()
  await expect(page.locator('[data-content-unsaved]')).toBeVisible()
  await expectNeverBehindTheBar(page, page.locator('[data-rules-card="sense"] select').first())
})
