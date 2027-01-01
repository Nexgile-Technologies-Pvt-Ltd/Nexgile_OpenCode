/**
 * The settings of a project that are saved with a button (#1865). Who changes something there and goes on without the button would think
 * that it is set, so each of these pages asks first: at a press on another page of the settings, on a computer and on a phone, and at Back.
 * Who stays finds what they changed; who goes finds the setting as it was; and what is saved asks nothing.
 */
import type { Locator, Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { openStill } from './support/measure.ts'
import { clientOf, createProject, expect, specsPaths, test } from './support/specs-fixtures.ts'
import { openChangeTemplates } from './support/templates-page.ts'

interface Setting {
  tab: string
  field(page: Page): Locator
  /** What is typed; without it the box is pressed. */
  text?: string
  /** The part of the page that holds the field, where the page has parts. */
  part?(page: Page): Promise<void>
  /** What has to be pressed first, so that the field is there. */
  begin?(page: Page): Promise<void>
}
const SETTINGS: readonly Setting[] = [
  { tab: 'general', field: (page) => page.locator('[data-general-settings] textarea'), text: 'A shop for pagers.' },
  { tab: 'pull-requests', field: (page) => page.locator('[data-run-video-days]'), text: '21' },
  { tab: 'drift-checks', field: (page) => page.locator('[data-drift-days]').first(), text: '9' },
  { tab: 'templates', field: (page) => page.locator('[data-writing-standard-section]').first(), part: openChangeTemplates },
  { tab: 'variants', field: (page) => page.locator('[data-variants-name]').first(), text: 'Country', begin: (page) => page.locator('[data-variants-dimension-add]').click() },
  { tab: 'statuses', field: (page) => page.locator('[data-status-category="blocked"] [data-status-name]').first(), text: 'Stuck' },
  { tab: 'design-categories', field: (page) => page.locator('[data-design-category-form="add"] [data-design-category-field="name"]'), text: 'Screens' },
  { tab: 'urgent-fixes', field: (page) => page.locator('[data-urgent-setting="workingDays"]'), text: '4' },
  { tab: 'requests', field: (page) => page.locator('[data-request-setting="allowed"]') },
  { tab: 'test-accounts', field: (page) => page.locator('[data-test-account-field="value"]'), text: 'a made-up word' },
  // the notices about new code, below on the page of the drift checks
  { tab: 'drift-checks', field: (page) => page.locator('[data-new-code-notices] input[type="checkbox"]').first() },
]

const question = (page: Page) => page.getByRole('dialog', { name: en('specs.sheet.leave.title') })
const press = (page: Page, name: 'stay' | 'go') => question(page).getByRole('button', { name: en(`specs.sheet.leave.${name}`) }).click()
const read = (field: Locator, { text }: Setting): Promise<string | boolean> => (text === undefined ? field.isChecked() : field.inputValue())
const goTo = (page: Page, tab: string) => page.locator(`[data-settings-tab="${tab}"]`).click()

test('a setting that was changed and not saved asks before its page is left, on every page with a Save button', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Pager shop', key: 'PAGE' })
  const page = team.owner.page
  const settings = `${specsPaths.project(team.orgSlug, project.key)}/settings`
  await openStill(page, `${settings}/${SETTINGS[0]!.tab}`)
  for (const [at, setting] of SETTINGS.entries()) {
    await test.step(setting.tab, async () => {
      const other = SETTINGS[(at + 1) % SETTINGS.length]!.tab
      await goTo(page, setting.tab)
      await expect(question(page)).toHaveCount(0)
      const field = setting.field(page)
      await setting.part?.(page)
      await setting.begin?.(page)
      const was = await read(field, setting)
      if (setting.text === undefined) await field.click()
      else await field.fill(setting.text)
      const now = await read(field, setting)
      expect(now).not.toBe(was)

      await goTo(page, other)
      await expect(question(page)).toContainText(en('specs.project.settings.leaving'))
      await press(page, 'stay')
      await expect(question(page)).toHaveCount(0)
      await expect(page).toHaveURL(new RegExp(`/settings/${setting.tab}(\\?tab=\\w+)?$`))
      expect(await read(field, setting)).toBe(now)

      await goTo(page, other)
      await press(page, 'go')
      await expect(page).toHaveURL(new RegExp(`/settings/${other}$`))
      await goTo(page, setting.tab)
      await setting.part?.(page)
      if (setting.begin) await expect(field).toHaveCount(0)
      else await expect.poll(() => read(field, setting)).toBe(was)
    })
  }

  // what was saved asks nothing, and neither does what was put back by hand
  await goTo(page, 'urgent-fixes')
  const days = page.locator('[data-urgent-setting="workingDays"]')
  const was = await days.inputValue()
  await days.fill('4')
  await page.locator('[data-urgent-settings-save]').click()
  await expect(page.getByText(en('specs.urgentFixes.settings.saved'))).toBeVisible()
  await days.fill('6')
  await days.fill('4')
  await goTo(page, 'requests')
  await expect(page).toHaveURL(/\/settings\/requests$/)
  await expect(question(page)).toHaveCount(0)
  expect(was).not.toBe('4')
  expect((await clientOf(team).call('specs.urgentFixes.list', { params: { orgId: team.orgId, projectId: project.id }, query: { limit: 1 } })).settings.workingDays).toBe(4)
})

test('on a phone the list of the settings asks too and stays on the page that is open; Back asks as well', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Pager shop', key: 'PAGE' })
  const page = team.owner.page
  await page.setViewportSize({ width: 390, height: 844 })
  const settings = `${specsPaths.project(team.orgSlug, project.key)}/settings`
  await openStill(page, `${settings}/requests`)
  const list = page.locator('[data-settings-section]')
  await list.selectOption('general')
  const description = page.locator('[data-general-settings] textarea')
  await description.fill('A shop for pagers.')
  await list.selectOption('statuses')
  await press(page, 'stay')
  await expect(list).toHaveValue('general')
  await expect(description).toHaveValue('A shop for pagers.')
  await page.goBack()
  await press(page, 'stay')
  await expect(page).toHaveURL(/\/settings\/general$/)
  await expect(description).toHaveValue('A shop for pagers.')
  await list.selectOption('statuses')
  await press(page, 'go')
  await expect(page.locator('[data-statuses-settings]')).toBeVisible()
  await expect(list).toHaveValue('statuses')
})
