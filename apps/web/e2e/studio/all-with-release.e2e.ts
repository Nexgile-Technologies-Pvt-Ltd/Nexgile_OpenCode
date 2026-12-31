/**
 * All cases of a test set run with a release (#2412, docs/agents/test-sets.md, "What runs where") on the local stack: a set says which of its cases run, whoever may lock cases lets all of them run and
 * sees before what that is, and the page shows what came out of each. The report is made up: no model ran.
 */
import { gzipSync } from 'node:zlib'
import type { APIRequestContext, Page } from '@playwright/test'
import { inJsonLines, type SavedCase } from '@nexgile/agent-spec/make-tests'
import type { PackageTest } from '@nexgile/agent-spec/schema'
import { STUDIO_TESTS_LIMITS } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { example, makeProject } from './support/projects.ts'
import { addReport, releasesPath } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { keep, makeSet, refunds, testsPath } from './support/tests.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'qua', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'qua', false)
  await leaveStudio(page, org)
})

type Project = { id: string }
const kase = (n: number, over: Partial<SavedCase> = {}): SavedCase => ({
  nexgile_case: 1, id: n.toString(16).padStart(16, '0'), tests: { kind: 'workflow', id: 'refund' }, state: 'ready', because: null, locked: false,
  input: { invoiceId: `INV-${n}`, letter: `I want ${n} euros back.` }, start: null, day: '2027-02-15', said: [{ decision: { result: 'booked' }, day: '2027-02-15', times: 1 }], right: { result: 'booked' }, who: 'person', note: '',
  decided_by: null, decided_at: null, run: null, ...over,
})
/** A set of these cases, as a file brings them in. */
async function take(request: APIRequestContext, org: StudioOrg, project: Project, cases: SavedCase[], title = 'Refunds of last year'): Promise<string> {
  const [client, params] = [platformClient(request), { orgId: org.id, projectId: project.id }]
  const content = gzipSync(inJsonLines(cases)).toString('base64')
  const { seen } = await client.call('studio.tests.lookSaved', { params, body: { content } })
  return (await client.call('studio.tests.keepSaved', { params, body: { content, seen: seen!, title } })).setId
}
const outside = async (request: APIRequestContext, org: StudioOrg, project: Project) => platformClient(request).call('studio.tests.files', { params: { orgId: org.id, projectId: project.id }, query: { part: 'release' } })
const part = (page: Page) => page.locator('[data-tests-part="release"]')
const done = (page: Page) => page.locator('[data-tests-done]')
const PHOTO = process.env.PHOTOS_2412

test('whoever may lock cases lets all of a set run, with the keyboard, and the page shows what came out of each', async ({ page, org, addMember }) => {
  test.slow()
  await addMember(org, 'editor@acme.test', 'editor')
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const set = await take(page.request, org, project, Array.from({ length: 12 }, (_, n) => kase(n + 1, { locked: n < 2 })))
  await page.goto(testsPath(org, project, { set, cases: 'ready' }))
  await expect(part(page).locator('[data-with-release="2"]')).toHaveText('The 2 locked cases run. The other 10 that are ready do not.')
  await expect(page.locator('[data-tests-part="results"]')).toHaveCount(0)

  // the numbers come before the word, and whoever goes away from them changes nothing
  const button = part(page).getByRole('button', { name: 'Let all its cases run' })
  await button.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Let all cases of “Refunds of last year” run?')
  await expect(dialog.locator('[data-more="10"][data-runs="30"]')).toHaveText('10 more cases run each time the tests of a release run, 3 times each: 30 more runs. Each run asks the models, and that costs money.')
  await expect(dialog).toContainText('The tests that ran before do not count for the next release. They have to run again.')
  await expect(dialog.locator('[data-no-room]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  if (PHOTO) await page.screenshot({ path: `${PHOTO}/ask.png` })
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(button).toBeFocused()
  expect((await outside(page.request, org, project)).tests).toHaveLength(2)

  await page.keyboard.press('Enter')
  await dialog.getByRole('button', { name: 'Let all its cases run' }).focus()
  await page.keyboard.press('Enter')
  await expect(done(page)).toHaveText('From now on all ready cases of this set run with the tests of a release.')
  await expect(part(page).locator('[data-with-release="12"]')).toHaveText('All 12 ready cases run.')
  await expect(part(page).getByRole('button', { name: 'Let only the locked ones run' })).toBeFocused()

  // the same cases as an order gets, for whoever runs them with a program
  const { tests, noRoom } = await outside(page.request, org, project)
  expect([tests.length, noRoom]).toEqual([12, undefined])
  await addReport(page.request, org, project, { locked: tests as unknown as PackageTest[], failed: [(tests[4] as { id: string }).id], at: new Date() })
  await page.reload()
  await expect(part(page).locator('[data-last-tests="9"]')).toContainText('9 of 10 passed every time.')
  await expect(page.locator(`[data-case="${kase(5).id}"] [data-case-tested="2/3"]`)).toContainText('it passed in 2 of 3 runs. Something came out that the case does not expect.')
  await expect(page.locator('[data-case-tested="3/3"]')).toHaveCount(9)
  await expect(page.locator('[data-case-tested="3/3"]').first()).toContainText('it passed in all 3 runs.')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    if (PHOTO) await page.screenshot({ path: `${PHOTO}/set-${colorScheme}.png` })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSidewaysScroll(page, 'the page of a set')
  if (PHOTO) await page.screenshot({ path: `${PHOTO}/set-390.png`, fullPage: true })
  await page.setViewportSize({ width: 1440, height: 1000 })

  // from the report to the case, and from the set to the report
  await page.goto(releasesPath(org, project))
  await expect(page.locator('[data-report-rows="10"]')).toHaveText('10 of the cases are open ones of test sets. Their results come from the report, and their texts from the sets.')
  await expect(page.locator('[data-report-locked="2"]')).toBeVisible()
  await page.locator(`[data-to-run="${kase(5).id}"]`).click()
  await expect(page.locator(`[data-case="${kase(5).id}"]`)).toBeVisible()
  await part(page).locator('[data-to-report]').click()
  await expect(page.locator('[data-tests-view="report"]')).toContainText('13 of 14 tests are right')

  // whoever may not lock cases reads the same sentence, and has no button
  await page.goto('about:blank')
  await signInAs(page, 'editor@acme.test', testsPath(org, project))
  await expect(page.locator(`[data-test-set="${set}"] [data-set-all-run]`)).toHaveText('All its ready cases run with the tests of a release.')
  await page.goto(testsPath(org, project, { set }))
  await expect(part(page).locator('[data-with-release="12"]')).toBeVisible()
  await expect(part(page).locator('[data-all-with-release]')).toHaveCount(0)
  await signInAs(page, 'owner@acme.test', testsPath(org, project, { set }))

  // and back again
  await part(page).getByRole('button', { name: 'Let only the locked ones run' }).click()
  await expect(dialog.locator('[data-fewer="10"]')).toContainText('10 cases do not run with a release any more.')
  await dialog.getByRole('button', { name: 'Let only the locked ones run' }).click()
  await expect(done(page)).toHaveText('From now on only the locked cases of this set run with the tests of a release.')
  await expect(part(page).locator('[data-with-release="2"]')).toBeVisible()
  // the report is about other cases now, and the page does not call an open case a locked one
  await page.goto(releasesPath(org, project))
  await expect(page.locator('[data-report-locked="12"]')).toBeVisible()
})

test('a rule, a set with more cases than one run has room for, and the switch off: each says what is true for it', async ({ page, org, consoleGuard }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const rule = await makeSet(page.request, org, project, 'Of the rule')
  await keep(page.request, org, project, rule, refunds(8))
  await page.goto(testsPath(org, project, { set: rule.id }))
  await expect(page.locator('[data-tests-part="results"]')).toContainText('8 pass')
  await expect(part(page).locator('[data-with-release="0"]')).toHaveText('None of its 8 ready cases runs, because none is locked.')
  await expect(part(page)).toContainText('Studio itself runs the ready cases of a rule too, each time somebody opens this page.')
  await part(page).getByRole('button', { name: 'Let all its cases run' }).click()
  await expect(page.getByRole('dialog').locator('[data-runs="24"]')).toContainText('No model works on the cases of a rule.')
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()

  const [room, many] = [STUDIO_TESTS_LIMITS.releaseCases, STUDIO_TESTS_LIMITS.releaseCases + 100]
  const large = await take(page.request, org, project, Array.from({ length: many }, (_, n) => kase(n + 1)), 'A large one')
  await page.goto(testsPath(org, project, { set: large }))
  await part(page).getByRole('button', { name: 'Let all its cases run' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator(`[data-more="${room}"]`)).toContainText('2,000 more cases run each time the tests of a release run, 3 times each: 6,000 more runs.')
  await expect(dialog.locator('[data-no-room="100"]')).toContainText('100 more have no room and do not run. One run of the tests takes at most 2,000 cases of test sets, with 6 MB together.')
  await dialog.getByRole('button', { name: 'Let all its cases run' }).click()
  await expect(part(page).locator(`[data-with-release="${room}"]`)).toHaveText('2,000 of its cases run.')
  await expect(part(page).locator('[data-no-room="100"]')).toBeVisible()
  if (PHOTO) await page.screenshot({ path: `${PHOTO}/no-room.png` })
  await page.goto(releasesPath(org, project))
  await expect(page.locator('[data-test-runs] [data-no-room="100"]')).toContainText('100 open cases of test sets have no room and do not run.')
  await page.locator('[data-test-runs]').getByRole('link', { name: 'See the test sets' }).click()
  await expect(page.locator(`[data-test-set="${large}"] [data-set-all-run]`)).toBeVisible()

  // with the switch off nobody turns it on. What is on goes on, says so, and can be turned off
  // the page that is open at that moment, and the next one until it has heard of it, can still ask for the judges
  consoleGuard.allow(/status of 403.*\/judges/)
  await setGaps(page.request, org, 'qua', false)
  await page.goto(testsPath(org, project, { set: rule.id }))
  await expect(page.locator('[data-tests-part="results"]')).toContainText('8 pass')
  await expect(part(page)).toHaveCount(0)
  await page.goto(testsPath(org, project, { set: large }))
  await part(page).getByRole('button', { name: 'Let only the locked ones run' }).click()
  await dialog.getByRole('button', { name: 'Let only the locked ones run' }).click()
  await expect(part(page)).toHaveCount(0)
  await expect(page.locator('[data-tests-part="results"]')).toContainText('The locked cases of this set run in a Runtime, with the tests of a release.')
})
