/**
 * The reports for any days over all Runtimes (SEE-4, docs/agents/all-runtimes.md) on the local stack, with made-up Runtimes that sign their requests as the
 * real one does:
 *
 * - The normal way: a quarter by cost centre and then agent beside the quarter before, columns that somebody chooses, a file with commas and one for Excel.
 *   With axe in both themes, on a phone and at 320 px, and once more with the keyboard alone.
 * - By person for an Owner; a Viewer is not offered it, and neither the address nor the route gives it to them. Another organisation finds nothing, and with the
 *   switch off none of it is there.
 * - A Runtime that was silent for a week, a key that was taken back, areas that tell less; nothing there yet; names of any kind.
 * - Slow answers, an error, a lost line; 1,000 lines.
 *
 * What the numbers are made of is tested in apps/platform-api/src/studio/all-runtimes/__tests__/use.integration.ts.
 */
import { readFile } from 'node:fs/promises'
import type { APIRequestContext, Page } from '@playwright/test'
import { daysBeside, daysOf } from '@nexgile/agent-spec/use-times'
import type { StudioLinkPayer, StudioLinkUseDay, StudioLinkUseLine } from '@nexgile/agent-spec/studio-link'
import type { StudioUseReport } from '@nexgile/platform-client'
import { savedAt } from '../support/downloads.ts'
import { MadeUpRuntime } from '../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { pickWithArrow } from '../support/select.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { Hands } from './support/hands.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'obs', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'obs', false)
  await leaveStudio(page, org)
})

const TODAY = new Date().toISOString().slice(0, 10)
const dayBefore = (ago: number, from = TODAY): string => new Date(Date.parse(from) - ago * 86_400_000).toISOString().slice(0, 10)
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const pathOf = (org: StudioOrg, query = ''): string => `/o/${org.slug}/studio/all-runtimes/use${query}`
const API = /\/api\/v1\/.+\/studio\/all-runtimes\/use(\?|$)/
const lineOf = (page: Page, name: string) => page.locator(`[data-use-line="${name}"]`)
const choice = (page: Page, name: string) => page.locator(`[data-use-choice="${name}"]`)
const total = (page: Page) => page.locator('[data-use-level="total"]')
/** `by`: what the report that shows is by, such as `cost_centre agent`. */
const ready = (page: Page, by = 'runtime') => page.locator(`[data-use-page][data-ready="${by}"]`)
async function open(page: Page, org: StudioOrg, query = '', by = 'runtime'): Promise<void> {
  await page.goto(pathOf(org, query))
  await expect(ready(page, by)).toBeVisible()
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

type Tells = 'no' | 'numbers' | 'people'
class Program extends MadeUpRuntime {
  async ok(path: string, body: object): Promise<void> {
    const sent = await this.send('POST', path, JSON.stringify(body))
    expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300)
  }
  /** What each of its areas lets Studio know. */
  allows(areas: Readonly<Record<string, Tells>>): Promise<void> {
    return this.ok('/now', { keepsBack: [], areas: Object.entries(areas).map(([id, use]) => ({ id, waiting: null, budget: null, use })) })
  }
  async tells(days: readonly StudioLinkUseDay[]): Promise<void> {
    for (let at = 0; at < days.length; at += 40) await this.ok('/use', { days: days.slice(at, at + 40) })
  }
}
async function connect(request: APIRequestContext, org: StudioOrg, name: string, areas: Readonly<Record<string, Tells>>): Promise<Program> {
  const { pairing } = await platformClient(request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
  const program = new Program({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
  expect((await program.pair(pairing.code)).status).toBe(200)
  program.areas = Object.keys(areas).map((id) => ({ id, isTest: false, open: 0, active: [], models: [] }))
  await program.news()
  await program.allows(areas)
  return program
}

/** The runs of one agent on a day: each took so many seconds, and cost so many cents. */
interface Work {
  agent: string
  centre: string
  runs: number
  seconds?: number
  cents: number
  failed?: number
  who?: StudioLinkPayer
}
function dayWith(day: string, area: string, works: readonly Work[]): StudioLinkUseDay {
  const line = ({ agent, centre, runs, seconds = 48, cents, failed = 0, who }: Work, of: StudioLinkUseLine['of']): StudioLinkUseLine => ({
    of, name: { all: '', agent, workflow: 'decide', release: '1.4.0', model: 'careful-1' }[of], package: 'claims', costCentre: centre, ...(who && { who }),
    runs, allRuns: runs, talks: Math.floor(runs / 2), failed, waited: 1, worked: { sum: runs * seconds * 1_000, steps: [[seconds * 1_000, runs]] }, firstWord: null, savedMinutes: String(runs * 6),
    costUsd: (runs * cents / 100).toFixed(2), calls: runs * 3, callsWithoutPrice: 0, tokensIn: runs * 9_000, tokensCached: runs * 3_000, tokensOut: runs * 800, tokensThinking: null, judged: 0, scoreSum: null,
  })
  // two agents of one person and cost centre are two lines of `all` too: a run of theirs has one agent here
  return { day, area, tells: works.some(({ who }) => who) ? 'people' : 'numbers', keptBack: [], lines: (['all', 'agent', 'workflow', 'release', 'model'] as const).flatMap((of) => merged(works.map((one) => line(one, of)))) }
}
/** A line of a day stands there once. */
function merged(lines: readonly StudioLinkUseLine[]): StudioLinkUseLine[] {
  const add = (a: number | null, b: number | null): number => (a ?? 0) + (b ?? 0)
  return [...Map.groupBy(lines, ({ name, costCentre, who }) => JSON.stringify([name, costCentre, who])).values()].map((some) => some.reduce((a, b) => {
    const steps = new Map(a.worked!.steps)
    for (const [ms, times] of b.worked!.steps) steps.set(ms, (steps.get(ms) ?? 0) + times)
    return {
      ...a, runs: add(a.runs, b.runs), allRuns: add(a.allRuns, b.allRuns), talks: add(a.talks, b.talks), failed: add(a.failed, b.failed), waited: add(a.waited, b.waited), calls: add(a.calls, b.calls),
      worked: { sum: a.worked!.sum + b.worked!.sum, steps: [...steps].toSorted(([one], [other]) => one - other) }, savedMinutes: String(Number(a.savedMinutes) + Number(b.savedMinutes)), costUsd: (Number(a.costUsd) + Number(b.costUsd)).toFixed(2),
      tokensIn: add(a.tokensIn, b.tokensIn), tokensCached: add(a.tokensCached, b.tokensCached), tokensOut: add(a.tokensOut, b.tokensOut),
    }
  }))
}
const KIM = { kind: 'person', id: 'u-1', name: 'Kim Reyes', email: 'kim@acme.test' } as const
const NOA = { kind: 'person', id: 'u-2', name: 'Noa Brandt', email: 'noa@acme.test' } as const
const NIGHTLY = { kind: 'key', id: 'k-1', name: 'Nightly import' } as const

/** Two Runtimes: Berlin names people, Austin does not, and the sales of Austin tell nothing more than before. The same work in the last quarter and half of it in the one before. */
async function twoRuntimes(request: APIRequestContext, org: StudioOrg): Promise<{ berlin: Program; austin: Program; quarter: { from: string; to: string } }> {
  const quarter = daysOf('last_quarter', TODAY)
  const before = daysBeside('before', 'last_quarter', quarter, TODAY)
  const berlin = await connect(request, org, 'Berlin', { finance: 'people' })
  const austin = await connect(request, org, 'Austin', { service: 'numbers', sales: 'no' })
  await berlin.tells([[quarter.from, 1], [quarter.to, 1], [before.from, 0.5], [before.to, 0.5]].map(([day, share]) => dayWith(String(day), 'finance', [
    { agent: 'refund-desk', centre: 'Service', runs: 100 * Number(share), seconds: 30, cents: 20, failed: 2, who: KIM },
    { agent: 'letter-writer', centre: 'Service', runs: 40 * Number(share), seconds: 90, cents: 50, who: NOA },
    { agent: 'letter-writer', centre: 'Accounts', runs: 60 * Number(share), seconds: 90, cents: 50, failed: 1, who: NIGHTLY },
  ])))
  await austin.tells([dayWith(quarter.from, 'service', [{ agent: 'refund-desk', centre: 'Service', runs: 50, seconds: 300, cents: 10 }])])
  return { berlin, austin, quarter }
}

test('last quarter by cost centre and then agent beside the quarter before: columns, both files, on every width', async ({ page, org }) => {
  test.slow()
  const { quarter } = await twoRuntimes(page.request, org)
  await page.goto(`/o/${org.slug}/studio/all-runtimes`)
  await page.locator('[data-all-runtimes-use]').click()
  await expect(page).toHaveURL(`${stack.web}${pathOf(org)}`)
  await expect(ready(page)).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: en('studio.use.title') })).toBeFocused()

  await choice(page, 'time').selectOption('last_quarter')
  await choice(page, 'by').selectOption('cost_centre')
  await choice(page, 'then').selectOption('agent')
  await expect(ready(page, 'cost_centre agent')).toBeVisible()
  await expect(page).toHaveURL(/time=last_quarter&by=cost_centre&then=agent$/)

  // Berlin: 2 × (100 + 40) for Service and 2 × 60 for Accounts; Austin: 50 for Service
  const [service, accounts] = [lineOf(page, 'Service'), lineOf(page, 'Accounts')]
  const cell = (line: typeof service, column: string) => line.locator(`[data-column="${column}"]`)
  await expect(cell(service, 'runs')).toContainText('330')
  await expect(cell(service, 'cost')).toContainText('$85.00')
  await expect(cell(accounts, 'runs')).toContainText('120')
  await expect(cell(accounts, 'cost')).toContainText('$60.00')
  await expect(cell(total(page), 'runs')).toContainText('450')
  await expect(cell(total(page), 'cost')).toContainText('$145.00')
  await expect(cell(accounts, 'runs')).toContainText('+100%')
  // the middle of 200 × 30 s, 80 × 90 s and 50 × 300 s is none of the three middles, and their mean neither
  await expect(cell(service, 'middle_time')).toContainText('30 sec')
  // the dearest line is open, and its agents make its sum
  await expect(page.locator('[data-use-level="inner"]')).toHaveCount(2)
  await expect(page.locator('[data-use-level="inner"]').filter({ hasText: 'refund-desk' }).locator('[data-column="cost"]')).toContainText('$45.00')
  await expect(page.locator('[data-use-level="inner"]').filter({ hasText: 'letter-writer' }).locator('[data-column="cost"]')).toContainText('$40.00')
  await accounts.getByRole('button').click()
  await expect(page.locator('[data-use-level="inner"]')).toHaveCount(3)
  // an area that tells nothing more is named, by its Runtime
  await page.locator('[data-use-less] summary').click()
  await expect(page.locator('[data-less="no"]')).toContainText('sales of Austin')
  await expect(page.locator('[data-less="numbers"]')).toContainText('service of Austin')
  await expectAccessible(page)
  await shot(page, 'use')

  // Columns: the browser remembers them, also after a reload
  await page.locator('[data-use-columns]').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'use-columns')
  for (const column of ['talks', 'people', 'tokens', 'waited', 'time_saved']) await page.locator(`[data-use-column="${column}"]`).uncheck()
  for (const column of ['p95_time', 'cost_share']) await page.locator(`[data-use-column="${column}"]`).check()
  await page.getByRole('dialog').getByRole('button', { name: en('studio.use.columns.show') }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('[data-use-columns="6"]')).toBeFocused()
  await expect(cell(service, 'p95_time')).toContainText('5 min')
  await expect(cell(service, 'cost_share')).toContainText('58.6%')
  await page.reload()
  await expect(ready(page, 'cost_centre agent')).toBeVisible()
  await expect(page.locator('[data-use-columns="6"]')).toBeVisible()

  // The files have these columns, the days, and the same sums. A heading with a comma in it stands in quotes
  const save = async (as: 'csv' | 'xlsx') => {
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator(`[data-use-file="${as}"]`).click()])
    expect(file.suggestedFilename()).toMatch(new RegExp(`^[\\w.-]+\\.${as}$`))
    return readFile(await savedAt(file))
  }
  const rows = (await save('csv')).toString('utf8').replace(/^\uFEFF/, '').trim().split('\r\n').map((row) => row.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/))
  expect(rows[0]).toEqual(expect.arrayContaining(['Cost centre', 'Agent', 'Runs', 'Cost in USD', '95 of 100 within seconds', 'Of the cost in %']))
  expect(rows).toHaveLength(4)
  const at = (title: string): number => rows[0]!.indexOf(title)
  expect(rows.slice(1).map((row) => row.slice(0, 2))).toEqual(rows.slice(1).map(() => [quarter.from, quarter.to]))
  expect(rows.slice(1).reduce((sum, row) => sum + Number(row[at('Cost in USD')]), 0)).toBe(145)
  expect(rows.slice(1).reduce((sum, row) => sum + Number(row[at('Runs')]), 0)).toBe(450)
  expect((await save('xlsx')).subarray(0, 2).toString()).toBe('PK')

  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoSidewaysScroll(page, `the use at ${width} px`)
    await expectNoSeriousViolations(page)
    await shot(page, `use-${width}`)
  }
  // what somebody chose stands in the address, so Back leaves the page and does not walk through every choice
  await page.goBack()
  await expect(page.locator('[data-all-runtimes]')).toBeVisible()
})

test('the whole way with the keyboard, two days that somebody writes, and the days before that Studio does not have', async ({ page, org }) => {
  test.slow()
  const { quarter } = await twoRuntimes(page.request, org)
  const hands = new Hands(page, false)
  await page.goto(`/o/${org.slug}/studio/all-runtimes`)
  await hands.press(page.locator('[data-all-runtimes-use]'))
  await expect(ready(page)).toBeVisible()
  await hands.reach(choice(page, 'by'))
  await pickWithArrow(choice(page, 'by'), 'ArrowDown')
  await expect(ready(page, 'area')).toBeVisible()
  await expect(choice(page, 'by')).toBeFocused()

  await page.goto(pathOf(org, `?time=days&from=${quarter.to}&to=${quarter.from}`))
  await expect(ready(page)).toBeVisible()
  // whoever names the last day first means the same days
  await expect(total(page).locator('[data-column="runs"]')).toContainText('450')
  await page.getByLabel(en('studio.use.days.to')).fill(quarter.from)
  await page.keyboard.press('Enter')
  await expect(total(page).locator('[data-column="runs"]')).toContainText('250')
  await expect(page).toHaveURL(new RegExp(`from=${quarter.from}&to=${quarter.from}$`))

  // so long ago Studio had nothing: that stands there, and no made-up minus
  await choice(page, 'beside').selectOption('year_ago')
  await expect(page.locator('[data-use-shown]')).toContainText('Studio keeps these numbers for 400 days.')
  await expect(page.locator('[data-column="runs"]').first()).not.toContainText('%')

  await hands.press(page.locator('[data-use-columns]'))
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('[data-use-columns]')).toBeFocused()
  const [file] = await Promise.all([page.waitForEvent('download'), hands.press(page.locator('[data-use-file="csv"]'))])
  expect(file.suggestedFilename()).toMatch(/\.csv$/)
  await expect(page.locator('[data-use-file="csv"]')).toBeFocused()
})

test('an Owner sees what single people used, a Viewer does not, another organisation finds nothing, and with the switch off none of it is there', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (?:403|404)/)
  await twoRuntimes(page.request, org)
  await open(page, org, '?time=last_quarter&by=person', 'person')
  await expect(lineOf(page, 'Kim Reyes')).toContainText('kim@acme.test')
  await expect(lineOf(page, 'Kim Reyes').locator('[data-column="runs"]')).toContainText('200')
  await expect(lineOf(page, 'Program Nightly import').locator('[data-column="runs"]')).toContainText('120')
  // Austin names nobody, so what it did stands in one line and does not go missing
  await expect(lineOf(page, 'Not told').locator('[data-column="runs"]')).toContainText('50')
  await expectAccessible(page)
  await shot(page, 'use-people')

  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  const theirs = await context.newPage()
  await signInAs(theirs, 'viewer@acme.test')
  await open(theirs, org, '?time=last_quarter')
  await expect(total(theirs).locator('[data-column="runs"]')).toContainText('450')
  await expect(choice(theirs, 'by').locator('option[value="person"]')).toHaveCount(0)
  await expect(choice(theirs, 'then').locator('option[value="person"]')).toHaveCount(0)
  await theirs.goto(pathOf(org, '?time=last_quarter&by=person'))
  await expect(theirs.getByText(en('studio.use.people.closed'))).toBeVisible()
  await expect(theirs.locator('[data-use-line]')).toHaveCount(0)
  const from = `${stack.web}/api/v1/orgs/${org.id}/studio/all-runtimes/use`
  for (const path of ['?by=person', '?then=person', '/file?by=person']) {
    const refused = await theirs.request.get(`${from}${path}`)
    expect(refused.status()).toBe(403)
    expect(await refused.text()).not.toMatch(/Kim|Noa|acme\.test/)
  }
  await context.close()

  const outside = await browser.newContext()
  const grace = await outside.newPage()
  await signInAs(grace, 'owner@globex.test')
  for (const path of ['', '/file']) expect((await grace.request.get(`${from}${path}`)).status()).toBe(404)
  await grace.goto(pathOf(org))
  await expect(grace.locator('main')).toBeVisible()
  await expect(grace.locator('[data-use-page]')).toHaveCount(0)
  await outside.close()

  await setGaps(page.request, org, 'obs', false)
  await page.goto(pathOf(org))
  await expect(page.locator('main')).toBeVisible()
  await expect(page.locator('[data-use-page]')).toHaveCount(0)
  for (const path of ['', '/file']) expect((await page.request.get(`${from}${path}`)).status()).toBe(403)
})

test('nothing yet, then a Runtime that was silent for a week and one whose key was taken back, and names of any kind', async ({ page, org }) => {
  test.slow()
  await open(page, org)
  await expect(page.locator('[data-use-none="runtimes"]')).toBeVisible()
  await expectAccessible(page)
  await page.locator('[data-use-none]').getByRole('link').click()
  await expect(page).toHaveURL(/\/studio\/runtimes$/)

  const strange = ['<b>Köln</b> 🏭 مصنع', 'W'.repeat(100)]
  const programs: Program[] = []
  for (const name of strange) programs.push(await connect(page.request, org, name, { finance: 'people' }))
  await open(page, org)
  await expect(page.locator('[data-use-none="days"]')).toBeVisible()
  const agent = 'an-agent-with-a-very-long-name-that-has-to-break-somewhere-123'
  for (const program of programs) await program.tells([dayWith(dayBefore(2), 'finance', [{ agent, centre: 'Ein Bereich mit einem ziemlich langen Namen & <script>', runs: 7, cents: 3, who: { ...KIM, name: '<i>Kim</i> عمر' } }])])
  // hours and days pass for them: the service answers as it does when they were not heard since then
  await page.route(API, async (route) => {
    const answer = await route.fetch()
    if (!answer.ok()) return route.fulfill({ response: answer })
    const said = (await answer.json()) as StudioUseReport
    const runtimes = said.lines.flatMap(({ key }) => (key.by === 'runtime' ? [{ id: key.id, name: key.name }] : []))
    said.holes = runtimes.map((runtime, at) => ({ runtime, heardAt: `${dayBefore(7)}T10:00:00.000Z`, isTakenBack: at === 1, from: dayBefore(7) }))
    return route.fulfill({ response: answer, json: said })
  })
  await open(page, org)
  await expect(page.locator('[data-use-line]')).toHaveCount(2)
  await expect(page.locator('[data-use-holes="2"] li')).toHaveCount(2)
  await expect(page.locator('[data-use-hole]').first()).toContainText(/last heard .* comes as soon as it is back\./)
  await expect(page.locator('[data-use-hole]').last()).toContainText(/its key was taken back\. .* is not known\./)
  expect(await page.locator('[data-use-page] :is(b, i, script)').count()).toBe(0)
  await expectAccessible(page)
  await shot(page, 'use-holes')
  await open(page, org, '?by=cost_centre&then=person', 'cost_centre person')
  await expect(page.locator('[data-use-level="inner"]')).toContainText('<i>Kim</i> عمر')
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `long names at ${width} px`)
  }
})

test('slow answers, an error, a lost line, and a file that cannot be made: one sentence, and the way to go on', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/ERR_INTERNET_DISCONNECTED|status of 500/)
  const berlin = await connect(page.request, org, 'Berlin', { finance: 'numbers' })
  await berlin.tells([dayWith(dayBefore(1), 'finance', [{ agent: 'refund-desk', centre: '', runs: 12, cents: 10 }])])
  let answer: 'slow' | 'error' | 'lost' | 'right' = 'slow'
  await page.route(API, async (route) => {
    if (answer === 'error') return route.fulfill({ status: 500, json: { code: 'internal', message: 'no', correlationId: 'x' } })
    if (answer === 'lost') return route.abort('internetdisconnected')
    if (answer === 'slow') await new Promise((done) => setTimeout(done, 5_000))
    return route.continue()
  })
  await page.goto(pathOf(org))
  await expect(page.getByText(en('studio.use.reading'))).toBeVisible()
  await expect(ready(page)).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[data-use-line]')).toHaveCount(1)

  // it cannot be read: no old numbers below another choice, and somebody can still choose
  answer = 'error'
  await choice(page, 'time').selectOption('7_days')
  const again = page.getByRole('button', { name: en('common.retry') })
  await expect(again).toBeVisible()
  await expect(page.locator('[data-use-line]')).toHaveCount(0)
  await expect(page.locator('[data-use-file="csv"]')).toBeDisabled()
  await expectNoSeriousViolations(page)
  answer = 'right'
  await again.click()
  await expect(ready(page)).toBeVisible()
  await expect(page.locator('[data-use-line]')).toHaveCount(1)
  await expect(again).toHaveCount(0)

  answer = 'lost'
  await choice(page, 'time').selectOption('90_days')
  await expect(again).toBeVisible()
  await expect(page).toHaveURL(/time=90_days/)
  answer = 'right'
  await again.click()
  await expect(ready(page)).toBeVisible()

  await page.route(/all-runtimes\/use\/file/, (route) => route.fulfill({ status: 500, json: { code: 'internal', message: 'no', correlationId: 'x' } }), { times: 1 })
  await page.locator('[data-use-file="csv"]').click()
  await expect(page.locator('.web-request-error')).toBeVisible()
  await Promise.all([page.waitForEvent('download'), page.locator('[data-use-file="csv"]').click()])
  await expect(page.locator('.web-request-error')).toHaveCount(0)
})

test('@speed 1,000 lines: the report is there within a second, is searched at once, and shows more on demand', async ({ page, org }) => {
  test.slow()
  const berlin = await connect(page.request, org, 'Berlin', { finance: 'numbers' })
  await berlin.tells([dayWith(dayBefore(1), 'finance', Array.from({ length: 1_000 }, (_, at) => ({ agent: `agent-${at}`, centre: `centre-${at % 10}`, runs: 1 + (at % 7), cents: 1 + (at % 90) })))])
  const counts = await budgetCounts(page)
  const took: number[] = []
  await open(page, org, '?by=agent', 'agent')
  for (let look = 0; look <= (counts ? 20 : 2); look++) {
    await page.goto(`/o/${org.slug}/studio/all-runtimes`)
    await page.locator('[data-all-runtimes-use]').evaluate((link: HTMLAnchorElement) => link.setAttribute('href', `${link.getAttribute('href')}?by=agent`))
    const ms = await page.locator('[data-all-runtimes-use]').evaluate((link: HTMLElement) => new Promise<number>((done) => {
      const from = performance.now()
      const seen = () => (document.querySelector('[data-ready="agent"] [data-use-lines="1000"]') ? done(performance.now() - from) : requestAnimationFrame(seen))
      history.pushState(null, '', link.getAttribute('href'))
      window.dispatchEvent(new PopStateEvent('popstate'))
      seen()
    }))
    if (look > 0) took.push(ms)
  }
  test.info().annotations.push({ type: 'opened with 1,000 lines, p95', description: `${percentile(took, 0.95)} ms (${took.map(Math.round).join(', ')})` })
  if (counts) expect(percentile(took, 0.95)).toBeLessThan(1_000)

  await expect(page.locator('[data-use-line]')).toHaveCount(25)
  await page.locator('[data-use-more]').click()
  await expect(page.locator('[data-use-line]')).toHaveCount(125)
  await page.getByLabel(en('studio.use.find')).fill('AGENT-99')
  // agent-99 and agent-990 to agent-999
  await expect(page.locator('[data-use-line]')).toHaveCount(11)
  await page.getByLabel(en('studio.use.find')).fill('nobody has this')
  await expect(page.getByText(en('studio.use.find.nothing'))).toBeVisible()
  await expectNoSeriousViolations(page)
})
