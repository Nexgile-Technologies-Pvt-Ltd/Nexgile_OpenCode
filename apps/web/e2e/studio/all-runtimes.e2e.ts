/**
 * The page over all Runtimes (OBS-5, docs/agents/all-runtimes.md) on the local stack, with made-up Runtimes that sign their requests as the real one
 * does:
 *
 * - The normal way: one Runtime was not heard for hours, its line says since when, and its card and the old release are one press away. With axe in
 *   both themes, on a phone and at 320 px, and once more with the keyboard alone.
 * - What a Runtime does not tell has its reason in place of a number; other days, a comparison, the search in the address, Back.
 * - The file for a table, the email on Mondays with its link, two tabs.
 * - Nothing there yet; names of any kind; slow answers, errors and a lost line; 1,000 lines.
 * - A Viewer changes nothing, another organisation finds nothing, and with the switch off none of it is there.
 *
 * What the numbers are made of is tested in apps/platform-api/src/studio/all-runtimes/__tests__.
 */
import { readFile } from 'node:fs/promises'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { StudioAllRuntimes } from '@nexgile/platform-client'
import type { StudioLinkAreaNow, StudioLinkNumber } from '@nexgile/agent-spec/studio-link'
import { savedAt } from '../support/downloads.ts'
import { MadeUpRuntime } from '../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { devNotify } from '../support/notifications.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { pickWithArrow } from '../support/select.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { Hands } from './support/hands.ts'
import { publishedRelease } from './support/releases.ts'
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

const DAY = 86_400_000
const day = (ago = 0) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10)
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const pathOf = (org: StudioOrg, query = '') => `/o/${org.slug}/studio/all-runtimes${query}`
const ready = (page: Page, days = 7) => page.locator(`[data-all-runtimes][data-ready="${days}"]`)
const line = (page: Page, runtime: string, area: string) => page.locator('[data-line]').filter({ hasText: runtime }).filter({ hasText: area })
const cell = (of: Locator, name: string) => of.locator(`[data-cell="${name}"]`)
const sum = (page: Page, name: string) => page.locator(`[data-sum="${name}"]`)
const API = /\/studio\/all-runtimes(\?|$)/
async function open(page: Page, org: StudioOrg, query = '', days = 7): Promise<void> {
  await page.goto(pathOf(org, query))
  await expect(ready(page, days)).toBeVisible()
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

class Program extends MadeUpRuntime {
  now(areas: ReadonlyArray<Partial<StudioLinkAreaNow> & { id: string }>, keepsBack: readonly StudioLinkNumber[] = []) {
    return this.send('POST', '/now', JSON.stringify({ keepsBack, areas: areas.map((area) => ({ waiting: null, budget: null, ...area })) }))
  }
}
async function connect(request: APIRequestContext, org: StudioOrg, name: string, areas: ReadonlyArray<{ id: string; active?: object[]; isTest?: boolean }>): Promise<Program> {
  const { pairing } = await platformClient(request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
  const program = new Program({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
  expect((await program.pair(pairing.code)).status).toBe(200)
  program.areas = areas.map(({ id, active = [], isTest = false }) => ({ id, isTest, open: 0, active, models: [] }))
  await program.news()
  return program
}
const told = async (sent: Promise<{ status: number; body: unknown }>) => {
  const { status, body } = await sent
  expect(status, JSON.stringify(body)).toBeLessThan(300)
}
/** Three places: Berlin does well, Kiel fails often, Austin says no quality and is an old one. */
async function threeRuntimes(request: APIRequestContext, org: StudioOrg, release: { package: string; version: string; digest: string }): Promise<{ berlin: Program; austin: Program }> {
  const active = [{ package: release.package, version: release.version, digest: release.digest }]
  const berlin = await connect(request, org, 'Berlin', [{ id: 'finance', active }, { id: 'service' }])
  const austin = await connect(request, org, 'Austin', [{ id: 'sales', active: [{ package: release.package, version: '0.9.0', digest: 'a'.repeat(64) }] }])
  const of = { package: release.package }
  await told(berlin.numbers(...[1, 2, 8, 9].flatMap((ago) => [
    { ...of, day: day(ago), started: ago < 8 ? 600 : 500, done: 590, failed: 4, costUsd: '10.5', quality: { judged: 20, sum: '92' } },
    { ...of, area: 'service', day: day(ago), started: 100, done: 90, failed: 9, costUsd: '2', quality: { judged: 10, sum: '29' } },
  ])))
  await told(austin.numbers({ ...of, area: 'sales', day: day(1), started: 200, done: 199, failed: 1, costUsd: '3' }))
  await told(berlin.now([
    { id: 'finance', waiting: { runs: 38, since: new Date(Date.now() - 2 * 3_600_000).toISOString() }, budget: { per: 'month', from: day(20), to: day(-10), usedUsd: '1240.5', mostUsd: '6000' } },
    { id: 'service', waiting: { runs: 0, since: null } },
  ]))
  return { berlin, austin }
}
/** Hours pass for one Runtime: the service answers as it does when it was not heard since then. */
async function silent(page: Page, name: string, since: string): Promise<void> {
  await page.route(API, async (route) => {
    const answer = await route.fetch()
    if (!answer.ok()) return route.fulfill({ response: answer })
    const said = (await answer.json()) as StudioAllRuntimes
    for (const { runtime, ...line } of said.lines.filter((one) => one.runtime.name === name)) {
      const at = said.lines.findIndex((one) => one.runtime.id === runtime.id && one.area === line.area)
      said.lines[at] = { ...line, runtime: { ...runtime, state: 'silent' }, heardAt: since }
      said.sums.notReached = 1
    }
    await route.fulfill({ response: answer, json: said })
  })
}

test('somebody sees which Runtime was not heard, opens it, and finds the old release and the agents that nobody answers for', async ({ page, org, addMember }) => {
  test.slow()
  const { project, release } = await publishedRelease(page, org, addMember)
  await threeRuntimes(page.request, org, release)
  const since = new Date(Date.now() - 6 * 3_600_000).toISOString()
  await silent(page, 'Austin', since)

  await page.goto(`/o/${org.slug}/studio`)
  await page.getByRole('link', { name: en('studio.home.allRuntimes') }).click()
  await expect(page).toHaveURL(`${stack.web}${pathOf(org)}`)
  await expect(ready(page)).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: en('studio.allRuntimes.title') })).toBeFocused()

  await expect(sum(page, 'runtimes')).toContainText('1 is not reached')
  await expect(sum(page, 'runs').locator('[data-sum-value]')).toHaveText('1,600')
  await expect(sum(page, 'runs').locator('[data-sum-change]')).toContainText('+33.3%')
  await expect(sum(page, 'failed').locator('[data-sum-value]')).toHaveText('1.7%')
  await expect(sum(page, 'cost').locator('[data-sum-value]')).toHaveText('$28.00')
  await expect(sum(page, 'cost').locator('[data-sum-budget="month"]')).toHaveText('$1,240.50 of $6,000.00 for this month')

  const [finance, service, sales] = [line(page, 'Berlin', 'finance'), line(page, 'Berlin', 'service'), line(page, 'Austin', 'sales')]
  await expect(page.locator('[data-line]')).toHaveCount(3)
  await expect(cell(finance, 'runs')).toContainText('1,200')
  await expect(cell(finance, 'waiting')).toContainText(/38, the oldest came/)
  await expect(cell(finance, 'quality')).toContainText('4.6')
  await expect(finance.locator('[data-marked]')).toHaveCount(0)
  // 9 of 100 failed and 2.9 of 5: marked with words, not with a colour alone
  await expect(cell(service, 'failed').locator('[data-marked]')).toContainText(en('studio.allRuntimes.manyFailed'))
  await expect(cell(service, 'quality').locator('[data-marked]')).toContainText(en('studio.allRuntimes.poor'))
  await expect(sales.locator('[data-line-state="silent"]')).toContainText(/Last heard: /)
  await expect(cell(sales, 'quality')).toContainText(en('studio.allRuntimes.why.not_known'))
  await expect(cell(sales, 'waiting')).toContainText(en('studio.allRuntimes.why.not_known'))

  const [nobody, behind] = ['nobody', 'behind'].map((name) => page.locator(`[data-part="${name}"]`)) as [Locator, Locator]
  await expect(nobody.locator('[data-part-line="letter-reader"]')).toContainText('Berlin / finance')
  await expect(nobody.locator('[data-part-line="letter-reader"]')).toContainText(/Release 1\.0\.0 of .+, signed by /)
  await expect(behind.locator('[data-newest="1.0.0"]')).toBeVisible()
  await expect(behind.locator('[data-old]')).toHaveText(['Austin / sales still has 0.9.0'])
  await expectAccessible(page)
  await shot(page, 'all-runtimes')
  await page.setViewportSize({ width: 1440, height: 900 })
  await shot(page, 'all-runtimes-1440')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `all Runtimes at ${width} px`)
    await expectNoSeriousViolations(page)
    await shot(page, `all-runtimes-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // Its card, where a new code and what is wrong with it stand
  await sales.getByRole('link').first().click()
  const card = page.locator('[data-runtime]').filter({ has: page.getByRole('heading', { name: 'Austin', exact: true }) })
  await expect(card.getByRole('heading', { name: 'Austin', exact: true })).toBeFocused()
  await expect(card).toBeInViewport()
  await expect(card).toContainText('0.9.0')
  await page.goBack()
  await expect(ready(page)).toBeVisible()
  await behind.getByRole('link').first().click()
  await expect(page).toHaveURL(new RegExp(`/studio/projects/${project.id}/releases$`))
})

test('the whole way with the keyboard, and a number that a Runtime does not tell says why', async ({ page, org, addMember }) => {
  test.slow()
  const { release } = await publishedRelease(page, org, addMember)
  const { berlin } = await threeRuntimes(page.request, org, release)
  await told(berlin.now([{ id: 'finance' }, { id: 'service' }], ['cost', 'quality']))
  const hands = new Hands(page, false)
  await page.goto(`/o/${org.slug}/studio`)
  await hands.press(page.getByRole('link', { name: en('studio.home.allRuntimes') }))
  await expect(ready(page)).toBeVisible()

  const finance = line(page, 'Berlin', 'finance')
  for (const name of ['cost', 'quality']) await expect(cell(finance, name).locator('[data-why="kept_back"]').first()).toHaveText(en('studio.allRuntimes.why.kept_back'))
  await expect(page.locator('[data-note="kept_back"]')).toBeVisible()
  await expect(sum(page, 'cost').locator('[data-sum-without]')).toContainText('2 lines')

  // the choice of the days, the file and the email are reached and used without a mouse, and the focus stays
  await hands.reach(page.locator('[data-days]'))
  await pickWithArrow(page.locator('[data-days]'), 'ArrowDown')
  await expect(ready(page, 30)).toBeVisible()
  await expect(page.locator('[data-days]')).toBeFocused()
  await expect(page).toHaveURL(/days=30$/)
  const [file] = await Promise.all([page.waitForEvent('download'), hands.press(page.locator('[data-all-runtimes-csv]'))])
  expect(file.suggestedFilename()).toMatch(/^[\w.-]+\.csv$/)
  const rows = (await readFile(await savedAt(file), 'utf8')).trim().split('\r\n')
  expect(rows).toHaveLength(4)
  expect(rows[0]).toContain('Runtime')
  expect([rows[0]!.match(/Last heard \([\w/+-]+\)/)?.length, /\d{4}-\d\d-\d\dT\d/.test(rows.join()), /,\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,/.test(rows.join())], 'times for a person, and whose clock that is').toEqual([1, false, true])
  expect(rows.find((row) => row.includes('finance'))).toContain('Kept back')
  await expect(page.locator('[data-all-runtimes-csv]')).toBeFocused()

  await hands.press(page.locator('[data-monday-email="off"]'))
  await expect(page.locator('[data-monday-said]')).toHaveText(en('studio.allRuntimes.email.isOn'))
  await expect(page.locator('[data-monday-email="on"]')).toBeFocused()
  await hands.press(finance.getByRole('link').first())
  await expect(page.getByRole('heading', { name: 'Berlin', exact: true })).toBeFocused()
})

test.describe('in a browser of France', () => {
  test.use({ locale: 'fr-FR' })
  test('the file has semicolons and 1,5: with commas its whole line would stand in one cell', async ({ page, org }) => {
    const paris = await connect(page.request, org, 'Paris', [{ id: 'finance' }])
    await told(paris.numbers({ day: day(1), started: 12, done: 12, costUsd: '1.5' }))
    await open(page, org)
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-all-runtimes-csv]').click()])
    const [head, line] = (await readFile(await savedAt(file), 'utf8')).split('\r\n')
    expect(head).toContain('Runtime;')
    expect(head).not.toContain(',')
    expect(line).toMatch(/^Paris;finance;.*;"?1,5"?;/)
  })
})

test('the email on Mondays: off at first, turned on here and in the account, and its link opens the page', async ({ page, org, context }) => {
  await connect(page.request, org, 'Berlin', [{ id: 'finance' }])
  await open(page, org)
  const email = page.locator('[data-monday-email]')
  await expect(email).toHaveAttribute('data-monday-email', 'off')
  // pressed twice: the second press comes while the first one works, and does nothing
  await email.dblclick()
  await expect(page.locator('[data-monday-said]')).toHaveText(en('studio.allRuntimes.email.isOn'))
  await expect(email).toHaveAttribute('data-monday-email', 'on')
  // another tab has the same
  const other = await context.newPage()
  await open(other, org)
  await expect(other.locator('[data-monday-email]')).toHaveAttribute('data-monday-email', 'on')
  await other.close()

  const me = (await platformClient(page.request).call('me.get', {})).user.email!
  const mail = await devNotify(org, me, 'studio.all_runtimes.weekly')
  expect(mail.queuedEmails).toBe(1)
  // the letter of this organisation: an earlier run wrote to the same person
  const letters = async () => {
    const query = encodeURIComponent(`to:"${me}" subject:"Runtimes" "${org.name}"`)
    return ((await (await fetch(`${stack.mail}/api/v1/search?query=${query}`)).json()) as { messages: Array<{ ID: string }> }).messages
  }
  await expect.poll(async () => (await letters()).length, { timeout: 30_000 }).toBeGreaterThan(0)
  const { Text } = (await (await fetch(`${stack.mail}/api/v1/message/${(await letters())[0]!.ID}`)).json()) as { Text: string }
  expect(Text).toContain('128,402')
  expect(Text).toContain(`/o/${org.slug}/studio/all-runtimes`)
  await page.goto(new URL(/https?:\S+\/studio\/all-runtimes/.exec(Text)![0]).pathname)
  await expect(ready(page)).toBeVisible()

  await page.locator('[data-monday-email]').click()
  await expect(page.locator('[data-monday-said]')).toHaveText(en('studio.allRuntimes.email.isOff'))
  expect((await devNotify(org, me, 'studio.all_runtimes.weekly')).queuedEmails).toBe(0)
})

test('nothing yet, then names of any kind: they show as they were written, nothing is cut, and the search stands in the address', async ({ page, org }) => {
  await open(page, org)
  await expect(page.locator('[data-all-runtimes-none]')).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'nothing')
  await page.locator('[data-all-runtimes-none]').getByRole('link').click()
  await expect(page).toHaveURL(new RegExp('/studio/runtimes$'))

  const strange = ['<b>Köln</b> 🏭 مصنع', 'W'.repeat(100), 'Ein ziemlich langer Name eines Werks mit vielen Wörtern darin, damit er umbrechen muss, am Rhein']
  for (const name of strange) await connect(page.request, org, name, Array.from({ length: 3 }, (_, i) => ({ id: `area-${i}` })))
  await open(page, org)
  await expect(page.locator('[data-line]')).toHaveCount(9)
  for (const name of strange) await expect(page.locator('[data-line]').filter({ hasText: name })).toHaveCount(3)
  expect(await page.locator('[data-lines] b').count()).toBe(0)
  for (const width of [1440, 1280, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `long names at ${width} px`)
  }
  await shot(page, 'names-320')
  await page.setViewportSize({ width: 1280, height: 800 })
  await shot(page, 'names')
  await expectAccessible(page)

  await page.getByLabel(en('studio.allRuntimes.search')).fill('KOLN area-2')
  await expect(page.locator('[data-lines-found="1"]')).toBeVisible()
  await expect(page).toHaveURL(/search=KOLN/)
  await page.reload()
  await expect(page.locator('[data-lines-found="1"]')).toBeVisible()
  await expect(page.getByLabel(en('studio.allRuntimes.search'))).toHaveValue('KOLN area-2')
  await page.getByLabel(en('studio.allRuntimes.search')).fill('nobody has this')
  await expect(page.locator('[data-lines-none]')).toBeVisible()
  // no number for days that nobody offers: the usual ones
  await open(page, org, '?days=12&search=<script>')
  await expect(page.locator('[data-lines-found="0"]')).toBeVisible()
})

test('slow answers, an error, a lost line, and other days that cannot be read: one sentence, and the way to go on', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/ERR_INTERNET_DISCONNECTED|status of 500/)
  const berlin = await connect(page.request, org, 'Berlin', [{ id: 'finance' }])
  await told(berlin.numbers({ day: day(1), started: 12, done: 12, costUsd: '1' }))
  let answer: 'slow' | 'error' | 'lost' | 'right' = 'slow'
  await page.route(API, async (route) => {
    if (answer === 'error') return route.fulfill({ status: 500, json: { code: 'internal', message: 'no', correlationId: 'x' } })
    if (answer === 'lost') return route.abort('internetdisconnected')
    if (answer === 'slow') await new Promise((done) => setTimeout(done, 5_000))
    return route.continue()
  })
  await page.goto(pathOf(org))
  await expect(page.getByText(en('studio.allRuntimes.reading'))).toBeVisible()
  await expect(ready(page)).toBeVisible({ timeout: 15_000 })

  // other days: the old numbers stand there dimmed until the new ones came
  await page.locator('[data-days]').selectOption('30')
  await expect(page.locator('[data-all-runtimes-numbers]')).toHaveAttribute('aria-busy', 'true')
  await expect(ready(page, 30)).toBeVisible({ timeout: 15_000 })

  // they cannot be read: no old numbers below the chosen days, and the days can still be chosen
  answer = 'error'
  await page.locator('[data-days]').selectOption('90')
  const again = page.getByRole('button', { name: en('common.retry') })
  await expect(again).toBeVisible()
  await expect(page.locator('[data-line]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await again.focus()
  await Promise.all([page.waitForResponse(API), page.keyboard.press('Enter')])
  await expect(again).toBeEnabled()
  await expect(again).toBeFocused()
  answer = 'right'
  await page.keyboard.press('Enter')
  await expect(ready(page, 90)).toBeVisible()
  await expect(page.locator('[data-line]')).toHaveCount(1)

  // the line is gone while the same days are read again: what was read stays
  answer = 'lost'
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(again).toBeVisible({ timeout: 70_000 })
  await expect(page.locator('[data-line]')).toHaveCount(1)
  answer = 'right'
  await again.click()
  await expect(again).toHaveCount(0)

  // the file: one sentence, and once more
  await page.route(/all-runtimes\.csv|all-runtimes\/csv/, (route) => route.fulfill({ status: 500, json: { code: 'internal', message: 'no', correlationId: 'x' } }), { times: 1 })
  await page.locator('[data-all-runtimes-csv]').click()
  await expect(page.locator('.web-request-error')).toBeVisible()
  await Promise.all([page.waitForEvent('download'), page.locator('[data-all-runtimes-csv]').click()])
  await expect(page.locator('.web-request-error')).toHaveCount(0)
})

test('@speed 1,000 lines: the page is there within a second, is searched at once, and shows more on demand', async ({ page, org }) => {
  test.slow()
  for (let i = 0; i < 5; i++) {
    const plant = await connect(page.request, org, `Plant ${i}`, Array.from({ length: 200 }, (_, k) => ({ id: `area-${k}` })))
    await told(plant.numbers(...Array.from({ length: 200 }, (_, k) => ({ area: `area-${k}`, day: day(1), started: 10, done: 9, failed: 1, costUsd: '0.1' }))))
  }
  const counts = await budgetCounts(page)
  const took: number[] = []
  await page.goto(`/o/${org.slug}/studio`)
  for (let look = 0; look <= (counts ? 20 : 2); look++) {
    const ms = await page.locator('main').getByRole('link', { name: en('studio.home.allRuntimes') }).evaluate((element: HTMLElement) => new Promise<number>((done) => {
      const from = performance.now()
      const seen = () => (document.querySelector('[data-all-runtimes="1000"][data-ready]') ? done(performance.now() - from) : requestAnimationFrame(seen))
      element.click()
      seen()
    }))
    if (look > 0) took.push(ms)
    await page.locator('main').getByRole('link', { name: en('studio.project.back') }).click()
  }
  test.info().annotations.push({ type: 'opened with 1,000 lines, p95', description: `${percentile(took, 0.95)} ms (${took.map(Math.round).join(', ')})` })
  if (counts) expect(percentile(took, 0.95)).toBeLessThan(1_000)

  await open(page, org)
  await expect(sum(page, 'runs').locator('[data-sum-value]')).toHaveText('10,000')
  await expect(page.locator('[data-line]')).toHaveCount(100)
  await page.locator('[data-lines-more]').click()
  await expect(page.locator('[data-line]')).toHaveCount(200)
  await page.getByLabel(en('studio.allRuntimes.search')).fill('plant 3 area-19')
  // 19 and 190 to 199 of Plant 3, and area-193 of the four others: each word may stand anywhere
  await expect(page.locator('[data-line]')).toHaveCount(15)
  await expectNoSeriousViolations(page)
})

test('a Viewer sees the numbers and may have the email; another organisation finds nothing; with the switch off none of it is there', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of (?:403|404)/)
  await connect(page.request, org, 'Berlin', [{ id: 'finance' }])
  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  const theirs = await context.newPage()
  await signInAs(theirs, 'viewer@acme.test')
  await open(theirs, org)
  await expect(theirs.locator('[data-line]')).toHaveCount(1)
  await expect(theirs.locator('[data-monday-email="off"]')).toBeEnabled()
  await context.close()

  const outside = await browser.newContext()
  const grace = await outside.newPage()
  await signInAs(grace, 'owner@globex.test')
  expect((await grace.request.get(`${stack.web}/api/v1/orgs/${org.id}/studio/all-runtimes`)).status()).toBe(404)
  await grace.goto(pathOf(org))
  await expect(grace.locator('[data-all-runtimes]')).toHaveCount(0)
  await outside.close()

  await open(page, org)
  await setGaps(page.request, org, 'obs', false)
  await page.goto(`/o/${org.slug}/studio`)
  await expect(page.locator('[data-studio-home][data-ready]')).toBeVisible()
  await expect(page.getByRole('link', { name: en('studio.home.allRuntimes') })).toHaveCount(0)
  await page.goto(pathOf(org))
  await expect(page.locator('main')).toBeVisible()
  await expect(page.locator('[data-all-runtimes]')).toHaveCount(0)
  expect((await page.request.get(`${stack.web}/api/v1/orgs/${org.id}/studio/all-runtimes`)).status()).toBe(403)
})
