/**
 * Whether a project gets better over its versions (QUA-6, docs/agents/test-report.md, "Over all versions") on the local stack: the chart on the
 * pages Tests and Judges, its table, the page of one report and the files. The reports are made up: no model ran.
 */
import { readFileSync } from 'node:fs'
import type { APIRequestContext, Page } from '@playwright/test'
import type { JudgeResult } from '@nexgile/agent-spec/judges'
import type { StudioTrend, StudioTrendReport } from '@nexgile/platform-client'
import { savedAt } from '../support/downloads.ts'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signedInRequestContext, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, pressToShown } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { serverAway } from './support/lost-answers.ts'
import { example, makeProject, type TextFile } from './support/projects.ts'
import { addReport, changed, filesOf, numbered, reportOf, save, testsOf } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { testsPath } from './support/tests.ts'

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

const FILES = example('refund')
type Options = NonNullable<Parameters<typeof reportOf>[1]>
const said = (title: string, result: number, most = 4): JudgeResult => ({ judge: title.toLowerCase().replaceAll(/[^a-z]+/g, '-'), title, version: 1, result, least: 0, most, goodFrom: 3, good: result >= 3, reason: 'It names the day.', asked: 2, costUsd: '0.002' })

/** A version for each of them, with a report where it says how the tests came out. The first is the project itself. */
async function versionsWith(request: APIRequestContext, org: StudioOrg, project: { id: string }, reports: ReadonlyArray<Options | null>, change: (files: readonly TextFile[], index: number) => TextFile[] = (files) => [...files]): Promise<void> {
  for (const [index, options] of reports.entries()) {
    if (index > 0) await save(request, org, project, (files) => change(numbered(files, `1.${index}.0`), index))
    if (options) await addReport(request, org, project, { at: new Date(Date.now() - (reports.length - index) * 3_600_000), ...options })
  }
}
const trendOf = (request: APIRequestContext, org: StudioOrg, project: { id: string }): Promise<StudioTrend> => platformClient(request).call('studio.testReports.list', { params: { orgId: org.id, projectId: project.id } })
const chart = (page: Page) => page.locator('[data-trend-chart]')
const words = (page: Page) => page.locator('[data-trend-words]')
/** Points at one version, by its place in the chart. */
async function pointAt(page: Page, index: number): Promise<{ x: number; y: number }> {
  const box = (await chart(page).boundingBox())!
  const last = Number(await chart(page).getAttribute('data-trend-chart')) - 1
  const at = { x: 58 + ((box.width - 58 - 18) / Math.max(1, last)) * index, y: 60 }
  await chart(page).hover({ position: at })
  return at
}
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('see a version fall, open its report, find the two tests, and go back to the chart', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const all = testsOf(FILES)
  const names = all.slice(0, 2)
  await page.goto(testsPath(org, project))
  const card = page.locator('[data-judges-part="trend"]')
  await expect(card.locator('[data-trend-none]')).toContainText('No test report yet.')
  await expect(card.getByRole('link', { name: 'Run the tests under Release' })).toHaveAttribute('href', /\/releases$|\/release$/)
  await expect(card.locator('[data-trend-save]')).toHaveCount(0)
  await versionsWith(page.request, org, project, [{ failed: [all[0]!] }, {}, {}, {}, {}, {}, { failed: names }, {}, {}])
  await page.reload()
  await expect(card.getByRole('heading', { name: 'Over all 9 versions' })).toBeVisible()
  await expect(chart(page).locator('[data-trend-fell]')).toHaveCount(1)
  await expect(chart(page).locator('[data-trend-fell="7"] text')).toHaveText('version 7: 2 tests fell')
  await expect(chart(page).locator('[data-trend-tick]')).toHaveText(['0%', '50%', '100%'])
  // a sheet of paper is narrower than the window, and the chart then too: otherwise the browser makes all the letters on the sheet smaller
  const isWide = () => chart(page).locator('svg').first().evaluate((svg) => svg.getBoundingClientRect().width > 640)
  expect(await isWide()).toBe(true)
  await page.evaluate(() => { dispatchEvent(new Event('beforeprint')) })
  expect(await isWide()).toBe(false)
  await page.evaluate(() => { dispatchEvent(new Event('afterprint')) })
  await expect.poll(isWide).toBe(true)
  // at the bottom of the chart the words stand above the numbers of the versions, and not on them (Playwright's own boundingBox() of a text in
  // a drawing is the corner of the drawing in WebKit)
  const [end, start] = await chart(page).evaluate((drawn) => {
    const boxOf = (one: string) => drawn.querySelector(one)!.getBoundingClientRect()
    return [boxOf('[data-trend-fell="7"] text').bottom, boxOf('[data-trend-version="8"]').top]
  })
  expect(end).toBeLessThanOrEqual(start! + 1)

  // each point is the number of its report
  const { reports } = await trendOf(page.request, org, project)
  for (const [index, { version, read }] of reports.toReversed().entries()) {
    await pointAt(page, index)
    await expect(words(page)).toContainText(`Version ${version},`)
    await expect(words(page)).toContainText(`${read!.numbers.right} of ${all.length} tests are right`)
  }
  const at = await pointAt(page, 6)
  await expect(words(page)).toContainText('2 tests began to fail:')
  await page.screenshot({ path: test.info().outputPath('tests.png'), fullPage: true })
  await inBothThemes(page)
  await chart(page).click({ position: at })

  await expect(page.getByRole('heading', { name: 'The tests of version 7' })).toBeFocused()
  const fell = page.locator('[data-trend-changed="fell"]')
  await expect(fell.locator('summary')).toHaveText('2 tests began to fail')
  expect((await fell.locator('[data-trend-test]').evaluateAll((lines) => lines.map((line) => line.getAttribute('data-trend-test')))).sort()).toEqual([...names].sort())
  await expect(page.locator('[data-judges-part="changes"]').getByRole('heading')).toHaveText('What is different from version 6')
  await expect(page.locator('[data-test-report="failed"] [data-not-passed-one]')).toHaveCount(2)
  await page.screenshot({ path: test.info().outputPath('report.png'), fullPage: true })
  await inBothThemes(page)
  await page.goBack()
  await expect(chart(page)).toBeVisible()
  await page.goForward()
  await expect(page.getByRole('heading', { name: 'The tests of version 7' })).toBeVisible()
  await page.locator('[data-tests-back]').click()
  await expect(page.getByRole('heading', { name: 'Settled cases' })).toBeVisible()
})

test('cost, time and judges, each on a scale of its own, and the address says what the chart shows', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const judges = (one: number, two: number): JudgeResult[][] => [1, 2, 3].map(() => [said('Letter is <b>complete</b>', one), said('Tone', two), said('Rests on its sources', 4), said('Answers the question', 3)])
  await versionsWith(page.request, org, project, [{ costUsd: '0.02', ms: 1_000, judges: judges(2, 4) }, { costUsd: '0.03', ms: 2_500, judges: judges(3, 3) }, { costUsd: '0.0125', ms: 9_000, judges: judges(4, 1) }])
  await page.goto(testsPath(org, project))
  await expect(chart(page).locator('[data-trend-line="right"]')).toHaveCount(1)
  await page.getByRole('button', { name: 'Cost', exact: true }).click()
  await expect(page).toHaveURL(/trend=cost/)
  await expect(chart(page).locator('[data-trend-tick]')).toHaveText(['$0.00', '$0.01', '$0.02', '$0.03'])
  await pointAt(page, 2)
  await expect(words(page)).toContainText('A run costs $0.0125')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Cost', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Time', exact: true }).click()
  await pointAt(page, 1)
  await expect(words(page)).toContainText('A run takes 2.5 s')

  // on the page of the judges their results come first
  await page.goto(testsPath(org, project, { page: 'judges' }))
  await expect(page.locator('[data-trend-judges="3"]')).toBeVisible()
  await expect(chart(page).locator('[data-trend-line]')).toHaveCount(3)
  await pointAt(page, 0)
  await expect(words(page)).toContainText('Letter is <b>complete</b>: 50% (2 of 4 on average, 0 of')
  const tone = page.locator('[data-trend-judge="file tone"]')
  await expect(tone).toHaveAttribute('aria-pressed', 'true')
  const colorOf = (name: string) => page.locator(`[data-trend-line="file ${name}"] path`).first().getAttribute('stroke')
  const before = await colorOf('letter-is-b-complete-b-')
  await tone.click()
  await expect(chart(page).locator('[data-trend-line]')).toHaveCount(2)
  expect(await colorOf('letter-is-b-complete-b-'), 'the others keep their look').toBe(before)
  const [other] = await page.locator('[data-trend-judge][aria-pressed="false"]').evaluateAll((all) => all.map((one) => one.getAttribute('data-trend-judge')).filter((one) => one !== 'file tone'))
  await page.locator(`[data-trend-judge="${other}"]`).click()
  await expect(chart(page).locator(`[data-trend-line="${other}"]`)).toHaveCount(1)
  await inBothThemes(page)
  await page.screenshot({ path: test.info().outputPath('judges.png'), fullPage: true })
})

test('other tests than before, a report that cannot be read, two reports of a version, and versions without one', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const [first] = testsOf(FILES)
  // the third version has no report, and the fourth one test more
  await versionsWith(page.request, org, project, [{}, {}, null, {}], (files, index) => {
    if (index !== 3) return [...files]
    const own = files.find(({ path }) => path === `tests/${first}.yaml`)!
    return [...files, { path: `tests/${first}-again.yaml`, content: own.content.replace(/^id: .*$/m, `id: ${first}-again`) }]
  })
  await addReport(page.request, org, project, { at: new Date(Date.now() - 60_000), failed: [first!] })
  const { reports } = await trendOf(page.request, org, project)
  expect(reports.map(({ version, counts }) => [version, counts])).toEqual([[4, true], [4, false], [2, true], [1, true]])
  // a report that nobody can read cannot be added: the service says of one that it is so
  await page.route(/\/test-reports$/, (route) => route.request().method() === 'GET' ? route.fulfill({ json: { reports: reports.map((one) => (one.version === 2 ? { ...one, read: null } : one)) } }) : route.fallback())
  await page.goto(testsPath(org, project))
  await expect(chart(page).locator('[data-trend-version]')).toHaveText(['1', '2', '4'])
  await expect(chart(page).locator('[data-trend-unread="2"]')).toHaveCount(1)
  await expect(chart(page).locator('[data-trend-other="4"]')).toHaveCount(1)
  await expect(page.locator('[data-trend-signs]')).toContainText('Other tests ran than before')
  await expect(page.locator('[data-trend-signs]')).toContainText('The report cannot be read')
  await pointAt(page, 1)
  await expect(words(page)).toContainText('The report of this version cannot be read, so nobody knows how its tests came out.')
  await pointAt(page, 2)
  await expect(words(page)).toContainText('Other tests ran than for version 2')
  await page.locator('[data-trend-table] summary').click()
  await expect(page.locator('[data-trend-row]')).toHaveCount(4)
  await expect(page.locator('[data-trend-row="4"]').nth(1)).toContainText('An older report of this version')
  await expect(page.locator('[data-trend-row="2"]')).toContainText('cannot be read')
  await inBothThemes(page)
  await page.locator('[data-trend-row="4"]').first().getByRole('link').click()
  await expect(page.locator('[data-trend-other-tests]')).toContainText('New: 1. Not there any more: 0.')
  await page.goto(testsPath(org, project, { page: 'report', report: reports[1]!.id }))
  await expect(page.getByText('A newer report about this version counts instead.')).toBeVisible()
})

test('one report only, and one that Studio does not keep any more', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const [first] = testsOf(FILES)
  await versionsWith(page.request, org, project, [{ failed: [first!] }])
  await page.goto(testsPath(org, project))
  await expect(page.getByRole('heading', { name: 'One version with a test report' })).toBeVisible()
  await expect(chart(page).locator('circle')).toHaveCount(1)
  await pointAt(page, 0)
  await expect(words(page)).toContainText('Version 1,')
  await page.route(/\/test-reports\/[^/]+$/, async (route) => {
    const whole = await (await route.fetch()).json()
    await route.fulfill({ json: { ...whole, isKept: false, report: null } })
  })
  await chart(page).click()
  await expect(page.locator('[data-trend-not-kept]')).toContainText('Studio keeps the last 20 test reports of a project')
  await expect(page.locator(`[data-trend-test="${first}"]`)).toBeVisible()
  await expect(page.getByText('No earlier version has a test report')).toBeVisible()
  await inBothThemes(page)
})

test('the files have every report, and a title that a spreadsheet would run is only a title', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Kunden: Geld & <b>mehr</b>', changed(FILES, `tests/${testsOf(FILES)[0]}.yaml`, /^title: .*$/m, `title: "=1+2"`))
  const [first] = testsOf(FILES)
  await versionsWith(page.request, org, project, [{}, { failed: [first!] }])
  await page.goto(testsPath(org, project))
  const saved = async (format: 'csv' | 'json') => {
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator(`[data-trend-save="${format}"]`).click()])
    return { name: file.suggestedFilename(), text: readFileSync(await savedAt(file), 'utf8') }
  }
  const csv = await saved('csv')
  expect(csv.name).toBe('test-reports-Kunden-Geld-&-b-mehr-b.csv')
  expect(csv.text.split('\r\n')).toHaveLength(4)
  expect(csv.text).toContain(`,'=1+2,`)
  expect([/\d{4}-\d\d-\d\dT\d/.test(csv.text), /Added \([\w/+-]+\)/.test(csv.text)], 'times for a person, and whose clock that is').toEqual([false, true])
  const json = await saved('json')
  expect(json.name).toMatch(/\.json$/)
  expect(JSON.parse(json.text).reports).toEqual((await trendOf(page.request, org, project)).reports.toReversed())
})

test('who may: a viewer looks and saves, another organisation finds nothing, and the switch takes it away', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 40[34]/)
  await addMember(org, 'viewer@acme.test', 'viewer')
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  await versionsWith(page.request, org, project, [{}])
  const [{ id }] = (await trendOf(page.request, org, project)).reports as [StudioTrendReport]
  await signInAs(page, 'viewer@acme.test', testsPath(org, project), { fresh: true })
  await expect(chart(page)).toBeVisible()
  await expect(page.locator('[data-trend-save="csv"]')).toBeEnabled()
  const { request: grace } = await signedInRequestContext('owner@globex.test')
  for (const rest of ['test-reports', `test-reports/${id}`, 'test-reports-table?format=csv']) expect((await grace.get(`/api/v1/orgs/${org.id}/studio/projects/${project.id}/${rest}`)).status()).toBe(404)
  await grace.dispose()
  const { request: owner } = await signedInRequestContext(org.owner.email)
  await setGaps(owner, org, 'qua', false)
  await page.goto(testsPath(org, project))
  await expect(page.getByRole('heading', { name: 'Settled cases' })).toBeVisible()
  await expect(page.locator('[data-trend]')).toHaveCount(0)
  await page.goto(testsPath(org, project, { page: 'report', report: id }))
  await expect(page.getByRole('heading', { name: 'Settled cases' })).toBeVisible()
  await owner.dispose()
})

test('a service that is slow or away: a waiting state, one sentence and Retry, and a report that is not there', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load|status of (?:500|502|404)/)
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  await versionsWith(page.request, org, project, [{}])
  await page.route(/\/test-reports$/, async (route) => {
    await new Promise((done) => setTimeout(done, 5_000))
    await route.continue()
  })
  await page.goto(testsPath(org, project))
  await expect(page.locator('[data-judges-part="trend"], [data-tests-part="trend"]').getByText('Reading the test reports')).toBeVisible()
  await expect(chart(page)).toBeVisible({ timeout: 15_000 })
  await page.unroute(/\/test-reports$/)
  const away = await serverAway(page, /\/test-reports$/)
  await page.reload()
  const card = page.locator('[data-judges-part="trend"]')
  await expect(card.getByRole('button', { name: 'Retry' })).toBeVisible()
  await away.back()
  await card.getByRole('button', { name: 'Retry' }).click()
  await expect(chart(page)).toBeVisible()
  await page.goto(testsPath(org, project, { page: 'report', report: '00000000-0000-7000-8000-000000000000' }))
  await expect(page.getByRole('heading', { name: 'This project has no such test report.' })).toBeVisible()
})

/** The service with as many: trend.integration.ts. */
function many(reports: readonly StudioTrendReport[], count: number): StudioTrend {
  const [one] = reports
  const { numbers } = one!.read!
  return {
    reports: Array.from({ length: count }, (_, index) => {
      const version = count - index
      const right = version % 97 === 0 ? 80 : 100 - (version % 5)
      return {
        ...one!, id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, version, release: version % 100 === 0 ? { version: `${version / 100}.0.0`, takenBack: false } : null,
        read: { ...one!.read!, numbers: { ...numbers, tests: 100, right }, changes: { since: Math.max(1, version - 1), testsChanged: false, fell: version % 97 === 0 ? 19 : 0, rose: 0, fellNames: version % 97 === 0 ? [{ id: 'köln', title: `Ein Fall aus Köln ${version}` }] : [], roseNames: [] } },
      }
    }),
  }
}

test('@speed 500 reports are drawn in under a second, 1,000 are on the page and searched, and the line keeps to its values', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1280, height: 900 })
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  await versionsWith(page.request, org, project, [{}])
  const { reports } = await trendOf(page.request, org, project)
  let count = 500
  await page.route(/\/test-reports$/, (route) => route.fulfill({ json: many(reports, count) }))
  const { value: slowest } = await alone(async () => {
    const found: Record<number, number> = {}
    for (count of [500, 1_000]) {
      const times: number[] = []
      for (let round = 0; round < 12; round++) {
        await page.goto(`${testsPath(org, project, { page: 'proposed' })}`)
        await page.locator('[data-tests-back]').waitFor()
        times.push(await pressToShown(page, '[data-tests-back]', '[data-trend-line] path'))
      }
      found[count] = Math.max(...times)
    }
    return found
  })
  for (const [drawn, ms] of Object.entries(slowest)) {
    console.log(`${drawn} reports: the slowest of 12 ${ms} ms`)
    if (await budgetCounts(page)) expect(ms, `${drawn} reports`).toBeLessThan(1_000)
  }
  await page.getByLabel('Versions', { exact: true }).selectOption({ label: 'All 1,000' })
  await expect(page).toHaveURL(/last=all/)
  await expect(chart(page)).toHaveAttribute('data-trend-chart', '1000')
  await page.screenshot({ path: test.info().outputPath('many.png'), fullPage: true })
  await page.locator('[data-trend-table] summary').click()
  await expect(page.locator('[data-trend-row]')).toHaveCount(50)
  await page.locator('[data-trend-more]').click()
  await expect(page.locator('[data-trend-row]')).toHaveCount(100)
  await page.getByLabel('Search the test reports').fill('KOLN 485')
  await expect(page.locator('[data-trend-row]')).toHaveCount(1)
  await expect(page.locator('[data-trend-row="485"]')).toBeVisible()
  await page.getByLabel('Search the test reports').fill('nobody wrote this')
  await expect(page.getByText('No test report has these words.')).toBeVisible()
  await expectNoSeriousViolations(page)
})

test('with the keyboard alone, and on phones of 390 and 320 px with a finger', async ({ page, org, browser }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const all = testsOf(FILES)
  await versionsWith(page.request, org, project, [{}, { failed: all.slice(0, 1) }, {}])
  await page.goto(testsPath(org, project))
  await chart(page).waitFor()
  const until = async (selector: string) => {
    for (let press = 0; press < 80; press++) {
      if (await page.evaluate((one) => document.activeElement?.matches(one), selector)) return
      await page.keyboard.press('Tab')
    }
    throw new Error(`the keyboard does not reach ${selector}`)
  }
  await until('[data-trend-chart]')
  await expect(chart(page)).toHaveAttribute('aria-valuenow', '3')
  await page.keyboard.press('ArrowLeft')
  await expect(chart(page)).toHaveAttribute('aria-valuetext', /^Version 2, .*1 test began to fail/)
  await expect(words(page)).toContainText('Version 2,')
  await page.keyboard.press('Escape')
  await expect(words(page)).toHaveCount(0)
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'The tests of version 2' })).toBeFocused()
  await page.goBack()
  // a program that reads the page presses it, and points nowhere
  await chart(page).evaluate((drawn) => (drawn as HTMLElement).click())
  await expect(page.getByRole('heading', { name: 'The tests of version 3' })).toBeFocused()
  await page.goBack()

  const state = await page.context().storageState()
  for (const width of [390, 320]) {
    const phone = await browser.newContext({ storageState: state, viewport: { width, height: 720 }, hasTouch: true, baseURL: new URL(page.url()).origin })
    const small = await phone.newPage()
    await small.goto(testsPath(org, project))
    await chart(small).waitFor()
    await expectNoSidewaysScroll(small, `the chart at ${width} px`)
    // the first touch shows the numbers, the second one opens the report
    await chart(small).tap({ position: { x: 60, y: 60 } })
    await expect(words(small)).toContainText('Version 1,')
    await small.screenshot({ path: test.info().outputPath(`phone-${width}.png`) })
    await chart(small).tap({ position: { x: 60, y: 60 } })
    await expect(small.getByRole('heading', { name: 'The tests of version 1' })).toBeVisible()
    await expectNoSidewaysScroll(small, `a report at ${width} px`)
    await expectNoSeriousViolations(small)
    await phone.close()
  }
})
