/**
 * The walk over the work items (#1853, the epic of WRK-1 to WRK-5): one team, one list, from the first look to the last item that is done.
 *
 * - Five items are read, changed and finished from the list with the keyboard alone; the place in the list stays.
 * - One item is followed from its requirement to its tests, their last run and its pull request, and the list is still behind it.
 * - Victor Viewer walks the same way and is offered nothing that he may not do.
 * - The same on a phone of 390 pixels, with a thumb.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { CreateWorkItemBody, WorkItemDetail } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { BASKET } from './support/drawings.ts'
import { itemField } from './support/item-screen.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, setNewScreens, specsPaths, test, type SpecsPrHelpers, type SpecsTeam } from './support/specs-fixtures.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'

const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const TEAM = [{ email: EDDIE, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]
const FOLLOW_MS = 30_000
const LINES = ['Every item of both baskets is there', 'The higher number wins when an item is in both', 'A merge that fails keeps the basket of this device', 'It takes less than a second', 'The customer is told once']

const sheet = (page: Page) => page.locator('[data-side-sheet]')
const ready = (page: Page, key: string) => page.locator(`[data-side-sheet="item:${key}"] [data-item-sheet-text="ready"] [data-work-item="${key}"]`)
const row = (page: Page, key: string) => page.locator(`[data-work-item-row="${key}"]`)
const line = (page: Page, n: number) => sheet(page).locator(`[data-item-line="${n}"]`)

async function shop(team: SpecsTeam, github: FakeGithubHelpers, prs: SpecsPrHelpers) {
  const app = await github.installApp(team.org, { repositories: ['specs-demo'] })
  const repo = app.repositories.find((one) => one.fullName.endsWith('/specs-demo'))!
  const project = await createProject(team, { name: 'Storefront checkout', key: 'SHOP' })
  for (const [email, role] of [[EDDIE, 'editor'], [VICTOR, 'viewer']] as const) await addProjectMember(team, project.id, email, role)
  await setNewScreens(team, true)
  const client = clientOf(team)
  const org = { orgId: team.orgId }
  const at = { ...org, projectId: project.id }
  await client.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: repo.id } })
  await client.call('specs.drift.updateSettings', { params: at, body: { checks: 'off' } })
  const spec = await createSpec(team, project.id, { name: 'Basket merge', type: 'feature' })
  await seedDocument(team, spec.documents.find((one) => one.kind === 'requirements')!.id, BASKET)
  const phase = await client.call('specs.phases.create', { params: at, body: { name: 'Saved baskets' } })
  const make = (body: CreateWorkItemBody): Promise<WorkItemDetail> => client.call('specs.workItems.create', { params: at, body })
  const item = (key: string): Promise<WorkItemDetail> => client.call('specs.workItems.get', { params: { ...org, key } })
  await make({ title: 'Merge the older basket at sign-in', status: 'in_progress', specId: spec.id, requirementIds: ['1.1', '1.2'], phaseId: phase.id, description: { purpose: 'A customer who signs in on a second device finds both baskets in one.', acceptance: LINES } })
  // every second one has a line without a test: Done is asked first
  for (const [n, title] of ['Grey out what is no longer sold', 'Tell a changed price before the payment', 'Keep the basket when the merge fails', 'Count what was merged', 'Clean the old baskets every night'].entries()) {
    await make({ title, status: 'ready', phaseId: phase.id, description: { purpose: `Why: ${title.toLowerCase()}.`, ...(n % 2 === 1 && { acceptance: [`It is seen: ${title.toLowerCase()}`] }) } })
  }
  // two of the five lines have a test, and one of the two failed in its last run
  const cases: string[] = []
  for (const [title, text] of [['Both baskets are merged', LINES[0]!], ['Numbers are compared', LINES[1]!]] as const) {
    const { testCase } = await client.call('specs.testCases.create', { params: at, body: { title, status: 'active', steps: [{ action: 'Sign in on a second device', expected: 'Both baskets are one' }] } }, { idempotencyKey: randomUUID() })
    await client.call('specs.lineTests.change', { params: at, body: { item: 'SHOP-1', line: { criterion: null, text }, add: [testCase.id] } })
    cases.push(testCase.id)
  }
  const { run } = await client.call('specs.testRuns.create', { params: at, body: { name: 'Before the release', environment: 'Staging, 2.4.1', caseIds: cases } }, { idempotencyKey: randomUUID() })
  await client.call('specs.testRuns.start', { params: { ...org, runId: run.id } })
  for (const one of (await client.call('specs.testRuns.executions', { params: { ...org, runId: run.id }, query: { limit: 100, groupBy: 'none' } })).items) {
    const { execution } = await client.call('specs.testExecutions.get', { params: { ...org, executionId: one.id } })
    await client.call('specs.testExecutions.update', { params: { ...org, executionId: one.id }, body: { version: execution.version, result: one.caseId === cases[0] ? 'pass' : 'fail', comment: 'By hand' } })
  }
  const pull = await prs.openPullRequest(repo.fullName, { title: 'SHOP-1 Merge the older basket at sign-in', head: 'shop-1-merge' })
  await prs.setChecks(repo.fullName, pull, 'success')
  await expect.poll(async () => (await item('SHOP-1')).links.some((one) => one.kind === 'pull_request'), { timeout: FOLLOW_MS }).toBe(true)
  return { team, item, pull: `${repo.fullName}#${pull}`, list: `${specsPaths.project(team.orgSlug, 'SHOP')}/items` }
}

/** The pull request with an address as GitHub gives it: the made-up one of the tests has none of the internet, and is no link then. */
async function withRealAddress(page: Page, pull: string): Promise<string> {
  const address = `https://github.com/${pull.replace('#', '/pull/')}`
  await page.route(/\/work-items\/SHOP-1(\?|$)/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const response = await route.fetch()
    const body = await response.json()
    for (const link of body.links ?? body.item?.links ?? []) if (link.kind === 'pull_request') link.ref.url = address
    await route.fulfill({ response, json: body })
  })
  return address
}

/** Tab until the focus is on it. */
async function reach(page: Page, name: string, isThere: () => Promise<boolean>): Promise<void> {
  for (let n = 0; n < 80; n++) {
    if (await isThere()) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab does not reach ${name}`)
}

const isFocused = (at: Locator) => at.evaluateAll((all) => all.some((one) => one === document.activeElement))
const holdsFocus = (at: Locator) => at.evaluate((one) => one.contains(document.activeElement))
const top = async (at: Locator) => Math.round((await at.boundingBox())!.y)
/** Everything in the item that can be pressed or written in, by its name. */
const controls = (page: Page) => sheet(page).locator('[data-item-sheet-text]').evaluate((at) => [...at.querySelectorAll<HTMLElement>('button, select, input, textarea, [contenteditable="true"], [role="checkbox"]')]
  .filter((one) => one.getClientRects().length > 0 && !one.matches(':disabled, [aria-disabled="true"]'))
  .map((one) => (one.getAttribute('aria-label') ?? one.textContent ?? '').trim()))

test('the walk over the work items: five by keyboard, one from its requirement to its pull request, as a Viewer, on a phone', async ({ browser, specsTeam, fakeGithub, specsPrs }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, TEAM)
  const { item, pull, list } = await shop(team, fakeGithub, specsPrs)
  const { page } = team.people[EDDIE]!
  const address = await withRealAddress(page, pull)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openShown(page, team, list, row(page, 'SHOP-1'))

  await test.step('five items are read, changed and finished with the keyboard alone', async () => {
    await reach(page, 'the list', () => isFocused(page.locator('[data-list-stop]')))
    for (let n = 0; n < 12 && !(await holdsFocus(row(page, 'SHOP-2'))); n++) await page.keyboard.press('ArrowDown')
    const before = await top(row(page, 'SHOP-2'))
    await page.keyboard.press('Enter')
    for (const [n, key] of ['SHOP-2', 'SHOP-3', 'SHOP-4', 'SHOP-5', 'SHOP-6'].entries()) {
      await expect(ready(page, key)).toBeVisible()
      await expect(ready(page, key)).toContainText('Why: ')
      const [state, note] = [itemField(sheet(page), 'status'), sheet(page).locator('[data-item-comment-input]')]
      await reach(page, 'the state', () => isFocused(state))
      // its first letter chooses the state, as in every list of the browser
      await page.keyboard.press('d')
      if (n % 2 === 1) {
        // one line has no test: it is asked, and the safe answer has the focus
        await expect(page.locator('[data-done-waits]')).toBeVisible()
        await expect(page.getByRole('button', { name: en('cloud.common.cancel'), exact: true })).toBeFocused()
        await reach(page, 'Mark as Done anyway', () => isFocused(page.getByRole('button', { name: en('specs.workItems.doneWaits.confirm') })))
        await page.keyboard.press('Enter')
        await expect(page.locator('[data-done-waits]')).toHaveCount(0)
      }
      await expect.poll(async () => (await item(key)).status, { message: key }).toBe('done')
      await expect(row(page, key)).toContainText('Done')
      await expect(state, 'the focus is still at the state').toBeFocused()
      await reach(page, 'the comment', () => isFocused(note))
      await page.keyboard.type(`Read and finished, number ${n + 1}`)
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      const said = sheet(page).locator('[data-item-comment]')
      await expect(said).toContainText(`number ${n + 1}`)
      await expect(said, 'the focus is at what was said').toBeFocused()
      if (key !== 'SHOP-6') await page.keyboard.press('j')
    }
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expect(row(page, 'SHOP-6')).toContainText('Done')
    await expect(page.getByText('5 of 6 done')).toBeVisible()
    expect(await top(row(page, 'SHOP-2'))).toBe(before)
    expect(await holdsFocus(row(page, 'SHOP-6')), 'the focus is at the last one that was read').toBe(true)
  })

  const follow = async (at: Page) => {
    await expect(ready(at, 'SHOP-1')).toBeVisible()
    // its requirement, in its own words, and where it stands
    await expect(sheet(at)).toContainText('WHEN an item is in both baskets THE SYSTEM SHALL keep the higher number')
    await expect(sheet(at)).toContainText('basket-merge 1.1, 1.2')
    // its pull request, with its state
    await expect(sheet(at).locator(`[data-pr="${pull}"]`)).toContainText('Checks: Passing')
  }

  await test.step('one item from its requirement to its tests, their run and its pull request, beside the list', async () => {
    await row(page, 'SHOP-1').locator('a').first().click()
    await follow(page)
    await expect(sheet(page)).toHaveAttribute('data-sheet-place', 'beside')
    // the fields stand first at the right, as they are read aloud
    const side = sheet(page).locator('.item-side > *')
    const tops = await side.evaluateAll((all) => all.filter((one) => one.getClientRects().length > 0).map((one) => one.getBoundingClientRect().top))
    expect(tops).toEqual([...tops].sort((a, b) => a - b))
    await line(page, 2).locator('.item-chip').click()
    await expect(line(page, 2).locator('[data-line-tests-open]')).toContainText('Staging, 2.4.1')
    await expect(row(page, 'SHOP-3')).toBeVisible()
    await expect(page).toHaveURL(/sheet=item(:|%3A)SHOP-1/)
    await expectNoSeriousViolations(page)
    // the way to the evidence leads out, and Back leads to the same item over the same list
    await line(page, 2).locator('[data-line-test-evidence]').click()
    await expect(page).toHaveURL(/\/tests\/runs\//)
    await page.goBack()
    await follow(page)
    await expect(row(page, 'SHOP-3')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
  })

  await test.step('the same with the keyboard alone', async () => {
    await reach(page, 'the list', () => isFocused(page.locator('[data-list-stop]')))
    for (let n = 0; n < 12 && !(await holdsFocus(row(page, 'SHOP-1'))); n++) await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Enter')
    await follow(page)
    await reach(page, 'the tests of the second line', () => isFocused(line(page, 2).locator('.item-chip')))
    await page.keyboard.press('Enter')
    await expect(line(page, 2).locator('[data-line-tests-open]')).toContainText('Staging, 2.4.1')
    const code = sheet(page).locator(`[data-pr="${pull}"] a`)
    await expect(code).toHaveAttribute('href', address)
    await reach(page, 'the pull request', () => isFocused(code))
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
  })

  await test.step('Victor Viewer reads the same and is offered nothing that he may not do', async () => {
    const { page: his } = team.people[VICTOR]!
    await his.setViewportSize({ width: 1440, height: 900 })
    await openShown(his, team, list, row(his, 'SHOP-1'))
    for (const name of ['New item', 'Move to phase']) await expect(his.getByRole('button', { name, exact: true })).toHaveCount(0)
    await row(his, 'SHOP-1').locator('a').first().click()
    await follow(his)
    await line(his, 2).locator('.item-chip').click()
    await expect(line(his, 2).locator('[data-line-tests-open]')).toContainText('Staging, 2.4.1')
    // only the tests of a line, and the history, open; no field, pen, box, comment or way to take something off
    expect(await controls(his)).toEqual([expect.stringMatching(/^1 test/), expect.stringMatching(/^1 test, 1 failed/), ...Array.from({ length: 5 }, () => 'No test'), expect.stringContaining(en('specs.workItems.page.history'))])
    await sheet(his).locator('[data-item-menu]').click()
    await expect(his.locator('[data-page-bar-entries] [role="menuitem"]').first()).toBeVisible()
    await expect(his.locator('[data-page-bar-entries]').locator('[data-item-cancel], [data-item-delete], [data-item-restore]')).toHaveCount(0)
    await his.keyboard.press('Escape')
    await expectNoSeriousViolations(his)
  })

  await test.step('on a phone of 390 pixels, with a thumb', async () => {
    const phone = await browser.newContext({ storageState: await team.people[EDDIE]!.context.storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: new URL(page.url()).origin })
    const small = await phone.newPage()
    await openShown(small, team, list, row(small, 'SHOP-1'))
    expect(await sideways(small)).toEqual([])
    await row(small, 'SHOP-1').locator('a').first().tap()
    await follow(small)
    await expect(sheet(small)).toHaveAttribute('data-sheet-place', 'page')
    await line(small, 2).locator('.item-chip').tap()
    await expect(line(small, 2).locator('[data-line-tests-open]')).toContainText('Staging, 2.4.1')
    expect(await sideways(small)).toEqual([])
    await itemField(sheet(small), 'status').selectOption('in_progress')
    await expect.poll(async () => (await item('SHOP-1')).status).toBe('in_progress')
    await small.goBack()
    await expect(sheet(small)).toHaveCount(0)
    await expect(row(small, 'SHOP-1')).toContainText('In progress')
    await phone.close()
  })
})

test('a slow save takes neither the Comment button nor the focus from somebody who writes on', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, TEAM)
  const project = await createProject(team, { name: 'Storefront checkout', key: 'SHOP' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await setNewScreens(team, true)
  await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Count what was merged', status: 'ready' } })
  const { page } = team.people[EDDIE]!
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/items`, row(page, 'SHOP-1'))
  await row(page, 'SHOP-1').locator('a').first().click()
  await expect(ready(page, 'SHOP-1')).toBeVisible()
  const saved = Promise.withResolvers<void>()
  await page.route(/\/work-items\/SHOP-1$/, async (route) => {
    if (route.request().method() === 'PATCH') await saved.promise
    await route.fallback()
  })
  await itemField(sheet(page), 'status').selectOption('in_progress')
  await sheet(page).locator('[data-item-comment-input]').click()
  await page.keyboard.type('I take it')
  await page.keyboard.press('Tab')
  const send = sheet(page).getByRole('button', { name: en('specs.workItems.page.postComment'), exact: true })
  await expect(send).toBeFocused()
  // pressed twice, and while the state is still on its way: one comment, after it
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(send).toHaveAttribute('aria-disabled', 'true')
  await expect(send).toBeFocused()
  saved.resolve()
  const said = sheet(page).locator('[data-item-comment]')
  await expect(said).toHaveText(/I take it/)
  await expect(said).toBeFocused()
  await expect(send).toHaveCount(0)
  await expect(row(page, 'SHOP-1')).toContainText('In progress')
})
