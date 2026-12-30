/**
 * WRK-3 (#1890): each line of what a work item is done when shows its tests, on the item's page and in the sheet.
 *
 * - The normal way: a line without a test gets a draft from the agent's proposal, somebody makes it Active, a run goes on while the item is
 *   open, and the chips follow without a reload. The person ticks the line; nothing else does. A failed line is two presses from its evidence.
 * - A test is linked and taken off at the line, a line that is worded anew keeps its tests and says that somebody should look.
 * - A Viewer reads. With tests switched off, or when their answer fails, the lines stand alone. A slow answer shows a place for each chip, and
 *   two presses tick once, and what stands below the lines does not move when the answer comes.
 * - Before Done the lines without a test and with a failed one are named: on the page, in the table, on the board, for several items.
 * - What a cloud run found in the running application (CWK-4) stands at each line, with the way to the run.
 * - 1440, 1280, zoomed, 390 and 320 pixels, dark; axe finds nothing serious; a thumb meets every button.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { CreateWorkItemBody, WorkItemDetail } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { closeMessages } from '../support/notices.ts'
import { en } from '../support/session-checks.ts'
import { dragInSteps } from './support/drag.ts'
import { itemField } from './support/item-screen.ts'
import { systemSql } from './support/shared-chats.ts'
import { editorSpec, seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const TEAM = [{ email: EDDIE, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]
const LINES = ['No basket is lost', 'The higher number wins', 'A merge that fails keeps the basket of this device']

const itemOf = (page: Page, key: string) => page.locator(`[data-work-item="${key}"]`)
const line = (page: Page, n: number) => page.locator(`[data-item-line="${n}"]`)
const chip = (page: Page, n: number) => line(page, n).locator('.item-chip')
const chips = (page: Page) => page.locator('[data-line-tests]')
const tick = (page: Page, n: number) => line(page, n).locator('[data-item-tick]')
const openOf = (page: Page, n: number) => line(page, n).locator('[data-line-tests-open]')
const done = (page: Page) => page.getByRole('dialog').filter({ has: page.locator('[data-done-waits]') }).or(page.getByRole('alertdialog').filter({ has: page.locator('[data-done-waits]') }))
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const noTest = (text: string) => en('specs.workItems.doneWaits.lineNone', { line: text })

type Result = 'pass' | 'fail' | 'blocked' | 'skipped'

async function shop(team: SpecsTeam) {
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  for (const [email, role] of [[EDDIE, 'editor'], [VICTOR, 'viewer']] as const) if (team.people[email]) await addProjectMember(team, project.id, email, role)
  const client = clientOf(team)
  const org = { orgId: team.orgId }
  const at = { ...org, projectId: project.id }
  const link = (item: string, text: string, add: string[]) => client.call('specs.lineTests.change', { params: at, body: { item, line: { criterion: null, text }, add } })
  return {
    team, client, org, at, projectId: project.id, link,
    list: `${specsPaths.project(team.orgSlug, 'SHOP')}/items`,
    path: (key: string) => specsPaths.item(team.orgSlug, 'SHOP', key),
    item: (key: string): Promise<WorkItemDetail> => client.call('specs.workItems.get', { params: { ...org, key } }),
    make: (body: CreateWorkItemBody): Promise<WorkItemDetail> => client.call('specs.workItems.create', { params: at, body }),
    change: async (key: string, body: Record<string, unknown>) => client.call('specs.workItems.update', { params: { ...org, key }, body: { version: (await client.call('specs.workItems.get', { params: { ...org, key } })).version, ...body } }),
    /** An Active test case, at a line of an item when one is named. */
    aTest: async (title: string, at_?: { item: string; line: string }) => {
      const { testCase } = await client.call('specs.testCases.create', { params: at, body: { title, status: 'active', steps: [{ action: 'Sign in on a second device', expected: 'Both baskets are one' }] } }, { idempotencyKey: randomUUID() })
      if (at_) await link(at_.item, at_.line, [testCase.id])
      return testCase
    },
    /** A run on the staging copy with these results, one for each case. */
    run: async (results: Record<string, Result>) => {
      const { run } = await client.call('specs.testRuns.create', { params: at, body: { name: 'Before the release', environment: 'Staging, 2.4.1', caseIds: Object.keys(results) } }, { idempotencyKey: randomUUID() })
      await client.call('specs.testRuns.start', { params: { ...org, runId: run.id } })
      const { items } = await client.call('specs.testRuns.executions', { params: { ...org, runId: run.id }, query: { limit: 100, groupBy: 'none' } })
      for (const one of items) {
        const { execution } = await client.call('specs.testExecutions.get', { params: { ...org, executionId: one.id } })
        await client.call('specs.testExecutions.update', { params: { ...org, executionId: one.id }, body: { version: execution.version, result: results[one.caseId!]!, comment: 'By hand' } })
      }
    },
  }
}

test.describe('each line of Done when shows its test', () => {
  test('draft, accept, run, see the result, tick; the chips follow a run without a reload, and a failed line is two presses from its evidence', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const s = await shop(await specsTeam(browser, TEAM))
    const { team, client } = s
    const made = await s.make({ title: 'Merge the older basket at sign-in', status: 'in_progress', description: { acceptance: LINES } })
    const [first, second] = [await s.aTest('Both baskets are merged', { item: 'SHOP-1', line: LINES[0]! }), await s.aTest('Numbers are compared', { item: 'SHOP-1', line: LINES[1]! })]
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.route('**/agent-readiness', (route) => route.fulfill({ json: { ready: true, reason: null, canFix: false, connection: null } }))
    await openShown(page, team, s.path('SHOP-1'), chips(page).first())
    await expect(chips(page)).toHaveText(['1 test, 1 not run yet', '1 test, 1 not run yet', 'No test'])
    await expectNoSeriousViolations(page)

    // Only the line without a test is asked for; the person sends it
    await page.locator('[data-item-draft-tests]').click()
    const question = page.locator('[data-agent-drawer] textarea')
    await expect(question).toHaveValue(new RegExp(LINES[2]!))
    expect(await question.inputValue()).not.toContain(LINES[0]!)
    await expect(page.locator('[data-agent-drawer] [data-chat-message]')).toHaveCount(0)
    expect((await client.call('specs.testCases.list', { params: s.at, query: { limit: 50, groupBy: 'none' } })).items).toHaveLength(2)

    // What the agent proposes then (its tool is tested with the platform's own tests), and Create drafts
    const chatId = randomUUID()
    const proposal = {
      id: 'p1', kind: 'test_cases', summary: 'One case for the line without a test', specId: null, specTitle: null, item: { id: made.id, key: 'SHOP-1', title: made.title }, applied: null,
      cases: [{ title: 'A failed merge keeps the basket', steps: [{ action: 'Sign in while the merge fails', expected: 'The basket of this device is there' }], criteria: [], lines: [LINES[2]!] }],
    }
    await systemSql([
      `insert into spec_agent_chats (id, org_id, project_id, user_id, title) values ('${chatId}', '${team.orgId}', '${s.projectId}', '${userIdOf(team, EDDIE)}', 'Drafts')`,
      `insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, seq, proposals, finished_at) values ('${randomUUID()}', '${team.orgId}', '${chatId}', 'agent', 'One case.', 'done', 1, '${JSON.stringify([proposal])}'::jsonb, now())`,
    ])
    const card = page.locator('[data-proposal-kind="test_cases"]')
    await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/ask?chat=${chatId}`, card)
    await expect(card.locator('[data-proposal-case-criteria]')).toHaveText('Checks 1 line of SHOP-1')
    await card.locator('summary').click()
    await expect(card.locator('[data-proposal-case-lines]')).toHaveText(LINES[2]!)
    await card.locator('[data-proposal-apply]').click()
    await expect(card.locator('[data-proposal-created]')).toBeVisible()
    await openShown(page, team, s.path('SHOP-1'), chips(page).first())
    await expect(chip(page, 3)).toHaveText('1 draft')
    await expect(page.locator('[data-item-draft-tests]')).toHaveCount(0)

    // Active, and a run: the open page and a second tab follow
    const tab = await team.people[EDDIE]!.context.newPage()
    await tab.goto(s.path('SHOP-1'))
    await expect(chip(tab, 3)).toHaveText('1 draft')
    const third = (await client.call('specs.testCases.list', { params: s.at, query: { limit: 50, groupBy: 'none', status: 'draft' } as never })).items[0]!
    await client.call('specs.testCases.update', { params: { ...s.org, caseId: third.id }, body: { version: third.version, status: 'active' } })
    await expect(chip(page, 3)).toHaveText('1 test, 1 not run yet')
    await s.run({ [first.id]: 'pass', [second.id]: 'fail', [third.id]: 'pass' })
    for (const shown of [page, tab]) await expect(chips(shown)).toHaveText(['1 test', '1 test, 1 failed', '1 test'])
    // Nothing is ticked by itself
    await expect(page.locator('[data-ticked]')).toHaveCount(0)
    expect((await s.item('SHOP-1')).ticks ?? []).toEqual([])

    // The person ticks: from the offer, and with the circle; both tabs show it, and so does a reload
    await expect(line(page, 1).locator('[data-item-passed]')).toContainText('Test passed today')
    await line(page, 1).getByRole('button', { name: en('specs.workItems.lines.tickNow') }).click()
    await expect(tick(page, 1)).toHaveAttribute('aria-checked', 'true')
    await expect(line(page, 1).locator('[data-item-passed]')).toHaveCount(0)
    await tick(page, 3).click()
    await expect(tick(tab, 3)).toHaveAttribute('aria-checked', 'true')
    await expect.poll(async () => (await s.item('SHOP-1')).ticks?.map((one) => one.text)).toEqual([LINES[0], LINES[2]])
    await reloadShown(page, team, chips(page).first())
    await expect(tick(page, 1)).toHaveAttribute('aria-checked', 'true')
    await expect(tick(page, 1)).toHaveAttribute('title', /^Ticked by /)
    await tick(page, 3).click()
    await expect(tick(page, 3)).toHaveAttribute('aria-checked', 'false')
    await page.locator('[data-item-fold="history"]').getByRole('button').first().click()
    await expect(page.locator('[data-item-history]')).toContainText('ticked line 1 of Done when')
    await expect(page.locator('[data-item-history]')).toContainText('took the tick off line 3 of Done when')
    await tab.close()

    // From the failed line to its evidence: two presses
    await chip(page, 2).click()
    const row = openOf(page, 2).locator(`[data-line-test="${second.key}"]`)
    await expect(row).toContainText('Staging, 2.4.1')
    await expectNoSeriousViolations(page)
    await row.locator('[data-line-test-evidence]').click()
    await expect(page).toHaveURL(/\/tests\/runs\/[^?]+\?execution=/)
    await expect(page.getByText('Numbers are compared').first()).toBeVisible()
  })

  test('a test is linked, taken off and said to fit; a line in other words keeps its tests and loses its tick; a test may check three lines', async ({ browser, specsTeam }) => {
    test.setTimeout(180_000)
    const s = await shop(await specsTeam(browser, TEAM))
    await s.make({ title: 'Merge', description: { acceptance: LINES } })
    const one = await s.aTest('Both baskets are merged')
    await s.aTest('Numbers are compared')
    const { page } = s.team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, s.team, `${s.list}?sheet=item:SHOP-1`, chips(page).first())
    // Three lines, one test
    for (const n of [1, 2, 3]) {
      await chip(page, n).click()
      await openOf(page, n).locator('[data-line-link]').click()
      await expect(openOf(page, n).getByRole('searchbox')).toBeFocused()
      await page.keyboard.type(n === 1 ? 'both' : one.key)
      const found = openOf(page, n).locator('[data-line-link-test]')
      await expect(found).toHaveCount(1)
      await found.dblclick()
      await expect(chip(page, n)).toHaveText('1 test, 1 not run yet')
      await expect(openOf(page, n).locator('[data-line-test]')).toHaveCount(1)
      await expect(openOf(page, n).getByText(en('specs.workItems.lines.noneFound'))).toBeVisible()
      // Escape closes the search, then nothing more: the sheet stays
      await page.keyboard.press('Escape')
      await expect(openOf(page, n).locator('[data-line-linking]')).toHaveCount(0)
      await expect(page.locator('[data-side-sheet]')).toBeVisible()
      await expect(openOf(page, n)).toHaveCount(1)
      await chip(page, n).click()
      await expect(openOf(page, n)).toHaveCount(0)
    }
    await chip(page, 3).click()
    await openOf(page, 3).locator('[data-line-test-off]').click()
    await expect(chip(page, 3)).toHaveText('No test')

    // Worded anew by somebody else: the tests stay and are to check, the tick is of the old words
    await tick(page, 1).click()
    await expect(tick(page, 1)).toHaveAttribute('aria-checked', 'true')
    await s.change('SHOP-1', { description: { acceptance: ['No basket and no voucher is lost', ...LINES.slice(1)] } })
    await expect(line(page, 1)).toContainText('voucher')
    await expect(tick(page, 1)).toHaveAttribute('aria-checked', 'false')
    await expect(chip(page, 1)).toHaveText('1 test, 1 to check')
    await chip(page, 1).click()
    await openOf(page, 1).locator('[data-line-test-fits]').click()
    await expect(chip(page, 1)).toHaveText('1 test, 1 not run yet')
    await expect(openOf(page, 1).locator('[data-line-test-fits]')).toHaveCount(0)

    // The line changed while the page did not hear of it: nothing is stored for the old words, and it says so
    await page.route(/\/spec-projects\/[^/]+\/events/, (route) => route.abort())
    await page.route(/\/line-tests$/, async (route) => {
      await s.change('SHOP-1', { description: { acceptance: ['No basket is lost at all', ...LINES.slice(1)] } })
      await route.fallback()
    }, { times: 1 })
    s.team.people[EDDIE]!.consoleGuard.allow(/ERR_FAILED|status of 409/)
    await openOf(page, 1).locator('[data-line-test-off]').click()
    await expect(page.getByText(en('specs.workItems.lines.reworded'))).toBeVisible()
    await expect(line(page, 1)).toContainText('at all')
    await expect(chip(page, 1)).toHaveText('1 test, 1 to check')
  })

  test('a Viewer reads; tests switched off leave no gap; a failing and a slow answer; two presses tick once', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const s = await shop(await specsTeam(browser, TEAM))
    const target = await editorSpec(s.team, {}, 'CRIT')
    await seedDocument(s.team, target.documents.requirements!, '# Requirements Document\n\n## Requirements\n\n### Requirement 1: Baskets\n\n#### Acceptance Criteria\n\n1. WHEN a customer signs in THE SYSTEM SHALL merge the baskets\n2. WHEN a merge fails THE SYSTEM SHALL keep the basket\n')
    for (const [email, role] of [[EDDIE, 'editor'], [VICTOR, 'viewer']] as const) await addProjectMember(s.team, target.project.id, email, role)
    const at = { ...s.org, projectId: target.project.id }
    const { key } = await s.client.call('specs.workItems.create', { params: at, body: { title: 'With criteria', specId: target.spec.id, requirementIds: ['1.1', '1.2'], description: { acceptance: ['It is quick'] } } })
    const { testCase } = await s.client.call('specs.testCases.create', { params: at, body: { title: 'Merged', status: 'active', steps: [{ action: 'Sign in', expected: 'Merged' }], criteria: [`${target.spec.slug}:1.1`] } }, { idempotencyKey: randomUUID() })
    const path = specsPaths.item(s.team.orgSlug, 'CRIT', key)
    const criterion = (page: Page, id: string) => page.locator(`[data-item-criterion="${id}"]`)
    // The test of a criterion of the requirements is the item's too
    const viewer = s.team.people[VICTOR]!.page
    await openShown(viewer, s.team, path, chips(viewer).first())
    await expect(chips(viewer)).toHaveText(['No test', '1 test, 1 not run yet', 'No test'])
    await expect(viewer.locator('[data-item-tick], [data-item-draft-tests]')).toHaveCount(0)
    await criterion(viewer, '1.1').locator('[data-line-tests]').click()
    await expect(viewer.locator(`[data-line-test="${testCase.key}"]`)).toBeVisible()
    await expect(viewer.locator('[data-line-link], [data-line-test-off], [data-line-draft]')).toHaveCount(0)

    const { page, consoleGuard } = s.team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    // It fails: the lines stand, one sentence says so, and Try again reads them
    // 503: what the test answers. 403: asked before the page heard that tests are switched off
    for (const person of [consoleGuard, s.team.people[VICTOR]!.consoleGuard]) person.allow(/status of (403|503)/)
    await page.route(/\/api\/.*\/line-tests/, (route) => route.fulfill({ status: 503, json: { error: { code: 'service_unavailable', message: 'Later' } } }))
    await openShown(page, s.team, path, page.locator('[data-item-tests-failed]'))
    await expect(page.locator('[data-item-tests-failed]')).toHaveCount(1)
    await expect(page.locator('.item-chip')).toHaveCount(0)
    await expect(line(page, 1)).toContainText('It is quick')
    await page.unroute(/\/api\/.*\/line-tests/)
    await page.locator('[data-item-tests-failed]').getByRole('button').click()
    await expect(chips(page)).toHaveCount(3)
    // Everything takes three seconds: a place for each chip, and a tick that shows at once and is sent once
    const sent: string[] = []
    await page.route(/\/api\/.*(\/line-tests|\/ticks$)/, async (route) => {
      if (route.request().method() === 'PUT') sent.push(route.request().postData()!)
      await new Promise((done) => setTimeout(done, 3_000))
      await route.fallback()
    })
    await reloadShown(page, s.team, page.locator('.item-chip[data-waiting]').first())
    await expect(page.locator('.item-chip[data-waiting]')).toHaveCount(3)
    // Pressed before the tests are there: they open when they come, and the focus stays
    await criterion(page, '1.1').locator('.item-chip').click()
    await tick(page, 1).dblclick()
    await expect(tick(page, 1)).toHaveAttribute('aria-checked', 'true')
    await expect(tick(page, 1)).toHaveAttribute('aria-busy', 'true')
    await expect(chips(page)).toHaveCount(3)
    await expect(tick(page, 1)).not.toHaveAttribute('aria-busy', 'true')
    await expect(tick(page, 1)).toHaveAttribute('aria-checked', 'true')
    expect(sent).toHaveLength(1)
    await expect(page.locator(`[data-line-test="${testCase.key}"]`)).toBeVisible()
    await expect(page.locator('[data-line-tests-open]')).toHaveCount(1)
    await page.unroute(/\/api\/.*(\/line-tests|\/ticks$)/)

    // Switched off for the organisation: no chips, no gap, and a person can tick all the same
    await setFlag('specs.tests', '--deny-org', s.team.orgSlug)
    try {
      await expect(async () => {
        await reloadShown(page, s.team, itemOf(page, key))
        await expect(page.locator('.item-chip, [data-item-tests-failed], [data-item-draft-tests]')).toHaveCount(0, { timeout: 2_000 })
      }).toPass({ timeout: 60_000 })
      const [words, whole] = [(await line(page, 1).locator('.item-line-text').boundingBox())!, (await line(page, 1).boundingBox())!]
      expect(whole.x + whole.width - words.x - words.width).toBeLessThanOrEqual(10)
      await criterion(page, '1.1').locator('[data-item-tick]').click()
      await expect(criterion(page, '1.1').locator('[data-item-tick]')).toHaveAttribute('aria-checked', 'true')
    } finally {
      await setFlag('specs.tests', '--remove-deny-org', s.team.orgSlug)
    }
  })

  test('before Done the lines without a test or with a failed one are named: on the page, in the table, on the board, for several', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const s = await shop(await specsTeam(browser, TEAM))
    for (const title of ['Merge', 'Table', 'Board', 'One of many', 'Nothing to say']) await s.make({ title, status: 'in_review', ...(title === 'Nothing to say' ? {} : { description: { acceptance: LINES.slice(0, 2) } }) } as never)
    const failed = await s.aTest('Both baskets are merged')
    for (const key of ['SHOP-1', 'SHOP-2', 'SHOP-3', 'SHOP-4']) await s.link(key, LINES[0]!, [failed.id])
    await s.run({ [failed.id]: 'fail' })
    const both = [en('specs.workItems.doneWaits.lineFailed', { line: LINES[0]! }), noTest(LINES[1]!)]
    const { page } = s.team.people[EDDIE]!
    await page.setViewportSize({ width: 2400, height: 1000 })

    await test.step('on the page: Cancel leaves it, anyway sets it', async () => {
      await openShown(page, s.team, s.path('SHOP-1'), chips(page).first())
      await itemField(page, 'status').selectOption('done')
      await expect(done(page).getByRole('listitem')).toHaveText(both)
      await expect(done(page)).toContainText(en('specs.workItems.doneWaits.linesTitle', { key: 'SHOP-1' }))
      await expectNoSeriousViolations(page)
      await done(page).getByRole('button', { name: en('common.cancel') }).click()
      expect((await s.item('SHOP-1')).status).toBe('in_review')
      // A ticked line without a test is a person's word; a failed test is named all the same
      await tick(page, 1).click()
      await tick(page, 2).click()
      await expect.poll(async () => (await s.item('SHOP-1')).ticks ?? []).toHaveLength(2)
      await itemField(page, 'status').selectOption('done')
      await expect(done(page).getByRole('listitem')).toHaveText(both.slice(0, 1))
      await done(page).getByRole('button', { name: en('specs.workItems.doneWaits.confirm') }).click()
      await expect.poll(async () => (await s.item('SHOP-1')).status).toBe('done')
    })
    const cell = (key: string) => page.locator(`[data-work-item-row="${key}"] [data-cell-edit="status"], [data-row-key="${key}"] [data-cell-edit="status"]`)
    await test.step('in the list, where the state is text until it is pressed', async () => {
      const state = page.locator('[data-work-item-row="SHOP-2"] [data-cell="status"]')
      await openShown(page, s.team, s.list, state)
      await state.click()
      await state.locator('select').selectOption('done')
      await expect(done(page).getByRole('listitem')).toHaveText(both)
      await done(page).getByRole('button', { name: en('common.cancel') }).click()
      await expect(state).toHaveText(en('specs.workItems.status.inReview'))
      expect((await s.item('SHOP-2')).status).toBe('in_review')
    })
    await test.step('in the table; an item without lines is not asked for', async () => {
      await openShown(page, s.team, `${s.list}?look=table`, cell('SHOP-2'))
      await cell('SHOP-2').selectOption('done')
      await expect(done(page).getByRole('listitem')).toHaveText(both)
      await done(page).getByRole('button', { name: en('common.cancel') }).click()
      await expect(cell('SHOP-2')).toHaveValue('in_review')
      await cell('SHOP-5').selectOption('done')
      await expect.poll(async () => (await s.item('SHOP-5')).status).toBe('done')
      await expect(done(page)).toHaveCount(0)
    })
    await test.step('for several at once, each line with its item', async () => {
      for (const key of ['SHOP-2', 'SHOP-4']) await page.getByRole('checkbox', { name: new RegExp(key) }).check()
      await page.locator('[data-bulk-field="status"]').selectOption('done')
      await page.locator('[data-bulk-apply]').click()
      await expect(done(page).getByRole('listitem')).toHaveText(['SHOP-2', 'SHOP-4'].flatMap((key) => both.map((what) => en('specs.workItems.doneWaits.ofItem', { key, what }))))
      await done(page).getByRole('button', { name: en('specs.workItems.doneWaits.confirm') }).click()
      await expect.poll(async () => (await s.item('SHOP-4')).status).toBe('done')
    })
    await test.step('on the board: Cancel puts the card back', async () => {
      const [card, column] = [page.locator('[data-board-card="SHOP-3"]'), page.locator('[data-column-cards="done"]')]
      await openShown(page, s.team, `${s.list}/board`, card)
      if ((await column.count()) === 0) await page.locator('[data-board-column="done"]').getByRole('button').first().click()
      await expect(column.locator('[data-board-card]')).toHaveCount(4)
      await dragInSteps(page, card, column)
      await expect(done(page).getByRole('listitem')).toHaveText(both)
      await done(page).getByRole('button', { name: en('common.cancel') }).click()
      await expect(page.locator('[data-column-cards="in_review"] [data-board-card="SHOP-3"]')).toBeVisible()
      expect((await s.item('SHOP-3')).status).toBe('in_review')
    })
  })

  test('what a cloud run found in the running application stands at each line: it offers the tick, is no warning, and is known before Done', async ({ browser, specsTeam, fakeGithub }) => {
    test.setTimeout(240_000)
    const s = await shop(await specsTeam(browser, TEAM))
    const repository = (await fakeGithub.installApp(s.team.org, { repositories: ['shop-demo'] })).repositories[0]!
    const item = await s.make({ title: 'Merge', status: 'in_review', description: { acceptance: LINES } } as never)
    const [run, workspace] = [randomUUID(), randomUUID()]
    const by = userIdOf(s.team, EDDIE)
    const says = (results: readonly string[]) => JSON.stringify(LINES.map((text, i) => ({ line: i + 1, text, result: results[i], sentence: `Two devices were used for line ${i + 1}.` }))).replaceAll("'", "''")
    // the rows that a finished run leaves (`handoff/tries.ts`), without the containers that a real one needs
    await systemSql([
      `insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider) values ('${workspace}', '${s.team.orgId}', 'cowork', '${by}', 'interactive', 'stopped', 'stopped', 'fake')`,
      `insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, budget_usd, status, round, finished_at) values ('${run}', '${s.team.orgId}', '${s.projectId}', '${item.id}', '${workspace}', '${repository.id}', '${by}', 5, 'finished', 1, now())`,
      `insert into work_item_run_steps (org_id, run_id, round, step, state) values ('${s.team.orgId}', '${run}', 1, 'try', 'failed')`,
      `insert into work_item_run_tries (org_id, run_id, round, time, state, kind, lines, tried_at) values ('${s.team.orgId}', '${run}', 1, 1, 'tried', 'web', '${says(['holds', 'does_not_hold', 'could_not_try'])}'::jsonb, now() - interval '2 hours')`,
    ])
    const { page } = s.team.people[EDDIE]!
    const tried = (n: number, on = page) => line(on, n).locator('[data-item-tried]')
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, s.team, s.path(item.key), chips(page).first())

    await test.step('held, did not hold, and nothing where nobody could try', async () => {
      await expect(tried(1)).toHaveAttribute('data-item-tried', 'holds')
      await expect(tried(1)).toContainText('Held when Cowork tried it in the app, 2 hours ago')
      await expect(tried(2)).toContainText('Did not hold when Cowork tried it in the app, 2 hours ago')
      await expect(tried(3)).toHaveCount(0)
      // what was tried is not "No test": the line below says what came of it
      await expect(chips(page)).toHaveText(['Tried in the app', 'Tried in the app', 'No test'])
      expect(await chips(page).evaluateAll((all) => all.map((one) => one.getAttribute('data-tone')))).toEqual(['plain', 'missing', 'missing'])
      await expect(page.locator('[data-item-draft-tests]')).toHaveAttribute('data-item-draft-tests', '2')
      expect(await page.locator('[data-item-tick][aria-checked="true"]').count()).toBe(0)
      await chip(page, 1).click()
      await expect(openOf(page, 1).locator('[data-line-tried-seen]')).toHaveText('What Cowork saw in the app: Two devices were used for line 1.')
      await expect(openOf(page, 1)).toContainText(en('specs.workItems.lines.noTestTried'))
      await chip(page, 1).click()
    })
    await test.step('at every width, light and dark, and in the sheet', async () => {
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        for (const width of [1440, 390, 320]) {
          await page.setViewportSize({ width, height: 900 })
          for (const address of [s.path(item.key), `${s.list}?sheet=item:${item.key}`]) {
            await openShown(page, s.team, address, tried(2))
            expect(await sideways(page), `${colorScheme}, ${address} at ${width}`).toBeLessThanOrEqual(0)
          }
          await expectNoSeriousViolations(page)
        }
      }
      await page.emulateMedia({ colorScheme: null })
      await page.setViewportSize({ width: 1440, height: 900 })
      await openShown(page, s.team, s.path(item.key), tried(1))
    })
    await test.step('before Done: the line that did not hold and the one that nothing checked, not the one that held', async () => {
      await itemField(page, 'status').selectOption('done')
      await expect(done(page).getByRole('listitem')).toHaveText([en('specs.workItems.doneWaits.lineWrong', { line: LINES[1]! }), noTest(LINES[2]!)])
      await done(page).getByRole('button', { name: en('common.cancel') }).click()
    })
    await test.step('the way to the run; and the tick is a person\'s', async () => {
      await tried(2).getByRole('link', { name: en('specs.workItems.lines.triedSee') }).click()
      await expect(page).toHaveURL((url) => url.pathname === `${s.path(item.key)}/runs/${run}`)
      await expect(page.locator('[data-run-done-when]')).toContainText('Two devices were used for line 2.')
      await page.goBack()
      await expect(tried(2).getByRole('button')).toHaveCount(0)
      await tried(1).getByRole('button', { name: en('specs.workItems.lines.tickNow') }).click()
      await expect(tick(page, 1)).toHaveAttribute('aria-checked', 'true')
      await expect(tried(1)).toHaveCount(0)
      await expect.poll(async () => (await s.item(item.key)).ticks?.map((one) => one.text)).toEqual([LINES[0]])
    })
    await test.step('a Viewer reads it and is offered nothing', async () => {
      const viewer = s.team.people[VICTOR]!.page
      await openShown(viewer, s.team, s.path(item.key), tried(2, viewer))
      await expect(tried(2, viewer).getByRole('link')).toHaveCount(1)
      await expect(viewer.locator('[data-item-tried] button, [data-item-draft-tests]')).toHaveCount(0)
    })
    await test.step('all of them held: nothing is left to draft or to ask before Done', async () => {
      await systemSql([
        `update work_item_run_tries set lines = '${says(['holds', 'holds', 'holds'])}'::jsonb, tried_at = now() where run_id = '${run}'`,
        `update work_item_run_steps set state = 'done' where run_id = '${run}'`,
      ])
      await reloadShown(page, s.team, tried(3))
      await expect(page.locator('[data-item-draft-tests]')).toHaveCount(0)
      expect(await chips(page).evaluateAll((all) => all.map((one) => one.getAttribute('data-tone')))).toEqual(['plain', 'plain', 'plain'])
      await itemField(page, 'status').selectOption('done')
      await expect.poll(async () => (await s.item(item.key)).status).toBe('done')
      await expect(done(page)).toHaveCount(0)
    })
  })

  test('it fits at 1440, 1280, zoomed, 390 and 320 pixels, light and dark, with the tests open; a thumb meets every button', async ({ browser, specsTeam }) => {
    test.setTimeout(300_000)
    const s = await shop(await specsTeam(browser, TEAM))
    await s.make({ title: 'Merge', description: { acceptance: [...LINES, `A line with a very long address https://shop.example.test/${'x'.repeat(90)} and with many words after it, so that it takes more than one line at every width`] } })
    const cases = [await s.aTest('Both baskets are merged', { item: 'SHOP-1', line: LINES[0]! }), await s.aTest(`Numbers ${'compared'.repeat(20)}`, { item: 'SHOP-1', line: LINES[1]! }), await s.aTest('Numbers again', { item: 'SHOP-1', line: LINES[1]! })]
    await s.run({ [cases[0]!.id]: 'pass', [cases[1]!.id]: 'fail', [cases[2]!.id]: 'blocked' })
    const { page } = s.team.people[EDDIE]!
    await closeMessages(page)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      for (const [width, height] of [[1440, 900], [1280, 800], [720, 450], [390, 844], [320, 640]] as const) {
        await page.setViewportSize({ width, height })
        for (const address of [s.path('SHOP-1'), `${s.list}?sheet=item:SHOP-1`]) {
          await openShown(page, s.team, address, chips(page).first())
          await chip(page, 2).click()
          await openOf(page, 2).locator('[data-line-link]').click()
          await expect(openOf(page, 2).locator('[data-line-linking]')).toBeVisible()
          expect(await sideways(page), `${colorScheme}, ${address} at ${width}`).toBeLessThanOrEqual(0)
          const wrong = await page.locator('[data-item-criteria]').evaluate((at) => {
            const box = at.getBoundingClientRect()
            const shown = [...at.querySelectorAll<HTMLElement>('*')].filter((one) => one.getClientRects().length > 0 && !one.closest('.sr-only'))
            return shown.filter((one) => one.getBoundingClientRect().right > box.right + 2).map((one) => `${one.tagName}.${one.className}`.slice(0, 90)).slice(0, 5)
          })
          expect(wrong, `${colorScheme}, ${address} at ${width}`).toEqual([])
        }
        if (width === 1440 || width === 390) await expectNoSeriousViolations(page)
      }
    }
    const phone = await browser.newContext({ storageState: await s.team.people[EDDIE]!.context.storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: new URL(page.url()).origin })
    const small = await phone.newPage()
    await small.goto(s.path('SHOP-1'))
    await chip(small, 2).tap()
    const tiny = await small.locator('[data-item-criteria]').evaluate((at) => [...at.querySelectorAll<HTMLElement>('button')].map((one) => {
      const [box, more] = [one.getBoundingClientRect(), getComputedStyle(one, '::after')]
      // The circle takes a press a little outside of itself
      const reach = one.classList.contains('item-tick') ? -2 * parseFloat(more.top) : 0
      return { name: one.outerHTML.slice(0, 90), height: box.height + reach }
    }).filter(({ height }) => height < 32).map(({ name, height }) => `${Math.round(height)} ${name}`))
    expect(tiny).toEqual([])
    await phone.close()
  })

  test('Run in cloud stays where it is when the tests of the lines are read, whether a line has none or all have one, and a press that is on its way arrives', async ({ browser, specsTeam }) => {
    test.setTimeout(120_000)
    const s = await shop(await specsTeam(browser, [TEAM[0]!]))
    const without = await s.make({ title: 'Merge two baskets', status: 'ready', description: { acceptance: [LINES[0]!] } })
    const covered = await s.make({ title: 'Keep the basket', status: 'ready', description: { acceptance: [LINES[1]!] } })
    await s.aTest('Merging a basket', { item: covered.key, line: LINES[1]! })
    const { page } = s.team.people[EDDIE]!
    const run = page.locator('[data-run-in-cloud="run"]')
    const middle = async () => {
      const box = (await run.boundingBox())!
      return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }
    }
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      for (const { key } of [without, covered]) {
        let answer = () => {}
        const held = new Promise<void>((done) => { answer = done })
        await page.route(/\/api\/.*\/line-tests/, async (route) => {
          await held
          await route.fallback()
        })
        await openShown(page, s.team, s.path(key), run)
        await expect(page.locator('.item-chip[data-waiting]')).toHaveCount(1)
        const before = await middle()
        // the button is held down while the answer comes
        await page.mouse.move(before.x, before.y)
        await page.mouse.down()
        answer()
        await expect(chips(page)).toHaveText([key === without.key ? 'No test' : '1 test, 1 not run yet'])
        await expect(page.locator('[data-item-draft-tests]')).toHaveCount(key === without.key ? 1 : 0)
        expect(await middle(), `${key} at ${width}`).toEqual(before)
        await page.mouse.up()
        await expect(page.locator('dialog[data-settings-dialog="run-in-cloud"]')).toBeVisible()
        await page.unroute(/\/api\/.*\/line-tests/)
      }
    }
  })
})
