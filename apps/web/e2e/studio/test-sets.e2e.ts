/**
 * A set out of real runs in Studio, and every set as a file (EVA-6, docs/agents/test-sets.md) on the local stack: somebody goes through the runs, says what would have been right, proposes the change, and
 * somebody else accepts it. The Runtime is made up and speaks the real messages; the real program that makes and sends such a set: apps/agent-console/e2e/case-sets.e2e.ts.
 */
import { readFile } from 'node:fs/promises'
import type { APIRequestContext, Page } from '@playwright/test'
import type { StudioTestSet } from '@nexgile/platform-client'
import { savedAt } from '../support/downloads.ts'
import { MadeUpRuntime } from '../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { idOf, part, row, type Row } from '../../../platform-api/src/studio/tests/__tests__/made-up-runs.ts'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signedInRequestContext, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, pressToShown } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { stack } from '../support/stack.ts'
import { loseAnswers, serverAway } from './support/lost-answers.ts'
import { example, makeProject } from './support/projects.ts'
import { filesOf } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { file, keep, makeSet, refunds, testsPath } from './support/tests.ts'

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

const NAME = 'After the new form'
type Project = { id: string }
const REPLACED = [
  { kind: 'name', values: 31, places: 46, made: ['Ella Winter', 'Jonas Sommer'] }, { kind: 'id', values: 46, places: 46, made: ['INV-1', 'INV-2'] },
  { kind: 'date', values: 60, places: 92, made: [] }, { kind: 'phone', values: 3, places: 3, made: ['+1 555 0100'] },
]
const setsOf = async (request: APIRequestContext, org: StudioOrg, project: Project): Promise<StudioTestSet[]> => (await platformClient(request).call('studio.tests.get', { params: { orgId: org.id, projectId: project.id } })).sets
/** A project with a set that a Runtime has sent. */
async function withSet(request: APIRequestContext, org: StudioOrg, rows: Row[], over: Parameters<typeof part>[1] = {}): Promise<{ project: Project; set: StudioTestSet; path(query?: Record<string, string>): string }> {
  const project = await makeProject(request, org, 'Refund a customer', example('refund'))
  const { pairing } = await platformClient(request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name: 'Finance <b>Köln</b>' } })
  const runtime = new MadeUpRuntime({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
  expect((await runtime.pair(pairing.code)).status).toBe(200)
  await runtime.news()
  const [first, ...more] = Array.from({ length: Math.ceil(rows.length / 50) }, (_, at) => rows.slice(at * 50, at * 50 + 50))
  const sent = part(first!, { name: NAME, moved: -41, tests: rows.length, replaced: REPLACED, isLast: more.length === 0, ...over })
  for (const [at, some] of [first!, ...more].entries()) {
    const answer = await runtime.send('POST', '/case-sets', JSON.stringify({ ...sent, rows: some, isLast: at === more.length }))
    expect([answer.status, answer.body]).toEqual([200, { problem: null }])
  }
  const set = (await setsOf(request, org, project)).find(({ runs }) => runs !== null)!
  return { project, set, path: (query = {}) => testsPath(org, project, { set: set.id, ...query }) }
}
const ofRun = (page: Page, n: number) => page.locator(`[data-run="${idOf(n)}"]`)
const nameOf = (page: Page, n: number) => ofRun(page, n).locator('[data-run-name]')
const done = (page: Page) => page.locator('[data-tests-done]')
const into = (page: Page) => page.locator('[data-tests-part="into-project"]')
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** Six that wait for a look, and four that people of the Runtime have confirmed. */
const TEN = [...[1, 2, 3, 4, 5, 6].map((n) => row(n, 'open')), ...[7, 8, 9, 10].map((n) => row(n))]
const PHOTO = process.env.EVA6_PHOTOS

test('somebody goes through the runs with keys, says what would be right, proposes the change, and somebody else accepts it', async ({ page, org, addMember }) => {
  test.slow()
  await addMember(org, 'admin@acme.test', 'admin')
  await page.setViewportSize({ width: 1440, height: 1000 })
  const { project, set } = await withSet(page.request, org, TEN)
  await page.goto(testsPath(org, project))
  const line = page.locator(`[data-test-set="${set.id}"]`)
  await expect(line).toContainText('Real runs from the Runtime “Finance <b>Köln</b>”.')
  await expect(line).toContainText('4 are done. 6 wait for a look.')
  await line.getByRole('link').click()
  await expect(page.getByRole('heading', { name: NAME, level: 2 })).toBeFocused()
  await expect(page.locator('[data-rows="10"]')).toHaveText('10 rows')
  await expect(page.locator('[data-to-look-at="6"]')).toHaveText('6 to be looked at')
  await expect(page.locator('[data-run]')).toHaveCount(6)
  await expect(page.locator('[data-replaced-kind="date"]')).toContainText('moved by 41 days, distances stay')
  await expect(ofRun(page, 1)).toContainText('booked')
  await expect(ofRun(page, 1).locator('mark').filter({ hasText: 'Ella Winter' })).toBeVisible()
  await inBothThemes(page)
  if (PHOTO) await page.screenshot({ path: `${PHOTO}/runs-1440.png` })

  await page.locator('[data-look-at-ten]').click()
  const ten = page.locator('[data-settings-dialog="ten-runs"]')
  await expect(ten.locator('li')).toHaveCount(10)
  await expect(ten.locator('mark').first()).toBeVisible()
  await inBothThemes(page)
  if (PHOTO) await page.screenshot({ path: `${PHOTO}/ten-1440.png` })
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-look-at-ten]')).toBeFocused()

  // the keys: right goes on to the next one, wrong opens the form
  await ofRun(page, 1).click({ position: { x: 3, y: 3 } })
  await expect(nameOf(page, 1)).toBeFocused()
  await page.keyboard.press('j')
  await expect(nameOf(page, 2)).toBeFocused()
  await expect(ofRun(page, 1).locator('[data-mark="right"]')).toHaveText('right')
  await expect(done(page)).toHaveText('Run 1: right. The test expects what came out.')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowUp')
  await expect(nameOf(page, 3)).toBeFocused()
  await page.keyboard.press('n')
  const form = ofRun(page, 3).locator('[data-right-form]')
  await expect(form.getByLabel('Result')).toBeFocused()
  await expect(ofRun(page, 3).locator('[data-mark="wrong"]')).toBeVisible()
  await expect(form.getByLabel('Amount')).toHaveValue('103.00')
  await inBothThemes(page)
  if (PHOTO) await page.screenshot({ path: `${PHOTO}/form-1440.png` })
  await form.locator('[data-save-right]').click()
  await expect(form.locator('[data-right-same]')).toContainText('Nothing is different from what came out.')
  await form.getByLabel('Amount').fill('a lot')
  await form.locator('[data-save-right]').click()
  await expect(form.getByLabel('Amount')).toBeFocused()
  await form.getByLabel('Amount').fill('1.200,50 €')
  await form.getByLabel('In your own words').fill('The customer sent the price of the whole table.')
  // what was typed is there again after the page is loaded again
  await page.reload()
  await expect(ofRun(page, 3).locator('[data-right-form]').getByLabel('In your own words')).toHaveValue('The customer sent the price of the whole table.')
  await expect(ofRun(page, 1), 'it is in the list of decided ones now').toHaveCount(0)
  await ofRun(page, 3).locator('[data-save-right]').dblclick()
  await expect(done(page)).toContainText('saved. The test expects what you wrote.')
  await expect(ofRun(page, 3).locator('[data-run-right]')).toContainText('right would be')
  await expect(ofRun(page, 3).locator('[data-run-right]')).toContainText('amount: 1,200.50')
  await expect(nameOf(page, 3)).toBeFocused()
  await inBothThemes(page)

  // it did something that it should not have done
  await ofRun(page, 4).getByRole('button', { name: 'Wrong', exact: true }).click()
  const other = ofRun(page, 4).locator('[data-right-form]')
  await other.getByLabel('Result').selectOption({ label: 'refused' })
  await other.locator('[data-remove-action]').click()
  await expect(other.locator('[data-right-action]')).toHaveCount(0)
  await other.locator('[data-save-right]').click()
  await expect(ofRun(page, 4).locator('[data-run-right]')).toContainText('refused')
  await expect(ofRun(page, 4).locator('[data-run-right]')).toContainText('Not: ')
  // nobody can say
  await nameOf(page, 5).click()
  await ofRun(page, 5).locator('[data-say="nobody"]').click()
  await expect(ofRun(page, 5).locator('[data-mark="left out"]')).toBeVisible()
  await expect(page.locator('[data-to-look-at="2"]')).toBeVisible()
  if (PHOTO) await page.screenshot({ path: `${PHOTO}/decided-1440.png` })

  await expect(into(page)).toContainText('As a change that somebody accepts. 7 are done. 2 wait for a look.')
  await into(page).locator('[data-propose]').dblclick()
  await expect(done(page)).toHaveText('Proposed. 7 tests wait for somebody who accepts them.')
  await expect(into(page)).toContainText('Another Owner, Admin or Studio approver has to accept it.')
  await expect(into(page).locator('[data-accept-change]')).toHaveCount(0)
  await inBothThemes(page)

  await signInAs(page, 'admin@acme.test', testsPath(org, project, { set: set.id }), { fresh: true })
  await expect(into(page).locator('[data-change-cases="7"]')).toContainText('2 of them expect something else than what came out of their runs.')
  await expect(into(page)).toContainText('2 stay here until somebody has looked at them.')
  await expect(into(page).locator('[data-take-back]')).toHaveCount(0)
  await inBothThemes(page)
  if (PHOTO) await page.screenshot({ path: `${PHOTO}/change-1440.png` })
  await into(page).locator('[data-accept-change]').dblclick()
  await expect(done(page)).toHaveText('Accepted. 7 tests are in the project now.')
  await expect(into(page)).toContainText('7 are in the project as rows.')
  // all of them run with a release, and there is nothing to turn on (#2412)
  await expect(page.locator('[data-tests-part="release"] [data-with-release="7"]')).toHaveText('All 7 runs of this set that are in the project run again.')
  await expect(page.locator('[data-all-with-release]')).toHaveCount(0)
  await expect(into(page).getByRole('heading')).toBeFocused()
  expect((await filesOf(page.request, org, project)).version, 'rows are no files').toBe(1)
})

test('as files of the package: each test is a file of a new version, and the run says where it is', async ({ page, org, addMember }) => {
  await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const { project, path } = await withSet(page.request, org, [row(1), row(2, 'open')])
  await signInAs(page, 'editor@acme.test', path(), { fresh: true })
  await expect(page.locator('[data-run]')).toHaveCount(1)
  await expect(page.locator('[data-say]'), 'an editor does not decide').toHaveCount(0)
  await into(page).locator('[data-into-as="files"]').check()
  await into(page).locator('[data-propose]').click()
  await expect(into(page)).toContainText('It waits for an Owner, Admin or Studio approver.')
  await into(page).locator('[data-take-back]').click()
  await expect(done(page)).toHaveText('The proposal is taken back.')
  await into(page).locator('[data-into-as="files"]').check()
  await into(page).locator('[data-propose]').click()
  await expect(into(page).locator('[data-change-asked="files"]')).toBeVisible()

  await signInAs(page, 'viewer@acme.test', path(), { fresh: true })
  await expect(into(page).locator('[data-change-cases="1"]')).toBeVisible()
  await expect(page.locator('[data-say], [data-propose], [data-accept-change], [data-take-back], [data-take-in], [data-delete-set]')).toHaveCount(0)
  await expect(page.locator('[data-save-as="csv"]')).toBeVisible()
  await expectNoSeriousViolations(page)

  await signInAs(page, org.owner.email, path(), { fresh: true })
  await into(page).locator('[data-accept-change]').click()
  await expect(done(page)).toHaveText('Accepted. The tests are files of version 2 now.')
  await page.locator('[data-case-list="ready"]').click()
  await nameOf(page, 1).click()
  await expect(ofRun(page, 1).locator('[data-say]')).toHaveCount(0)
  await ofRun(page, 1).locator('[data-run-file] a').click()
  await expect(page).toHaveURL(/\/code\?file=tests%2F/)
  await expect(page.getByText('Ella Winter').first()).toBeVisible()
  expect((await filesOf(page.request, org, project)).version).toBe(2)
})

test('a set is saved as CSV and as JSON lines, changed in a spreadsheet, taken in again, and becomes a new set elsewhere', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (?:400|502)/)
  const { project, set, path } = await withSet(page.request, org, TEN)
  await page.goto(path())
  const save = async (as: 'csv' | 'lines') => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator(`[data-save-as="${as}"]`).click()])
    return { name: download.suggestedFilename(), text: await readFile(await savedAt(download), 'utf8') }
  }
  const [csv, lines] = [await save('csv'), await save('lines')]
  expect([csv.name, lines.name]).toEqual([expect.stringMatching(/\.csv$/), expect.stringMatching(/\.jsonl$/)])
  expect(lines.text.trim().split('\n')).toHaveLength(10)
  await page.locator('[data-take-in]').click()
  await expect(page.getByRole('heading', { name: `Take a file into “${NAME}”` })).toBeFocused()
  await page.locator('[data-saved-file]').setInputFiles(file(csv.name, csv.text))
  await expect(page.locator('[data-nothing-changes]')).toHaveText('The file changes nothing. Everything in it is in the set already.')
  await expect(page.locator('[data-keep]')).toHaveCount(0)
  // nobody answers: the file is still there, and one press reads it again
  const away = await serverAway(page, /\/tests\/saved\/look$/)
  await page.locator('[data-saved-file]').setInputFiles(file(csv.name, csv.text))
  await expect(page.locator('[data-studio-problem="cloud.errors.unavailable"]')).toBeVisible()
  await away.back()
  await page.locator('[data-studio-problem]').getByRole('button', { name: 'Retry' }).click()
  await expect(page.locator('[data-nothing-changes]')).toBeVisible()
  await expect(page.locator('[data-studio-problem]')).toHaveCount(0)
  // it changes nothing because nobody can use what it says, and that is something else
  await page.locator('[data-saved-file]').setInputFiles(file(csv.name, csv.text.replace(',open,', ',perhaps,')))
  await expect(page.locator('[data-nothing-changes]')).toHaveText('The file changes nothing. What it says and nobody can use is below.')
  await expect(page.locator('[data-saved-list="problems"]').getByRole('listitem')).toHaveCount(1)

  // a person has said in the spreadsheet that two are right and one is not
  const [head, ...cells] = csv.text.replace('\ufeff', '').trimEnd().split('\r\n')
  const at = head!.split(',').indexOf('is_it_right')
  const marks = cells.map((one) => /,open,/.test(one)).flatMap((isOpen, index) => (isOpen ? [index] : [])).slice(0, 2)
  const changed = [head, ...cells.map((one, index) => (marks.includes(index) ? one.replace(',open,', ',right,') : one))].join('\r\n')
  expect([at > 0, marks.length]).toEqual([true, 2])
  await page.locator('[data-saved-file]').setInputFiles(file('from-excel.csv', `\ufeff${changed}\r\n`))
  await expect(page.locator('[data-saved-count="changed"]')).toHaveText('2 are changed.')
  await expect(page.locator('[data-saved-cells]')).toContainText('is_it_right')
  await inBothThemes(page)
  if (PHOTO) await page.screenshot({ path: `${PHOTO}/saved-1440.png` })
  await page.locator('[data-keep]').dblclick()
  await expect(done(page)).toHaveText('Taken in. New cases: 0. Changed cases: 2.')
  await expect(page.locator('[data-to-look-at="4"]')).toBeVisible()

  // the same file on the page for settled cases: it is known, and goes on where it belongs
  const elsewhere = await makeProject(page.request, org, 'Refund a customer, once more', example('refund'))
  await page.goto(testsPath(org, elsewhere))
  await page.locator('[data-tests-part="sets"] [data-take-in]').click()
  await page.locator('[data-saved-file]').setInputFiles(file('Refunds to keep.jsonl', lines.text, 'application/x-ndjson'))
  await expect(page.locator('[data-saved-count="added"]')).toHaveText('10 are new.')
  await expect(page.locator('[data-saved-title]')).toHaveValue('Refunds to keep')
  await inBothThemes(page)
  await page.locator('[data-saved-title]').fill('')
  await page.locator('[data-keep]').click()
  await expect(page.locator('[data-saved-title]')).toHaveAttribute('aria-invalid', 'true')
  await page.locator('[data-saved-title]').fill('Refunds to keep')
  await page.locator('[data-keep]').click()
  await expect(done(page)).toHaveText('Taken in. New cases: 10. Changed cases: 0.')
  await expect(page.getByRole('heading', { name: 'Refunds to keep', level: 2 })).toBeVisible()
  await expect(page.locator('[data-run]')).toHaveCount(6)
  await expect(page.locator('[data-tests-part="replaced"]'), 'a file does not say it').toHaveCount(0)
  expect([(await setsOf(page.request, org, elsewhere)).length, (await setsOf(page.request, org, project))[0]!.id]).toEqual([1, set.id])

  const rules = await makeSet(page.request, org, elsewhere)
  await keep(page.request, org, elsewhere, rules, refunds(8))
  await page.goto(testsPath(org, elsewhere, { set: rules.id }))
  const table = await save('csv')
  await page.goto(testsPath(org, elsewhere, { set: rules.id, page: 'file' }))
  await page.locator('[data-tests-file]').setInputFiles(file('again.csv', table.text))
  await expect(page.getByRole('heading', { name: 'Take a file into “Refunds of 2027”' })).toBeVisible()
  await expect(page.locator('[data-nothing-changes]')).toBeVisible()
  // a file that is something else says what is wrong with it
  await page.locator('[data-saved-file]').setInputFiles(file('refunds.csv', refunds(3)))
  await expect(page.locator('[data-tests-part="saved-file"]').getByRole('alert')).toBeVisible()
})

test('two people decide at once, an answer gets lost, and the service is away: nothing is written over or lost', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/Failed to load|status of (?:409|502)/)
  await addMember(org, 'admin@acme.test', 'admin')
  const { project, set, path } = await withSet(page.request, org, [row(1, 'open'), row(2, 'open'), row(3, 'open')])
  await page.goto(path())
  await expect(page.locator('[data-run]')).toHaveCount(3)
  const { request: admin } = await signedInRequestContext('admin@acme.test')
  const params = { orgId: org.id, projectId: project.id, setId: set.id }
  await platformClient(admin).call('studio.tests.decide', { params: { ...params, caseId: idOf(1) }, body: { revision: 1, who: 'wrong' } })
  await ofRun(page, 1).getByRole('button', { name: 'Right', exact: true }).click()
  await expect(ofRun(page, 1)).toContainText('Somebody else has changed this case meanwhile. It is shown as it is now.')
  await expect(ofRun(page, 1).locator('[data-mark="wrong"]')).toBeVisible()

  const lost = await loseAnswers(page, new RegExp(`/cases/${idOf(2)}$`), 1)
  await ofRun(page, 2).getByRole('button', { name: 'Right', exact: true }).click()
  await expect.poll(() => lost.lost()).toBe(1)
  await expect(ofRun(page, 2).locator('[data-mark="right"]'), 'the page sends the same press again, and it is the same decision').toBeVisible()

  await ofRun(page, 3).getByRole('button', { name: 'Wrong', exact: true }).click()
  const form = ofRun(page, 3).locator('[data-right-form]')
  await form.getByLabel('Result').selectOption({ label: 'refused' })
  const away = await serverAway(page, new RegExp(`/cases/${idOf(3)}$`))
  await form.locator('[data-save-right]').click()
  await expect(form.locator('[data-save-right]')).toBeEnabled()
  await expect(form.getByLabel('Result')).toHaveValue('result:refused')
  await away.back()
  await form.locator('[data-save-right]').click()
  await expect(ofRun(page, 3).locator('[data-run-right]')).toContainText('refused')

  // a change that somebody took back meanwhile
  await into(page).locator('[data-propose]').click()
  await expect(into(page).locator('[data-change-asked]')).toBeVisible()
  await platformClient(admin).call('studio.tests.decline', { params })
  await into(page).locator('[data-take-back]').click()
  await expect(into(page)).toContainText('Adam Admin declined the last proposal on')
  await admin.dispose()
})

test('nobody else finds the set, and with the switch off the page is as before', async ({ page, org }) => {
  const { project, set, path } = await withSet(page.request, org, [row(1), row(2, 'open')])
  const params = { orgId: org.id, projectId: project.id, setId: set.id }
  const { request } = await signedInRequestContext('owner@globex.test')
  const client = platformClient(request)
  const statusOf = (call: Promise<unknown>) => call.then(() => 200, (error: { status: number }) => error.status)
  expect(await Promise.all([
    statusOf(client.call('studio.tests.cases', { params, query: {} })), statusOf(client.call('studio.tests.change', { params })), statusOf(client.call('studio.tests.ask', { params, body: { as: 'rows' } })),
    statusOf(client.call('studio.tests.accept', { params, body: { seen: 'x' } })), statusOf(client.download('studio.tests.saved', { params, query: { as: 'csv' } })),
  ])).toEqual([404, 404, 404, 404, 404])
  await request.dispose()
  await setGaps(page.request, org, 'qua', false)
  await page.goto(path())
  await expect(page.locator('[data-tests-view]')).toHaveAttribute('data-ready', '')
  await expect(page.locator('[data-run], [data-save-as], [data-propose]')).toHaveCount(0)
  await page.goto(testsPath(org, project))
  await expect(page.getByRole('heading', { name: 'Settled cases' })).toBeVisible()
  await expect(page.locator('[data-test-set], [data-take-in]')).toHaveCount(0)
})

test('@speed 500 runs: on the page within a second, with the keyboard alone, on a phone and at double size', async ({ page, org }) => {
  test.slow()
  const long = `${'Sehr lange Beschreibung '.repeat(8)}Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichenverordnung 🏭 عربي <b>x</b>`
  const { project, path } = await withSet(page.request, org, Array.from({ length: 500 }, (_, at) => row(at + 1, 'open', at === 0 ? { letter: long } : {})), { name: long.slice(0, 200) })
  const { value: times } = await alone(async () => {
    const each: number[] = []
    for (let round = 0; round < 20; round++) {
      await page.goto(testsPath(org, project))
      await page.locator('[data-of-runs] a').waitFor()
      each.push(await pressToShown(page, '[data-of-runs] a', '[data-run]'))
    }
    return each
  })
  const p95 = times.toSorted((a, b) => a - b)[18]!
  console.log(`a set of 500 runs: p95 ${p95} ms`)
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  await expect(page.locator('[data-run]')).toHaveCount(50)
  // the keys go on over the end of the page, and none is lost that comes before the next page does
  let comes = () => {}
  const next = new Promise<void>((come) => { comes = come })
  await page.route(({ pathname, searchParams }) => pathname.endsWith('/cases') && searchParams.has('after'), async (route) => {
    await next
    await route.continue()
  })
  await nameOf(page, 1).focus()
  for (let press = 0; press < 55; press++) await page.keyboard.press('ArrowDown')
  await expect(nameOf(page, 50)).toBeFocused()
  comes()
  await expect(page.locator('[data-run]').nth(55).locator('[data-run-name]')).toBeFocused()

  for (const [width, height] of [[720, 450], [390, 760], [320, 640]] as const) {
    await page.setViewportSize({ width, height })
    await page.goto(path())
    await expect(page.locator('[data-run]').nth(49)).toBeAttached()
    await expectNoSidewaysScroll(page, `the set at ${width} px`)
  }
  await inBothThemes(page)
  if (PHOTO) await page.screenshot({ path: `${PHOTO}/runs-320.png` })
  await nameOf(page, 1).focus()
  await page.keyboard.press('Enter')
  await expect(ofRun(page, 1).locator('[data-run-all]')).toContainText('<b>x</b>')
  await nameOf(page, 1).focus()
  await page.keyboard.press('n')
  await expect(ofRun(page, 1).locator('[data-right-form]')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the form at 320 px')
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(ofRun(page, 1).locator('[data-right-form]')).toHaveCount(0)
  await expect(nameOf(page, 1)).toBeFocused()
})
