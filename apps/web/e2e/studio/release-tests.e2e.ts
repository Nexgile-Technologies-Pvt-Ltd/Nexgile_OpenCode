/**
 * The tests of a draft that somebody starts from the page "Releases" (STU-8, #1470), on the local stack. The Runtime is made up and speaks
 * the real messages; with the real program: `apps/platform-api/src/studio/runtimes/__tests__/real-runtime.integration.ts`.
 *
 * - From "no Runtime is set up for it" to a report that lets the release be asked for, with one press.
 * - Somebody stops them while another person looks. A Runtime that could not run them, one that is away. A change while they run.
 * - Answers that get lost: the tests are ordered once, and a report is added once (#1587).
 * - The keyboard, axe in both themes, 320 px.
 */
import type { Page } from '@playwright/test'
import { MadeUpRuntime, TEST_AREA } from '../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signedInRequestContext, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { loseAnswers } from './support/lost-answers.ts'
import { example, makeProject } from './support/projects.ts'
import { approveMap, changed, filesOf, HEAD, numbered, releasesPath, reportOf, save } from './support/releases.ts'
import { closeStudio, expectNoSidewaysScroll, openStudio, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => closeStudio(page.request, org))

const EDITOR = 'editor@acme.test'
const runs = (page: Page) => page.locator('[data-test-runs]')
const start = (page: Page) => page.getByRole('button', { name: 'Run the tests' })
const need = (page: Page) => page.locator('[data-release-part="next"] [data-need="tests"]')
/** The page reads again every 15 seconds, every 3 while tests run, and at once when the person comes back to it. */
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))

async function connect(page: Page, org: StudioOrg, name: string): Promise<MadeUpRuntime> {
  const { pairing } = await platformClient(page.request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
  const runtime = new MadeUpRuntime({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
  expect((await runtime.pair(pairing.code)).status).toBe(200)
  await runtime.news()
  return runtime
}
async function take(runtime: MadeUpRuntime): Promise<string> {
  const { orders } = await runtime.news()
  expect(orders.map((order) => order.do)).toEqual(['tests'])
  return orders[0]!.id
}
const ONE = numbered(example('refund'), '1.0.0')

test('one press runs the tests of the newest version in a connected Runtime, and their report lets the release be asked for', async ({ page, org, addMember }) => {
  await addMember(org, 'admin@acme.test', 'admin')
  const project = await makeProject(page.request, org, 'Refund a customer', ONE)
  const { request: admin } = await signedInRequestContext('admin@acme.test')
  await approveMap(org, project, [admin, page.request])
  await admin.dispose()
  await page.goto(releasesPath(org, project))
  await expect(runs(page).locator('[data-no-test-places]')).toContainText('None is set up for it yet.')
  await expect(runs(page).getByRole('link', { name: 'Go to the Runtimes' })).toHaveAttribute('href', new RegExp('/studio/runtimes$'))
  await expect(start(page)).toHaveCount(0)
  await expect(need(page)).toHaveAttribute('data-ok', 'false')

  const runtime = await connect(page, org, 'Plant <b>one</b> 🏭')
  await comeBack(page)
  await expect(runs(page).getByLabel('Where to run them')).toHaveValue(`${runtime.id} ${TEST_AREA.id}`)
  await expect(runs(page)).toContainText('Plant <b>one</b> 🏭, area try-out')
  await expectNoSeriousViolations(page)
  await start(page).dblclick()
  await expect(runs(page)).toHaveAttribute('data-test-runs', 'waiting')
  await expect(page.locator('[data-release-done]')).toHaveText('The tests are waiting for the Runtime.')
  await expect(runs(page)).toContainText('The tests of version')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }

  const order = await take(runtime)
  await expect(runs(page)).toHaveAttribute('data-test-runs', 'running')
  await expect(runs(page)).toContainText('are running in Plant <b>one</b> 🏭, area try-out, since')
  await page.locator('[data-release-part="report"]').screenshot({ path: test.info().outputPath('running.png') })
  // one press ordered once
  expect((await runtime.news({ busy: [order] })).orders).toEqual([])
  const { files } = await filesOf(page.request, org, project)
  expect((await runtime.answer(order, { result: { report: (await reportOf(files, { at: new Date() })).toString() } })).status).toBe(200)

  await expect(page.locator('[data-release-done]')).toHaveText('The tests ran. Their report is on this page.')
  await expect(page.locator('[data-test-report="passed"] [data-report-source="runtime"]')).toContainText('A connected Runtime ran the tests.')
  await expect(need(page)).toHaveAttribute('data-ok', 'true')
  await expect(page.locator('[data-ask-form="real"]')).toBeVisible()
  // they can run again
  await expect(start(page)).toBeEnabled()
})

test('when the answers get lost, the tests are ordered once, and a report is added once', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/net::ERR_FAILED/)
  const project = await makeProject(page.request, org, 'Refund a customer', ONE)
  const runtime = await connect(page, org, 'Test machine')
  const reportId = async () => (await platformClient(page.request).call('studio.releases.page', { params: { orgId: org.id, projectId: project.id } })).report?.id
  await page.goto(releasesPath(org, project))
  const press = await loseAnswers(page, /\/test-runs$/)
  await start(page).click()
  await expect(page.getByText(en('cloud.common.offline')).first()).toBeVisible()
  // the page looks for itself, and there is nothing to press once more
  await expect(runs(page)).toHaveAttribute('data-test-runs', 'waiting')
  const order = await take(runtime)
  expect((await runtime.news({ busy: [order] })).orders).toEqual([])
  expect(press.lost()).toBe(3)

  const { files } = await filesOf(page.request, org, project)
  const file = { name: 'test-report.json', mimeType: 'application/json', buffer: await reportOf(files, { at: new Date() }) }
  const adding = await loseAnswers(page, /\/test-reports$/)
  await page.locator('[data-report-file]').setInputFiles(file)
  await expect(page.locator('[data-add-report]').getByRole('button')).toBeEnabled()
  const added = await reportId()
  expect([typeof added, adding.lost()]).toEqual(['string', 3])
  await adding.arrive()
  await page.locator('[data-report-file]').setInputFiles(file)
  await expect(page.locator('[data-release-done]')).toHaveText(en('studio.releases.done.reportAdded'))
  expect(await reportId()).toBe(added)
})

test('somebody else stops them, a Runtime cannot run them, and the project is changed meanwhile', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/409 \(Conflict\)/)
  await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Refund a customer', ONE)
  const runtime = await connect(page, org, 'Test machine')
  await page.goto(releasesPath(org, project))
  await start(page).click()
  await expect(runs(page)).toHaveAttribute('data-test-runs', 'waiting')

  // an Editor sees who started them, stops them with the keyboard, and the first person reads it
  const context = await browser.newContext({ viewport: { width: 320, height: 800 } })
  const theirs = await context.newPage()
  await signInAs(theirs, EDITOR, releasesPath(org, project))
  await expect(runs(theirs)).toContainText('started them on')
  await expect(start(theirs)).toHaveCount(0)
  await expectNoSidewaysScroll(theirs, 'the tests')
  await theirs.getByRole('button', { name: 'Stop the tests' }).focus()
  await theirs.keyboard.press('Enter')
  await expect(theirs.locator('[data-release-done]')).toHaveText('The tests are stopped.')
  await expect(runs(theirs)).toHaveAttribute('data-test-runs', 'stopped')
  await expect(runs(page)).toHaveAttribute('data-test-runs', 'stopped')
  await expect(runs(page)).toContainText('were stopped on')

  // the Editor starts them, and the first person, whose page does not know it yet, presses too
  await start(theirs).click()
  await expect(runs(theirs)).toHaveAttribute('data-test-runs', 'waiting')
  await start(page).click()
  await expect(runs(page)).toContainText('The tests of this project run already.')
  await expect(runs(page)).toHaveAttribute('data-test-runs', 'waiting')
  await runtime.answer(await take(runtime), { failed: 'could_not_run', message: 'The settings for tests name no system "erp".' })
  for (const one of [page, theirs]) await expect(runs(one).getByRole('alert').filter({ hasText: 'brought no report' })).toContainText('The settings for tests name no system "erp".')
  await expectNoSidewaysScroll(theirs, 'the tests')
  await theirs.locator('[data-release-part="report"]').screenshot({ path: test.info().outputPath('no-report.png') })
  await context.close()

  // a change while they run: the report is about the version before
  await start(page).click()
  await expect(runs(page)).toHaveAttribute('data-test-runs', 'waiting')
  const order = await take(runtime)
  const { version, files } = await filesOf(page.request, org, project)
  await save(page.request, org, project, (now) => changed(now, HEAD, /^version: .*$/m, 'version: "1.0.1"'))
  await expect(runs(page).locator('[data-tests-of-old-version]')).toContainText(`The newest version is ${version + 1} now.`)
  await runtime.answer(order, { result: { report: (await reportOf(files, { at: new Date() })).toString() } })
  await expect(runs(page).locator('[data-tests-of-old-version]')).toContainText(`The newest version is ${version + 1} and needs its own.`)
  await expect(page.locator('[data-no-report]')).toBeVisible()
  await expect(need(page)).toHaveAttribute('data-ok', 'false')

  // the Runtime is gone from Studio: nowhere to run them, and what happened stays to be read
  await platformClient(page.request).call('studio.runtimes.takeBack', { params: { orgId: org.id, runtimeId: runtime.id } })
  await start(page).click()
  await expect(runs(page)).toContainText('The tests cannot run there now.')
  await expect(runs(page).locator('[data-no-test-places]')).toBeVisible()
})
