/**
 * WRK-1 (#1881): a field of a work item saves when it is left, and the press that leaves it can be a link to another page. When that change is
 * then not stored, its person is told on the page where they are, and nothing that they wrote is lost.
 *
 * - From the item beside its list: the corner says which item it was, the way back leads to it, and it has the words again with Retry.
 * - From a cell of the list: Try again in the corner sends the same change, from any page. So it is for a test case, a bug
 *   and the result of a test.
 * - A test run whose Start is refused after its person went on: the corner says why nothing came of it.
 * - When somebody else changed it first, a second try would not help: the way back stands there.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const TITLE = 'Table for baskets'
const said = (page: Page, key = 'SHOP-1') => page.locator('[data-sonner-toast]').filter({ hasText: en('specs.workItems.sheet.leftBehind', { key }) })
const row = (page: Page) => page.locator('[data-work-item-row="SHOP-1"]')

/** Every change to an item, a test case, a result or a bug is answered late, and with 503 while `down` says so. */
async function slowChanges(page: Page): Promise<{ down: boolean; sent: number }> {
  const state = { down: true, sent: 0 }
  await page.route(/\/(work-items|test-cases|test-bugs|test-executions)\/[^/?]+$/, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    state.sent += 1
    const isDown = state.down
    await new Promise((done) => setTimeout(done, 700))
    if (!isDown) return route.fallback()
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Not now.' } }) })
  })
  return state
}

async function open(page: Page, team: SpecsTeam): Promise<{ stored(): Promise<{ title: string; priority: string }> }> {
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  const client = clientOf(team)
  await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: TITLE } })
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/items?view=all`, row(page))
  return { stored: () => client.call('specs.workItems.get', { params: { orgId: team.orgId, key: 'SHOP-1' } }) }
}
const otherPage = (page: Page) => page.getByRole('link', { name: 'Requirements', exact: true }).first().click()

test('a title that is not stored after a press on a link is said on the other page, and the item has it again', async ({ browser, page, specsTeam, consoleGuard }) => {
  consoleGuard.allow(/503/)
  const team = await specsTeam(browser, [])
  const { stored } = await open(page, team)
  const changes = await slowChanges(page)
  await row(page).locator('[data-work-item-title]').click()
  const sheet = page.locator('[data-side-sheet="item:SHOP-1"]')
  await sheet.locator('[data-item-field-open="title"]').click()
  await sheet.locator('[data-item-field="title"]').fill(`${TITLE} of every shop`)
  await otherPage(page)
  await expect(page).toHaveURL(/\/SHOP\/(?!items)/)
  await expect(said(page)).toBeVisible()
  await expectNoSeriousViolations(page, { include: '[data-sonner-toast]' })
  expect((await stored()).title).toBe(TITLE)

  // the way back: the words are there, and the corner says no more what the page says
  await said(page).getByRole('button', { name: en('specs.workItems.sheet.backTo', { key: 'SHOP-1' }) }).click()
  const item = page.locator('[data-work-item="SHOP-1"]')
  await expect(item).toContainText(`${TITLE} of every shop`)
  await expect(said(page)).toHaveCount(0)
  changes.down = false
  await item.locator('[data-item-retry]').click()
  await expect.poll(async () => (await stored()).title).toBe(`${TITLE} of every shop`)
  await expect(item.locator('[data-item-retry]')).toHaveCount(0)
  expect(changes.sent).toBe(2)
})

test('a cell of the list that is not stored after a press on a link is said on the other page, and Try again there stores it', async ({ browser, page, specsTeam, consoleGuard }) => {
  consoleGuard.allow(/503/)
  const team = await specsTeam(browser, [])
  const { stored } = await open(page, team)
  const changes = await slowChanges(page)
  await row(page).locator('[data-cell-edit="priority"]').selectOption('high')
  await otherPage(page)
  const again = said(page).getByRole('button', { name: en('specs.views.tryAgain') })
  await expect(again).toBeVisible()
  // it fails once more, and is said once more
  const refused = page.waitForResponse((answer) => answer.status() === 503)
  await again.click()
  await refused
  await expect(again).toBeVisible()
  expect(changes.sent).toBe(2)
  expect((await stored()).priority).not.toBe('high')
  changes.down = false
  await again.click()
  await expect.poll(async () => (await stored()).priority).toBe('high')
  await expect(said(page)).toHaveCount(0)
  expect(changes.sent).toBe(3)
})

test('the title of a test case and of a bug that are not stored after a press on a link are said too; a conflict leads back', async ({ browser, page, specsTeam, consoleGuard }) => {
  consoleGuard.allow(/503|409/)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const { testCase } = await client.call('specs.testCases.create', { params, body: { title: 'A basket is kept', steps: [{ action: 'Close the page', expected: 'The basket is there again' }] } })
  const { bug } = await client.call('specs.testBugs.create', { params, body: { title: 'The basket is empty', description: 'It is empty after a day.' } })
  const changes = await slowChanges(page)
  const title = { case: page.locator('[data-case-field="title"]'), bug: page.locator('[data-bug-field="title"]') }

  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/tests/cases/${testCase.number}`, title.case)
  await title.case.fill('A basket is kept for 30 days')
  await otherPage(page)
  await expect(said(page, `TC-${testCase.number}`)).toBeVisible()
  changes.down = false
  await said(page, `TC-${testCase.number}`).getByRole('button', { name: en('specs.views.tryAgain') }).click()
  await expect.poll(async () => (await client.call('specs.testCases.get', { params: { orgId: team.orgId, caseId: testCase.id } })).testCase.title).toBe('A basket is kept for 30 days')
  await expect(said(page, `TC-${testCase.number}`)).toHaveCount(0)

  // somebody else was faster: the change of this person comes late, and is refused
  const path = `${specsPaths.project(team.orgSlug, 'SHOP')}/tests/bugs/${bug.number}`
  await openShown(page, team, path, title.bug)
  await title.bug.fill('The basket is empty after a day')
  await otherPage(page)
  await client.call('specs.testBugs.update', { params: { orgId: team.orgId, bugId: bug.id }, body: { title: 'The basket is empty on a phone', version: bug.version } })
  await said(page, `BUG-${bug.number}`).getByRole('button', { name: en('specs.workItems.sheet.backTo', { key: `BUG-${bug.number}` }) }).click()
  await expect(page).toHaveURL(new RegExp(`${path}$`))
  await expect(title.bug).toHaveValue('The basket is empty on a phone')
})

test('a result that is not stored after its tester went on is said, and Try again stores it', async ({ browser, page, specsTeam, consoleGuard }) => {
  consoleGuard.allow(/503/)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const { testCase } = await client.call('specs.testCases.create', { params, body: { title: 'A basket is kept', status: 'active', steps: [{ action: 'Close the page', expected: 'The basket is there again' }] } })
  const made = await client.call('specs.testRuns.create', { params, body: { name: 'Before the release', caseIds: [testCase.id] } })
  const { run } = await client.call('specs.testRuns.start', { params: { orgId: team.orgId, runId: made.run.id } })
  const results = async () => (await client.call('specs.testRuns.executions', { params: { orgId: team.orgId, runId: run.id }, query: { limit: 10, groupBy: 'none' } })).items
  const [execution] = await results()
  const passed = page.locator('[data-record="pass"]')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/tests/runs/${run.id}?execution=${execution!.id}`, passed)
  const changes = await slowChanges(page)
  await passed.click()
  await otherPage(page)
  const corner = said(page, execution!.caseKey)
  await expect(corner).toBeVisible()
  expect((await results())[0]!.result).toBe('untested')
  changes.down = false
  await corner.getByRole('button', { name: en('specs.views.tryAgain') }).click()
  await expect.poll(async () => (await results())[0]!.result).toBe('pass')
  await expect(corner).toHaveCount(0)
})

test('Start of a test run that is refused after its person went on is said on the other page', async ({ browser, page, specsTeam, consoleGuard }) => {
  consoleGuard.allow(/503/)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const { testCase } = await client.call('specs.testCases.create', { params, body: { title: 'A basket is kept', status: 'active', steps: [{ action: 'Close the page', expected: 'The basket is there again' }] } })
  const { run } = await client.call('specs.testRuns.create', { params, body: { name: 'Before the release', caseIds: [testCase.id] } })
  const start = page.locator('[data-run-action="start"]')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/tests/runs/${run.id}`, start)
  await page.route(/\/test-runs\/[^/]+\/start$/, async (route) => {
    await new Promise((done) => setTimeout(done, 700))
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Not now.' } }) })
  })
  await start.click()
  await otherPage(page)
  await expect(page).toHaveURL(/\/requirements$/)
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('specs.project.errors.unavailable') })).toBeVisible({ timeout: 20_000 })
})
