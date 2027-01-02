/**
 * A field that the service refuses gets the keyboard (`@nexgile/ui/refused-field`): a name that is taken is only known once it is asked for. Before, the keyboard stayed on
 * the button or in the field before, the words came under another one, and a screen reader said nothing.
 *
 * - a new feature, a new product document and another name for one, only with keys; Enter in the field that is wrong reads its words out again
 * - a whole page: the limit of an organisation is in the way of an automation, and what is wrong stands above the bar with Save of a telephone
 */
import type { Locator, Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { inDocumentMenu } from './support/document-actions.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const KEY = 'TAKEN'
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const literally = (words: string) => new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
const isInWindow = (words: Locator) => words.evaluate((one) => {
  const { top, bottom, left, right } = one.getBoundingClientRect()
  // what lies over it, such as a bar that stays, would be met first
  return top >= 0 && bottom <= innerHeight && one.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
})

test('a name that is taken: the keyboard goes to it, and its words are read out', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Taken', key: KEY })
  const params = { orgId: team.orgId, projectId: project.id }
  for (const [kind, name, title] of [['feature', 'checkout', 'Checkout'], ['product', 'vision', 'Vision'], ['product', 'goals', 'Goals']] as const) await client.call('specs.projectDocs.create', { params, body: { kind, name, title } })
  const { page, consoleGuard } = team.owner
  consoleGuard.allow(/status of 409/)
  const home = specsPaths.project(team.orgSlug, KEY)

  const TAKEN = { feature: en('specs.features.errors.nameTaken'), document: en('specs.productDocs.errors.nameTaken') }
  const isLed = async (box: Locator, words = TAKEN.document) => {
    const name = box.getByLabel(en('specs.productDocs.new.name'), { exact: true })
    await expect(name).toBeFocused()
    await expect(name).toHaveAccessibleDescription(literally(words))
    expect(await isInWindow(box.locator('p').filter({ hasText: words }).first())).toBe(true)
  }

  // Enter in the title: the name below it was made from it
  await openShown(page, team, `${home}/features`, page.locator('[data-new-feature]').first())
  await page.locator('[data-new-feature]').first().press('Enter')
  const feature = dialog(page, 'new-feature')
  await page.keyboard.type('Checkout')
  await page.keyboard.press('Enter')
  await isLed(feature, TAKEN.feature)
  // once more in the name itself: the keyboard is there already, so the words are read out
  await page.keyboard.press('Enter')
  await expect(feature.locator('[data-fault-said]')).toHaveText(TAKEN.feature)
  await isLed(feature, TAKEN.feature)
  await expect(feature.locator('[data-fault-said]')).toBeEmpty()
  await page.keyboard.press('Escape')

  await openShown(page, team, `${home}/product`, page.getByRole('button', { name: en('specs.productDocs.page.newDocument') }).first())
  await page.getByRole('button', { name: en('specs.productDocs.page.newDocument') }).first().press('Enter')
  const document = dialog(page, 'new-project-doc')
  await document.locator('[data-new-project-doc-title]').fill('Vision')
  await document.locator('[data-create-project-doc]').press('Enter')
  await isLed(document)

  await page.goto(`${home}/product/goals`)
  await (await inDocumentMenu(page, '[data-item-rename="document"]')).press('Enter')
  const rename = dialog(page, 'rename-item')
  await rename.getByLabel(en('specs.productDocs.new.name'), { exact: true }).fill('vision')
  await rename.locator('[data-item-rename-save]').press('Space')
  await isLed(rename)
})

test('on a telephone: the limit of the organisation is in the way, and that is said above the bar with Save', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await createProject(team, { name: 'Taken', key: KEY, visibility: 'organisation' })
  const { page, consoleGuard } = team.owner
  const part = (name: string) => page.locator(`[data-automation-field="${name}"]`)
  await page.setViewportSize({ width: 390, height: 844 })
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/automations/new`, part('name'))
  await part('name').fill('Build what we label')
  await part('triggerType').selectOption('work_item_labeled')
  await part('actionType').selectOption('cloud_task')
  await part('useTriggerWorkItem').check()
  await part('prompt').fill('Build the work item.')
  await part('labels').fill('build it')
  // found by the page itself: the first one on it
  await part('maxCostUsdPerDay').fill('1,500')
  await part('maxCostUsdPerMonth').fill('1e')
  await page.locator('[data-automation-save]').press('Enter')
  await expect(part('maxCostUsdPerMonth')).toBeFocused()
  const words = await part('maxCostUsdPerMonth').evaluate((field) => field.getAttribute('aria-describedby')!.split(' ').at(-1)!)
  await expect.poll(() => isInWindow(page.locator(`[id="${words}"]`))).toBe(true)
  // found by the service
  await part('maxCostUsdPerDay').fill('')
  await part('maxCostUsdPerMonth').fill('')
  await part('maxCostUsdPerRun').fill('800')
  consoleGuard.allow('status of 400')
  await page.locator('[data-automation-save]').press('Enter')
  await expect(part('maxCostUsdPerRun')).toBeFocused()
  await expect.poll(() => isInWindow(page.getByText(/A run in the cloud may cost at most [\d.,]+ here\./))).toBe(true)
})
