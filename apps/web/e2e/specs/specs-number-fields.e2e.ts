/**
 * Numbers as people type them (#2524): "2,50" was 250 in every amount of an automation, because the browser's own field for a number swallows the comma, and "1e" in an
 * optional limit was saved as "no limit". What is typed stays as it is now; the form reads it itself, and says what it cannot read.
 */
import type { Locator, Page } from '@playwright/test'
import { clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const KEY = 'SHOP'
const part = (page: Page, name: string) => page.locator(`[data-automation-field="${name}"]`)

/** With the keys, as a person does: `fill` puts the whole text there at once, which no field for a number refuses. */
async function typeInto(page: Page, field: Locator, text: string): Promise<void> {
  await field.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Delete')
  await page.keyboard.type(text)
}

test('an amount with a comma is that amount, what is no number or could be two is asked again, and the limit that stands in the way is named', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  await createProject(team, { name: 'Shop', key: KEY, visibility: 'organisation' })
  const { page, consoleGuard } = team.owner
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/automations`, page.locator('[data-automation-new]'))
  await page.locator('[data-automation-new]').click()
  await part(page, 'name').fill('Build what we label')
  await part(page, 'triggerType').selectOption('work_item_labeled')
  await part(page, 'actionType').selectOption('cloud_task')
  await part(page, 'useTriggerWorkItem').check()
  await part(page, 'prompt').fill('Build the work item.')
  await part(page, 'labels').fill('build it')

  // neither "1e" nor "1,500" goes out, and each stays where it was typed
  const [run, day, month] = [part(page, 'maxCostUsdPerRun'), part(page, 'maxCostUsdPerDay'), part(page, 'maxCostUsdPerMonth')]
  await typeInto(page, run, '2,50')
  await typeInto(page, day, '1,500')
  await typeInto(page, month, '1e')
  await page.locator('[data-automation-save]').click()
  // to the first one on the page, and what is wrong with it stands above the bar with Save, also on a phone
  await expect(month).toBeFocused()
  await expect(day).toHaveAccessibleDescription(/“1,500” can be read in two ways\. Write 1500 or 1,5\./)
  await expect(month).toHaveAttribute('aria-invalid', 'true')
  expect(await Promise.all([run, day, month].map((field) => field.inputValue()))).toEqual(['2,50', '1,500', '1e'])

  // more than the organisation lets one run cost: that limit is said, not the one of the form
  await typeInto(page, day, '1500')
  await typeInto(page, month, '900,5')
  await typeInto(page, run, '800')
  consoleGuard.allow('status of 400')
  await page.locator('[data-automation-save]').click()
  await expect(run).toBeFocused()
  await expect(run).toHaveAccessibleDescription(/A run in the cloud may cost at most [\d.,]+ here\. That limit is set under Settings, AI\./)

  await typeInto(page, run, '2,50')
  await page.locator('[data-automation-save]').click()
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}$/)
  const automationId = page.url().split('/').at(-1)!
  const { automation } = await client.call('specs.automations.get', { params: { orgId: team.orgId, automationId } })
  expect(automation.restrictions).toMatchObject({ maxCostUsdPerRun: 2.5, maxCostUsdPerDay: 1500, maxCostUsdPerMonth: 900.5 })
})

test('the numbers of a project’s settings: a part of a day is refused and stays there, and a phone shows its digits', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await createProject(team, { name: 'Shop', key: KEY, visibility: 'organisation' })
  const { page } = team.owner
  const places: Array<{ tab: 'urgent-fixes' | 'pull-requests' | 'drift-checks'; field: string; save: string }> = [
    { tab: 'urgent-fixes', field: '[data-urgent-setting="workingDays"]', save: '[data-urgent-settings-save]' },
    { tab: 'pull-requests', field: '[data-run-video-days]', save: '[data-run-videos-save]' },
    { tab: 'drift-checks', field: '[data-drift-days="second"]', save: '[data-drift-days-save]' },
  ]
  for (const { tab, field: at, save } of places) {
    const field = page.locator(at)
    await openShown(page, team, specsPaths.settings(team.orgSlug, KEY, tab), field)
    expect(await field.evaluate((input: HTMLInputElement) => [input.type, input.inputMode])).toEqual(['text', 'numeric'])
    for (const typed of ['2,5', '1e', '9 days']) {
      await typeInto(page, field, typed)
      await expect(field, `${tab}: ${typed}`).toHaveValue(typed)
      await expect(field, `${tab}: ${typed}`).toHaveAttribute('aria-invalid', 'true')
      await expect(page.locator(save), `${tab}: ${typed}`).toBeDisabled()
    }
    await typeInto(page, field, '9')
    await expect(field).not.toHaveAttribute('aria-invalid', 'true')
    await page.locator(save).click()
    await page.reload()
    await expect(field, tab).toHaveValue('9')
  }
})
