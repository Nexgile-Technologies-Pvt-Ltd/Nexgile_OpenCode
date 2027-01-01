/**
 * The releases of a project (STU-8) on the local stack:
 *
 * - From the first look to a signed file: what is missing with what to do about it, the request, the second person with the changes, the
 *   report and a sentence, the signature with a key that Studio keeps, the file that verifies with the public key alone, and taking it back.
 * - A change after the approval, a request that is old, whoever wrote something, in a file or in the map, and cannot approve, two people at once,
 *   tests that failed.
 * - Whoever approved it leaves the organisation before the signature.
 * - Whoever can approve it hears of it in their inbox, and whoever asked hears the answer (#1580). One person asked by name hears it alone.
 * - A key that stays with the customer: a private key does not leave the browser, a wrong signature, the right one.
 * - A team of agents beside one agent alone: the numbers, and a reason when it is not better (TMS-2).
 * - Two projects with one package name: both pages say from which project the release came that this one replaces (#1483).
 * - A new sign-in in the middle keeps what somebody wrote. A connection that is lost. A personal space.
 * - A phone (320 px), the keyboard, axe in both themes, Arabic and emoji, code in a text.
 */
import { generateKeyPairSync, sign } from 'node:crypto'
import { buffer } from 'node:stream/consumers'
import type { APIRequestContext, Browser, Download, Locator, Page } from '@playwright/test'
import { verifyRelease } from '@nexgile/agent-spec/release'
import { type TestReportFile, withDecisions, writeReport } from '@nexgile/agent-spec/test-report'
import type { StudioRelease, StudioSigning } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signedInRequestContext, test, type TestOrg } from '../support/fixtures.ts'
import { signInAgain, STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { loseAnswers } from './support/lost-answers.ts'
import { example, makeProject, type TextFile } from './support/projects.ts'
import { addReport, approveMap, changed, filesOf, FLOW, numbered, releasesPath, reportOf, save, teamOf, testsOf } from './support/releases.ts'
import { closeStudio, leaveStudio, expectNoSidewaysScroll, openStudio, othersAreDeleted, studioPaths } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  // Keys and decisions need a sign-in of the last 15 minutes, and a run of all tests is longer
  await signInAs(page, org.owner.email, studioPaths.home(org.slug), { fresh: true })
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

type Project = { id: string }
const EDITOR = 'editor@acme.test', ADMIN = 'admin@acme.test', VIEWER = 'viewer@acme.test'
const ONE = numbered(example('refund'), '1.0.0')

const view = (page: Page, name: string): Locator => page.locator(`[data-releases-view="${name}"]`)
const need = (page: Page, code: string): Locator => page.locator(`[data-release-part="next"] [data-need="${code}"]`)
const part = (page: Page, name: string): Locator => page.locator(`[data-release-part="${name}"]`)
const words = (page: Page, name: string): Locator => page.locator(`[data-release-words="${name}"]`)
const done = (page: Page): Locator => page.locator('[data-release-done]')
const state = (page: Page): Locator => page.locator('article[data-release]')
/** The window of a project scrolls by itself, so a picture of all of it needs a tall browser. */
async function shot(page: Page, name: string): Promise<void> {
  const before = page.viewportSize()!
  await page.setViewportSize({ width: before.width, height: 2_400 })
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) })
  await page.setViewportSize(before)
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
async function pageOf(browser: Browser, email: string, path: string, use: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    // approving and signing need a sign-in of the last 15 minutes
    await signInAs(theirs, email, path, { fresh: true })
    await use(theirs)
  } finally {
    await context.close()
  }
}
async function as<T>(email: string, use: (request: APIRequestContext) => Promise<T>): Promise<T> {
  const { request } = await signedInRequestContext(email)
  try {
    return await use(request)
  } finally {
    await request.dispose()
  }
}
/** Not by its path: a browser that runs on another machine has none to give. */
const bytesOf = async (download: Download): Promise<Buffer> => buffer(await download.createReadStream())
const chooseReport = (page: Page, content: Buffer | string, name = 'test-report.json') => page.locator('[data-report-file]').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(content) })

/** A project of the editor with a map that is approved, and an organisation with a key. */
async function readyProject(page: Page, org: TestOrg, addMember: (org: TestOrg, email: string, role: 'admin' | 'editor' | 'viewer') => Promise<unknown>, files: TextFile[] = ONE): Promise<Project> {
  await addMember(org, EDITOR, 'editor')
  await addMember(org, ADMIN, 'admin')
  const project = await as(EDITOR, (request) => makeProject(request, org, 'Refund a customer', files))
  await as(ADMIN, (admin) => approveMap(org, project, [admin, page.request]))
  return project
}
const makeKey = (request: APIRequestContext, org: TestOrg): Promise<StudioSigning> => platformClient(request).call('studio.signing.setKey', { params: { orgId: org.id }, body: { heldBy: 'studio', name: 'Key of 2027', instead: null } })
const ask = async (request: APIRequestContext, org: TestOrg, project: Project, text = 'Refunds up to 5,000.'): Promise<StudioRelease> => {
  const { version } = await filesOf(request, org, project)
  return platformClient(request).call('studio.releases.ask', { params: { orgId: org.id, projectId: project.id }, body: { version, words: text } })
}

test('from what is missing to a signed file, and back again', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, EDITOR, 'editor')
  await addMember(org, ADMIN, 'admin')
  const draft = numbered(ONE, '1.0.0-draft')
  const project = await as(EDITOR, (request) => makeProject(request, org, 'Refund a customer', draft))
  const releases: { id?: string } = {}

  // The editor sees what is missing, and what to do about each of it
  await pageOf(browser, EDITOR, releasesPath(org, project), async (theirs) => {
    await expect(view(theirs, 'all')).toBeVisible()
    for (const [code, ok] of [['check', true], ['map', false], ['tests', false], ['number', false], ['second_person', true], ['key', false]] as const) await expect(need(theirs, code)).toHaveAttribute('data-ok', String(ok))
    await expect(need(theirs, 'number')).toContainText('The number 1.0.0-draft is a draft. Write 1.0.0 into agent-package.yaml')
    await expect(need(theirs, 'map')).toContainText('5 of 5 entries aren’t approved yet.')
    await expect(theirs.locator('[data-not-yet="3"]')).toBeVisible()
    await expect(theirs.locator('[data-ask-form], [data-for-tests-form]')).toHaveCount(0)
    await expectAccessible(theirs)
    await shot(theirs, 'missing')
    await need(theirs, 'number').locator('[data-need-link]').click()
    await expect(theirs).toHaveURL(/\/code\?file=agent-package\.yaml/)
    await theirs.goBack()
    await expect(view(theirs, 'all')).toBeVisible()

    await as(ADMIN, (admin) => approveMap(org, project, [admin, page.request]))
    const files = await save(theirs.request, org, project, (now) => numbered(now, '1.0.0'))
    await theirs.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(need(theirs, 'number')).toContainText('The number 1.0.0 is free.')
    await expect(need(theirs, 'map')).toContainText('All 5 entries are approved.')

    // A file that is no report, one about other files, and the right one
    await chooseReport(theirs, '{"hello": 1}')
    await expect(theirs.locator('[data-add-report]')).toContainText('This file isn’t a test report.')
    await chooseReport(theirs, await reportOf(draft))
    await expect(theirs.locator('[data-add-report]')).toContainText('This report is about other files than the newest version.')
    await expect(theirs.locator('[data-ask-form]')).toHaveCount(0)
    await chooseReport(theirs, '')
    await expect(theirs.locator('[data-add-report]')).toContainText('This file isn’t a test report.')
    // The tests fail today: the report of yesterday, when they passed, does not hide it (#1482)
    await chooseReport(theirs, await reportOf(files, { failed: testsOf(files).slice(0, 1), at: new Date(Date.now() - 2 * 3_600_000) }))
    await expect(theirs.locator('[data-test-report="failed"]')).toBeVisible()
    await chooseReport(theirs, await reportOf(files, { at: new Date(Date.now() - 26 * 3_600_000) }))
    await expect(theirs.locator('[data-add-report]')).toContainText('These tests ran before the ones of the report that counts now. The newest tests count, so run them again and add the new report.')
    await expect(theirs.locator('[data-test-report="failed"]')).toBeVisible()
    await expect(need(theirs, 'tests')).toHaveAttribute('data-ok', 'false')
    await expect(theirs.locator('[data-ask-form]')).toHaveCount(0)
    await chooseReport(theirs, await reportOf(files))
    await expect(theirs.locator('[data-test-report="passed"]')).toContainText('That was today.')
    await expect(done(theirs)).toHaveText('The report is added.')
    await expect(need(theirs, 'tests')).toHaveAttribute('data-ok', 'true')

    // The key is needed for the signature only
    const form = theirs.locator('[data-ask-form="real"]')
    await form.getByRole('button').click()
    await expect(form.locator('[data-words-missing]')).toBeVisible()
    await expect(words(theirs, 'ask')).toBeFocused()
    await words(theirs, 'ask').fill('الحد 5,000 € 💶\n<script>alert(1)</script>')
    await form.getByRole('button').dblclick()
    await expect(state(theirs)).toHaveAttribute('data-state', 'asked')
    await expect(theirs.getByRole('heading', { name: 'refund 1.0.0' })).toBeFocused()
    await expect(done(theirs)).toContainText('waiting for a second person')
    await expect(theirs.locator('[data-release-step="asked"]')).toContainText('<script>alert(1)</script>')
    await expect(theirs.locator('[data-may-not-review="role"]')).toBeVisible()
    await expect(theirs.locator('[data-review-form]')).toHaveCount(0)
    releases.id = (await state(theirs).getAttribute('data-release'))!
    // one press asked once
    expect((await platformClient(theirs.request).call('studio.releases.list', { params: { orgId: org.id, projectId: project.id }, query: {} })).releases).toHaveLength(1)
  })

  // The second person: what is new, what the tests say, what nobody tested, and a sentence
  await pageOf(browser, ADMIN, releasesPath(org, project), async (theirs) => {
    await theirs.locator('[data-open-request] [data-open-release]').click()
    await expect(state(theirs)).toHaveAttribute('data-state', 'asked')
    await expect(part(theirs, 'different')).toContainText('This is the first release of this project')
    await expect(part(theirs, 'different').locator('[data-first-release]')).toBeVisible()
    await expect(part(theirs, 'report').locator('[data-report-rule="nothing_forbidden"]')).toHaveAttribute('data-outcome', 'held')
    await expect(part(theirs, 'not-tested').locator('[data-not-compared]')).toBeVisible()
    await expect(part(theirs, 'editors')).toContainText('can’t approve this one')
    await expectAccessible(theirs)
    await shot(theirs, 'review')
    await theirs.locator('[data-approve]').click()
    await expect(part(theirs, 'review').locator('[data-words-missing]')).toBeVisible()
    await expect(words(theirs, 'review')).toBeFocused()
    await words(theirs, 'review').fill('I read every file and the tests.')
    await theirs.locator('[data-approve]').click()
    await expect(state(theirs)).toHaveAttribute('data-state', 'approved')
    await expect(done(theirs)).toContainText('You approved the release.')
    // nobody has made a key yet
    await expect(part(theirs, 'sign').locator('[data-no-key]')).toBeVisible()
    // what came in the place of the form is where the person goes on
    await expect(part(theirs, 'sign').getByRole('heading').first()).toBeFocused()
  })

  // The owner makes the key and signs
  await page.goto(releasesPath(org, project, { release: releases.id! }))
  await part(page, 'sign').locator('[data-no-key] a').click()
  await expect(page.locator('[data-key-page="none"]')).toBeVisible()
  await page.getByRole('button', { name: 'Make the key' }).click()
  await expect(page.getByText('Enter a name.')).toBeVisible()
  await expect(page.getByLabel('Name of the key')).toBeFocused()
  await page.getByLabel('Name of the key').fill('Key of 2027')
  await page.getByRole('button', { name: 'Make the key' }).click()
  await expect(page.locator('[data-key-page="studio"]')).toBeVisible()
  await expect(done(page)).toContainText('The new key signs from now on.')
  await expectAccessible(page)
  await shot(page, 'key')
  const publicKey = await page.locator('[data-signing-key]').first().getByText('-----BEGIN PUBLIC KEY-----').innerText()
  await page.goto(releasesPath(org, project, { release: releases.id! }))
  await expect(page.locator('[data-signs-with="Key of 2027"]')).toBeVisible()
  await shot(page, 'sign')
  await page.locator('[data-sign-release]').click()
  await expect(state(page)).toHaveAttribute('data-state', 'published')
  await expect(page.locator('[data-release-step="published"]')).toBeVisible()
  await expectAccessible(page)

  // The file, checked elsewhere with the public key alone
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-release-file]').click()])
  const bytes = new Uint8Array(await bytesOf(download))
  expect(download.suggestedFilename()).toContain('1.0.0')
  const verified = await verifyRelease(bytes, { keys: [{ name: 'Acme', public_key: publicKey, state: 'active' }] })
  expect(verified.ok).toBe(true)
  await shot(page, 'published')

  // The number is taken, and the release can be taken back, with a reason
  await page.locator('[data-releases-back]').click()
  await expect(page.getByRole('heading', { name: 'Releases', exact: true })).toBeFocused()
  await expect(page.locator(`[data-release-row="${releases.id}"] [data-release-state="published"]`)).toBeVisible()
  await page.locator(`[data-open-release="${releases.id}"]`).click()
  await page.locator('[data-take-back]').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Take back refund 1.0.0?')
  await dialog.getByRole('button', { name: 'Take back' }).click()
  await expect(dialog.locator('[data-words-missing]')).toBeVisible()
  await expect(dialog.locator('textarea')).toBeFocused()
  await dialog.locator('textarea').fill('It pays twice.')
  await expectAccessible(page)
  await dialog.getByRole('button', { name: 'Take back' }).click()
  await expect(state(page)).toHaveAttribute('data-state', 'taken_back')
  await expect(page.locator('[data-release-step="taken_back"]')).toContainText('It pays twice.')
  await expect(page.locator('[data-take-back]')).toHaveCount(0)
  await expect(page.locator('[data-release-file]')).toBeVisible()
  await shot(page, 'taken-back')
})

test('whoever wrote an entry in the map and approved it there is named, and decides nothing', async ({ page, org, addMember, browser }) => {
  test.slow()
  const project = await readyProject(page, org, addMember)
  await as(ADMIN, async (admin) => {
    const [client, of] = [platformClient(admin), { orgId: org.id, projectId: project.id }]
    const content = {
      id: 'parcel', title: 'My own words 📦', table: 'public.parcel', key: ['id'], fields: { id: { type: 'integer' } }, source: { kind: 'database' as const, ref: 'orders', place: 'public.parcel', found_by: { method: 'key' as const } }, owner: 'role:shop-lead',
      valid: { from: '2020-01-01', until: null },
    }
    await client.call('studio.map.drafts', { params: of, body: { from: 'from-sql', entries: [{ kind: 'object', content }] } })
    const params = { ...of, kind: 'object' as const, entryId: 'parcel' }
    const { digest, revision } = await client.call('studio.map.get', { params })
    expect((await client.call('studio.map.decide', { params, body: { decision: 'approve', seen: digest!, revision } })).version).not.toBeNull()
  })
  await as(EDITOR, async (editor) => {
    await addReport(editor, org, project)
    await ask(editor, org, project)
  })
  await pageOf(browser, ADMIN, releasesPath(org, project), async (theirs) => {
    await theirs.locator('[data-open-request] [data-open-release]').click()
    await expect(theirs.locator('[data-may-not-review="edited_by_you"]')).toContainText('You wrote, changed or put in something that is new since the last release')
    await expect(theirs.locator('[data-approve]')).toHaveCount(0)
    await expect(part(theirs, 'editors')).toContainText('Adam Admin')
    await expectAccessible(theirs)
    await shot(theirs, 'wrote-in-the-map')
  })
  await page.goto(releasesPath(org, project))
  await page.locator('[data-open-request] [data-open-release]').click()
  await expect(part(page, 'editors')).toContainText('These people wrote or changed something since the last release')
  for (const name of ['Adam Admin', 'Eddie Editor']) await expect(part(page, 'editors')).toContainText(name)
  await words(page, 'review').fill('Read and right.')
  await page.locator('[data-approve]').click()
  await expect(state(page)).toHaveAttribute('data-state', 'approved')
})

test('a change after the approval ends it, and whoever wrote something decides nothing', async ({ page, org, addMember, browser }) => {
  test.slow()
  const project = await readyProject(page, org, addMember)
  await makeKey(page.request, org)
  // The first release, by three people
  await as(EDITOR, async (editor) => {
    await addReport(editor, org, project)
    const { id } = await ask(editor, org, project)
    const at = { orgId: org.id, projectId: project.id, releaseId: id }
    await as(ADMIN, async (admin) => {
      const { report } = await platformClient(admin).call('studio.releases.get', { params: at })
      await platformClient(admin).call('studio.releases.approve', { params: at, body: { words: 'All read.', report: report!.id } })
    })
    const { key } = await platformClient(page.request).call('studio.signing.get', { params: { orgId: org.id } })
    await platformClient(page.request).call('studio.releases.sign', { params: at, body: { keyId: key!.id } })
  })

  // The second one is a change of the admin
  const title = ONE.find(({ path }) => path === FLOW)!.content.match(/^title: (.*)$/m)![1]!
  await as(ADMIN, async (admin) => {
    await save(admin, org, project, (now) => numbered(changed(now, FLOW, `title: ${title}`, 'title: Refund a customer in one day'), '1.1.0'))
    await addReport(admin, org, project)
    await ask(admin, org, project, 'A better title.')
  })
  await pageOf(browser, ADMIN, releasesPath(org, project), async (theirs) => {
    await theirs.locator('[data-open-request] [data-open-release]').click()
    await expect(theirs.locator('[data-may-not-review="edited_by_you"]')).toBeVisible()
    await expect(theirs.locator('[data-approve]')).toHaveCount(0)
  })
  await page.goto(releasesPath(org, project))
  await expect(page.locator('[data-release-part="next"]')).toContainText('The last release for the real work is 1.0.0, made from version')
  await page.locator('[data-open-request] [data-open-release]').click()
  await expect(part(page, 'different')).toContainText('Compared with release 1.0.0')
  await expect(part(page, 'different')).toContainText('Refund a customer in one day')
  await shot(page, 'review-with-changes')
  await words(page, 'review').fill('Only the title is new.')
  await page.locator('[data-approve]').click()
  await expect(page.locator('[data-sign="studio"]')).toBeVisible()

  // Somebody changes a word while the page is open: it says so by itself, and nothing can be signed
  const three = await as(EDITOR, (editor) => save(editor, org, project, (now) => changed(now, FLOW, 'in one day', 'in two days')))
  await expect(state(page)).toHaveAttribute('data-outdated', 'true', { timeout: 30_000 })
  await expect(page.locator('[data-sign-release]')).toHaveCount(0)
  await expect(page.locator('[data-release-state][data-outdated]')).toHaveText('Out of date')
  await expectAccessible(page)
  await shot(page, 'outdated')
  await page.locator('[data-ask-again]').click()
  await expect(view(page, 'all')).toBeVisible()
  await expect(need(page, 'tests')).toHaveAttribute('data-ok', 'false')
  await expect(page.locator('[data-open-request]')).toContainText('Open the old request')

  // Tests that failed: the page says which one, and a second person can allow it with a reason
  const [failing] = testsOf(three)
  await as(EDITOR, async (editor) => addReport(editor, org, project, { failed: [failing!] }))
  await page.reload()
  await expect(page.locator('[data-test-report="failed"]')).toBeVisible()
  await expect(page.locator(`[data-not-passed-one="${failing}"]`)).toContainText('(passed 2 of 3 runs)')
  await expect(need(page, 'tests')).toHaveAttribute('data-ok', 'false')
  await shot(page, 'failed-tests')
  const exception = page.locator('[data-allow-exception]')
  if ((await exception.count()) > 0) {
    await exception.locator('summary').click()
    await words(page, 'exception').fill('The test is wrong, the agent is right.')
    await expectAccessible(page)
    await exception.getByRole('button', { name: 'Allow the exception' }).click()
    await expect(page.locator('[data-test-report="passed_with_exception"]')).toContainText('The test is wrong, the agent is right.')
    await expect(need(page, 'tests')).toHaveAttribute('data-ok', 'true')
  }
})

test('the only one who could approve it has approved, and leaves: the owner signs it all the same', async ({ page, org, addMember }) => {
  const project = await readyProject(page, org, addMember)
  await makeKey(page.request, org)
  // the owner has changed something too, so only the admin can approve
  const title = ONE.find(({ path }) => path === FLOW)!.content.match(/^title: (.*)$/m)![1]!
  await save(page.request, org, project, (now) => changed(now, FLOW, `title: ${title}`, 'title: Refund a customer in one day'))
  await addReport(page.request, org, project)
  const { id } = await ask(page.request, org, project)
  const at = { orgId: org.id, projectId: project.id, releaseId: id }
  const adminId = await as(ADMIN, async (admin) => {
    const { report } = await platformClient(admin).call('studio.releases.get', { params: at })
    const { reviewed } = await platformClient(admin).call('studio.releases.approve', { params: at, body: { words: 'All read.', report: report!.id } })
    return reviewed!.by!.id
  })
  await platformClient(page.request).call('orgs.members.remove', { params: { orgId: org.id, userId: adminId } })

  await page.goto(releasesPath(org, project))
  await expect(need(page, 'second_person')).toHaveAttribute('data-ok', 'true')
  await expect(need(page, 'second_person')).toContainText('A second person has approved exactly these files.')
  await page.locator('[data-open-request] [data-open-release]').click()
  await expect(page.locator('[data-release-step="reviewed"]')).toContainText('Somebody who is not here any more')
  await expect(page.locator('[data-release-step="reviewed"]')).toContainText('All read.')
  await expect(page.locator('[data-release-needs]')).toHaveCount(0)
  await shot(page, 'approver-has-left')
  await page.locator('[data-sign-release]').click()
  await expect(state(page)).toHaveAttribute('data-state', 'published')
})

test('a second person hears that it waits, opens it from the inbox and approves it, and whoever asked hears that', async ({ page, org, addMember, browser, consoleGuard }) => {
  // The page asks for the parts of each organisation of the person; another test may just have deleted one of its own
  consoleGuard.allow(/\/api\/v1\/orgs\/[0-9a-f-]{36}\/flags$/)
  const project = await readyProject(page, org, addMember)
  await addReport(page.request, org, project)
  const waits = (on: Page): Locator => on.locator('[data-inbox-item]').filter({ hasText: en('web.notifications.types.studio.release.waits.title') })
  const decided = (on: Page): Locator => on.locator('[data-inbox-item]').filter({ hasText: en('web.notifications.types.studio.release.decided.title') })
  // the inbox is open before anything happens: the notice comes without a reload
  const orgOf = async (on: Page): Promise<void> => {
    await expect(on.locator('[data-inbox-filter="all"]')).toBeVisible()
    if (await on.locator('[data-inbox-org]').count() > 0) await on.locator('[data-inbox-org]').selectOption(org.id)
  }
  await page.goto('/inbox')
  await orgOf(page)
  await expect(waits(page)).toHaveCount(0)
  await pageOf(browser, EDITOR, releasesPath(org, project), async (theirs) => {
    await words(theirs, 'ask').fill('Refunds up to 5,000. SECRET-WORDS')
    await theirs.locator('[data-ask-form="real"]').getByRole('button').click()
    await expect(state(theirs)).toHaveAttribute('data-state', 'asked')
    await theirs.goto('/inbox')
    await orgOf(theirs)
    await expect(waits(theirs)).toHaveCount(0)

    await expect(waits(page)).toHaveCount(1, { timeout: 15_000 })
    await expect(waits(page).locator('[data-inbox-subject]')).toHaveText('Refund a customer')
    await expect(waits(page).locator('[data-inbox-detail]')).toHaveText(/^\S.* asked for version 1\.0\.0\.$/)
    await expect(page.locator('body')).not.toContainText('SECRET-WORDS')
    await expectAccessible(page)
    await shot(page, 'inbox-waits')
    await waits(page).getByRole('link').click()
    await expect(state(page)).toHaveAttribute('data-state', 'asked')
    await words(page, 'review').fill('Read and right.')
    await page.locator('[data-approve]').click()
    await expect(state(page)).toHaveAttribute('data-state', 'approved')

    await expect(decided(theirs)).toHaveCount(1, { timeout: 15_000 })
    await expect(decided(theirs).locator('[data-inbox-detail]')).toHaveText(/^\S.* approved version 1\.0\.0\.$/)
    await shot(theirs, 'inbox-approved')
    await decided(theirs).getByRole('link').click()
    await expect(state(theirs)).toHaveAttribute('data-state', 'approved')
  })
  // a phone, and the switches in the settings of the account
  await page.setViewportSize({ width: 320, height: 700 })
  othersAreDeleted(consoleGuard, org)
  await page.goto('/account/notifications')
  for (const type of ['waits', 'decided']) await expect(page.getByText(en(`web.notifications.types.studio.release.${type}.title`), { exact: true }).first()).toBeVisible()
  await expectNoSidewaysScroll(page, 'the settings of the notifications')
})

test('the request goes to one person by name: whoever changed something cannot be chosen, and the others hear nothing', async ({ page, org, addMember, browser }) => {
  const MIA = 'member@acme.test'
  const waits = (on: Page): Locator => on.locator('[data-inbox-item]').filter({ hasText: en('web.notifications.types.studio.release.waits.title') })
  const project = await readyProject(page, org, addMember)
  await addMember(org, MIA, 'admin')
  // the owner changes a sentence, so the report is about the files after that
  await save(page.request, org, project, (now) => changed(now, 'agent-package.yaml', 'the refund is booked.', 'the refund is booked the same day.'))
  await addReport(page.request, org, project)
  await pageOf(browser, EDITOR, releasesPath(org, project), async (theirs) => {
    const card = theirs.locator('[data-ask-card]')
    const [adam, mia] = ['Adam Admin', 'Mia Member'].map((name) => card.locator('[data-approver]').filter({ hasText: name }))
    // what the agent did stands above, in words
    await expect(part(theirs, 'cases').locator('[data-release-case]')).toHaveCount(2)
    await expect(part(theirs, 'cases')).toContainText('The result is “booked”. “Book a refund” runs once.')
    await expect(theirs.locator('[data-release-places="0"]')).toContainText('No Runtime is connected yet')
    // whoever comes first, unless somebody is chosen
    await expect(card.locator('[data-approver="any"] input')).toBeChecked()
    await expect(card.locator('[data-approver]')).toHaveCount(3)
    await expect(card.locator('[data-cannot-approve]')).toHaveCount(1)
    await expect(card.locator('[data-cannot-approve]')).toContainText('Cannot approve: changed one version of it.')
    await expect(card.locator('[data-cannot-approve] input')).toHaveCount(0)
    await card.locator('[data-approver="any"] input').focus()
    await theirs.keyboard.press('ArrowDown')
    await expect(adam!.locator('input')).toBeChecked()
    await expect(card.getByRole('button')).toHaveText('Ask Adam Admin')
    await mia!.click()
    await expect(card.getByLabel('What should Mia Member know?')).toBeVisible()
    await words(theirs, 'ask').fill('Only the text about the project is new.')
    await expectAccessible(theirs)
    await shot(theirs, 'ask-one')
    await theirs.setViewportSize({ width: 320, height: 700 })
    await expectNoSidewaysScroll(theirs, 'the request for a release')
    await shot(theirs, 'ask-one-phone')
    await card.getByRole('button', { name: 'Ask Mia Member' }).click()
    await expect(state(theirs)).toHaveAttribute('data-state', 'asked')
  })
  await pageOf(browser, MIA, '/inbox', async (hers) => {
    await expect(waits(hers).filter({ hasText: 'Refund a customer' }).first()).toBeVisible({ timeout: 15_000 })
    await waits(hers).filter({ hasText: 'Refund a customer' }).first().getByRole('link').click()
    await expect(state(hers)).toHaveAttribute('data-state', 'asked')
    await expect(hers.locator('[data-approve]')).toBeVisible()
  })
  const { items } = await as(ADMIN, (admin) => platformClient(admin).call('me.notifications.list', { query: { orgId: org.id } }))
  expect(items.filter(({ type }) => type === 'studio.release.waits')).toEqual([])
})

test('a team that is not better than one agent: both beside each other, and a reason from a second person', async ({ page, org, addMember, browser }) => {
  test.slow()
  const project = await readyProject(page, org, addMember, teamOf(ONE))
  await makeKey(page.request, org)
  await pageOf(browser, EDITOR, releasesPath(org, project), async (theirs) => {
    const { files } = await filesOf(theirs.request, org, project)
    // the program that ran these tests knows nothing of the comparison
    const { one_agent: _, ...old } = JSON.parse((await reportOf(files, { aloneFails: [] })).toString()) as TestReportFile
    await chooseReport(theirs, Buffer.from(writeReport(withDecisions(old))))
    await expect(theirs.locator('[data-add-report]')).toContainText('this report doesn’t compare them with one agent alone')
    await chooseReport(theirs, await reportOf(files, { aloneFails: testsOf(files).slice(0, 1) }))
    await expect(theirs.locator('[data-test-report="failed"]')).toBeVisible()
    await expect(need(theirs, 'tests')).toHaveAttribute('data-ok', 'false')
    await expect(theirs.locator('[data-ask-form="real"], [data-allow-exception]')).toHaveCount(0)
  })

  await page.setViewportSize({ width: 320, height: 640 })
  await signInAs(page, org.owner.email, releasesPath(org, project), { fresh: true })
  await expect(page.locator('[data-report-rule="better_than_one_agent"]')).toHaveAttribute('data-outcome', 'broken')
  const row = (name: string) => page.locator(`[data-team-row="${name}"] td`)
  await expect(row('passedRuns')).toHaveText(['100%', '83.3%'])
  await expect(row('solvedEveryTime')).toHaveText(['100%', '50%'])
  await expect(row('costUsd')).toHaveText(['$0.01', '$0.004'])
  await expect(row('ms')).toHaveText(['0.9 s', '0.4 s'])
  await expectNoSidewaysScroll(page, 'team')
  await expectAccessible(page)
  await shot(page, 'team-phone')
  await page.locator('[data-allow-exception] summary').click()
  // without a day and without words: each says so, and the first one is where the person goes on
  const lastDay = page.getByLabel(en('studio.releases.exception.until'))
  const day = await lastDay.inputValue()
  await lastDay.fill('')
  await page.getByRole('button', { name: 'Allow the exception' }).click()
  await expect(lastDay).toBeFocused()
  await expect(lastDay).toHaveAccessibleDescription(en('studio.releases.exception.untilMissing'))
  await lastDay.fill(day)
  await page.getByRole('button', { name: 'Allow the exception' }).click()
  await expect(words(page, 'exception')).toBeFocused()
  await words(page, 'exception').fill('The second agent finds what the first one misses.')
  await page.getByRole('button', { name: 'Allow the exception' }).click()
  await expect(page.locator('[data-test-report="passed_with_exception"]')).toContainText('The second agent finds what the first one misses.')
  await expect(need(page, 'tests')).toHaveAttribute('data-ok', 'true')

  // The second person sees the same numbers when they decide
  const { id } = await as(EDITOR, (editor) => ask(editor, org, project))
  await page.setViewportSize({ width: 1_280, height: 900 })
  await page.goto(releasesPath(org, project, { release: id }))
  await expect(part(page, 'report').locator('[data-team-and-one="2"]')).toBeVisible()
  await expect(part(page, 'report').locator('[data-report-exceptions="1"]')).toBeVisible()
  await shot(page, 'team')
})

test('two projects with one package name: the editor and the second person read which release this one replaces', async ({ page, org, addMember, browser }) => {
  test.slow()
  const TITLE = 'استرداد 💶 <b>Refunds</b> of the whole company, from the counter, the shop and the telephone'
  await addMember(org, EDITOR, 'editor')
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org)
  const project = async (title: string, version: string): Promise<Project> => {
    const made = await as(EDITOR, (editor) => makeProject(editor, org, title, numbered(ONE, version)))
    await as(ADMIN, (admin) => approveMap(org, made, [admin, page.request]))
    await as(EDITOR, (editor) => addReport(editor, org, made))
    return made
  }
  const [first, second] = [await project(TITLE, '1.0.0'), await project('Refund a customer', '2.0.0')]
  const says = `refund 1.0.0 was released from the project “${TITLE}”. In a Runtime this version takes its place.`
  const elsewhere = (scope: Locator) => scope.locator('[data-elsewhere]')

  // The first project releases it: nothing is there that it replaces
  const { id: one } = await as(EDITOR, (editor) => ask(editor, org, first))
  await signInAs(page, org.owner.email, releasesPath(org, first, { release: one }), { fresh: true })
  await expect(part(page, 'different')).toContainText('This is the first release of this project')
  await expect(elsewhere(page.locator('article[data-release]'))).toHaveCount(0)
  await words(page, 'review').fill('I read every change.')
  await page.locator('[data-approve]').click()
  await expect(state(page)).toHaveAttribute('data-state', 'approved')
  await page.locator('[data-sign-release]').click()
  await expect(state(page)).toHaveAttribute('data-state', 'published')

  // The editor of the second one reads it before they ask, and nothing stops them
  await pageOf(browser, EDITOR, releasesPath(org, second), async (theirs) => {
    await expect(elsewhere(need(theirs, 'number'))).toHaveText(says)
    await expect(need(theirs, 'number')).toHaveAttribute('data-ok', 'true')
    await expectAccessible(theirs)
    await shot(theirs, 'two-projects')
    await words(theirs, 'ask').fill('This project takes over.')
    await theirs.locator('[data-ask-form="real"]').getByRole('button').click()
    await expect(state(theirs)).toHaveAttribute('data-state', 'asked')
    await expect(elsewhere(part(theirs, 'different'))).toHaveText(says)
  })

  // The second person reads it on a phone, writes their sentence, and signs
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(releasesPath(org, second))
  await page.locator('[data-open-request] [data-open-release]').click()
  await expect(part(page, 'different')).toContainText('This is the first release of this project')
  await expect(elsewhere(part(page, 'different'))).toHaveText(says)
  await expectNoSidewaysScroll(page, 'two projects')
  await expectAccessible(page)
  await shot(page, 'two-projects-phone')
  await words(page, 'review').fill('It takes over from the old project.')
  await page.locator('[data-approve]').click()
  // No pointer rests on a phone: under one, the short notices that come up here would stay, and cover the button
  await page.mouse.move(0, 0)
  await expect(state(page)).toHaveAttribute('data-state', 'approved')
  await expect(elsewhere(part(page, 'different'))).toHaveText(says)
  await page.locator('[data-sign-release]').click()
  await expect(state(page)).toHaveAttribute('data-state', 'published')

  // Now it is the other way round
  await page.goto(releasesPath(org, second))
  await expect(need(page, 'number')).toBeVisible()
  await expect(elsewhere(page.locator('body'))).toHaveCount(0)
  await page.goto(releasesPath(org, first))
  await expect(elsewhere(need(page, 'number'))).toHaveText('refund 2.0.0 was released from the project “Refund a customer”. In a Runtime this version takes its place.')
})

test('what the check warns about: whoever asks can read it, and whoever approves reads it before their sentence', async ({ page, org, addMember, browser }) => {
  test.slow()
  const READER = 'agents/letter-reader.yaml'
  // an address with a letter of another alphabet: the page of a mail shows it as every other one
  const project = await readyProject(page, org, addMember, ONE.map((file) => (file.path === READER ? { ...file, content: file.content.replace('Do not promise', 'Ask p\u0430yments@example.com, and do not promise') } : file)))
  await as(EDITOR, (editor) => addReport(editor, org, project))
  await makeKey(page.request, org)
  const warnings = (scope: Page): Locator => scope.locator('[data-release-warnings]')
  const said = 'The word "p\u0430yments" is not written in Latin letters alone: "\u0430" is U+0430.'

  // With the keyboard. A warning stops nothing
  await pageOf(browser, EDITOR, releasesPath(org, project), async (theirs) => {
    await expect(need(theirs, 'check')).toHaveAttribute('data-ok', 'true')
    const summary = need(theirs, 'check').locator('summary')
    await expect(summary).toHaveText('The check has one warning')
    await expect(warnings(theirs).first().getByRole('listitem')).toBeHidden()
    await summary.focus()
    await theirs.keyboard.press('Enter')
    await expect(warnings(theirs).first().getByRole('listitem')).toContainText(said)
    await expectAccessible(theirs)
    await shot(theirs, 'warnings')
    await words(theirs, 'ask').fill('The first one.')
    await theirs.locator('[data-ask-form="real"]').getByRole('button').click()
    await expect(state(theirs)).toHaveAttribute('data-state', 'asked')
  })

  // The second person has it unfolded, on a phone, above the place where they decide
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(releasesPath(org, project))
  await page.locator('[data-open-request] [data-open-release]').click()
  await expect(part(page, 'warnings').getByRole('listitem')).toContainText(said)
  await expectNoSidewaysScroll(page, 'warnings')
  await expectAccessible(page)
  await shot(page, 'warnings-phone')
  const above = async (name: string) => (await part(page, name).boundingBox())!.y
  expect(await above('warnings')).toBeLessThan(await above('review'))
  // the place leads to the line of the file
  await part(page, 'warnings').getByRole('link').click()
  await expect(page).toHaveURL(/\/code\?.*file=agents%2Fletter-reader\.yaml/)
  await page.goBack()
  await words(page, 'review').fill('I know this text.')
  await page.locator('[data-approve]').click()
  await expect(state(page)).toHaveAttribute('data-state', 'approved')
})

test('a key that stays with the customer signs a file, and a private key does not leave the browser', async ({ page, org, addMember, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (400|409)/)
  const project = await readyProject(page, org, addMember)
  const keys = generateKeyPairSync('ed25519')
  const [privateText, publicText] = [keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), keys.publicKey.export({ type: 'spki', format: 'pem' }).toString()]
  const sent: string[] = []
  page.on('request', (request) => void sent.push(request.postData() ?? ''))
  await page.goto(releasesPath(org, project, { page: 'key' }))
  await page.locator('[data-held-by-choice="customer"]').check()
  await page.getByLabel('Name of the key').fill('Card in the safe')
  const text = page.locator('textarea[data-public-key]')
  await text.fill(privateText)
  await expect(page.locator('[data-set-key]')).toContainText('This is a private key. It hasn’t left your browser.')
  await expect(page.getByRole('button', { name: 'Add the public key' })).toBeDisabled()
  // what is typed stays in the tab until it is sent, and of a private key nothing does
  const keptInTab = () => page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }))
  expect(await keptInTab()).toContain('Card in the safe')
  for (const line of privateText.trim().split('\n')) expect(await keptInTab()).not.toContain(line)
  await text.press('Enter')
  await text.fill('no key')
  await page.getByRole('button', { name: 'Add the public key' }).click()
  await expect(page.locator('[data-set-key]')).toContainText('This isn’t a public Ed25519 key.')
  await text.fill(publicText)
  await page.reload()
  await expect(text).toHaveValue(publicText)
  await expect(page.getByLabel('Name of the key')).toHaveValue('Card in the safe')
  await page.getByRole('button', { name: 'Add the public key' }).click()
  await expect(page.locator('[data-key-page="customer"]')).toBeVisible()
  const secret = privateText.split('\n')[1]!
  expect(sent.join('\n')).not.toContain(secret)
  // How long a report counts
  await page.getByLabel('Days that a test report counts').fill('0')
  await expect(page.getByText('Enter a whole number from 1 to 3,650, or leave it empty.')).toBeVisible()
  await page.getByLabel('Days that a test report counts').fill('30')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('form[data-report-days="30"]')).toBeVisible()
  await shot(page, 'key-of-customer')

  const { id } = await as(EDITOR, async (editor) => {
    await addReport(editor, org, project)
    return ask(editor, org, project)
  })
  await page.goto(releasesPath(org, project, { release: id }))
  await expect(part(page, 'report')).toContainText('It counts for 30 days.')
  await words(page, 'review').fill('Read.')
  await page.locator('[data-approve]').click()
  await expect(page.locator('[data-sign-elsewhere]')).toBeVisible()
  await expect(page.locator('[data-sign-release]')).toBeDisabled()
  await expectAccessible(page)
  await shot(page, 'sign-elsewhere')
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-load-to-sign]').click()])
  const toSign = await bytesOf(download)
  // the second file of a day must not be saved as a "(1)" while the command signs the first
  expect(download.suggestedFilename()).toMatch(/^to-sign-.*-[0-9a-f]{8}\.bin$/)
  await expect(page.locator('[data-sign-elsewhere]')).toContainText(download.suggestedFilename())
  await page.locator('[data-signature]').fill(sign(null, Buffer.from('other bytes'), keys.privateKey).toString('base64'))
  await page.locator('[data-sign-release]').click()
  await expect(part(page, 'sign')).toContainText('This signature doesn’t fit the file and the key.')
  await expect(state(page)).toHaveAttribute('data-state', 'approved')
  // as base64 breaks its lines
  await page.locator('[data-signature]').fill(` ${sign(null, toSign, keys.privateKey).toString('base64')} `)
  await page.locator('[data-sign-release]').click()
  await expect(state(page)).toHaveAttribute('data-state', 'published')
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-release-file]').click()])
  expect((await verifyRelease(new Uint8Array(await bytesOf(file)), { keys: [{ name: 'Acme', public_key: publicText, state: 'active' }] })).ok).toBe(true)
})

test('the answer to a request gets lost: its page opens all the same, and its words are not offered for the next one', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/net::ERR_FAILED/)
  const project = await readyProject(page, org, addMember)
  await addReport(page.request, org, project)
  await pageOf(browser, EDITOR, releasesPath(org, project), async (theirs) => {
    await loseAnswers(theirs, /\/releases$/, 3)
    await words(theirs, 'ask').fill('Refunds up to 5,000.')
    await theirs.locator('[data-ask-form="real"]').getByRole('button').click()
    await expect(state(theirs)).toHaveAttribute('data-state', 'asked')
    await expect(done(theirs)).toContainText('waiting for a second person')
    await expect(theirs.getByRole('heading', { name: 'refund 1.0.0' })).toBeFocused()
    expect((await platformClient(theirs.request).call('studio.releases.list', { params: { orgId: org.id, projectId: project.id }, query: {} })).releases).toHaveLength(1)
    // the same form, as soon as the request is taken back
    await theirs.locator('[data-withdraw]').click()
    await expect(state(theirs)).toHaveAttribute('data-state', 'withdrawn')
    await theirs.goto(releasesPath(org, project))
    await expect(words(theirs, 'ask')).toHaveValue('')
  })
})

test('two people at once, a lost connection, and a new sign-in in the middle', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (401|409)|net::ERR_FAILED/)
  const project = await readyProject(page, org, addMember)
  await makeKey(page.request, org)
  const { id } = await as(EDITOR, async (editor) => {
    await addReport(editor, org, project)
    return ask(editor, org, project)
  })
  const path = releasesPath(org, project, { release: id })
  await signInAs(page, org.owner.email, path, { fresh: true })
  await words(page, 'review').fill('I looked at the rule.')
  // the browser sends it twice more by itself
  await page.route('**/approve', (route) => route.abort('failed'), { times: 3 })
  await page.locator('[data-approve]').click()
  await expect(page.getByText(en('cloud.common.offline')).first()).toBeVisible()
  await expect(words(page, 'review')).toHaveValue('I looked at the rule.')

  // The sign-in is too old: the shell asks for a new one, and the sentence is still there after it
  await page.route('**/approve', (route) => route.fulfill({
    status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'reauth_required', message: 'Sign in again.', requestId: 'req_e2e_release', details: { signInUrl: '/api/v1/auth/sign-in?prompt=login&returnTo=%2F' } } }),
  }), { times: 1 })
  await page.locator('[data-approve]').click()
  await expect(page.getByRole('alert').filter({ hasText: en('web.signIn.reauthRequired') })).toBeVisible()
  await signInAgain(page, page.getByRole('button', { name: new RegExp(org.owner.email.replace(/[.@]/g, '\\$&')) }))
  await expect(state(page)).toHaveAttribute('data-state', 'asked')
  await expect(words(page, 'review')).toHaveValue('I looked at the rule.')

  // Somebody else says no first
  await pageOf(browser, ADMIN, path, async (theirs) => {
    await words(theirs, 'review').fill('The limit is too high.')
    await theirs.locator('[data-refuse]').click()
    await expect(state(theirs)).toHaveAttribute('data-state', 'refused')
  })
  await page.locator('[data-approve]').click()
  await expect(state(page)).toHaveAttribute('data-state', 'refused')
  await expect(page.locator('[data-release-step="reviewed"]')).toContainText('The limit is too high.')
  // and the editor asks again
  await pageOf(browser, EDITOR, path, async (theirs) => {
    await expect(theirs.locator('[data-withdraw]')).toHaveCount(0)
    await theirs.locator('[data-releases-back]').click()
    await words(theirs, 'ask').fill('The limit stays, as the owner said.')
    await theirs.locator('[data-ask-form="real"]').getByRole('button').click()
    await expect(state(theirs)).toHaveAttribute('data-state', 'asked')
    await theirs.locator('[data-withdraw]').click()
    await expect(state(theirs)).toHaveAttribute('data-state', 'withdrawn')
    await theirs.goto(releasesPath(org, project))
    await expect(theirs.locator('[data-release-row]')).toHaveCount(2)
  })
})

test('a viewer, an address that is wrong, and a phone with the keyboard only', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 404/)
  const project = await readyProject(page, org, addMember)
  await makeKey(page.request, org)
  await addMember(org, VIEWER, 'viewer')
  const { id } = await as(EDITOR, async (editor) => {
    await addReport(editor, org, project)
    return ask(editor, org, project, `${'ein-sehr-langes-wort'.repeat(20)} استرداد 💶`)
  })
  await pageOf(browser, VIEWER, releasesPath(org, project), async (theirs) => {
    await expect(theirs.locator('[data-may-not-ask]')).toBeVisible()
    await theirs.locator('[data-open-request] [data-open-release]').click()
    await expect(theirs.locator('[data-may-not-review="role"]')).toBeVisible()
    await expect(theirs.locator('article form, [data-withdraw]')).toHaveCount(0)
    await theirs.goto(releasesPath(org, project, { page: 'key' }))
    await expect(theirs.locator('[data-key-page="studio"]')).toBeVisible()
    await expect(theirs.locator('form, [data-replace-key]')).toHaveCount(0)
    await shot(theirs, 'key-as-viewer')
  })

  await page.goto(releasesPath(org, project, { release: '0190c0de-0000-7000-8000-00000000beef' }))
  await expect(page.locator('[data-release-gone]')).toBeVisible()

  await page.setViewportSize({ width: 320, height: 640 })
  for (const [name, query] of [['overview', {}], ['release', { release: id }], ['key', { page: 'key' }]] as const) {
    await page.goto(releasesPath(org, project, query))
    await expect(page.locator('[data-releases-view] h2').first()).toBeVisible()
    await expectNoSidewaysScroll(page, name)
    const wide = await page.locator('[data-releases-view]').evaluate((box) => [box.scrollWidth, box.clientWidth] as const)
    expect(wide[0], name).toBeLessThanOrEqual(wide[1] + 1)
    await expectAccessible(page)
    await shot(page, `phone-${name}`)
  }
  // From the sentence to the approval and the signature, without a mouse
  await signInAs(page, org.owner.email, releasesPath(org, project, { release: id }), { fresh: true })
  await words(page, 'review').focus()
  await page.keyboard.type('Read on the way home.')
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-approve]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(state(page)).toHaveAttribute('data-state', 'approved')
  await expect(page.locator('[data-sign-release]')).toBeEnabled()
  await page.locator('[data-sign-release]').focus()
  await page.keyboard.press('Enter')
  await expect(state(page)).toHaveAttribute('data-state', 'published')
})

test('alone in a personal space: a release that is only for tests', async ({ signInNew, browser }) => {
  test.slow()
  const context = await browser.newContext()
  const mine = await context.newPage()
  await signInNew(mine, `stu8-${test.info().workerIndex}-${Date.now().toString(36)}@example.test`, '/welcome')
  const { org } = await platformClient(mine.request).call('me.personalSpace.create', {})
  await openStudio(mine.request, org)
  try {
    const project = await makeProject(mine.request, org, 'Refund a customer', numbered(example('refund'), '0.1.0-draft'))
    await mine.goto(releasesPath(org, project))
    await expect(need(mine, 'second_person')).toContainText('You are alone here')
    await expect(mine.locator('[data-ask-form="real"]')).toHaveCount(0)
    await words(mine, 'tests').fill('To try it.')
    await mine.locator('[data-ask-form="tests"]').getByRole('button').click()
    await expect(state(mine)).toHaveAttribute('data-state', 'approved')
    await expect(mine.locator('article [data-for-tests]')).toBeVisible()
    await mine.locator('[data-no-key] a').click()
    await mine.getByLabel('Name of the key').fill('Mine')
    await mine.getByRole('button', { name: 'Make the key' }).click()
    await expect(mine.locator('[data-key-page="studio"]')).toContainText('a release really comes from you')
    await expectAccessible(mine)
    await mine.goBack()
    await mine.locator('[data-sign-release]').click()
    await expect(state(mine)).toHaveAttribute('data-state', 'published')
    await shot(mine, 'only-for-tests')
  } finally {
    await closeStudio(mine.request, org)
    await context.close()
  }
})
