/**
 * TST-1.2's Tests tab on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - Create and edit: an Editor's create dialog checks the fields before sending anything, and a double click makes one
 *   case; on the case's page the title is changed with the keyboard alone, the status saved, an acceptance criterion
 *   picked with its text, a work item linked by a key typed in lower case, a file attached, a member mentioned, and the
 *   history unfolded. Titles in other scripts and emoji come back as written. A Commenter may only comment; a Viewer
 *   reads the same page without a control; someone of another organisation gets the not-found page. axe on the list,
 *   the dialog and the case page.
 * - The list: the search, the filters and the grouping live in the address (reload and Back keep them); groups fold one
 *   by one and all at once; a bulk change is all or nothing (a case deleted meanwhile is named, unticked, and the
 *   change applied again does the rest); Delete asks first. At 320 px the page does not scroll sideways and axe finds
 *   nothing serious.
 * - Two people at once: with the project's event stream cut (so the page does not read the case again by itself), a
 *   change made meanwhile answers 409, the page keeps the person's change and "Reload and apply my change again" saves
 *   it over the other; a case deleted meanwhile turns the page into not found. With `specs.tests` off for the
 *   organisation the tab is gone and the list says Tests are off; on again, it is back.
 * - Test runs (TST-3.3): **Select all** takes the five Active cases and says it skipped the Draft one (a Deprecated
 *   case is not offered), and a double click makes one run of five Untested executions. Pass moves to the tester's next
 *   Untested execution; Fail is refused without a comment and saved with one and a screenshot; Untested asks first,
 *   naming what it clears, and clears the comment and the evidence. Editing a case after the run started leaves the
 *   copied steps and says the case changed. Two executions go to another tester at once. A Viewer reads the run and its
 *   evidence without a control; another organisation gets not found; an editor who is not the run's owner may not end
 *   it (403). **End run** names the counts, locks the run (a later change answers 409 `run_completed`), and the CSV
 *   holds every execution although the page was filtered, with a formula comment as text. The case's page lists the
 *   run. At 320 px the actions are in the "…" menu and nothing scrolls sideways; axe on each page; with `specs.tests`
 *   off the runs list says Tests are off.
 */
import type { Page } from '@playwright/test'
import type { TestCase, TestCaseSummary } from '@nexgile/platform-client'
import { readFile } from 'node:fs/promises'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { clientOf, expect, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorSpec, seedDocument, SPEC_NAME, type EditorSpec } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'owner@globex.test'

const REQUIREMENTS = `# Requirements: ${SPEC_NAME}

## Requirement 1: Switch the theme

**User Story:** As a reader, I want a dark theme, so that the page is easy on my eyes at night.

### Acceptance Criteria

1. WHEN the reader presses the toggle THE SYSTEM SHALL switch to the dark theme
2. THE SYSTEM SHALL remember the choice for 30 days
`

const testsUrl = (team: SpecsTeam, key: string, search = '') => `${specsPaths.project(team.orgSlug, key)}/tests${search}`
const caseUrl = (team: SpecsTeam, key: string, n: number) => `${specsPaths.project(team.orgSlug, key)}/tests/cases/${n}`
const runsUrl = (team: SpecsTeam, key: string, search = '') => `${specsPaths.project(team.orgSlug, key)}/tests/runs${search}`
const runUrl = (team: SpecsTeam, key: string, runId: string, search = '') => `${specsPaths.project(team.orgSlug, key)}/tests/runs/${runId}${search}`
const row = (page: Page, key: string) => page.locator(`[data-case-row="${key}"]`)
const rows = (page: Page) => page.locator('[data-case-row]')

async function newCase(team: SpecsTeam, target: EditorSpec, body: { title: string; status?: 'draft' | 'active' | 'deprecated'; labels?: string[] }): Promise<TestCase> {
  const answer = await clientOf(team).call('specs.testCases.create', {
    params: { orgId: team.orgId, projectId: target.project.id },
    body: { steps: [{ action: 'Open the page', expected: 'It shows' }], ...body },
  })
  return answer.testCase
}

async function listed(team: SpecsTeam, target: EditorSpec): Promise<TestCaseSummary[]> {
  return (await clientOf(team).call('specs.testCases.list', { params: { orgId: team.orgId, projectId: target.project.id }, query: { limit: 100 } })).items
}

async function caseOf(team: SpecsTeam, id: string): Promise<TestCase> {
  return (await clientOf(team).call('specs.testCases.get', { params: { orgId: team.orgId, caseId: id } })).testCase
}

async function openCase(page: Page, team: SpecsTeam, key: string, n: number): Promise<void> {
  await page.goto(caseUrl(team, key, n))
  await expect(page.locator(`[data-test-case="TC-${n}"]`)).toBeVisible({ timeout: 15_000 })
}

test('create and edit: the dialog checks first and makes one case; the page edits, links, attaches and mentions; a Commenter comments, a Viewer reads, another organisation gets not found', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: COMMENTER, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const target = await editorSpec(team, { [EDITOR]: 'editor', [COMMENTER]: 'commenter', [VIEWER]: 'viewer' }, 'TS')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  const item = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'Dark theme toggle' } })
  const editor = team.people[EDITOR]!.page

  // the tab, empty
  await editor.goto(specsPaths.project(team.orgSlug, target.project.key))
  await editor.locator('[data-project-tab="tests"]').click()
  await expect(editor).toHaveURL(new RegExp(`/specs/${target.project.key}/tests$`))
  await expect(editor.locator('[data-tests-empty]')).toHaveText(en('specs.tests.list.emptyWriter'))

  // the dialog: nothing is sent while a field is wrong
  let creates = 0
  editor.on('request', (r) => {
    if (r.method() === 'POST' && /\/test-cases$/.test(new URL(r.url()).pathname)) creates++
  })
  await editor.locator('[data-new-case-open]').click()
  const dialog = editor.locator('[data-settings-dialog="new-test-case"]')
  await expect(dialog).toBeVisible()
  await dialog.locator('[data-create-case]').click()
  await expect(dialog.locator('[data-case-check]')).toHaveText(en('specs.tests.new.fixFields'))
  await expect(dialog.locator('[data-case-fault="title"]')).toBeVisible()
  expect(creates).toBe(0)
  await expectNoSeriousViolations(editor)

  const title = 'Dark theme — 深色主题 🌙 stays on after a reload'
  await dialog.locator('[data-case-title-input]').fill(title)
  await dialog.locator('[data-step-action]').fill('Press the **toggle**')
  await dialog.locator('[data-step-expected]').fill('The page turns dark')
  await dialog.locator('[data-step-add]').click()
  await dialog.locator('[data-step="2"] [data-step-action]').fill('Reload the page')
  await dialog.locator('[data-step="2"] [data-step-expected]').fill('It is still dark')
  await dialog.locator('[data-case-labels-input]').fill('smoke, theme, smoke')
  await dialog.locator('[data-create-case]').dblclick()
  await expect(editor.locator('[data-case-created="TC-1"]')).toBeVisible()
  await expect(dialog).toHaveCount(0)
  await expect(rows(editor)).toHaveCount(1)
  const made = await listed(team, target)
  expect(made.map((c) => [c.key, c.title, c.status, c.stepCount, c.labels.map((l) => l.name).sort()])).toEqual([['TC-1', title, 'draft', 2, ['smoke', 'theme']]])
  await expect(row(editor, 'TC-1').locator('[data-case-title]')).toHaveText(title)
  await expectNoSeriousViolations(editor)

  // the case's page
  await editor.locator('[data-case-created="TC-1"] a').click()
  await expect(editor.locator('[data-test-case="TC-1"]')).toBeVisible()
  await expect(editor.locator('[data-case-step]')).toHaveCount(2)
  await expect(editor.locator('[data-case-step="1"] strong')).toHaveText('toggle')

  // the title with the keyboard alone: Escape goes back, Enter saves
  const titleField = editor.locator('[data-case-field="title"]')
  await titleField.focus()
  await editor.keyboard.press('ControlOrMeta+a')
  await editor.keyboard.type('Not this one')
  await editor.keyboard.press('Escape')
  await expect(titleField).toHaveValue(title)
  await editor.keyboard.press('ControlOrMeta+a')
  await editor.keyboard.type('Dark theme stays on')
  await editor.keyboard.press('Enter')
  await expect(editor.locator('[data-test-case="TC-1"]')).toHaveAttribute('data-case-version', '2')
  // leaving the field after Enter does not save it twice
  await editor.keyboard.press('Tab')
  await editor.locator('[data-case-field="status"]').selectOption('active')
  await expect(editor.locator('[data-test-case="TC-1"]')).toHaveAttribute('data-case-version', '3')

  // a criterion with its text, picked from the spec
  await editor.locator('[data-case-spec-pick]').selectOption(target.spec.id)
  const criterion = editor.locator('[data-case-criterion-pick]')
  await expect(criterion.locator('option[value="1.1"]')).toHaveText('1.1 · WHEN the reader presses the toggle THE SYSTEM SHALL switch to the dark theme')
  await criterion.selectOption('1.1')
  await editor.locator('[data-case-criterion-add]').click()
  const ref = `${target.spec.slug}:1.1`
  await expect(editor.locator(`[data-case-criterion="${ref}"]`)).toContainText('switch to the dark theme')
  // a linked criterion is no longer offered
  await expect(criterion.locator('option[value="1.1"]')).toHaveCount(0)

  // a work item by its key, typed in lower case
  await editor.locator('[data-case-item-input]').fill(item.key.toLowerCase())
  await editor.locator('[data-case-item-add]').click()
  await expect(editor.locator(`[data-case-work-item="${item.key}"]`)).toContainText('Dark theme toggle')

  // a file
  await editor.locator('[data-item-attach-input]').setInputFiles({ name: 'dark-theme.log', mimeType: 'text/plain', buffer: Buffer.from('theme=dark\nreloaded=yes\n') })
  await expect(editor.locator('[data-item-attachment]')).toHaveCount(1, { timeout: 30_000 })
  await expect(editor.locator('[data-item-attachment-link]')).toHaveText('dark-theme.log')

  // a comment that mentions the Viewer
  await editor.locator('[data-case-mention-pick]').selectOption(userIdOf(team, VIEWER))
  await editor.locator('[data-case-mention-add]').click()
  await editor.locator('[data-case-comment-input]').pressSequentially('please check it on a phone')
  await editor.locator('[data-case-comment-post]').click()
  await expect(editor.locator('[data-case-comment]')).toHaveCount(1)
  await expect(editor.locator('[data-case-comment-input]')).toHaveValue('')

  // the history, folded until asked
  const logs = editor.locator('[data-case-logs]')
  await expect(logs).toHaveAttribute('aria-expanded', 'false')
  await expect(editor.locator('[data-case-event]').first()).toBeHidden()
  await logs.click()
  await expect(logs).toHaveAttribute('aria-expanded', 'true')
  await expect(editor.locator('[data-case-event="status"]')).toBeVisible()
  await expectNoSeriousViolations(editor)

  const stored = await caseOf(team, made[0]!.id)
  expect([stored.title, stored.status, stored.criteria.map((c) => c.ref), stored.workItems.map((w) => w.key)]).toEqual(['Dark theme stays on', 'active', [ref], [item.key]])

  // a Commenter: no field to change, but the discussion
  const commenter = team.people[COMMENTER]!.page
  await openCase(commenter, team, target.project.key, 1)
  await expect(commenter.locator('[data-case-field]')).toHaveCount(0)
  await expect(commenter.locator('[data-item-attach]')).toHaveCount(0)
  await expect(commenter.locator('[data-case-delete]')).toHaveCount(0)
  await commenter.locator('[data-case-comment-input]').fill('Checked on Firefox: fine')
  // a double press posts one comment
  await commenter.locator('[data-case-comment-post]').dblclick()
  await expect(commenter.locator('[data-case-comment]')).toHaveCount(2)

  // a Viewer: the same page, read only; the file still downloads
  const viewer = team.people[VIEWER]!.page
  await openCase(viewer, team, target.project.key, 1)
  await expect(viewer.locator('[data-case-title]')).toHaveText('Dark theme stays on')
  await expect(viewer.locator('[data-case-field], [data-case-edit], [data-case-comment-input], [data-item-attach], [data-case-delete], [data-case-criterion-picker]')).toHaveCount(0)
  await expect(viewer.locator('[data-item-attachment-link]')).toHaveText('dark-theme.log')
  await expect(viewer.locator('[data-case-comment]')).toHaveCount(2)
  await expectNoSeriousViolations(viewer)
  await viewer.goto(testsUrl(team, target.project.key))
  await expect(rows(viewer)).toHaveCount(1)
  await expect(viewer.locator('[data-new-case-open], [data-case-tick], [data-tests-tick-all]')).toHaveCount(0)

  // a case number that does not exist, and someone of another organisation
  await viewer.goto(caseUrl(team, target.project.key, 99))
  await expect(viewer.getByRole('heading', { name: en('web.shell.notFound.title') })).toBeVisible()
  const outsiderContext = await browser.newContext()
  try {
    const outsider = await outsiderContext.newPage()
    await signInAs(outsider, OUTSIDER)
    await outsider.goto(caseUrl(team, target.project.key, 1))
    await expect(outsider.locator('[data-test-case]')).toHaveCount(0)
    await expect(outsider.getByText('Dark theme stays on')).toHaveCount(0)
  } finally {
    await outsiderContext.close()
  }
})

test('the list: filters in the address, grouping and folding, all-or-nothing bulk changes and a confirmed delete; 320 px', async ({ page, browser, specsTeam, consoleGuard }) => {
  // the bulk change's 404 for the case deleted meanwhile, which the page answers
  consoleGuard.allow(/\/test-cases\/bulk$/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'TL')
  const card = await newCase(team, target, { title: 'Pay by card', status: 'active', labels: ['payments'] })
  const voucher = await newCase(team, target, { title: 'Pay by voucher', labels: ['payments', 'vouchers'] })
  const cart = await newCase(team, target, { title: 'Keep the cart', labels: ['cart'] })

  await page.goto(testsUrl(team, target.project.key))
  await expect(rows(page)).toHaveCount(3)
  await expect(page.locator('[data-tests-total]')).toHaveAttribute('data-tests-total', '3')

  // the search waits for the typing, and lives in the address
  await page.locator('[data-tests-search]').fill('voucher')
  await expect(rows(page)).toHaveCount(1)
  await expect(row(page, 'TC-2')).toBeVisible()
  await expect(page).toHaveURL(/[?&]q=voucher/)
  await page.reload()
  await expect(page.locator('[data-tests-search]')).toHaveValue('voucher')
  await expect(rows(page)).toHaveCount(1)
  await page.locator('[data-tests-search]').fill('TC-3')
  await expect(rows(page)).toHaveCount(1)
  await expect(row(page, 'TC-3')).toBeVisible()
  await page.locator('[data-tests-search]').fill('nothing like this')
  await expect(page.locator('[data-tests-empty]')).toHaveText(en('specs.tests.list.noMatch'))
  await page.locator('[data-tests-clear]').click()
  await expect(rows(page)).toHaveCount(3)
  await page.locator('[data-filter="status"]').selectOption('active')
  await expect(rows(page)).toHaveCount(1)
  await page.locator('[data-tests-clear]').click()

  // grouping, folding one group and all of them; Back from a case keeps it
  await page.locator('[data-filter="group"]').selectOption('status')
  await expect(page).toHaveURL(/[?&]group=status/)
  await expect(page.locator('[data-tests-group="draft"] [data-tests-group-count]')).toHaveText('2')
  await expect(page.locator('[data-tests-group="active"] [data-tests-group-count]')).toHaveText('1')
  const draft = page.locator('[data-tests-group-toggle="draft"]')
  await draft.click()
  await expect(draft).toHaveAttribute('aria-expanded', 'false')
  await expect(row(page, 'TC-2')).toBeHidden()
  await draft.press('Enter')
  await expect(row(page, 'TC-2')).toBeVisible()
  await page.locator('[data-tests-collapse-all]').click()
  await expect(rows(page).first()).toBeHidden()
  await page.locator('[data-tests-expand-all]').click()
  await expect(rows(page)).toHaveCount(3)
  await row(page, 'TC-1').getByRole('link', { name: 'TC-1' }).click()
  await expect(page.locator('[data-test-case="TC-1"]')).toBeVisible()
  await page.goBack()
  await expect(page.locator('[data-filter="group"]')).toHaveValue('status')
  await expect(page.locator('[data-tests-group="draft"]')).toBeVisible()
  await page.locator('[data-filter="group"]').selectOption('none')

  // a bulk change of every case: TC-1 is active already, so two change
  await page.locator('[data-tests-tick-all]').check()
  await expect(page.locator('[data-tests-selected]')).toHaveText(en('specs.tests.bulk.selected_other', { count: 3 }))
  await page.locator('[data-bulk-status]').selectOption('active')
  await page.locator('[data-tests-bulk-apply]').click()
  await expect(page.locator('[data-tests-bulk-result]')).toHaveText(en('specs.tests.bulk.done_other', { count: 2 }))
  expect((await listed(team, target)).map((c) => c.status)).toEqual(['active', 'active', 'active'])
  await expect(page.locator('[data-tests-bulk]')).toHaveCount(0)

  // one of the ticked cases is deleted meanwhile: nothing changes, it is named and unticked; again does the rest
  await page.locator('[data-case-tick="TC-2"]').check()
  await page.locator('[data-case-tick="TC-3"]').check()
  await clientOf(team).call('specs.testCases.delete', { params: { orgId: team.orgId, caseId: cart.id } })
  await page.locator('[data-bulk-labels-add]').fill('regression')
  await page.locator('[data-tests-bulk-apply]').click()
  await expect(page.locator('[data-tests-bulk-result]')).toContainText(en('specs.tests.errors.missing_one', { keys: 'TC-3' }))
  expect((await caseOf(team, voucher.id)).labels.map((l) => l.name)).not.toContain('regression')
  await expect(page.locator('[data-tests-selected]')).toHaveText(en('specs.tests.bulk.selected_one', { count: 1 }))
  await expect(rows(page)).toHaveCount(2)
  await page.locator('[data-bulk-labels-add]').fill('regression')
  await page.locator('[data-tests-bulk-apply]').click()
  await expect(page.locator('[data-tests-bulk-result]')).toHaveText(en('specs.tests.bulk.done_one', { count: 1 }))
  expect((await caseOf(team, voucher.id)).labels.map((l) => l.name).sort()).toEqual(['payments', 'regression', 'vouchers'])

  // delete asks first; Cancel keeps it
  await page.locator('[data-case-tick="TC-1"]').check()
  await page.locator('[data-tests-bulk-delete]').click()
  const confirm = page.locator('[data-settings-dialog="delete-test-cases"]')
  await expect(confirm).toContainText(en('specs.tests.delete.description_one', { keys: 'TC-1' }))
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(confirm).toHaveCount(0)
  await expect(rows(page)).toHaveCount(2)
  await page.locator('[data-tests-bulk-delete]').click()
  await confirm.getByRole('button', { name: en('specs.tests.delete.confirm_one') }).click()
  await expect(page.locator('[data-tests-bulk-result]')).toHaveText(en('specs.tests.bulk.deleted_one', { count: 1 }))
  await expect(rows(page)).toHaveCount(1)
  expect((await listed(team, target)).map((c) => c.id)).toEqual([voucher.id])
  expect(card.id).not.toBe(voucher.id)

  // the Editor may change cases but not delete them
  const editor = team.people[EDITOR]!.page
  await editor.goto(testsUrl(team, target.project.key))
  await editor.locator('[data-case-tick="TC-2"]').check()
  await expect(editor.locator('[data-tests-bulk-apply]')).toBeVisible()
  await expect(editor.locator('[data-tests-bulk-delete]')).toHaveCount(0)

  // 320 px wide
  await page.setViewportSize({ width: 320, height: 800 })
  await page.reload()
  await expect(rows(page)).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expectNoSeriousViolations(page)
  await openCase(page, team, target.project.key, 2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expectNoSeriousViolations(page)
})

test('two people at once: a 409 keeps the change and applies it again; a case deleted meanwhile is not found; the kill switch hides the tab', async ({ page, browser, specsTeam, consoleGuard }) => {
  // the list's 403 feature_disabled while Tests are off, which the page answers
  consoleGuard.allow(/\/spec-projects\/[0-9a-f-]+\/test-cases\?limit=100$/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'TC')
  const first = await newCase(team, target, { title: 'Sign in with a passkey' })
  const second = await newCase(team, target, { title: 'Sign out everywhere' })
  const editor = team.people[EDITOR]!.page
  // without the project's events the page does not read the case again by itself
  await editor.route('**/spec-projects/*/events', (route) => route.abort())
  team.people[EDITOR]!.consoleGuard.allow(/events|ERR_FAILED|net::/)
  // the 409 of the change made meanwhile and the 404 of the deleted case, which the page answers
  team.people[EDITOR]!.consoleGuard.allow(/\/test-cases\/[0-9a-f-]+$/)

  await openCase(editor, team, target.project.key, 1)
  await expect(editor.locator('[data-test-case="TC-1"]')).toHaveAttribute('data-case-version', '1')
  await clientOf(team).call('specs.testCases.update', { params: { orgId: team.orgId, caseId: first.id }, body: { version: 1, title: 'Sign in with a passkey or a code' } })
  await editor.locator('[data-case-field="status"]').selectOption('deprecated')
  const problem = editor.locator('[data-case-problem="conflict"]')
  await expect(problem).toContainText(en('specs.tests.errors.versionConflict'))
  await problem.locator('[data-case-reload-apply]').click()
  await expect(editor.locator('[data-test-case="TC-1"]')).toHaveAttribute('data-case-version', '3')
  await expect(problem).toHaveCount(0)
  await expect(editor.locator('[data-case-field="title"]')).toHaveValue('Sign in with a passkey or a code')
  await expect(editor.locator('[data-case-deprecated]')).toBeVisible()
  const now = await caseOf(team, first.id)
  expect([now.title, now.status, now.version]).toEqual(['Sign in with a passkey or a code', 'deprecated', 3])

  // the case is deleted while it is open: the next save shows not found
  await openCase(editor, team, target.project.key, 2)
  await clientOf(team).call('specs.testCases.delete', { params: { orgId: team.orgId, caseId: second.id } })
  await editor.locator('[data-case-field="status"]').selectOption('active')
  await expect(editor.getByRole('heading', { name: en('web.shell.notFound.title') })).toBeVisible()

  // the kill switch, for this organisation only
  await setFlag('specs.tests', '--deny-org', team.orgSlug)
  try {
    await expect.poll(async () => {
      await page.goto(testsUrl(team, target.project.key))
      await page.locator('[data-case-row], [data-tests-problem]').first().waitFor()
      return (await page.locator('[data-tests-problem]').count()) > 0 ? await page.locator('[data-tests-problem]').getAttribute('data-tests-problem') : null
    }, { timeout: 30_000, message: 'the list says Tests are off' }).toBe('specs.tests.errors.disabled')
    await expect(page.locator('[data-tests-problem]')).toContainText(en('specs.tests.errors.disabled'))
    await expect(page.locator('[data-tests-retry]')).toHaveCount(0)
    // the platform says the flag is off by now (above): once the page has the answer, the tab goes
    await page.goto(specsPaths.project(team.orgSlug, target.project.key))
    await expect(page.locator('[data-project-tab="items"]')).toBeVisible()
    await expect(page.locator('[data-project-tab="tests"]')).toHaveCount(0, { timeout: 15_000 })
  } finally {
    await setFlag('specs.tests', '--remove-deny-org', team.orgSlug)
  }
  await expect.poll(async () => {
    await page.goto(testsUrl(team, target.project.key))
    await page.locator('[data-case-row], [data-tests-problem]').first().waitFor()
    return await rows(page).count()
  }, { timeout: 30_000, message: 'the list is back' }).toBe(1)
  await expect(row(page, 'TC-1')).toBeVisible()
  await expect(page.locator('[data-project-tab="tests"]')).toBeVisible()
})

/** A 1×1 PNG: a screenshot as the evidence check reads it (by its bytes). */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

/** A downloaded CSV's rows after its byte order mark, each split into cells as a spreadsheet reads them (CRLF rows). */
function csvRowsOf(file: string): string[][] {
  expect(file.startsWith('\uFEFF')).toBe(true)
  const text = file.slice(1)
  const out: string[][] = []
  let cells: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      cells.push(cell)
      cell = ''
    } else if (ch === '\r' && text[i + 1] === '\n') {
      cells.push(cell)
      out.push(cells)
      cells = []
      cell = ''
      i++
    } else cell += ch
  }
  return out
}

test('test runs: Select all skips Draft, the next-untested flow, Fail with a screenshot, a confirmed reset, End run locks, the CSV holds every execution; a Viewer reads, another organisation gets not found; 320 px', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.slow()
  // the runs list's 403 feature_disabled while Tests are off, which the page answers
  consoleGuard.allow(/\/test-runs/)
  const OTHER = 'member@acme.test'
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: OTHER, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const target = await editorSpec(team, { [EDITOR]: 'editor', [OTHER]: 'editor', [VIEWER]: 'viewer' }, 'TR')
  const key = target.project.key
  const active: TestCase[] = []
  for (const title of ['Sign in', 'Pay by card', 'Pay by voucher', 'Keep the cart', 'Sign out']) active.push(await newCase(team, target, { title, status: 'active' }))
  await newCase(team, target, { title: 'Draft: dark theme' })
  await newCase(team, target, { title: 'Old checkout', status: 'deprecated' })
  const editor = team.people[EDITOR]!.page
  const editorId = userIdOf(team, EDITOR)

  // the empty list
  await editor.goto(runsUrl(team, key))
  await expect(editor.locator('[data-runs-empty]')).toBeVisible()
  await expectNoSeriousViolations(editor)

  // the dialog checks before sending anything; Select all skips the Draft case, a Deprecated one is not offered
  let creates = 0
  editor.on('request', (r) => {
    if (r.method() === 'POST' && /\/test-runs$/.test(new URL(r.url()).pathname)) creates++
  })
  await editor.locator('[data-new-run-open]').click()
  const dialog = editor.locator('[data-settings-dialog="new-test-run"]')
  await expect(dialog.locator('[data-picker-case]')).toHaveCount(6)
  await expect(dialog.locator('[data-picker-tick="TC-6"]')).toBeDisabled()
  await expect(dialog.locator('[data-picker-case="TC-7"]')).toHaveCount(0)
  await dialog.locator('[data-create-run]').click()
  await expect(dialog.locator('[data-run-check]')).toHaveText(en('specs.tests.runs.new.fixFields'))
  expect(creates).toBe(0)
  await dialog.locator('[data-picker-select-all]').click()
  await expect(dialog.locator('[data-picker-note]')).toHaveAttribute('data-picker-note', '1')
  await expect(dialog.locator('[data-picker-note]')).toHaveText(`${en('specs.tests.picker.allNote_other', { count: 5 })} ${en('specs.tests.picker.skippedDraft_one')}`)
  await expect(dialog.locator('[data-picker-selected]')).toHaveAttribute('data-picker-selected', '5')
  await dialog.locator('[data-run-name-input]').fill('Release 2.4 smoke')
  await dialog.locator('[data-run-environment-input]').fill('staging, build 2.4.1 — 测试 🌙')
  await dialog.locator('[data-run-tester-input]').selectOption(editorId)
  await expectNoSeriousViolations(editor)
  await dialog.locator('[data-create-run]').dblclick()
  await expect(editor.locator('[data-run-created="0"]')).toBeVisible()
  expect(creates).toBe(1)
  const runId = new URL(editor.url()).pathname.split('/').pop()!
  await expect(editor.locator('[data-execution-row]')).toHaveCount(5)
  await expect(editor.locator('[data-run-counts]').first()).toHaveAttribute('data-run-counts', '0/5')
  const made = await clientOf(team).call('specs.testRuns.executions', { params: { orgId: team.orgId, runId }, query: { limit: 100, groupBy: 'none' } })
  expect(made.items.map((x) => [x.caseKey, x.result, x.tester?.id])).toEqual(active.map((c) => [c.key, 'untested', editorId]))
  await expectNoSeriousViolations(editor)

  // Start run, then Pass moves to the tester's next Untested execution
  await editor.locator('[data-run-action="start"]').click()
  await expect(editor.locator('[data-run-started-notice]')).toBeVisible()
  await editor.locator('[data-execution-open="TC-1"]').click()
  await expect(editor.locator('[data-execution="TC-1"]')).toBeVisible()
  await expect(editor).toHaveURL(/[?&]execution=/)
  await expectNoSeriousViolations(editor)
  await editor.locator('[data-record="pass"]').click()
  await expect(editor.locator('[data-execution="TC-2"]')).toBeVisible()
  await expect(editor.locator('[data-run-recorded="TC-1"]')).toContainText(en('specs.tests.execution.next', { key: 'TC-2' }))

  // Fail: refused without a comment (nothing sent), saved with one and a screenshot, then the next one
  let patches = 0
  editor.on('request', (r) => {
    if (r.method() === 'PATCH' && /\/test-executions\//.test(new URL(r.url()).pathname)) patches++
  })
  await editor.locator('[data-record="fail"]').click()
  const form = editor.locator('[data-add-result]')
  await expect(form.locator('[data-add-result-pick="fail"]')).toBeChecked()
  await form.locator('[data-add-result-save]').click()
  await expect(form.locator('[data-case-fault="comment"]')).toBeVisible()
  expect(patches).toBe(0)
  await expect(clientOf(team, team.people[EDITOR]!).call('specs.testExecutions.update', { params: { orgId: team.orgId, executionId: made.items[1]!.id }, body: { version: made.items[1]!.version, result: 'fail' } })).rejects.toMatchObject({ status: 422, code: 'comment_required' })
  await form.locator('[data-add-result-comment]').fill('=HYPERLINK("http://evil.test","open") the card form stays blank')
  await form.locator('[data-item-attach-input]').setInputFiles({ name: 'failure.png', mimeType: 'image/png', buffer: PNG })
  await expect(form.locator('[data-item-attachment]')).toHaveCount(1, { timeout: 30_000 })
  await expectNoSeriousViolations(editor)
  await form.locator('[data-add-result-save]').click()
  await expect(editor.locator('[data-execution="TC-3"]')).toBeVisible()
  await expect(editor.locator('[data-run-recorded="TC-2"]')).toBeVisible()

  // Blocked with a log file, then back to Untested: it asks first and names what it clears; Escape keeps it
  await editor.locator('[data-record="blocked"]').click()
  await form.locator('[data-add-result-comment]').fill('Waiting for the test device')
  await form.locator('[data-item-attach-input]').setInputFiles({ name: 'device.log', mimeType: 'text/plain', buffer: Buffer.from('device=offline\n') })
  await expect(form.locator('[data-item-attachment]')).toHaveCount(1, { timeout: 30_000 })
  await form.locator('[data-add-result-save]').click()
  await expect(editor.locator('[data-execution="TC-4"]')).toBeVisible()
  await editor.goBack()
  await expect(editor.locator('[data-execution]')).toHaveCount(0)
  await editor.locator('[data-execution-open="TC-3"]').click()
  const tc3 = editor.locator('[data-execution="TC-3"]')
  await expect(tc3).toHaveAttribute('data-execution-result', 'blocked')
  await expect(tc3.locator('[data-item-attachment]')).toHaveCount(1)
  await tc3.locator('[data-execution-change]').selectOption('untested')
  const reset = editor.locator('[data-settings-dialog="reset-execution"]')
  await expect(reset.locator('[data-reset-clears]')).toContainText(en('specs.tests.execution.resetClears_one', { result: en('specs.tests.result.blocked'), count: 1 }))
  await expectNoSeriousViolations(editor)
  await editor.keyboard.press('Escape')
  await expect(reset).toHaveCount(0)
  await expect(tc3).toHaveAttribute('data-execution-result', 'blocked')
  await tc3.locator('[data-execution-change]').selectOption('untested')
  await reset.getByRole('button', { name: en('specs.tests.execution.resetConfirm') }).click()
  await expect(tc3).toHaveAttribute('data-execution-result', 'untested')
  await expect(tc3.locator('[data-item-attachment]')).toHaveCount(0)
  await expect(tc3.locator('[data-execution-comment]')).toHaveCount(0)
  const tc3Id = made.items[2]!.id
  const cleared = await clientOf(team).call('specs.testExecutions.get', { params: { orgId: team.orgId, executionId: tc3Id } })
  expect([cleared.execution.result, cleared.execution.comment]).toEqual(['untested', ''])
  expect((await clientOf(team).call('specs.testExecutions.attachments', { params: { orgId: team.orgId, executionId: tc3Id } })).items).toEqual([])
  // the panel stands in place of the table: back to it
  await editor.locator('[data-execution-close]').click()
  await expect(editor.locator('[data-execution-row]')).toHaveCount(5)

  // the case changes after the run started: the execution keeps its copy and says so
  const tc4 = active[3]!
  await clientOf(team).call('specs.testCases.update', { params: { orgId: team.orgId, caseId: tc4.id }, body: { version: tc4.version, steps: [{ action: 'A new step', expected: 'Something else' }, { action: 'Two', expected: 'Three' }] } })
  await editor.locator('[data-execution-open="TC-4"]').click()
  const tc4Panel = editor.locator('[data-execution="TC-4"]')
  await expect(tc4Panel.locator('[data-execution-case-changed]')).toBeVisible()
  await expect(tc4Panel.locator('[data-execution-step]')).toHaveCount(1)
  await expect(tc4Panel.locator('[data-execution-steps]')).toContainText('Open the page')
  await tc4Panel.locator('[data-execution-close]').click()
  await expect(editor.locator('[data-execution-row]')).toHaveCount(5)

  // two executions to another tester at once
  await editor.locator('[data-execution-tick="TC-4"]').check()
  await editor.locator('[data-execution-tick="TC-5"]').check()
  await editor.locator('[data-run-assign-tester]').selectOption(userIdOf(team, OTHER))
  await editor.locator('[data-run-assign-apply]').click()
  await expect(editor.locator('[data-run-assigned="2"]')).toBeVisible()

  // a Viewer reads the run and the evidence without a control; another organisation gets not found
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(runUrl(team, key, runId))
  await expect(viewer.locator('[data-execution-row]')).toHaveCount(5)
  await expect(viewer.locator('[data-execution-tick], [data-run-assign], [data-new-run-open]')).toHaveCount(0)
  expect(await viewer.locator('[data-run-action]').evaluateAll((els) => els.map((x) => x.getAttribute('data-run-action')))).toEqual(['export'])
  await viewer.locator('[data-execution-open="TC-2"]').click()
  const seen = viewer.locator('[data-execution="TC-2"]')
  await expect(seen.locator('[data-execution-comment]')).toContainText('HYPERLINK')
  await expect(seen.locator('[data-item-attachment-link]')).toHaveText('failure.png')
  await expect(seen.locator('[data-record], [data-execution-change], [data-execution-controls], [data-item-attach]')).toHaveCount(0)
  await expectNoSeriousViolations(viewer)
  const outsiderContext = await browser.newContext()
  try {
    const outsider = await outsiderContext.newPage()
    await signInAs(outsider, OUTSIDER)
    await outsider.goto(runUrl(team, key, runId))
    await expect(outsider.getByRole('heading', { name: en('web.shell.notFound.title') })).toBeVisible()
    await expect(outsider.locator('[data-test-run]')).toHaveCount(0)
  } finally {
    await outsiderContext.close()
  }

  // an editor who is not the run's owner may record but not end it
  const other = team.people[OTHER]!.page
  await other.goto(runUrl(team, key, runId))
  await expect(other.locator('[data-execution-row]')).toHaveCount(5)
  expect(await other.locator('[data-run-action]').evaluateAll((els) => els.map((x) => x.getAttribute('data-run-action')))).toEqual(['edit', 'export'])
  await expect(clientOf(team, team.people[OTHER]!).call('specs.testRuns.end', { params: { orgId: team.orgId, runId } })).rejects.toMatchObject({ status: 403 })

  // End run by its owner: the counts first, then the run is locked
  await editor.locator('[data-run-action="end"]').click()
  const end = editor.locator('[data-settings-dialog="end-test-run"]')
  await expect(end.locator('[data-end-counts]')).toContainText('(of 5)')
  await expect(end.locator('[data-end-untested]')).toHaveText(en('specs.tests.run.endUntested_other', { count: 3 }))
  await expectNoSeriousViolations(editor)
  await end.getByRole('button', { name: en('specs.tests.run.endConfirm') }).click()
  await expect(editor.locator('[data-run-ended-notice]')).toBeVisible()
  await expect(editor.locator('[data-run-status="completed"]').first()).toBeVisible()
  expect(await editor.locator('[data-run-action]').evaluateAll((els) => els.map((x) => x.getAttribute('data-run-action')))).toEqual(['export'])
  await expect(editor.locator('[data-execution-tick]')).toHaveCount(0)
  const late = await clientOf(team).call('specs.testExecutions.get', { params: { orgId: team.orgId, executionId: tc3Id } })
  await expect(clientOf(team, team.people[EDITOR]!).call('specs.testExecutions.update', { params: { orgId: team.orgId, executionId: tc3Id }, body: { version: late.execution.version, result: 'pass' } })).rejects.toMatchObject({ status: 409, code: 'run_completed' })

  // the CSV holds every execution although the page shows the passed one only; the formula arrives as text
  await editor.goto(runUrl(team, key, runId, '?result=pass'))
  await expect(editor.locator('[data-execution-row]')).toHaveCount(1)
  const download = editor.waitForEvent('download')
  await editor.locator('[data-run-action="export"]').click()
  const file = await download
  expect(file.suggestedFilename()).toMatch(/\.csv$/)
  const csv = csvRowsOf(await readFile((await file.path())!, 'utf8'))
  expect(csv.map((r) => r[0])).toEqual(['Case', 'TC-1', 'TC-2', 'TC-3', 'TC-4', 'TC-5'])
  expect(csv.map((r) => r[3])).toEqual(['Result', 'Pass', 'Fail', 'Untested', 'Untested', 'Untested'])
  expect(csv[2]![5]).toBe(`'=HYPERLINK("http://evil.test","open") the card form stays blank`)

  // the case's page lists the run with its result, and leads to the execution
  await openCase(editor, team, key, 2)
  await expect(editor.locator('[data-case-run]')).toHaveCount(1)
  await expect(editor.locator('[data-case-run] [data-result="fail"]')).toBeVisible()
  await editor.locator('[data-case-run-link]').click()
  await expect(editor.locator('[data-execution="TC-2"]')).toBeVisible()

  // 320 px: the actions in the "…" menu, nothing scrolls sideways
  await editor.setViewportSize({ width: 320, height: 800 })
  await editor.goto(runUrl(team, key, runId))
  await expect(editor.locator('[data-execution-row]')).toHaveCount(5)
  await expect(editor.locator('[data-run-actions]')).toBeHidden()
  await editor.locator('[data-run-menu] summary').click()
  await expect(editor.locator('[data-run-menu-action="export"]')).toBeVisible()
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await editor.locator('[data-run-menu] summary').click()
  await editor.locator('[data-execution-open="TC-2"]').click()
  await expect(editor.locator('[data-execution="TC-2"]')).toBeVisible()
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expectNoSeriousViolations(editor)
  await editor.goto(runsUrl(team, key))
  await expect(editor.locator('[data-run-row]')).toHaveCount(1)
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expectNoSeriousViolations(editor)

  // the runs list's filters live in the address
  await editor.setViewportSize({ width: 1280, height: 900 })
  await editor.locator('[data-runs-filter="status"]').selectOption('draft')
  await expect(editor.locator('[data-run-row]')).toHaveCount(0)
  await expect(editor).toHaveURL(/[?&]status=draft/)
  await editor.locator('[data-runs-filter="status"]').selectOption('completed')
  await expect(editor.locator('[data-run-row]')).toHaveCount(1)

  // with Tests off for this organisation the runs list says so
  await page.goto(runsUrl(team, key))
  await expect(page.locator('[data-run-row]')).toHaveCount(1)
  await setFlag('specs.tests', '--deny-org', team.orgSlug)
  try {
    await expect.poll(async () => {
      await page.goto(runsUrl(team, key))
      await page.locator('[data-run-row], [data-tests-problem]').first().waitFor()
      return (await page.locator('[data-tests-problem]').count()) > 0 ? await page.locator('[data-tests-problem]').getAttribute('data-tests-problem') : null
    }, { timeout: 30_000, message: 'the runs list says Tests are off' }).toBe('specs.tests.errors.disabled')
  } finally {
    await setFlag('specs.tests', '--remove-deny-org', team.orgSlug)
  }
})
