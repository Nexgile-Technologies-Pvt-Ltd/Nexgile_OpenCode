/**
 * Two people set the same thing at the same moment, in a place where nobody types words (END-5, #2215): the way of a project, how many people an action needs, for how many days a test
 * report counts, and what everybody is told. The page of the second one still shows what was there before. They are told, or both changes hold; nothing is overwritten in silence. The
 * requests alone: `changed_meanwhile` in the integration tests of apps/platform-api/src/studio. Words: same-words.e2e.ts.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { allPath } from './support/all-findings.ts'
import { mapPath } from './support/map.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { ADMIN, as, releasesPath } from './support/releases.ts'
import { leaveStudio, openStudio, setGaps } from './support/studio.ts'

const PARTS = ['qua', 'lib', 'flw'] as const
test.beforeEach(async ({ page, org, addMember, consoleGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  consoleGuard.allow(/status of 409/)
  await openStudio(page.request, org)
  for (const group of PARTS) await setGaps(page.request, org, group, true)
  await addMember(org, ADMIN, 'admin')
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const group of PARTS) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})

const isTold = async (page: Page): Promise<void> => {
  await expect(page.getByText(en('studio.errors.changedChoice')).first()).toBeVisible()
  await expectNoSeriousViolations(page)
}

test('the way of a project: the page shows what the other one chose, and a second choice replaces it', async ({ page, org }) => {
  const client = platformClient(page.request)
  const params = { orgId: org.id }
  const needs = { tests: false, judge: null, second: false, title: null, people: [] }
  const make = async (name: string) => (await client.call('studio.ways.create', { params, body: { name, isDefault: false, steps: [
    { id: null, name: 'Work', branch: { kind: 'others' as const }, needs, places: [] }, { id: null, name: 'Main', branch: { kind: 'main' as const }, needs, places: [] },
  ] } })).id
  const [careful, quick] = [await make('Careful'), await make('Quick')]
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  const at = { ...params, projectId: project.id }
  const now = async () => (await client.call('studio.ways.get', { params: at })).way?.name ?? null

  await page.goto(`${projectPath(org, project)}/git`)
  const select = page.locator('[data-choose-way]')
  await expect(select).toHaveValue('default')
  await as(ADMIN, (request) => platformClient(request).call('studio.ways.choose', { params: at, body: { choice: 'own', wayId: careful } }))
  await select.selectOption({ label: 'Quick' })
  await isTold(page)
  expect(await now()).toBe('Careful')
  await expect(select, 'as it is now').toHaveValue(careful)
  await select.selectOption({ label: 'Quick' })
  await expect(page.locator('[data-way-said]')).toBeVisible()
  await expect(page.locator('[data-way-refused]')).toHaveCount(0)
  await expect(select).toHaveValue(quick)
  expect(await now()).toBe('Quick')
})

test('how many people an action needs that cannot be taken back', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  const at = { orgId: org.id, projectId: project.id }
  const now = async () => (await platformClient(page.request).call('studio.map.list', { params: at, query: {} })).settings.peopleForFinal
  await page.goto(mapPath(org, project, { page: 'people' }))
  const select = page.getByLabel(en('studio.map.people.final'))
  await expect(select).toHaveValue('2')
  await as(ADMIN, (request) => platformClient(request).call('studio.map.settings', { params: at, body: { peopleForFinal: 3 } }))
  await select.selectOption('1')
  await isTold(page)
  expect(await now(), 'three are still needed').toBe(3)
  await expect(select, 'as it is now').toHaveValue('3')
  await select.selectOption('1')
  await expect(select).toHaveValue('1')
  await expect.poll(now).toBe(1)
  await expect(page.getByText(en('studio.errors.changedChoice'))).toHaveCount(0)
})

test('for how many days a test report counts: what was typed stays, also when the page reads itself again', async ({ page, org }) => {
  const client = platformClient(page.request)
  const params = { orgId: org.id }
  const now = async () => (await client.call('studio.signing.get', { params })).reportDays
  const set = (reportDays: number | null) => as(ADMIN, (request) => platformClient(request).call('studio.signing.update', { params, body: { reportDays } }))
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(releasesPath(org, project, { page: 'key' }))
  const field = page.getByLabel(en('studio.releases.days.label'))
  const save = page.getByRole('button', { name: en('studio.releases.days.save'), exact: true })
  await field.fill('60')
  await set(30)
  // the person comes back to the window, and the page knows the new number
  await page.evaluate(() => void window.dispatchEvent(new Event('focus')))
  await expect(page.locator('form[data-report-days="30"]')).toBeVisible()
  await expect(field, 'what was typed stays').toHaveValue('60')
  await save.click()
  await expect(page.getByText(en('studio.errors.changedMeanwhile'))).toBeVisible()
  await expect(field).toHaveValue('60')
  expect(await now()).toBe(30)
  await expectNoSeriousViolations(page)
  await save.click()
  await expect(page.locator('form[data-report-days="60"]')).toBeVisible()
  await expect(page.getByText(en('studio.errors.changedMeanwhile'))).toHaveCount(0)
  expect(await now()).toBe(60)
  // and while nobody types, the field shows what somebody else sets
  await set(90)
  await page.evaluate(() => void window.dispatchEvent(new Event('focus')))
  await expect(field).toHaveValue('90')
  await expect(save).toBeDisabled()
})

test('what everybody is told: two people change different ones, and both hold', async ({ page, org }) => {
  const client = platformClient(page.request)
  const params = { orgId: org.id }
  const OFF = { inApp: false, email: false }
  const off = { critical: OFF, back: OFF, given: OFF, digest: OFF }
  await page.goto(allPath(org, {}, '/messages'))
  const card = page.locator('[data-messages="fixed"]')
  const box = (way: string) => card.locator(`[data-way="${way}"]`)
  await box('back:inApp').check()
  await as(ADMIN, (request) => platformClient(request).call('studio.findings.fixTold', { params, body: { ...off, critical: { inApp: false, email: true } } }))
  await card.locator('[data-save="fixed"]').click()
  await expect(card.locator('[data-saved]')).toBeVisible()
  await expect(box('critical:email'), 'what the other one set').toBeChecked()
  await expect(box('back:inApp')).toBeChecked()
  expect((await client.call('studio.findings.told', { params })).fixed).toEqual({ ...off, critical: { inApp: false, email: true }, back: { inApp: true, email: false } })
  // what is changed and changed back is no change, also when somebody else sets it then
  await box('given:email').check()
  await box('given:email').uncheck()
  await expect(card.locator('[data-save="fixed"]')).toHaveCount(0)
})
