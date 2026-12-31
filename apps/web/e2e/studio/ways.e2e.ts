/**
 * The way of an organisation from development to live (BLD-9, docs/agents/ways.md), on the local stack:
 *
 * - An Owner makes it on its page, and a project goes it. What would leave a step out is held, with the name of the step between.
 * - A value of a step stays as it is when a branch comes in, and is written where one reads it.
 * - Everybody sees the ways, and only Owners and Admins change them. A phone, axe in both themes, two windows, an error of the service.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

const VIEWER = 'viewer@acme.test'
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'lib', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  const client = platformClient(page.request)
  const { ways } = await client.call('studio.ways.list', { params: { orgId: org.id } }).catch(() => ({ ways: [] }))
  for (const { id, version } of ways) await client.call('studio.ways.delete', { params: { orgId: org.id, wayId: id }, query: { version } }).catch(() => {})
  await setGaps(page.request, org, 'lib', false)
  await leaveStudio(page, org)
})

type Of = { id: string }
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
const waysPath = (org: StudioOrg): string => `/o/${org.slug}/studio/ways`
const gitOf = (org: StudioOrg, of: Of, query = ''): string => `${projectPath(org, of)}/git${query}`
const formOf = (page: Page): Locator => page.locator('[data-way-form]')
const step = (page: Page, at: number): Locator => page.locator(`[data-step-form="${at}"]`)
const openWays = async (page: Page, org: StudioOrg) => {
  await page.goto(waysPath(org))
  await expect(page.locator('[data-ways-page][data-ready]')).toBeVisible()
}
/** Development, Test and Live, with a second person before Live, made by hand. */
async function makeWay(page: Page, org: StudioOrg, name: string): Promise<void> {
  await openWays(page, org)
  await page.locator('[data-new-way]').click()
  await expect(formOf(page).locator('[data-way-name]')).toBeFocused()
  await formOf(page).locator('[data-way-name]').fill(name)
  await formOf(page).locator('[data-way-default]').check()
  while ((await formOf(page).locator('[data-step-form]').count()) < 3) await formOf(page).locator('[data-add-step]').click()
  for (const [at, title] of ['Development', 'Test', 'Live'].entries()) await step(page, at).locator('[data-step-name]').fill(title)
  await step(page, 1).locator('[data-step-branch-kind]').selectOption('named')
  await step(page, 1).locator('[data-step-branch-name]').fill('test')
  await step(page, 2).locator('[data-step-branch-kind]').selectOption('main')
  // what the page proposes asks for tests before each step, which is another matter here
  for (const at of [1, 2]) await step(page, at).locator('[data-needs-tests]').uncheck()
  await step(page, 1).locator('[data-needs-second]').uncheck()
  await step(page, 2).locator('[data-needs-second]').check()
}

test('an Owner makes a way, a project goes it, nothing is left out, and a value of a step stays where it is', async ({ page, org }) => {
  test.slow()
  await makeWay(page, org, 'How we go live')
  await expectAccessible(page)
  await shot(page, 'form')
  // Enter in a field sends the form, as everywhere
  await formOf(page).locator('[data-way-name]').press('Enter')
  const made = page.locator('[data-one-way="How we go live"]')
  await expect(made).toBeVisible()
  await expect(made.locator('[data-is-default]')).toBeVisible()
  await expect(made.locator('[data-step]')).toHaveCount(3)
  await expectAccessible(page)
  await shot(page, 'ways')

  const client = platformClient(page.request)
  const main = await makeProject(page.request, org, 'Refunds', example('refund'))
  const branch = (name: string, from: Of) => client.call('studio.branches.make', { params: { orgId: org.id, projectId: main.id }, body: { name, from: from.id } })
  const inTest = await branch('test', main)
  const form = await branch('new-form', inTest)
  const file = 'agents/letter-reader.yaml'
  const words = example('refund').find(({ path }) => path === file)!.content
  await client.call('studio.versions.save', { params: { orgId: org.id, projectId: form.id }, body: { base: form.version, message: '', deleted: [], files: [{ path: file, content: words.replace('title: Reads the letter of the customer', 'title: Reads all of it') }] } })

  // the main branch is not next: the step between has its name there, and nobody can press
  await page.goto(gitOf(org, form, `?into=${main.id}`))
  await expect(page.locator('[data-bring][data-ready] [data-step-kind="skips"]')).toContainText('Test')
  await expect(page.locator('[data-bring-it]')).toBeDisabled()
  await expectAccessible(page)
  await shot(page, 'skips')
  await page.locator('[data-into]').selectOption(inTest.id)
  await expect(page.locator(`[data-bring="${inTest.id}"][data-ready]`)).toBeVisible()
  await page.locator('[data-bring-it]').click()
  await expect(page.locator('[data-one][data-ready]')).toHaveAttribute('data-state', 'done')

  // the strip says how far it is, on every branch of the project
  await page.goto(gitOf(org, inTest))
  const strip = page.locator('[data-way="How we go live"]')
  await expect(strip.locator('[data-way-step]')).toHaveCount(3)
  await expect(strip.locator('[data-way-step="Test"]')).toHaveAttribute('data-here', 'true')
  await expect(strip.locator('[data-way-step="Live"] [data-step-waits]')).toHaveAttribute('data-step-waits', /[1-9]/)

  // the title is a value of the step from now on: Live keeps its own
  const values = page.locator('[data-step-values-table]')
  await values.locator('summary').click()
  await values.locator('[data-add-value]').click()
  await page.locator('[data-find-setting]').fill('Reads all of it')
  await page.locator('[data-setting]').first().locator('[data-take-setting]').click()
  await expect(values.locator('[data-step-value]')).toHaveCount(1)
  await expect(values.locator('[data-of-step="Test"]')).toContainText('Reads all of it')
  await expect(values.locator('[data-of-step="Live"]')).toContainText('Reads the letter of the customer')
  await expect(values.locator('[data-differs]')).toHaveCount(1)
  await expectAccessible(page)
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoSidewaysScroll(page, `the way and its values in ${width} px`)
    await shot(page, `way-${width}`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(gitOf(org, inTest, `?into=${main.id}`))
  // it was all that is different, so there is nothing to bring
  await expect(page.locator('[data-bring][data-ready] [data-nothing-to-bring], [data-bring][data-ready] [data-kept="1"]')).toBeVisible()
})

test('what makes no sense is said at its field; two windows, an error of the service, and who only looks', async ({ page, org, addMember, signInAs, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 409|500 \(Internal Server Error\)|status of 403/)
  await makeWay(page, org, '')
  await step(page, 1).locator('[data-step-branch-name]').fill('no..good')
  await page.locator('[data-save-way]').click()
  await expect(formOf(page).locator('[aria-invalid="true"]')).toHaveCount(2)
  await expect(formOf(page).locator('[data-way-name]')).toBeFocused()
  await expectAccessible(page)
  await formOf(page).locator('[data-way-name]').fill('Ours')
  await step(page, 1).locator('[data-step-branch-name]').fill('test')
  await page.route('**/studio/ways', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'a word of the service', requestId: 'r-1' } } }) : route.fallback()))
  await page.locator('[data-save-way]').click()
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('web.common.unexpected') })).toBeVisible()
  await expect(page.locator('body')).not.toContainText('a word of the service')
  await page.unroute('**/studio/ways')
  await page.locator('[data-save-way]').dblclick()
  await expect(page.locator('[data-one-way="Ours"]')).toBeVisible()
  await expect(page.locator('[data-one-way]')).toHaveCount(1)

  // somebody changes it in another window: nothing is written over
  await page.locator('[data-edit-way]').click()
  await formOf(page).locator('[data-way-name]').fill('Mine')
  const client = platformClient(page.request)
  const { ways: [way] } = await client.call('studio.ways.list', { params: { orgId: org.id } })
  const steps = way!.steps.map(({ needs: { people, tests, second, title, judge }, places, id, name, branch }) => ({ id, name, branch, needs: { tests, second, title, judge, people: people.map((person) => person.id) }, places: places.map(({ runtimeId, area }) => ({ runtimeId, area })) }))
  await client.call('studio.ways.change', { params: { orgId: org.id, wayId: way!.id }, query: { version: way!.version }, body: { name: 'Theirs', isDefault: true, steps } })
  await page.locator('[data-save-way]').click()
  await expect(page.locator('[data-way-refused]')).toBeVisible()
  expect((await client.call('studio.ways.list', { params: { orgId: org.id } })).ways[0]!.name).toBe('Theirs')

  await addMember(org, VIEWER, 'viewer')
  await signInAs(page, VIEWER)
  await openWays(page, org)
  await expect(page.locator('[data-one-way="Theirs"]')).toBeVisible()
  for (const name of ['new-way', 'edit-way', 'delete-way']) await expect(page.locator(`[data-${name}]`)).toHaveCount(0)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoSidewaysScroll(page, `the ways in ${width} px`)
  }
  await expectAccessible(page)
})
