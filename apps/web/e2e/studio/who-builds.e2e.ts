/**
 * Who builds in Studio, for any days (SEE-4, docs/agents/who-builds.md) on the local stack, with people who save and try for real:
 *
 * - The normal way: two people change two projects; by person, by project and then person, columns, both files. With axe in both themes, on a phone and at 320 px, and
 *   once more with the keyboard alone.
 * - An Editor and a Viewer see themselves alone; with the switch of an Owner everybody does, in the page, the file and the route, and back. Another organisation finds
 *   nothing, a project that is shut to somebody is in no number of theirs, and with the switch of the feature off none of it is there.
 * - Nothing there yet, names of any kind, an error; 1,000 lines.
 *
 * What the numbers are made of is tested in apps/platform-api/src/studio/builders/__tests__/builders.integration.ts.
 */
import { readFile } from 'node:fs/promises'
import type { APIRequestContext, Page } from '@playwright/test'
import type { StudioBuildersReport } from '@nexgile/platform-client'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { Hands } from './support/hands.ts'
import { loseAnswers, slowAnswer } from './support/lost-answers.ts'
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
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const pathOf = (org: StudioOrg, query = ''): string => `/o/${org.slug}/studio/builders${query}`
const API = /\/api\/v1\/.+\/studio\/builders(\?|$)/
const lineOf = (page: Page, name: string) => page.locator(`[data-use-line="${name}"]`)
const cell = (line: ReturnType<typeof lineOf>, column: string) => line.locator(`[data-column="${column}"]`)
const choice = (page: Page, name: string) => page.locator(`[data-use-choice="${name}"]`)
const total = (page: Page) => page.locator('[data-use-level="total"]')
const ready = (page: Page, by = 'person') => page.locator(`[data-builders-page][data-ready="${by}"]`)
async function open(page: Page, org: StudioOrg, query = '', by = 'person'): Promise<void> {
  await page.goto(pathOf(org, query))
  await expect(ready(page, by)).toBeVisible()
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

const agent = (id: string, text = 'Decide about refunds.') => ({ path: `agents/${id}.yaml`, content: `id: ${id}\nmodel: careful\ninstructions: ${text}\n` })
async function project(request: APIRequestContext, org: StudioOrg, title: string, files: Array<{ path: string; content: string }>): Promise<string> {
  const { id } = await platformClient(request).call('studio.projects.create', { params: { orgId: org.id }, body: { title, files } })
  return id
}
const save = (request: APIRequestContext, org: StudioOrg, projectId: string, base: number, files: Array<{ path: string; content: string }>) =>
  platformClient(request).call('studio.versions.save', { params: { orgId: org.id, projectId }, body: { base, message: '', files, deleted: [] } })

test('what two people changed, by person and by project: columns, both files, on every width', async ({ page, org, addMember, browser }) => {
  test.slow()
  const refunds = await project(page.request, org, 'Refunds', [agent('refund-desk'), { path: 'documents/terms.md', content: '---\nid: terms\ntitle: Terms\n---\nThirty days.\n' }])
  await save(page.request, org, refunds, 1, [agent('refund-desk', 'Decide about refunds with care.')])
  await addMember(org, 'editor@acme.test', 'editor')
  const context = await browser.newContext()
  const theirs = await context.newPage()
  await signInAs(theirs, 'editor@acme.test')
  await save(theirs.request, org, refunds, 2, [agent('letter-writer', 'Write letters.'), agent('refund-desk', 'Decide about refunds with much care.')])
  await project(theirs.request, org, 'Invoices', [agent('invoice-reader', 'Read invoices.')])

  // from the page over all Runtimes, also before there is one
  await page.goto(`/o/${org.slug}/studio/all-runtimes`)
  await page.locator('[data-all-runtimes-builders]').click()
  await expect(ready(page)).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: en('studio.builders.title') })).toBeFocused()
  const [olivia, eddie] = [lineOf(page, 'Olivia Owner'), lineOf(page, 'Eddie Editor')]
  await expect(cell(olivia, 'changes')).toContainText('2')
  await expect(cell(olivia, 'agents')).toContainText('1 new')
  await expect(cell(olivia, 'documents')).toContainText('1 new')
  await expect(olivia).toContainText(en('studio.builders.you'))
  await expect(cell(eddie, 'changes')).toContainText('2')
  await expect(cell(eddie, 'projects')).toContainText('2')
  await expect(cell(eddie, 'agents')).toContainText('2 new, 1 changed')
  // the one on which both worked is once in the sum
  await expect(cell(total(page), 'agents')).toContainText('3 new')
  await expect(cell(total(page), 'changes')).toContainText('4')
  await expectAccessible(page)
  await shot(page, 'who-builds')

  await choice(page, 'by').selectOption('project')
  await choice(page, 'then').selectOption('person')
  await expect(ready(page, 'project person')).toBeVisible()
  await expect(page).toHaveURL(/by=project&then=person$/)
  await expect(cell(lineOf(page, 'Refunds'), 'changes')).toContainText('3')
  await expect(page.locator('[data-use-level="inner"]')).toHaveCount(2)
  await page.locator('[data-use-columns]').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expectAccessible(page)
  for (const column of ['workflows', 'releases']) await page.locator(`[data-use-column="${column}"]`).uncheck()
  await page.locator('[data-use-column="people"]').check()
  await page.getByRole('dialog').getByRole('button', { name: en('studio.use.columns.show') }).click()
  await expect(cell(lineOf(page, 'Refunds'), 'people')).toContainText('2')
  await page.reload()
  await expect(ready(page, 'project person')).toBeVisible()
  await expect(page.locator('[data-use-columns="7"]')).toBeVisible()

  const file = async (as: 'csv' | 'xlsx') => {
    const [saved] = await Promise.all([page.waitForEvent('download'), page.locator(`[data-use-file="${as}"]`).click()])
    expect(saved.suggestedFilename()).toMatch(new RegExp(`^[\\w.-]+\\.${as}$`))
    return readFile(await savedAt(saved))
  }
  const rows = (await file('csv')).toString('utf8').replace(/^\uFEFF/, '').trim().split('\r\n').map((row) => row.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/))
  expect(rows[0]).toEqual(expect.arrayContaining(['Project', 'Person', 'People', 'Changes', 'Agents made', 'Agents changed']))
  expect(rows[0]).not.toContain('Releases')
  expect(rows).toHaveLength(4)
  expect(rows.slice(1).reduce((sum, row) => sum + Number(row[rows[0]!.indexOf('Changes')]), 0)).toBe(4)
  expect((await file('xlsx')).subarray(0, 2).toString()).toBe('PK')

  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoSidewaysScroll(page, `who builds at ${width} px`)
    await expectNoSeriousViolations(page)
    await shot(page, `who-builds-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.getByRole('link', { name: 'Refunds' }).click()
  await expect(page).toHaveURL(new RegExp(`/studio/projects/${refunds}`))
  await context.close()
})

test('the whole way with the keyboard, and from one report to the other', async ({ page, org, consoleGuard }) => {
  await project(page.request, org, 'Refunds', [agent('refund-desk')])
  const hands = new Hands(page, false)
  await open(page, org)
  await hands.press(page.locator('[data-report-tab="use"]'))
  await expect(page.locator('[data-use-page]')).toBeVisible()
  await hands.press(page.locator('[data-report-tab="builders"]'))
  await expect(ready(page)).toBeVisible()
  await expect(page.locator('[data-report-tab="builders"]')).toHaveAttribute('aria-current', 'page')
  await open(page, org, `?time=days&from=${TODAY}&to=${TODAY}&by=day`, 'day')
  await expect(page.locator('[data-use-line]')).toHaveCount(1)
  const turn = page.getByRole('switch')
  await hands.reach(turn)
  await page.keyboard.press('Space')
  await expect(turn).toHaveAttribute('aria-checked', 'false')
  await expect(page.locator('[data-people-said]')).toHaveText(en('studio.builders.people.isOff'))
  await expect(turn).toBeEnabled()
  // the report after this press takes its time, so the page still has the one from before it when the next press comes
  const report = await slowAnswer(page, /\/studio\/builders$/, { method: 'GET' })
  await page.keyboard.press('Space')
  await expect(turn).toHaveAttribute('aria-checked', 'true')
  await report.reached
  // the answer gets lost, also those of the two times that the browser asks by itself: the page reads that it is done
  consoleGuard.allow(/ERR_FAILED/)
  const line = await loseAnswers(page, /\/builders\/people$/)
  await expect(turn).toBeEnabled()
  await page.keyboard.press('Space')
  await expect(turn).toHaveAttribute('aria-checked', 'false')
  await expect(page.locator('[data-people-said]')).toHaveText(en('studio.builders.people.isOff'))
  await expect(page.getByText(en('cloud.common.offline'))).toHaveCount(0)
  expect(line.lost()).toBe(3)
  await line.arrive()
  // somebody else turns it on again: the page says what is true, once it has read it
  await platformClient(page.request).call('studio.builders.setPeople', { params: { orgId: org.id }, body: { shown: true } })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(turn).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('[data-people-said]')).toHaveCount(0)
  const [saved] = await Promise.all([page.waitForEvent('download'), hands.press(page.locator('[data-use-file="csv"]'))])
  expect(saved.suggestedFilename()).toMatch(/\.csv$/)
})

test('three quick presses, and the last one gets no answer: the switch stands as it was asked, also when the page still had an older report', async ({ page, org, consoleGuard }) => {
  await project(page.request, org, 'Refunds', [agent('refund-desk')])
  await open(page, org)
  const turn = page.getByRole('switch')
  const ofReport = (url: URL) => url.pathname.endsWith('/studio/builders')
  await Promise.all([page.waitForResponse((answer) => answer.request().method() === 'GET' && ofReport(new URL(answer.url()))), turn.click()])
  await expect(turn).toHaveAttribute('aria-checked', 'false')
  await expect(turn).toBeEnabled()
  // the page reads the report after each press. That of the second press does not come before the third
  let held = 0
  await page.route(ofReport, async (route) => {
    held += 1
    if (held > 1) await route.fallback()
  })
  await turn.click()
  await expect(turn).toHaveAttribute('aria-checked', 'true')
  await expect.poll(() => held).toBe(1)
  consoleGuard.allow(/ERR_FAILED/)
  const line = await loseAnswers(page, /\/builders\/people$/)
  await expect(turn).toBeEnabled()
  await turn.click()
  await expect(turn).toHaveAttribute('aria-checked', 'false')
  await expect(page.locator('[data-people-said]')).toHaveText(en('studio.builders.people.isOff'))
  await expect(page.getByText(en('cloud.common.offline'))).toHaveCount(0)
  await line.arrive()
})

test('others see themselves alone, everybody does when an Owner switches it off, another organisation finds nothing, and with the feature off none of it is there', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (?:403|404)/)
  await project(page.request, org, 'Refunds', [agent('refund-desk')])
  await addMember(org, 'editor@acme.test', 'editor')
  const context = await browser.newContext()
  const theirs = await context.newPage()
  await signInAs(theirs, 'editor@acme.test')
  await project(theirs.request, org, 'Invoices', [agent('invoice-reader', 'Read invoices.')])
  const from = `${stack.web}/api/v1/orgs/${org.id}/studio/builders`

  await open(theirs, org)
  await expect(theirs.locator('[data-use-line]')).toHaveCount(1)
  await expect(lineOf(theirs, 'Eddie Editor')).toBeVisible()
  await expect(theirs.getByText(en('studio.builders.people.role'))).toBeVisible()
  await expect(cell(total(theirs), 'people')).toHaveCount(0)
  await expect(cell(total(theirs), 'changes')).toContainText('2')
  await expect(theirs.getByRole('switch')).toHaveCount(0)
  for (const query of ['?by=person', '?by=project&then=person', '/file?by=person']) expect(await (await theirs.request.get(`${from}${query}`)).text()).not.toContain('Olivia')
  const refused = await theirs.request.put(`${from}/people`, { data: { shown: false } })
  expect(refused.status()).toBe(403)

  await open(page, org)
  await expect(page.locator('[data-use-line]')).toHaveCount(2)
  await page.getByRole('switch').click()
  await expect(page.locator('[data-use-line]')).toHaveCount(1)
  await expect(page.getByText(en('studio.builders.people.off'))).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'who-builds-off')
  expect(await (await page.request.get(`${from}/file?by=person`)).text()).not.toContain('Eddie')
  await page.reload()
  await expect(page.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
  await page.getByRole('switch').click()
  await expect(page.locator('[data-use-line]')).toHaveCount(2)
  await context.close()

  const outside = await browser.newContext()
  const grace = await outside.newPage()
  await signInAs(grace, 'owner@globex.test')
  for (const path of ['', '/file']) expect((await grace.request.get(`${from}${path}`)).status()).toBe(404)
  await grace.goto(pathOf(org))
  await expect(grace.locator('main')).toBeVisible()
  await expect(grace.locator('[data-builders-page]')).toHaveCount(0)
  await outside.close()

  await setGaps(page.request, org, 'obs', false)
  await page.goto(pathOf(org))
  await expect(page.locator('main')).toBeVisible()
  await expect(page.locator('[data-builders-page]')).toHaveCount(0)
  for (const path of ['', '/file']) expect((await page.request.get(`${from}${path}`)).status()).toBe(403)
})

test('nothing yet, names of any kind, and an error with the way to go on', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 500/)
  await open(page, org, '?time=yesterday')
  await expect(page.locator('[data-builders-none]')).toBeVisible()
  await expect(page.locator('[data-use-file="csv"]')).toBeDisabled()
  await expectAccessible(page)

  for (const title of ['<b>Köln</b> 🏭 مصنع', 'W'.repeat(100)]) await project(page.request, org, title, [agent('refund-desk')])
  await open(page, org, '?by=project', 'project')
  await expect(page.locator('[data-use-line]')).toHaveCount(2)
  expect(await page.locator('[data-builders-page] :is(b, i, script)').count()).toBe(0)
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `long names at ${width} px`)
  }

  let isBroken = true
  await page.route(API, (route) => (isBroken ? route.fulfill({ status: 500, json: { code: 'internal', message: 'no', correlationId: 'x' } }) : route.continue()))
  await choice(page, 'time').selectOption('7_days')
  const again = page.getByRole('button', { name: en('common.retry') })
  await expect(again).toBeVisible()
  await expect(page.locator('[data-use-line]')).toHaveCount(0)
  isBroken = false
  await again.click()
  await expect(ready(page, 'project')).toBeVisible()
  await expect(page.locator('[data-use-line]')).toHaveCount(2)
})

test('@speed 1,000 lines are there within a second', async ({ page, org }) => {
  test.slow()
  await project(page.request, org, 'Refunds', [agent('refund-desk')])
  await page.route(API, async (route) => {
    const answer = await route.fetch()
    const said = (await answer.json()) as StudioBuildersReport
    const [line] = said.lines
    said.lines = Array.from({ length: 1_000 }, (_, at) => ({ ...line!, key: { by: 'person', person: { id: `00000000-0000-4000-8000-${String(at).padStart(12, '0')}`, name: `Person ${at}` }, isYou: false } }))
    return route.fulfill({ response: answer, json: said })
  })
  const counts = await budgetCounts(page)
  const took: number[] = []
  await open(page, org)
  for (let look = 0; look <= (counts ? 20 : 2); look++) {
    await page.goto(`/o/${org.slug}/studio/all-runtimes/use`)
    const ms = await page.locator('[data-report-tab="builders"]').evaluate((link: HTMLElement) => new Promise<number>((done) => {
      const from = performance.now()
      const seen = () => (document.querySelector('[data-ready="person"] [data-use-lines="1000"]') ? done(performance.now() - from) : requestAnimationFrame(seen))
      link.click()
      seen()
    }))
    if (look > 0) took.push(ms)
  }
  test.info().annotations.push({ type: 'opened with 1,000 lines, p95', description: `${percentile(took, 0.95)} ms (${took.map(Math.round).join(', ')})` })
  if (counts) expect(percentile(took, 0.95)).toBeLessThan(1_000)
  await expect(page.locator('[data-use-line]')).toHaveCount(25)
  await page.getByLabel(en('studio.use.find')).fill('PERSON 99')
  await expect(page.locator('[data-use-line]')).toHaveCount(11)
})
