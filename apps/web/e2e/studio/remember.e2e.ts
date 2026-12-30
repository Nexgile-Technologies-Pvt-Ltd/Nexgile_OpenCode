/** A workflow that keeps something from one run for the next one (MEM-4), made by hand on the canvas. */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { closeMessages } from '../support/notices.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'mem', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'mem', false)
  await leaveStudio(page, org)
})
const FLOW = 'workflows/refund.yaml'
const field = (within: Page | Locator, path: string) => within.locator(`[data-field="${path}"]`)
const step = (page: Page, id: string) => page.locator(`[data-step="${id}"]`)
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
async function flowOf(page: Page, org: StudioOrg, project: { id: string }): Promise<string> {
  const params = { orgId: org.id, projectId: project.id }
  const { version } = await platformClient(page.request).call('studio.projects.get', { params })
  const { files } = await platformClient(page.request).call('studio.versions.package', { params: { ...params, version } })
  return files.find(({ path }) => path === FLOW)!.content
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** The workflow keeps `rounds`, and has a step that adds 1 to it. */
const COUNTS = example('refund').map((file) => (file.path !== FLOW ? file : {
  ...file,
  content: file.content.replace(/^input:/m, 'kept:\n  rounds: { schema: { type: integer }, keep: 30d, begin: 0 }\ninput:').replace(/^( {2}- id: decide)$/m, '  - { id: count, title: Count the rounds, kind: remember, name: rounds, add: 1 }\n\n$1'),
}))

test('a person says what the workflow keeps, and makes a step that adds one to it', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(projectPath(org, project, { workflow: 'refund', thing: 'workflows/refund' }))
  const thing = page.locator('[data-thing="workflows/refund"]')
  await expect(thing).toBeVisible({ timeout: 60_000 })
  await thing.getByRole('button', { name: en('studio.form.label.kept'), exact: true }).click()
  const kept = field(thing, 'kept')
  await kept.locator('[data-new-name]').fill('rounds')
  await page.keyboard.press('Enter')
  await field(kept, 'kept.rounds.keep').getByRole('textbox').fill('30d')
  await kept.getByRole('button', { name: en('studio.form.label.kept_schema'), exact: true }).click()
  await kept.getByRole('combobox', { name: en('studio.form.label.kept_schema'), exact: true }).selectOption({ label: 'A whole number' })
  await kept.getByRole('button', { name: en('studio.form.label.kept_begin'), exact: true }).click()
  await kept.getByRole('textbox', { name: en('studio.form.label.kept_begin'), exact: true }).fill('0')
  await page.keyboard.press('Tab')
  await expectAccessible(page)
  await isSaved(page)

  await page.locator('[data-insert="after:invoice"]').click()
  const fresh = page.locator('[data-new-step]')
  await fresh.getByText(en('studio.canvas.kind.remember'), { exact: true }).click()
  await fresh.locator('[data-new-step-title]').fill('Count the rounds')
  await fresh.locator('[data-add-step]').click()
  const form = page.locator('[data-step-form][data-step-details="count-the-rounds"]')
  // the names that the workflow keeps are there to choose from
  await field(form, 'name').getByRole('combobox').selectOption('rounds')
  await expect(form).toContainText('None is there.')
  await form.getByRole('button', { name: en('studio.form.label.remember_add'), exact: true }).click()
  await form.getByRole('textbox', { name: en('studio.form.label.remember_add'), exact: true }).fill('1')
  await page.keyboard.press('Tab')
  await expect(form).not.toContainText('None is there.')
  await expect(step(page, 'count-the-rounds')).toContainText('Adds 1 to “rounds”')
  await expectAccessible(page)
  await isSaved(page)
  const flow = await flowOf(page, org, project)
  expect(flow).toMatch(/kept:\n {2}rounds:/)
  for (const part of [/keep: 30d/, /type: integer/, /begin: 0/, /kind: remember/, /name: rounds/, /add: 1/]) expect(flow).toMatch(part)
  await page.screenshot({ path: test.info().outputPath('remember.png') })

  // a step has one way only: the others are offered again when this one is taken away
  const other = form.getByRole('button', { name: en('studio.form.label.remember_set'), exact: true })
  await expect(form.getByRole('button', { name: en('studio.form.label.remember_key'), exact: true })).toBeVisible()
  await expect(other).toHaveCount(0)
  await form.getByRole('button', { name: en('studio.form.take', { name: en('studio.form.label.remember_add') }) }).click()
  await expect(other).toBeVisible()
  await expect(form).toContainText('None is there.')
  await form.getByRole('heading', { level: 3 }).click()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(step(page, 'count-the-rounds')).toContainText('Adds 1 to “rounds”')
  // the step names it: it cannot lose its name in silence. Whoever leaves before it is saved is asked first whether to go on with it
  await isSaved(page)
  await page.goto(projectPath(org, project, { workflow: 'refund', thing: 'workflows/refund' }))
  await expect(thing).toBeVisible()
  await field(thing, 'kept').getByRole('button', { name: en('studio.form.takeEntry', { name: 'rounds' }) }).click()
  await expect(step(page, 'count-the-rounds')).toContainText('keeps nothing with the name "rounds"')
})

test('a button is pressed at once, right after a word was written above it: nothing moves it away while the mouse is down', async ({ page, org }) => {
  await closeMessages(page)
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(projectPath(org, project, { workflow: 'refund', thing: 'workflows/refund' }))
  const thing = page.locator('[data-thing="workflows/refund"]')
  await expect(thing).toBeVisible({ timeout: 60_000 })
  await thing.getByRole('button', { name: en('studio.form.label.kept'), exact: true }).click()
  const kept = field(thing, 'kept')
  await kept.locator('[data-new-name]').fill('rounds')
  await page.keyboard.press('Enter')
  const keep = field(kept, 'kept.rounds.keep')
  const problem = keep.locator('[data-field-problem]')
  /** Presses the button for longer than a check of the package takes. */
  const press = async (name: string) => {
    const button = kept.getByRole('button', { name, exact: true })
    // a message about another test of the same person can lie over it: that one is closed first
    await button.hover()
    const { y } = (await button.boundingBox())!
    await page.mouse.down()
    await holds(async () => (await button.boundingBox())?.y, y, 800, `the place of "${name}"`)
    await page.mouse.up()
  }
  // the field was empty, and the check before says "is missing": above the picture as well, where its first word moves everything down
  await expect(page.locator('[data-package-findings]').first()).toBeVisible()
  await keep.getByRole('textbox').fill('thirty days')
  await press(en('studio.form.label.kept_schema'))
  await expect(kept.getByRole('combobox', { name: en('studio.form.label.kept_schema'), exact: true })).toBeVisible()
  // what is wrong comes when the mouse is let go, and goes the same way
  await expect(problem).toBeVisible()
  await keep.getByRole('textbox').fill('30d')
  await press(en('studio.form.label.kept_begin'))
  await expect(kept.getByRole('textbox', { name: en('studio.form.label.kept_begin'), exact: true })).toBeVisible()
  await expect(problem).toHaveCount(0)
  await isSaved(page)
})

test('without the switch the kind is not offered, and a workflow that has such a step is shown and edited as before', async ({ page, org }) => {
  await setGaps(page.request, org, 'mem', false)
  const project = await makeProject(page.request, org, 'Refund a customer', COUNTS)
  await page.goto(projectPath(org, project, { workflow: 'refund', step: 'count' }))
  const form = page.locator('[data-step-form][data-step-details="count"]')
  await expect(form).toBeVisible({ timeout: 60_000 })
  await expect(step(page, 'count')).toContainText('Adds 1 to “rounds”')
  await form.getByRole('textbox', { name: en('studio.form.label.remember_add'), exact: true }).fill('2')
  await page.keyboard.press('Tab')
  await expect(step(page, 'count')).toContainText('Adds 2 to “rounds”')
  await page.locator('[data-insert="after:invoice"]').click()
  await expect(page.locator('[data-new-step-kind="ask"]')).toBeAttached()
  await expect(page.locator('[data-new-step-kind="remember"]')).toHaveCount(0)
})
