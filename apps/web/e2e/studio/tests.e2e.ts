/**
 * The tests of a project (EVL-4) on the local stack:
 *
 * - A file as Excel in Germany saves it becomes cases: its columns and words are explained, a name in a text is replaced, and each line that
 *   cannot be used has its reason. Somebody says who was right; the results change with the answers and with the rule.
 * - Locked cases: an editor sees how many pass, and nothing of them reaches their browser.
 * - Whoever answers for a set leaves the organisation.
 * - The tests of a rule that changed are made again, and the page names what no test touches.
 * - Files that are no table, are empty or too large; a rule that changes between the look and the keep; a question that somebody else
 *   answers first; a set that is deleted meanwhile; a request that fails.
 * - A phone (320 px), the keyboard, axe in both themes, back and reload, Arabic and emoji.
 */
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signedInRequestContext, test, type TestOrg } from '../support/fixtures.ts'
import { chooseForMember } from '../support/member-row.ts'
import { closeMessages } from '../support/notices.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { example, makeProject, type TextFile } from './support/projects.ts'
import { leaveStudio, expectNoSidewaysScroll, openStudio } from './support/studio.ts'
import { file, from, GERMAN, keep, makeSet, means, refunds, source, testsPath, windows } from './support/tests.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

type Project = { id: string }
const RULE = 'ontology/rules/refund-allowed.yaml'
/** The window of a project scrolls by itself, so a picture of all of it needs a tall browser. */
async function shot(page: Page, name: string): Promise<void> {
  const before = page.viewportSize()!
  await page.setViewportSize({ width: before.width, height: 2_400 })
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) })
  await page.setViewportSize(before)
}
const view = (page: Page, name: string) => page.locator(`[data-tests-view="${name}"][data-ready]`)
const list = (page: Page, name: string) => page.locator(`[data-cases="${name}"][data-ready]`)
const said = (page: Page) => page.locator('[data-tests-done]')
const part = (page: Page, name: string) => page.locator(`[data-tests-part="${name}"]`)
const caseWith = (page: Page, text: string) => page.locator('[data-case]').filter({ hasText: text })
const choose = (page: Page, one: ReturnType<typeof file>) => page.locator('[data-tests-file]').setInputFiles(one)

/** Saves the rule with another text in it. */
async function changeRule(request: APIRequestContext, org: TestOrg, project: Project, base: number, files: TextFile[], old: string, now: string): Promise<TextFile[]> {
  const rule = files.find(({ path }) => path === RULE)!
  expect(rule.content).toContain(old)
  const changed = { path: RULE, content: rule.content.replaceAll(old, now) }
  await platformClient(request).call('studio.versions.save', { params: { orgId: org.id, projectId: project.id }, body: { base, message: 'Another limit', files: [changed], deleted: [] } })
  return files.map((one) => (one.path === RULE ? changed : one))
}

async function pageOf(browser: Browser, email: string, path: string, use: (page: Page) => Promise<void>, before?: (page: Page) => void): Promise<void> {
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    before?.(theirs)
    await signInAs(theirs, email, path)
    await use(theirs)
  } finally {
    await context.close()
  }
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('a file of old cases becomes tests, and somebody says who was right', async ({ page, org }) => {
  test.slow()
  const files = example('refund')
  const project = await makeProject(page.request, org, 'Refund a customer', files)
  await page.goto(testsPath(org, project))
  await expect(view(page, 'all')).toBeVisible()
  await expect(page.locator('[data-no-sets]')).toBeVisible()
  await shot(page, 'overview-empty')

  // A set, by the person who will answer its questions
  await page.locator('[data-new-set]').click()
  await page.locator('[data-save-set]').click()
  await expect(page.getByText('Give the set a title.')).toBeVisible()
  await page.locator('[data-set-title]').fill('Rückzahlungen 2027 💶 استرداد')
  await page.locator('[data-set-tested]').selectOption({ label: 'When a refund is allowed' })
  await expectAccessible(page)
  await page.locator('[data-save-set]').click()
  await expect(view(page, 'file')).toBeVisible()
  await expect(said(page)).toContainText('is made')

  // The file: its characters and its separator are found
  await choose(page, file('erstattungen.csv', windows(GERMAN)))
  await expect(page.locator('[data-file-rows="7"]')).toBeVisible()
  await expect(page.locator('[data-characters]')).toHaveValue('windows-1252')
  await expect(page.locator('[data-separator]')).toHaveValue(';')
  await expect(page.locator('[data-first-rows]')).toContainText('Begründung')
  await expect(page.locator('[data-first-rows]')).toContainText('Käuferin')
  // Nobody has said yet where the amount is
  await page.locator('[data-show-cases]').click()
  await expect(source(page, 'input.amount')).toContainText('Say where "amount" comes from')
  await expect(source(page, 'input.amount').locator('select')).toBeFocused()
  await expect(part(page, 'columns-decision')).toContainText('Say in which column the decision stands.')
  await from(page, 'input.amount', 'Betrag')
  await expect(source(page, 'input.amount')).not.toContainText('it is needed')
  await from(page, 'input.status', 'Status')
  await means(page, 'input.status', 'bezahlt', 'paid')
  await means(page, 'input.status', 'offen', 'open')
  await from(page, 'decision.allowed', 'Genehmigt')
  await from(page, 'decision.reason', 'Begründung')
  await page.locator('[data-choice="Day of the decision"]').selectOption('Datum')
  await expect(page.locator('[data-choice="Kunde"]')).toHaveValue('name')
  await shot(page, 'columns')
  await page.locator('[data-show-cases]').click()

  // What it gives. The customer of the column is replaced everywhere, and another name is only suspected
  const cases = part(page, 'cases')
  await expect(cases.locator('[data-found-cases="4"]')).toBeVisible()
  await expect(cases.getByRole('heading', { name: 'The cases of the file' })).toBeFocused()
  await expect(cases.locator('[data-unusable="2"]')).toContainText('Line 7')
  await expect(cases.locator('[data-unusable="2"]')).toContainText('Line 8')
  await expect(cases).not.toContainText('Lindqvist')
  await expect(cases.locator('[data-perhaps-name]', { hasText: 'Ann Lee' })).toHaveText('Ann Lee')
  await shot(page, 'cases-with-a-name')
  await expectAccessible(page)
  await cases.locator('[data-name="Ann Lee"]').check()
  await expect(cases.getByText('Show the cases again before you keep them.')).toBeVisible()
  await expect(cases.locator('[data-keep-cases]')).toBeDisabled()
  await page.locator('[data-show-cases]').click()
  await expect(cases.locator('[data-keep-cases]')).toBeEnabled()
  await expect(cases.locator('[data-sample]').first()).toBeVisible()
  await expect(cases.locator('[data-sample]').filter({ hasText: 'Ann Lee' })).toHaveCount(0)
  // The reasons of people are never those of the rule, word for word: the page says so, and the person leaves them out
  await expect(cases.locator('[data-found-cases="4"]')).toContainText('3 of them are decided in another way')
  await expect(source(page, 'decision.reason').locator('[data-free-text]')).toBeVisible()
  await from(page, 'decision.reason', 'Not in the file')
  await page.locator('[data-show-cases]').click()
  await expect(cases.locator('[data-found-cases="4"]')).toContainText('1 of them is decided in another way')
  await cases.locator('[data-keep-cases]').click()
  await expect(part(page, 'kept').locator('[data-kept="4"]')).toContainText('2 cases wait for somebody to say who was right.')

  // The questions: the person of then, and then the rule
  await page.locator('[data-to-cases]').click()
  await expect(list(page, 'open').locator('[data-case]')).toHaveCount(2)
  await shot(page, 'questions')
  await expectAccessible(page)
  const large = caseWith(page, '6,000.00')
  await expect(large.locator('[data-case-because="rule_differs"]')).toBeVisible()
  await large.locator('[data-save-decision]').click()
  await expect(large.getByText('Choose who was right.')).toBeVisible()
  await expect(large.locator('[data-who]').first()).toHaveAccessibleDescription('Choose who was right.')
  await expect(large.locator('[data-who]').first()).toBeFocused()
  await large.locator('[data-who="rule"]').check()
  await large.locator('[data-decide-note]').fill('Finance decides above the limit.')
  await large.locator('[data-save-decision]').click()
  await expect(said(page)).toHaveText('Saved. The case is a test now.')
  // It stays under the hands of the person, with what they said
  await expect(large.locator('[data-case-decided="rule"]')).toContainText('Finance decides above the limit.')
  await expect(large.locator('[data-case-result="passed"]')).toBeVisible()
  const twice = caseWith(page, '4,999.99')
  await expect(twice.locator('[data-said]')).toHaveCount(2)
  await twice.locator('[data-who="other"]').check()
  await twice.locator('[data-save-decision]').click()
  await expect(twice.getByText('Give a value.').first()).toBeVisible()
  await expect(twice.locator('[data-value-field="allowed"]')).toBeFocused()
  await twice.locator('[data-value-field="allowed"]').selectOption('true')
  await expect(twice.locator('[data-value-field]')).toHaveCount(1)
  await twice.locator('[data-save-decision]').click()
  await expect(twice.locator('[data-case-decided="other"]')).toBeVisible()
  await page.locator('[data-case-list="ready"]').click()
  await expect(list(page, 'ready').locator('[data-case]')).toHaveCount(4)
  await shot(page, 'ready')

  // The set names itself in the overview; back and reload keep the place
  await page.goBack()
  await expect(list(page, 'open')).toContainText('No case waits for an answer.')
  await page.reload()
  await expect(list(page, 'open')).toBeVisible()
  await page.locator('[data-tests-back]').click()
  await expect(page.locator('[data-test-set]')).toContainText('4 cases are ready')
  await expect(page.locator('[data-test-set]')).toContainText('Rückzahlungen 2027 💶 استرداد')
  await shot(page, 'overview')
})

test('who may only edit sees how many locked cases pass, and nothing of them reaches the browser', async ({ page, org, addMember, browser }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const set = await makeSet(page.request, org, project)
  // an amount that nobody types: it can be looked for in everything that comes over the wire
  await keep(page.request, org, project, set, `${refunds(9)}4711.17,paid,yes\n`)
  await page.goto(testsPath(org, project, { set: set.id }))
  await page.locator('[data-lock-share]').fill('0')
  await page.locator('[data-lock]').click()
  await expect(page.getByText('Write a whole number from 1 to 100.')).toBeVisible()
  await page.locator('[data-lock-share]').fill('100')
  await page.locator('[data-lock]').click()
  await expect(said(page)).toHaveText('10 more cases are locked. 10 in all.')
  await page.locator('[data-case-list="locked"]').click()
  await expect(caseWith(page, '4,711.17')).toHaveCount(1)
  await shot(page, 'locked-as-owner')
  // One is opened again, and is no secret any more
  const first = page.locator('[data-case]').filter({ hasText: '100.00' }).first()
  await first.locator('[data-lock-one]').click()
  await expect(said(page)).toHaveText('The case is not locked any more.')

  await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  for (const email of ['editor@acme.test', 'viewer@acme.test']) {
    const bodies: Array<Promise<string>> = []
    await pageOf(browser, email, testsPath(org, project, { set: set.id, cases: 'locked' }), async (theirs) => {
      await expect(view(theirs, 'set')).toBeVisible()
      await expect(theirs.locator('[data-results-locked]')).toContainText('9 locked cases: 9 pass, 0 fail.')
      // the address of the list gives another list
      await expect(theirs.locator('[data-case-list="locked"]')).toHaveCount(0)
      await expect(list(theirs, 'ready').locator('[data-case]')).toHaveCount(1)
      for (const hidden of ['[data-lock]', '[data-lock-one]', '[data-edit-set]', '[data-delete-set]', '[data-decide-again]']) await expect(theirs.locator(hidden)).toHaveCount(0)
      await expect(theirs.locator('[data-add-file]')).toHaveCount(email.startsWith('editor') ? 1 : 0)
      await theirs.locator('[data-tests-back]').click()
      await expect(theirs.locator('[data-without-locked]')).toBeVisible()
      await shot(theirs, `locked-as-${email.split('@')[0]}`)
      const all = (await Promise.all(bodies)).join('\n')
      expect(all).toContain('"locked":9')
      expect(all).not.toContain('4711.17')
    }, (theirs) => theirs.on('response', (response) => void (response.url().includes('/studio/') && bodies.push(response.text().catch(() => '')))))
    const { request } = await signedInRequestContext(email)
    const params = { orgId: org.id, projectId: project.id }
    await expect(platformClient(request).call('studio.tests.files', { params, query: { part: 'locked' } })).rejects.toMatchObject({ status: 403 })
    await expect(platformClient(request).call('studio.tests.cases', { params: { ...params, setId: set.id }, query: { locked: 'true' } })).resolves.toEqual({ cases: [], choices: null, more: false, found: null })
    // A search says the same as for an amount that is nowhere (#1663)
    for (const search of ['4711.17', '4711.18']) await expect(platformClient(request).call('studio.tests.cases', { params: { ...params, setId: set.id }, query: { search } })).resolves.toEqual({ cases: [], choices: null, more: false, found: { ready: 0, open: 0, leftOut: 0, locked: null } })
    await request.dispose()
  }
})

test('the tests of a rule that changed are made again, and its cases say what is different', async ({ page, org, addMember, browser }) => {
  test.slow()
  const files = example('refund')
  const project = await makeProject(page.request, org, 'Refund a customer', files)
  const set = await makeSet(page.request, org, project)
  await keep(page.request, org, project, set, refunds(3))
  await page.goto(testsPath(org, project))
  await expect(page.locator('[data-test-set]')).toContainText('With the newest version: 3 pass, 0 fail.')
  // The example has no made tests: they are missing first
  await expect(page.locator('[data-without-tests]')).toBeVisible()
  await expect(page.locator('[data-untouched="rules"]')).toBeVisible()
  await shot(page, 'without-tests')
  await page.locator('[data-make-tests]').click()
  await expect(page.locator('[data-made-report="2"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-without-tests]')).toHaveCount(0)
  await expect(page.locator('[data-untouched="rules"]')).toHaveCount(0)
  await shot(page, 'made')

  await changeRule(page.request, org, project, 2, files, '5000.00', '101.00')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('[data-old-tests="1"]')).toContainText('“When a refund is allowed” says something else now.')
  await expect(page.locator('[data-test-set]')).toContainText('With the newest version: 2 pass, 1 fails.')
  await page.locator('[data-make-tests]').click()
  await expect(page.locator('[data-made-report="4"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-old-tests]')).toHaveCount(0)
  await page.goto(testsPath(org, project, { set: set.id }))
  await expect(caseWith(page, '102.00').locator('[data-case-result="failed"]')).toBeVisible()
  await expect(caseWith(page, '102.00')).toContainText('Today’s rule decides: allowed: No')

  await addMember(org, 'viewer@acme.test', 'viewer')
  await pageOf(browser, 'viewer@acme.test', testsPath(org, project), async (theirs) => {
    await expect(view(theirs, 'all')).toBeVisible()
    for (const hidden of ['[data-make-tests]', '[data-new-set]']) await expect(theirs.locator(hidden)).toHaveCount(0)
    await theirs.goto(testsPath(org, project, { page: 'new' }))
    await expect(view(theirs, 'new')).toBeVisible()
    await expect(theirs.locator('[data-set-form]')).toHaveCount(0)
  })
})

test('whoever answers for a set leaves: it is in the list of what they looked after, and nobody answers until somebody is named', async ({ page, org, addMember }) => {
  const adminId = await addMember(org, 'admin@acme.test', 'admin')
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const set = await platformClient(page.request).call('studio.tests.createSet', {
    params: { orgId: org.id, projectId: project.id }, body: { title: 'Refunds of 2027', tests: { kind: 'rule', id: 'refund-allowed' }, ownerId: adminId },
  })
  const line = page.locator(`[data-test-set="${set.id}"]`)
  await page.goto(testsPath(org, project))
  await expect(line).toContainText('Adam Admin answers its questions.')

  await page.goto(`/o/${org.slug}/settings/members`)
  const adam = page.locator(`[data-settings-table="members"] tr[data-row-key="${adminId}"]`)
  await chooseForMember(adam, 'remove', adam.getByRole('button', { name: en('web.settings.members.removeOf', { name: 'Adam Admin' }) }))
  const remove = page.locator('[data-settings-dialog="remove-member"]')
  const sets = remove.locator('[data-handover-group="studio_test_set"]')
  await expect(sets).toContainText('1 set of settled cases in Studio')
  await sets.locator('summary').click()
  await expect(sets.locator('[data-handover-thing]')).toHaveText([/Refund a customer Refunds of 2027/])
  await shot(page, 'what-they-looked-after')
  await remove.locator('[data-pass-on-submit]').click()
  await expect(adam).toHaveCount(0)

  // It was left as it is. The form proposes whoever opens it, and not the one who has gone
  await page.goto(testsPath(org, project))
  await expect(line).toContainText('Nobody answers its questions.')
  await shot(page, 'nobody-answers')
  await page.goto(testsPath(org, project, { set: set.id, page: 'edit' }))
  await expect(page.locator('[data-set-owner] option:checked')).toHaveText('Olivia Owner')
  await page.locator('[data-save-set]').click()
  await expect(page.getByText('Olivia Owner answers its questions.')).toBeVisible()
})

test('files that are no table, and what changes while somebody works', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (400|404|409|413|422|500)|net::ERR_FAILED/)
  const files = example('refund')
  const project = await makeProject(page.request, org, 'Refund a customer', files)
  const set = await makeSet(page.request, org, project)
  const params = { orgId: org.id, projectId: project.id, setId: set.id }
  await page.goto(testsPath(org, project, { set: set.id, page: 'file' }))
  const chosen = part(page, 'file')
  await expect(chosen).toBeVisible()
  await choose(page, file('leer.csv', ''))
  await expect(chosen).toContainText('“leer.csv” is empty.')
  await choose(page, file('huge.csv', Buffer.alloc(10 * 1024 * 1024 + 1, 'a')))
  await expect(chosen).toContainText('“huge.csv” is too large.')
  await choose(page, file('book.xlsx', Buffer.from('PK\u0003\u0004 a workbook', 'latin1')))
  await expect(chosen.getByRole('alert')).toContainText(/Excel|CSV/)
  await expect(page.locator('[data-show-cases]')).toHaveCount(0)

  // Nobody answers, also when the page asks twice more by itself: the file is still there, and one press reads it again
  await page.route('**/past/look', (route) => route.abort('failed'), { times: 3 })
  await choose(page, file('cases.csv', refunds(3)))
  await expect(chosen.locator('[data-studio-problem]')).toContainText(en('cloud.common.offline'))
  await chosen.locator('[data-studio-problem]').getByRole('button').click()
  await expect(page.locator('[data-file-rows="3"]')).toBeVisible()
  await expect(chosen.locator('[data-studio-problem]')).toHaveCount(0)

  // Each choice of the separator reads the file again; the wrong one makes one column of it
  await choose(page, file('cases.csv', refunds(3)))
  await expect(page.locator('[data-file-rows="3"]')).toBeVisible()
  await page.locator('[data-separator]').selectOption({ label: 'Semicolon' })
  await expect(page.locator('[data-first-rows] th')).toHaveCount(1)
  await page.locator('[data-separator]').selectOption({ label: 'Comma' })
  await expect(page.locator('[data-first-rows] th')).toHaveCount(3)

  // A request that fails, also when the page asks twice more by itself, says so, and the next press works. The names of the columns said what they hold
  await page.route('**/past/look', (route) => route.abort('failed'), { times: 3 })
  await page.locator('[data-show-cases]').click()
  await expect(page.getByText(en('cloud.common.offline')).first()).toBeVisible()
  await page.locator('[data-show-cases]').click()
  await expect(page.locator('[data-found-cases="3"]')).toBeVisible()

  // The rule changes between the look and the keep: nothing is stored
  await changeRule(page.request, org, project, 1, files, '5000.00', '100.50')
  await page.locator('[data-keep-cases]').click()
  await expect(page.getByText('The file gives other cases now')).toBeVisible()
  await expect(page.locator('[data-keep-cases]')).toBeDisabled()
  await expect(page.locator('[data-show-cases]')).toBeFocused()
  expect((await platformClient(page.request).call('studio.tests.cases', { params, query: {} })).cases).toEqual([])
  await page.locator('[data-show-cases]').click()
  await expect(page.locator('[data-found-cases="3"]')).toContainText('2 of them are decided in another way by today’s rule')
  await page.locator('[data-leave-out="4"]').check()
  // Two presses are one
  await page.locator('[data-keep-cases]').dblclick()
  await expect(page.locator('[data-kept="2"]')).toContainText('1 case was left out, as you said.')
  await page.locator('[data-to-cases]').click()

  // Somebody else answers first: the page shows it, and nothing is overwritten
  const open = list(page, 'open').locator('[data-case]')
  await expect(open).toHaveCount(1)
  const caseId = (await open.getAttribute('data-case'))!
  await platformClient(page.request).call('studio.tests.decide', { params: { ...params, caseId }, body: { revision: 1, who: 'nobody', note: 'I was first' } })
  await open.locator('[data-who="rule"]').check()
  await open.locator('[data-decide-note]').fill('I was second')
  await open.locator('[data-save-decision]').click()
  await expect(list(page, 'open')).toContainText('No case waits for an answer.')
  await page.locator('[data-case-list="left_out"]').click()
  await expect(caseWith(page, 'I was first')).toHaveCount(1)
  // what the second one wrote is not lost, and says that it is older
  await expect(page.locator('[data-decide-note]')).toHaveValue('I was second')
  await expect(page.locator('[data-written-before]')).toHaveText(en('studio.tests.decide.older'))
  await caseWith(page, 'I was first').getByRole('button', { name: en('common.cancel') }).click()
  await caseWith(page, 'I was first').locator('[data-decide-again]').click()
  await expect(page.locator('[data-decide-note]')).toHaveValue('I was first')
  await caseWith(page, 'I was first').locator('[data-who="said-0"]').check()
  await caseWith(page, 'I was first').locator('[data-save-decision]').click()
  await expect(page.locator('[data-case-decided="person"]')).toBeVisible()

  // The title, and the end of the set
  await page.locator('[data-edit-set]').click()
  await page.locator('[data-set-title]').fill('x'.repeat(200))
  await page.locator('[data-save-set]').click()
  await expect(page.getByRole('heading', { name: 'x'.repeat(200) })).toBeFocused()
  await expectNoSidewaysScroll(page, 'a title of 200 letters')
  await page.locator('[data-delete-set]').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await page.locator('[data-delete-set]').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete the set' }).click()
  await expect(said(page)).toContainText('is deleted')
  await expect(page.locator('[data-no-sets]')).toBeVisible()
  await page.goto(testsPath(org, project, { set: set.id }))
  await expect(page.locator('[data-set-gone]')).toBeVisible()
})

test('on a phone, with the keyboard only, and with many cases', async ({ page, org }) => {
  test.slow()
  await closeMessages(page)
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const set = await makeSet(page.request, org, project, 'مبالغ مستردة 2027 退款 💶')
  await keep(page.request, org, project, set, refunds(120))
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(testsPath(org, project))
  await expect(view(page, 'all')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the overview')
  await shot(page, 'phone-overview')
  await page.goto(testsPath(org, project, { set: set.id }))
  await expect(list(page, 'ready').locator('[data-case]')).toHaveCount(50)
  await expectNoSidewaysScroll(page, 'a set')
  await page.locator('[data-more-cases]').click()
  await expect(list(page, 'ready').locator('[data-case]')).toHaveCount(100)
  await expect(list(page, 'ready').locator('[data-case]').nth(50).getByRole('heading')).toBeFocused()
  await page.locator('[data-more-cases]').click()
  await expect(list(page, 'ready').locator('[data-case]')).toHaveCount(120)
  await expect(page.locator('[data-more-cases]')).toHaveCount(0)
  await expectAccessible(page)
  await shot(page, 'phone-set')
  await page.goto(testsPath(org, project, { set: set.id, page: 'file' }))
  await choose(page, file('cases.csv', refunds(2)))
  await expect(page.locator('[data-show-cases]')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the columns of a file')
  // From the button to the cases and to the keep, without a mouse
  await page.locator('[data-show-cases]').focus()
  await page.keyboard.press('Enter')
  await expect(part(page, 'cases').getByRole('heading', { name: 'The cases of the file' })).toBeFocused()
  await expectNoSidewaysScroll(page, 'the cases of a file')
  await expectAccessible(page)
  await shot(page, 'phone-file')
  for (let press = 0; press < 20 && !(await page.evaluate(() => document.activeElement?.matches('[data-keep-cases]'))); press += 1) await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-kept="0"]')).toContainText('2 cases were in the set before.')
  await expect(part(page, 'kept').getByRole('heading', { name: 'The cases are kept' })).toBeFocused()
})
