/**
 * #2231: a save reaches the service, and its answer is lost on the way back. The page says that it got no answer, and its person saves once more.
 * It was stored already, by themselves: nobody tells them that somebody else was there, and nothing counts twice.
 */
import type { Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

/** Every PATCH of such a path is done, but while `lost` its answer never comes. */
async function loseAnswers(page: Page, path: RegExp): Promise<{ lost: boolean }> {
  const state = { lost: true }
  await page.route(path, async (route) => {
    if (route.request().method() !== 'PATCH' || !state.lost) return route.fallback()
    await route.fetch()
    await route.abort()
  })
  return state
}

async function shop(team: SpecsTeam) {
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  return { client: clientOf(team), params: { orgId: team.orgId, projectId: project.id }, home: specsPaths.project(team.orgSlug, 'SHOP') }
}
const CASE = { title: 'A basket is kept', status: 'active' as const, steps: [{ action: 'Close the page', expected: 'The basket is there again' }] }
const otherPage = (page: Page) => page.getByRole('link', { name: 'Requirements', exact: true }).first().click()

test('a failed result with its bug is saved again after its answer was lost: one result, one bug', async ({ browser, page, specsTeam, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|ERR_FAILED/)
  const team = await specsTeam(browser, [])
  const { client, params, home } = await shop(team)
  const { testCase } = await client.call('specs.testCases.create', { params, body: CASE })
  const made = await client.call('specs.testRuns.create', { params, body: { name: 'Before the release', caseIds: [testCase.id] } })
  const { run } = await client.call('specs.testRuns.start', { params: { orgId: team.orgId, runId: made.run.id } })
  const results = async () => (await client.call('specs.testRuns.executions', { params: { orgId: team.orgId, runId: run.id }, query: { limit: 10, groupBy: 'none' } })).items
  const [execution] = await results()
  const fail = page.locator('[data-record="fail"]')
  await openShown(page, team, `${home}/tests/runs/${run.id}?execution=${execution!.id}`, fail)
  const answers = await loseAnswers(page, /\/test-executions\/[^/]+$/)
  await fail.click()
  const form = page.locator('[data-add-result]')
  await form.locator('[data-add-result-comment]').fill('The basket is empty')
  await form.locator('[data-add-result-file-bug]').click()
  const save = form.locator('[data-add-result-save="bug"]')
  await save.click()
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('specs.project.errors.offline') })).toBeVisible({ timeout: 30_000 })
  expect((await results())[0]!.result).toBe('fail')
  answers.lost = false
  await save.click()
  await expect(page.locator('[data-run-bug-filed="BUG-1"]')).toBeVisible()
  await expect(form).toHaveCount(0)
  expect((await client.call('specs.testBugs.list', { params, query: { limit: 10 } })).items.map((b) => b.key)).toEqual(['BUG-1'])
})

test('a title that is saved again after its answer was lost is saved: a test case, a bug and an item, and once more from another page', async ({ browser, page, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/Failed to load resource|ERR_FAILED/)
  const team = await specsTeam(browser, [])
  const { client, params, home } = await shop(team)
  const { testCase } = await client.call('specs.testCases.create', { params, body: CASE })
  const { bug } = await client.call('specs.testBugs.create', { params, body: { title: 'The basket is empty', description: 'It is empty after a day.' } })
  await client.call('specs.workItems.create', { params, body: { title: 'Table for baskets' } })
  const answers = await loseAnswers(page, /\/(work-items|test-cases|test-bugs)\/[^/]+$/)
  for (const [path, field, notice] of [
    [`/tests/cases/${testCase.number}`, '[data-case-field="title"]', '[data-case-problem]'],
    [`/tests/bugs/${bug.number}`, '[data-bug-field="title"]', '[data-bug-problem]'],
    ['/items/SHOP-1', '[data-item-field="title"]', '[data-item-problem]'],
  ] as const) {
    const title = page.locator(field)
    const closed = page.locator('[data-item-field-open="title"]')
    answers.lost = true
    await openShown(page, team, `${home}${path}`, title.or(closed))
    if (await closed.isVisible()) await closed.click()
    await title.fill(`Saved once: ${path}`)
    await title.press('Enter')
    const problem = page.locator(notice)
    await expect(problem).toContainText(en('specs.project.errors.offline'), { timeout: 30_000 })
    answers.lost = false
    await problem.locator('[data-case-retry], [data-bug-retry], [data-item-retry]').click()
    await expect(problem).toHaveCount(0)
    await expect(page.getByText(`Saved once: ${path}`).or(page.locator(`${field}[value="Saved once: ${path}"]`)).first()).toBeVisible()
  }

  // its person is on another page by then: Try again there ends it too
  answers.lost = true
  const title = page.locator('[data-case-field="title"]')
  await openShown(page, team, `${home}/tests/cases/${testCase.number}`, title)
  await title.fill('Saved from another page')
  await otherPage(page)
  const corner = page.locator('[data-sonner-toast]').filter({ hasText: en('specs.workItems.sheet.leftBehind', { key: testCase.key }) })
  await expect(corner).toBeVisible({ timeout: 30_000 })
  answers.lost = false
  await corner.getByRole('button', { name: en('specs.views.tryAgain') }).click()
  await expect(corner).toHaveCount(0)
  expect((await client.call('specs.testCases.get', { params: { orgId: team.orgId, caseId: testCase.id } })).testCase).toMatchObject({ title: 'Saved from another page', version: 3 })
})
