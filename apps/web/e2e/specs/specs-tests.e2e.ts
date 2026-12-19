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
 * - TST-1.3, the requirements page: each acceptance criterion shows how many Active cases check it, "No test" where
 *   none does; a Draft, a Deprecated and a deleted case do not count. The counts follow a case's changes without a
 *   reload, stay with their criterion while the document is typed in, are no part of the stored document, and open
 *   the list of the criterion's Active cases (Back returns). A Viewer sees them; axe finds nothing serious; with
 *   `specs.tests` off they are gone.
 */
import type { Page } from '@playwright/test'
import type { TestCase, TestCaseSummary } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { holds } from '../support/waits.ts'
import { en } from '../support/session-checks.ts'
import { clientOf, expect, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorSpec, openDocument, seedDocument, SPEC_NAME, untilStored, type EditorSpec } from './support/spec-editor.ts'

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
const row = (page: Page, key: string) => page.locator(`[data-case-row="${key}"]`)
const rows = (page: Page) => page.locator('[data-case-row]')

async function newCase(team: SpecsTeam, target: EditorSpec, body: { title: string; status?: 'draft' | 'active' | 'deprecated'; labels?: string[]; criteria?: string[] }): Promise<TestCase> {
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

const COUNTED = `# Requirements: ${SPEC_NAME}

## Requirement 1: Switch the theme

**User Story:** As a reader, I want a dark theme, so that the page is easy on my eyes at night.

### Acceptance Criteria

1. WHEN the reader presses the toggle THE SYSTEM SHALL switch to the dark theme
2. THE SYSTEM SHALL remember the choice for 30 days

## Requirement 2: Follow the system

### Acceptance Criteria

1. WHEN the system theme changes THE SYSTEM SHALL follow it
2. THE SYSTEM SHALL remember the choice for 30 days
3. WHEN the reader chose a theme THE SYSTEM SHALL keep it over the system's
`

test('the requirements page: a count of Active cases on each criterion, "No test" where none; Draft, Deprecated and deleted cases do not count; live, kept off the document, linked to the list; a Viewer sees them; the kill switch hides them', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const target = await editorSpec(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' }, 'CR')
  await seedDocument(team, target.documents.requirements!, COUNTED)
  const ref = (id: string) => `${target.spec.slug}:${id}`
  const draft = await newCase(team, target, { title: 'Keep the reader\'s theme', criteria: [ref('2.3')] })
  const editor = team.people[EDITOR]!.page
  const count = (page: Page, id: string) => page.locator(`[data-criterion-tests="${id}"]`)
  const words = async (page: Page, id: string) => (await count(page, id).locator('[data-text]').getAttribute('data-text')) ?? ''
  const shown = async (page: Page) => Object.fromEntries(await Promise.all(['1.1', '1.2', '2.1', '2.2', '2.3'].map(async (id) => [id, await words(page, id)] as const)))
  const none = en('specs.tests.counts.none')

  // a Draft case counts for nothing: every criterion says "No test"
  await openDocument(editor, team, target, 'requirements')
  await expect(editor.locator('[data-criterion-tests]')).toHaveCount(5, { timeout: 15_000 })
  expect(await shown(editor)).toEqual({ '1.1': none, '1.2': none, '2.1': none, '2.2': none, '2.3': none })
  await expect(editor.locator('[data-criteria-tests-summary]')).toHaveText(en('specs.tests.counts.summary_other', { count: 5, covered: 0 }))
  await expect(count(editor, '2.3').getByRole('img', { name: en('specs.tests.counts.noneLabel', { id: '2.3' }) })).toBeVisible()
  // each count sits on its criterion's own line
  await expect(editor.locator('li', { has: count(editor, '2.3') })).toContainText('keep it over the system')

  // made Active elsewhere: "1 test" without a reload (the project's events)
  await clientOf(team).call('specs.testCases.update', { params: { orgId: team.orgId, caseId: draft.id }, body: { version: draft.version, status: 'active' } })
  await expect.poll(() => words(editor, '2.3'), { timeout: 15_000 }).toBe('1 test')
  await expect(count(editor, '2.3')).toHaveAttribute('data-test-count', '1')
  await expect(count(editor, '2.3').getByRole('link', { name: en('specs.tests.counts.label_one', { count: 1, id: '2.3' }) })).toBeVisible()
  await expect(editor.locator('[data-criteria-tests-summary]')).toHaveText(en('specs.tests.counts.summary_other', { count: 5, covered: 1 }))

  // a second Active case on 2.3 (and 1.1); a Deprecated one on 1.2 does not count; nor does a Draft
  const second = await newCase(team, target, { title: 'Follow the system theme', status: 'active', criteria: [ref('2.3'), ref('1.1')] })
  await newCase(team, target, { title: 'Old toggle', status: 'deprecated', criteria: [ref('1.2')] })
  await newCase(team, target, { title: 'Not ready', criteria: [ref('2.1')] })
  await expect.poll(() => shown(editor), { timeout: 15_000 }).toEqual({ '1.1': '1 test', '1.2': none, '2.1': none, '2.2': none, '2.3': '2 tests' })

  // typing above a criterion carries its count along; a criterion typed anew gets its own "No test"; neither is stored
  await caretAtEndOf(editor, 'keep it over the system\'s')
  await editor.keyboard.press('Enter')
  await editor.keyboard.type('THE SYSTEM SHALL say which theme is on')
  await expect(count(editor, '2.4')).toHaveAttribute('data-test-count', '0', { timeout: 10_000 })
  await caretAtEndOf(editor, 'Follow the system')
  await editor.keyboard.type(' theme')
  await expect(editor.locator('li', { has: count(editor, '2.3') })).toContainText('keep it over the system')
  expect(await words(editor, '2.3')).toBe('2 tests')
  const stored = await untilStored(team, target.documents.requirements!, (md) => md.includes('say which theme is on') && md.includes('Follow the system theme'), 'the typed criterion')
  expect(stored).not.toContain(none)
  expect(stored).not.toContain('2 tests')
  // the page's text is the document's own (the words are drawn by the style sheet)
  expect(await editor.locator('[data-spec-editor-content]').textContent()).not.toContain(none)

  // the link: the list of the criterion's Active cases; Back returns to the document
  await count(editor, '2.3').getByRole('link').click()
  await expect(editor).toHaveURL(new RegExp(`/specs/${target.project.key}/tests\\?status=active&criterion=${encodeURIComponent(ref('2.3'))}$`))
  await expect(rows(editor)).toHaveCount(2)
  await expect(row(editor, 'TC-1')).toBeVisible()
  await expect(row(editor, 'TC-2')).toBeVisible()
  await expect(editor.locator('[data-filter-chip="criterion"]')).toBeVisible()
  await editor.goBack()
  await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => words(editor, '2.3'), { timeout: 15_000 }).toBe('2 tests')

  // a deleted case no longer counts
  await clientOf(team).call('specs.testCases.delete', { params: { orgId: team.orgId, caseId: second.id } })
  await expect.poll(() => shown(editor), { timeout: 15_000 }).toEqual({ '1.1': none, '1.2': none, '2.1': none, '2.2': none, '2.3': '1 test' })
  await expectNoSeriousViolations(editor)

  // a Viewer reads the same counts on a document they cannot change
  const viewer = team.people[VIEWER]!.page
  await openDocument(viewer, team, target, 'requirements')
  await expect.poll(() => shown(viewer), { timeout: 15_000 }).toEqual({ '1.1': none, '1.2': none, '2.1': none, '2.2': none, '2.3': '1 test' })
  await expect(viewer.locator('[data-criterion-tests]')).toHaveCount(6)
  await expectNoSeriousViolations(viewer)

  // the kill switch, for this organisation only: the counts go (the page answers the routes' 403 by showing none)
  team.people[EDITOR]!.consoleGuard.allow(/\/test-criteria\?specId=/)
  await setFlag('specs.tests', '--deny-org', team.orgSlug)
  try {
    await expect.poll(async () => {
      await editor.reload()
      await editor.locator('[data-editor-ready="true"]').waitFor({ timeout: 30_000 })
      // the counts come within a second or two of the document, or not at all
      return await editor.locator('[data-criterion-tests]').first().waitFor({ timeout: 4_000 }).then(() => 'shown', () => 'none')
    }, { timeout: 60_000, message: 'the counts are gone' }).toBe('none')
    await holds(() => editor.locator('[data-criterion-tests]').count(), 0, 2_000, 'the counts while Tests are off')
    await expect(editor.locator('[data-criteria-tests-summary]')).toHaveCount(0)
    await expect(editor.locator('[data-spec-editor-content]')).toContainText('keep it over the system')
  } finally {
    await setFlag('specs.tests', '--remove-deny-org', team.orgSlug)
  }
})
