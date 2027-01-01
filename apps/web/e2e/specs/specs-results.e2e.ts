/**
 * SHL-5 (docs/specs/measurements.md#results): Results of a project and of the organisation, on the local stack. What the numbers
 * are is tested with fixed days in `results.integration.ts`; here a project is worked in as people do it, today.
 *
 * - From the home of the project to its numbers, the list behind "sent back" and an item in it; Back; the period, a reload in the middle and a
 *   second tab; the file, which is one page without a name; the same as text; the way over the organisation's page, sorted by a number.
 * - A page like the target picture, with made-up numbers: its words, the small line under the pointer, 1440 to 320 pixels, zoom, large
 *   letters, light and dark, axe, by keyboard alone.
 * - One number, the whole answer, the table, the list or the file fails; an answer of three seconds; two presses; an address that is wrong.
 * - A Viewer sees the numbers of the Owner; somebody with a part of the project, or of another organisation, sees nothing of them. A programme
 *   has none. With the switch off there is no page and no way to it.
 */
import { readFile } from 'node:fs/promises'
import type { Browser, Locator, Page } from '@playwright/test'
import { RESULT_NUMBERS, type OrgResults, type ProjectResults, type ResultNumber, type ResultNumberName, type ResultPeriodKind } from '@nexgile/platform-client'
import { resultPeriodAt, resultPeriodFrom, resultPeriodName, resultPeriodStep } from '@nexgile/shared/specs/project-results'
import { savedAt } from '../support/downloads.ts'
import { pdfFile } from '../../../platform-api/src/doc-files/__tests__/pdf-files.ts'
import { palePartsOf } from '@nexgile/ui/pale-parts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { pasteElsewhere } from '../support/clipboard.ts'
import { signedInRequestContext } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { holds } from '../support/waits.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam, type SpecsTeamMember } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const SUPPLIER = 'member@acme.test'
const r = (key: string, values?: Record<string, string | number>) => en(`specs.results.${key}`, values)
const DOWN = { status: 503, json: { error: { code: 'unavailable', message: 'Unavailable', requestId: 'e2e' } } }

const pathOf = (team: SpecsTeam, key: string, rest = '') => `${specsPaths.project(team.orgSlug, key)}/results${rest}`
const orgPath = (team: SpecsTeam, rest = '') => `${specsPaths.home(team.orgSlug)}/results${rest}`
const cards = (page: Page) => page.locator('[data-results-cards="ready"]')
const card = (page: Page, name: ResultNumberName) => page.locator(`[data-result="${name}"]`)
const value = (page: Page, name: ResultNumberName) => card(page, name).locator('[data-result-value]')
const from = (page: Page, name: ResultNumberName) => card(page, name).locator('[data-result-from]')
const opener = (page: Page, name: ResultNumberName) => page.locator(`[data-result-open="${name}"]`)
const sheet = (page: Page, name: ResultNumberName) => page.locator(`[data-result-sheet="${name}"]`)
const rows = (page: Page) => page.locator('[data-result-row]')
const line = (page: Page, key: string) => page.locator(`[data-results-project="${key}"]`)
const lines = (page: Page) => page.locator('[data-results-project]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.resultsProject))
const period = (page: Page) => page.locator('[data-results-period]')
const said = (page: Page) => page.locator('[data-results-said]')
/** The buttons of the page: with little room they stand in its menu. */
async function press(page: Page, what: 'copy' | 'save') {
  const button = page.locator(`[data-results-${what}]`)
  if (!(await button.isVisible())) await page.locator('[data-page-bar-menu]').click()
  await button.click()
}
const quarter = (steps = 0) => {
  let p = resultPeriodAt('quarter', new Date())
  for (let n = steps; n < 0; n++) p = resultPeriodStep(p, -1)
  return `quarter:${resultPeriodName(p)}`
}
/** The same in the name of a file: `2026-Q4`. */
const quarterOfFile = () => quarter().replace(/^quarter:(\d{4})-(\d\d)$/, (_, year: string, month: string) => `${year}-Q${Math.ceil(Number(month) / 3)}`)
const tight = (words: string) => words.replace(/\s+/g, '')

async function fileOf(page: Page) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), press(page, 'save')])
  const pdf = await pdfFile(new Uint8Array(await readFile(await savedAt(download))))
  return { name: download.suggestedFilename(), pages: pdf.pages.length, text: tight(pdf.text) }
}

/** Seven items: two done at once, one sent back, one opened again three times, one done, one in review, one in work. */
async function worked(browser: Browser, specsTeam: (browser: Browser, members: readonly SpecsTeamMember[]) => Promise<SpecsTeam>, members: readonly SpecsTeamMember[], key: string) {
  const team = await specsTeam(browser, members)
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Storefront checkout', key })
  const params = { orgId: team.orgId, projectId: project.id }
  const item = async (title: string, ...states: ReadonlyArray<'in_progress' | 'in_review' | 'done'>) => {
    let of = await client.call('specs.workItems.create', { params, body: { title } })
    for (const status of states) of = await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: of.key }, body: { version: of.version, status } })
    return of
  }
  await item('Show the saved basket', 'in_progress', 'in_review', 'done')
  await item('Say when a price changed', 'in_progress', 'done')
  const back = await item('Merge the older basket', 'in_progress', 'in_review', 'in_progress', 'in_review', 'done')
  const again = await item('Keep a gift card', 'done', 'in_progress', 'done', 'in_progress', 'done', 'in_progress', 'done')
  await item('Pay with a voucher', 'in_review', 'done')
  await item('Ask for the postcode', 'in_progress', 'in_review')
  await item('Offer a second address', 'in_progress')
  return { team, project, params, back, again, page: team.owner.page }
}

test('from the home of a project to its numbers, the list behind "sent back" and an item; the period, a reload, a second tab, the file and the text; the organisation', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const { team, project, back, again, page } = await worked(browser, specsTeam, [], 'RSLT')
  const other = await createProject(team, { name: 'Warehouse app', key: 'WARE' })
  const url = pathOf(team, project.key)

  await openShown(page, team, specsPaths.project(team.orgSlug, project.key), page.locator('[data-stages="ready"]'))
  await page.locator('[data-results-link]').click()
  await expect(cards(page)).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: r('title') })).toBeFocused()
  await expect(period(page)).toHaveAttribute('data-results-period', quarter())
  await expect(period(page)).toContainText(r('about.running'))
  await expect(value(page, 'sentBack')).toHaveText('33%')
  await expect(from(page, 'sentBack')).toHaveText('2 of 6 items, each counted once')
  // no requirements were agreed, nothing was merged, no release, no agent: said in words, and nowhere a 0 %
  await expect(value(page, 'agreed')).toHaveText(r('agreed.few', { count: 5 }))
  await expect(value(page, 'merged')).toHaveText(r('few', { count: 5 }))
  await expect(value(page, 'tested')).toHaveText(r('noRelease'))
  await expect(value(page, 'differences')).toHaveText(r('noneFound'))
  await expect(value(page, 'cost')).toHaveText(r('noAgent'))
  expect(await cards(page).innerText()).not.toMatch(/\b0\s?%|NaN|Infinity|\$0/)
  for (const name of RESULT_NUMBERS) await expect(card(page, name).locator('[data-result-how]')).toHaveText(r(`${name}.how`))

  // the list, those that count first; an item; back to the list, back to the page
  await opener(page, 'sentBack').click()
  await expect(sheet(page, 'sentBack').locator('[data-result-rows="6"]')).toBeVisible()
  await expect(rows(page)).toHaveCount(6)
  await expect(rows(page).nth(0)).toContainText('Keep a gift card')
  await expect(rows(page).nth(0)).toContainText('came back 3 times')
  await expect(rows(page).nth(1)).toContainText('Merge the older basket')
  await expect(rows(page).nth(1)).toContainText('came back once')
  await expect(rows(page).nth(2)).toContainText(r('row.notBack'))
  await expect(page.locator('[data-result-sheet]')).not.toContainText('Offer a second address')
  await rows(page).nth(1).getByRole('link').click()
  await expect(page).toHaveURL(new RegExp(`${back.key}$`))
  await page.goBack()
  await expect(rows(page)).toHaveCount(6)

  // a reload in the middle and a second tab show the same
  await reloadShown(page, team, sheet(page, 'sentBack').locator('[data-result-rows="6"]'))
  const second = await page.context().newPage()
  await openShown(second, team, page.url(), sheet(second, 'sentBack').locator('[data-result-rows="6"]'))
  expect(await rows(second).allInnerTexts()).toEqual(await rows(page).allInnerTexts())
  await second.close()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-result-sheet]')).toHaveCount(0)
  await expect(page).not.toHaveURL(/sheet=/)

  // the project was made today: there is no quarter before it, and none after it; a month and a year have the same items
  await expect(page.locator('[data-results-earlier]')).toHaveAttribute('aria-disabled', 'true')
  await expect(page.locator('[data-results-later]')).toHaveAttribute('aria-disabled', 'true')
  for (const kind of ['month', 'year'] as const) {
    await page.locator('[data-results-length]').selectOption(kind)
    await expect(page).toHaveURL(new RegExp(`period=${kind}`))
    await expect(period(page)).toHaveAttribute('data-results-period', `${kind}:${resultPeriodName(resultPeriodAt(kind, new Date()))}`)
    await expect(value(page, 'sentBack')).toHaveText('33%')
  }
  await page.goBack()
  await expect(period(page)).toHaveAttribute('data-results-period', /^month:/)
  await expect(page.locator('[data-results-length]')).toHaveValue('month')
  await page.goBack()
  await expect(period(page)).toHaveAttribute('data-results-period', quarter())
  // a quarter without data, by its address: every number says so
  const before = quarter(-1).slice('quarter:'.length)
  await openShown(page, team, `${url}?from=${before}`, cards(page))
  await expect(period(page)).toHaveAttribute('data-results-period', quarter(-1))
  await expect(period(page)).not.toContainText(r('about.running'))
  await expect(value(page, 'sentBack')).toHaveText(r('sentBack.few', { count: 5 }))
  expect(await page.locator('[data-result-value]').allInnerTexts()).toEqual([r('agreed.few', { count: 5 }), r('few', { count: 5 }), r('sentBack.few', { count: 5 }), r('noRelease'), r('noneFound'), r('few', { count: 5 })])
  await opener(page, 'sentBack').click()
  await expect(page.locator('[data-result-rows="0"]')).toHaveText(r('sheet.none'))
  await page.keyboard.press('Escape')
  await page.locator('[data-results-later]').click()
  await expect(value(page, 'sentBack')).toHaveText('33%')
  await expect(page.locator('[data-results-later]'), 'the button at the end keeps the focus').toBeFocused()

  // the file: one page that can be read without the application, and nobody's name
  const people = [team.owner.email, ...['Olivia', 'Owner', '@']]
  const file = await fileOf(page)
  await expect(said(page)).toHaveText(r('saved', { name: file.name }))
  expect([file.name, file.pages]).toEqual([`storefront-checkout-results-${quarterOfFile()}.pdf`, 1])
  for (const words of ['Results of Storefront checkout', r('sentBack.name'), '33%', '2 of 6 items, each counted once', r('agreed.few', { count: 5 }), r('cost.how'), r('file.noPeople')]) expect(file.text, words).toContain(tight(words))
  for (const name of people) expect(file.text).not.toContain(tight(name))
  // the text
  if (browser.browserType().name() === 'chromium') await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await press(page, 'copy')
  await expect(said(page)).toHaveText(r('copied'))
  const copied = await pasteElsewhere(page)
  expect(copied).toContain('Storefront checkout')
  expect(copied).toContain(`${r('sentBack.name')}: 33%`)
  expect(copied).toContain(r('text.noPeople'))
  for (const name of people) expect(copied).not.toContain(name)

  // both projects stand in the table, this one is marked; the page of the organisation, by its own way
  expect(await lines(page)).toEqual(['RSLT', 'WARE'])
  await expect(line(page, 'RSLT').getByRole('link')).toHaveAttribute('aria-current', 'page')
  await expect(line(page, 'WARE').locator('[data-results-none]')).toHaveText(r('few', { count: 5 }))
  await openShown(page, team, specsPaths.home(team.orgSlug), page.locator('[data-org-results-link]'))
  await page.locator('[data-org-results-link]').click()
  await expect(value(page, 'sentBack')).toHaveText('33%')
  await opener(page, 'sentBack').click()
  await expect(page).toHaveURL(/sort=-sentBack/)
  await expect(page.getByRole('heading', { name: r('table.title') })).toBeFocused()
  expect(await lines(page)).toEqual(['RSLT', 'WARE'])
  const all = await fileOf(page)
  expect([all.pages, all.name.endsWith(`-results-${quarterOfFile()}.pdf`)]).toEqual([1, true])
  expect(all.text).toContain(tight('Warehouse app'))
  await line(page, 'WARE').getByRole('link').click()
  await expect(page).toHaveURL(new RegExp(`${specsPaths.project(team.orgSlug, other.key)}/results$`))
  await expect(value(page, 'sentBack')).toHaveText(r('sentBack.few', { count: 5 }))
  expect(again.key).toMatch(/^RSLT-/)
})

const NONE: ResultNumber = { state: 'few', value: null, from: 0, part: null, leftOut: 0, totalUsd: null, before: null, trend: Array.from({ length: 12 }, () => null) }
const counted = (now: Partial<ResultNumber>): ResultNumber => ({ ...NONE, state: 'counted', ...now })
/** The numbers of the target picture. */
const LIKE_THE_TARGET: ProjectResults['numbers'] = {
  agreed: counted({ value: 3.5, from: 11, before: { value: 5.5, from: 9, part: null }, trend: [6.4, 5.9, 6.2, 5.6, 5.7, 5.2, 5, 5.1, 4.6, 4.1, 3.8, 3.5] }),
  merged: counted({ value: 6, from: 14, leftOut: 2, before: { value: 7, from: 12, part: null }, trend: [null, 9, 11, 9, 8, 8.4, 7.2, 7.6, 7, 6.6, 6.2, 6] }),
  sentBack: counted({ value: 2 / 22, from: 22, part: 2, before: { value: 0.21, from: 19, part: 4 }, trend: [0.3, 0.28, 0.32, 0.27, 0.28, 0.24, 0.21, 0.22, 0.16, 0.12, 0.1, 2 / 22] }),
  tested: counted({ value: 31 / 38, from: 38, part: 31, before: { value: 0.47, from: 30, part: 14 }, trend: [null, null, null, 0.3, 0.36, 0.4, 0.47, 0.55, 0.6, 0.68, 0.75, 31 / 38] }),
  differences: counted({ value: 7 / 8, from: 8, part: 7, before: { value: 4 / 6, from: 6, part: 4 }, trend: [0.4, 0.45, 0.45, 0.5, 0.5, 0.55, 0.6, 4 / 6, 0.7, 0.75, 0.8, 7 / 8] }),
  cost: counted({ value: 4.1, from: 14, leftOut: 3, totalUsd: 57.4, before: { value: 3.5, from: 12, part: null }, trend: [2.6, 2.9, 2.7, 3.1, 3, 3.4, 3.2, 3.6, 3.5, 3.8, 3.9, 4.1] }),
}
const cell = ({ state, value, from, part, leftOut, totalUsd }: ResultNumber) => ({ state, value, from, part, leftOut, totalUsd })
const cells = (of: ProjectResults['numbers']) => Object.fromEntries(RESULT_NUMBERS.map((name) => [name, cell(of[name])])) as OrgResults['projects'][number]['numbers']
const NOTHING_YET = Object.fromEntries(RESULT_NUMBERS.map((name) => [name, NONE])) as ProjectResults['numbers']

function madeUp(project: { id: string; key: string; name: string }, asked: URL): { own: ProjectResults; all: OrgResults } {
  const kind = (asked.searchParams.get('period') ?? 'quarter') as ResultPeriodKind
  const p = resultPeriodFrom(kind, asked.searchParams.get('from') ?? '') ?? resultPeriodAt(kind, new Date())
  const beforeIt = resultPeriodStep(p, -1)
  const day = (at: Date | number) => new Date(at).toISOString().slice(0, 10)
  const own: ProjectResults = {
    period: { kind, from: day(p.start), to: day(p.end.getTime() - 1), beforeFrom: day(beforeIt.start), beforeTo: day(beforeIt.end.getTime() - 1), running: p.end.getTime() > Date.now() },
    madeAt: new Date().toISOString(),
    since: day(resultPeriodStep(p, -2).start),
    numbers: LIKE_THE_TARGET,
  }
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
  const warehouse = { ...LIKE_THE_TARGET, agreed: counted({ value: 5, from: 8 }), merged: counted({ value: 9, from: 6 }), sentBack: counted({ value: 0.14, from: 7, part: 1 }), tested: counted({ value: 0.61, from: 18, part: 11 }), differences: { ...NONE, state: 'none_found' as const }, cost: counted({ value: 3.7, from: 6, totalUsd: 22.2 }) }
  return { own, all: { ...own, projects: [{ id: id(3), key: 'PORT', name: 'Customer portal', numbers: cells(NOTHING_YET) }, { ...project, numbers: cells(LIKE_THE_TARGET) }, { id: id(2), key: 'WARE', name: 'Warehouse app', numbers: cells(warehouse) }], moreProjects: 0 } }
}

/** The page with the numbers of the target picture, whatever period is asked for. */
async function likeTheTarget(browser: Browser, specsTeam: (browser: Browser, members: readonly SpecsTeamMember[]) => Promise<SpecsTeam>, key: string) {
  const team = await specsTeam(browser, [])
  const page = team.owner.page
  const { id, name } = await createProject(team, { name: 'Storefront checkout', key })
  const own = `**/api/v1/orgs/${team.orgId}/spec-projects/${id}/results?*`
  const all = `**/api/v1/orgs/${team.orgId}/spec-results?*`
  const answer = async (of: Page) => {
    await of.route(own, (route) => route.fulfill({ json: madeUp({ id, key, name }, new URL(route.request().url())).own }))
    await of.route(all, (route) => route.fulfill({ json: madeUp({ id, key, name }, new URL(route.request().url())).all }))
  }
  await answer(page)
  return { team, page, key, id, own, all, answer }
}

test('in the first days of a year hardly anything is counted yet: the quarter that has just ended is one press away, on both pages', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const { team, page, key, id, own, all } = await likeTheTarget(browser, specsTeam, 'YEAR')
  // what is asked for without a period, or with the one of today, has begun two days ago
  const isBegun = (url: string) => new URL(url).searchParams.get('from') === quarter().slice('quarter:'.length)
  const numbers = (url: string) => (isBegun(url) ? { numbers: NOTHING_YET } : {})
  const project = { id, key, name: 'Storefront checkout' }
  await page.unroute(own)
  await page.unroute(all)
  await page.route(own, (route) => route.fulfill({ json: { ...madeUp(project, new URL(route.request().url())).own, ...numbers(route.request().url()) } }))
  await page.route(all, (route) => route.fulfill({ json: { ...madeUp(project, new URL(route.request().url())).all, ...numbers(route.request().url()) } }))
  const offered = page.locator('[data-results-offered]')
  for (const [n, address] of [pathOf(team, key), orgPath(team)].entries()) {
    await page.setViewportSize(n === 0 ? { width: 1440, height: 900 } : { width: 320, height: 700 })
    await openShown(page, team, address, cards(page))
    await expect(period(page)).toHaveAttribute('data-results-period', quarter())
    await expect(value(page, 'agreed')).toHaveText(r('agreed.few', { count: 5 }))
    await expect(period(page)).toContainText(r('about.begun'))
    expect(await sideways(page)).toEqual([])
    await expectNoSeriousViolations(page)
    await offered.focus()
    await page.keyboard.press('Enter')
    await expect(period(page)).toHaveAttribute('data-results-period', quarter(-1))
    await expect(value(page, 'agreed')).toHaveText('3.5 days')
    await expect(offered).toHaveCount(0)
    await expect(period(page), 'the button is gone: the keyboard goes on at the words it stood in').toBeFocused()
    await expect(period(page)).not.toContainText(r('about.running'))
    await page.goBack()
    await expect(offered).toBeVisible()
  }
})

test('like the target: its words, the small line under the pointer, sorting, and the same by keyboard alone', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const { team, page, key } = await likeTheTarget(browser, specsTeam, 'LIKE')
  await page.setViewportSize({ width: 1440, height: 900 })
  await openShown(page, team, pathOf(team, key), cards(page))
  const words = await page.locator('[data-result]').evaluateAll((all) => all.map((one) => ['h2', '[data-result-value]', '[data-result-change]', '[data-result-from]'].map((part) => one.querySelector<HTMLElement>(part)!.innerText.replace(/\s*\n\s*/g, ' | '))))
  expect(words).toEqual([
    [r('agreed.name'), '3.5 days', '2 days faster | Better than before', 'Middle value of 11 requirements documents'],
    [r('merged.name'), '6 days', '1 day faster | Better than before', 'Middle value of 14 finished items. 2 more had no agreed requirements or no merged pull request.'],
    [r('sentBack.name'), '9%', 'was 21% | Better than before', '2 of 22 items, each counted once'],
    [r('tested.name'), '82%', 'was 47% | Better than before', '31 of 38 criteria'],
    [r('differences.name'), '7 of 8', 'one found too late', 'Code and documents said different things. Before: 4 of 6.'],
    [r('cost.name'), '$4.10', '$0.60 more | Worse than before', '$57.40 in all, work without a known cost not counted'],
  ])
  // all of it stands on one screen, as in the picture
  const people = (await page.locator('[data-results-people]').boundingBox())!
  expect(people.y + people.height).toBeLessThanOrEqual(900)

  // the small line: what the pointer is at takes the place of the sentence, and nothing moves
  const box = (await card(page, 'cost').boundingBox())!
  const trend = card(page, 'cost').locator('[data-result-trend="12"]')
  const at = (await trend.boundingBox())!
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2)
  await expect(from(page, 'cost')).toContainText(/: \$3\.\d0$/)
  expect(await card(page, 'cost').boundingBox()).toEqual(box)
  await page.mouse.move(at.x + 1, at.y + 10)
  await expect(from(page, 'cost')).toContainText(/: \$2\.60$/)
  await page.mouse.move(5, 5)
  await expect(from(page, 'cost')).toContainText('$57.40 in all')
  // three periods at the start had too few: the line begins later, and the pointer finds the nearest that has a value
  await expect(card(page, 'tested').locator('[data-result-trend="9"]')).toBeVisible()

  // the table: by a number, turned round, by name; projects without the number stand last both times
  expect(await lines(page)).toEqual(['PORT', key, 'WARE'])
  const by = (name: string) => page.locator(`[data-results-sort-by="${name}"]`)
  await by('agreed').click()
  expect(await lines(page)).toEqual(['WARE', key, 'PORT'])
  await expect(page).toHaveURL(/sort=-agreed/)
  await by('agreed').click()
  expect(await lines(page)).toEqual([key, 'WARE', 'PORT'])
  await expect(page.getByRole('columnheader', { name: r('table.agreed') })).toHaveAttribute('aria-sort', 'ascending')
  await reloadShown(page, team, line(page, 'PORT'))
  expect(await lines(page)).toEqual([key, 'WARE', 'PORT'])

  // by keyboard: from the heading over the period to the cards, a sheet and back to its card
  await openShown(page, team, pathOf(team, key), cards(page))
  await page.locator('[data-results-earlier]').focus()
  await page.keyboard.press('Enter')
  await expect(period(page)).toHaveAttribute('data-results-period', quarter(-1))
  await expect(page.locator('[data-results-earlier]')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-results-length]')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-results-later]')).toBeFocused()
  // the numbers of the other period are there: before, the next stop is behind the cards
  await expect(opener(page, 'agreed')).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(opener(page, 'agreed')).toBeFocused()
  expect(await card(page, 'agreed').evaluate((one) => getComputedStyle(one).boxShadow), 'the card shows that it has the focus').not.toBe('none')
  await page.keyboard.press('Enter')
  await expect(sheet(page, 'agreed')).toBeVisible()
  await expect(sheet(page, 'agreed').locator('[data-result-points] tbody tr')).toHaveCount(12)
  await page.keyboard.press('Escape')
  await expect(sheet(page, 'agreed')).toHaveCount(0)
  await expect(opener(page, 'agreed')).toBeFocused()

  // a card of the organisation is a button, and shows where the keyboard stands too
  await openShown(page, team, orgPath(team), cards(page))
  const ring = () => card(page, 'agreed').evaluate((one) => getComputedStyle(one).boxShadow)
  const before = await ring()
  await page.locator('[data-results-later]').focus()
  await page.keyboard.press('Tab')
  await expect(opener(page, 'agreed')).toBeFocused()
  expect(await ring()).not.toBe(before)
  expect(await palePartsOf(page, { stops: 1 })).toEqual([])
})

/** What is cut or stands outside its card or line. */
const wrongIn = (root: Locator) =>
  root.evaluate((element) => {
    const wrong: string[] = []
    for (const box of element.querySelectorAll<HTMLElement>('[data-result], [data-results-project], [data-results-table]')) {
      const name = box.dataset.result ?? box.dataset.resultsProject ?? 'table'
      const outer = box.getBoundingClientRect()
      if (box.scrollWidth > box.clientWidth + 1) wrong.push(`${name} is ${box.scrollWidth} wide in ${box.clientWidth}`)
      for (const part of box.querySelectorAll('h2, p, strong, span, a, svg, button')) {
        const p = part.getBoundingClientRect()
        if (p.width > 1 && !part.classList.contains('sr-only') && (p.right > outer.right + 1 || p.left < outer.left - 1 || p.bottom > outer.bottom + 1)) wrong.push(`${name}: "${part.textContent}" stands outside`)
      }
      const [h, trend] = [box.querySelector('[data-result-value]')?.getBoundingClientRect(), box.querySelector('[data-result-trend]')?.getBoundingClientRect()]
      if (h && trend && h.right > trend.left && h.bottom > trend.top && h.top < trend.bottom) wrong.push(`${name}: the value lies under the line`)
    }
    return wrong
  })

test('from 1440 to 320 pixels, twice as large, with large letters, light and dark: nothing is cut, all can be hit with a thumb, and axe finds nothing serious', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const { team, page, key } = await likeTheTarget(browser, specsTeam, 'WIDE')
  const root = page.locator('[data-results-page]').last()
  const urls = [pathOf(team, key), orgPath(team)]
  // 720 and 640 pixels are a browser zoom of 200 % on 1440 and 1280
  for (const [width, height] of [[1440, 900], [1280, 800], [720, 450], [640, 400], [390, 844], [320, 700]] as const) {
    await page.setViewportSize({ width, height })
    for (const url of urls) {
      await openShown(page, team, url, cards(page))
      await expect(line(page, 'WARE')).toBeVisible()
      expect(await sideways(page), `${url} at ${width}`).toEqual([])
      expect(await wrongIn(root), `${url} at ${width}`).toEqual([])
      if (width === 720 || width === 640) continue
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        await expectNoSeriousViolations(page, { include: '[data-results-page]' })
      }
    }
    await openShown(page, team, `${urls[0]}?sheet=result:cost`, sheet(page, 'cost'))
    expect(await sideways(page), `the sheet at ${width}`).toEqual([])
  }
  await page.emulateMedia({ colorScheme: 'light' })
  await expectNoSeriousViolations(page, { include: '[data-result-sheet]' })
  await page.setViewportSize({ width: 1280, height: 800 })
  await openShown(page, team, urls[0]!, cards(page))
  await page.addStyleTag({ content: 'html { font-size: 200% }' })
  expect(await wrongIn(root), 'with large letters').toEqual([])
})

test('with a finger: every button is 44 pixels high at 390 and 320 pixels, and a card is pressed anywhere', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const { team, page, key, answer } = await likeTheTarget(browser, specsTeam, 'THMB')
  const isFirefox = browser.browserType().name() === 'firefox'
  const context = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, ...(isFirefox ? {} : { isMobile: true }), baseURL: test.info().project.use.baseURL })
  try {
    const phone = await context.newPage()
    await answer(phone)
    for (const width of [390, 320]) {
      await phone.setViewportSize({ width, height: 844 })
      await openShown(phone, team, pathOf(team, key), cards(phone))
      await expect(line(phone, 'WARE')).toBeVisible()
      expect(await sideways(phone)).toEqual([])
      if (await phone.evaluate(() => matchMedia('(pointer: coarse)').matches)) {
        const small = await phone.locator('[data-results-page]').last().evaluate((root) =>
          // a card is the button of its number
          [...root.querySelectorAll<HTMLElement>('button, select, a')].filter((one) => one.getClientRects().length > 0 && !one.closest('[data-result]')).map((one) => [one.innerText || one.getAttribute('aria-label'), Math.round(one.getBoundingClientRect().height)] as const).filter(([, height]) => height < 44))
        expect(small, `${width} pixels`).toEqual([])
      } else expect(isFirefox, 'only Firefox has no coarse pointer here').toBe(true)
      const tested = card(phone, 'tested')
      const box = (await tested.boundingBox())!
      await tested.tap({ position: { x: box.width / 2, y: box.height - 12 } })
      await expect(sheet(phone, 'tested')).toBeVisible()
    }
  } finally {
    await context.close()
  }
})

test('a number, the whole answer, the table, the list or the file fails; three seconds; two presses do it once; a wrong address', async ({ browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of 503/)
  const { team, page, key, id, own, all } = await likeTheTarget(browser, specsTeam, 'FAIL')
  const url = pathOf(team, key)
  const answer = (asked: string) => madeUp({ id, key, name: 'Storefront checkout' }, new URL(asked))

  // one number: the others are there; Try again, pressed twice, asks once
  let asked = 0
  let isBroken = true
  await page.unroute(own)
  await page.route(own, async (route) => {
    asked += 1
    const json = answer(route.request().url()).own
    if (isBroken) json.numbers = { ...json.numbers, merged: { ...NONE, state: 'failed' } }
    else await new Promise((done) => setTimeout(done, 1_000))
    await route.fulfill({ json })
  })
  await openShown(page, team, url, cards(page))
  await expect(value(page, 'merged')).toHaveText(r('failed'))
  await expect(page.locator('[data-result-state="counted"]')).toHaveCount(5)
  isBroken = false
  const before = asked
  await card(page, 'merged').locator('[data-result-retry]').dblclick()
  await expect(value(page, 'merged')).toHaveText('6 days')
  expect(asked - before, 'two presses ask once').toBe(1)

  // nothing comes: said once, the table is there, no button for a file without numbers
  await page.unroute(own)
  await page.route(own, (route) => route.fulfill(DOWN))
  const problem = page.locator('[data-results-page] [data-specs-problem]')
  await openShown(page, team, url, problem)
  await expect(problem).toHaveCount(1)
  await expect(line(page, 'WARE')).toBeVisible()
  await page.unroute(own)
  await page.route(own, async (route) => {
    await new Promise((done) => setTimeout(done, 3_000))
    await route.fulfill({ json: answer(route.request().url()).own })
  })
  await problem.getByRole('button').click()
  await expect(cards(page)).toBeVisible({ timeout: 10_000 })

  // three seconds: a waiting state of the size of the cards, and the table before them
  await page.reload()
  const waiting = page.locator('[data-results-cards="loading"]')
  await expect(waiting).toBeVisible()
  await expect(page.locator('[data-results-page] [aria-busy="true"]').or(page.locator('[data-results-page][aria-busy="true"]')).first()).toBeVisible()
  await expect(line(page, 'WARE')).toBeVisible()
  await expect(waiting).toBeVisible()
  await expect(cards(page)).toBeVisible({ timeout: 10_000 })
  // another period while the first is still counted: the late answer is not shown for it
  await page.locator('[data-results-length]').selectOption('year')
  await page.locator('[data-results-length]').selectOption('month')
  await expect(cards(page)).toBeVisible({ timeout: 15_000 })
  await expect(period(page)).toHaveAttribute('data-results-period', /^month:/)
  await expect(page).toHaveURL(/period=month/)

  // the table alone
  await page.unroute(own)
  await page.route(own, (route) => route.fulfill({ json: answer(route.request().url()).own }))
  await page.unroute(all)
  await page.route(all, (route) => route.fulfill(DOWN))
  await openShown(page, team, url, page.locator('[data-results-table] [data-specs-problem]'))
  await expect(page.locator('[data-result-state="counted"]')).toHaveCount(6)
  await page.unroute(all)
  await page.locator('[data-results-table] [data-specs-problem]').getByRole('button').click()
  await expect(line(page, key)).toBeVisible()

  // the list
  const list = `**/api/v1/orgs/${team.orgId}/spec-projects/${id}/results/sentBack?*`
  await page.route(list, (route) => route.fulfill(DOWN))
  await opener(page, 'sentBack').click()
  const missing = sheet(page, 'sentBack').locator('[data-specs-problem]')
  await expect(missing).toBeVisible()
  await expect(sheet(page, 'sentBack')).toContainText('9%')
  await page.unroute(list)
  await missing.getByRole('button').click()
  await expect(page.locator('[data-result-rows="0"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-result-sheet]')).toHaveCount(0)

  // a browser that does not let the page copy: the text stands there, marked
  await page.evaluate(() => void (navigator.clipboard.writeText = () => Promise.reject(new DOMException('no', 'NotAllowedError'))))
  await press(page, 'copy')
  const byHand = page.locator('[data-results-by-hand] textarea')
  await expect(byHand).toBeFocused()
  expect(await byHand.evaluate((field: HTMLTextAreaElement) => field.value.slice(field.selectionStart, field.selectionEnd))).toContain(`${r('sentBack.name')}: 9% (was 21%)`)
  await expect(said(page)).toHaveText('')

  // the file: it fails, then two presses make one
  const file = `**/api/v1/orgs/${team.orgId}/spec-projects/${id}/results-file?*`
  await page.route(file, (route) => route.fulfill(DOWN))
  await press(page, 'save')
  const message = page.locator('[data-sonner-toast]').filter({ hasText: en('specs.project.errors.unavailable') })
  await expect(message).toBeVisible()
  await expect(said(page)).toHaveText('')
  await page.unroute(file)
  let files = 0
  await page.route(file, async (route) => {
    files += 1
    await new Promise((done) => setTimeout(done, 1_500))
    await route.continue()
  })
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.locator('[data-results-save]').dblclick()])
  await expect(said(page)).toHaveText(r('saved', { name: download.suggestedFilename() }))
  // the text that is still there to copy does not take the keyboard back
  await expect(byHand).not.toBeFocused()
  await expect(message).toHaveCount(0)
  await holds(() => files, 1, 1_000, 'the files that were made')

  // what is no period, no column and no number is the page of today
  const next = resultPeriodName(resultPeriodStep(resultPeriodAt('quarter', new Date()), 1))
  for (const wrong of ['?period=week&from=2026-13&sort=height', `?from=${next}`, '?from=2026-02&period=quarter', '?sheet=result:people', '?from=%3Cscript%3E']) {
    await openShown(page, team, `${url}${wrong}`, cards(page))
    await expect(period(page)).toHaveAttribute('data-results-period', wrong.includes('2026-02') ? /^quarter:/ : quarter())
    await expect(page.locator('[data-result-sheet]')).toHaveCount(0)
  }
})

test('a Viewer sees the numbers of the Owner; a part of a project, another organisation and a programme have none', async ({ browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of 404/)
  const { team, project, params, page } = await worked(browser, specsTeam, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }, { email: SUPPLIER, orgRole: 'editor' }], 'WHOS')
  const client = clientOf(team)
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const feature = await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', title: 'Shipping', name: 'shipping' } })
  await createSpec(team, project.id, { name: 'Parcel', type: 'feature' })
  await client.call('specs.areas.put', { params: { ...params, userId: userIdOf(team, SUPPLIER) }, body: { role: 'editor', documentIds: [feature.id] } })
  const url = pathOf(team, project.key)
  const notFound = (of: Page) => of.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })

  await openShown(page, team, url, cards(page))
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, url, cards(viewer))
  expect(await viewer.locator('[data-result]').allInnerTexts()).toEqual(await page.locator('[data-result]').allInnerTexts())
  expect((await fileOf(viewer)).pages).toBe(1)

  // a part: no way to it on the home, nothing on its address, no line on the page of the organisation
  const supplier = team.people[SUPPLIER]!.page
  await openShown(supplier, team, specsPaths.project(team.orgSlug, project.key), supplier.locator('[data-stages="ready"]'))
  await expect(supplier.locator('[data-results-link]')).toHaveCount(0)
  await openShown(supplier, team, url, supplier.locator('[data-results-page] [data-specs-problem]').or(notFound(supplier)).first())
  await expect(supplier.locator('[data-result]')).toHaveCount(0)
  await openShown(supplier, team, orgPath(team), supplier.locator('[data-results-empty]'))
  // somebody of the organisation who is not in the project
  const editor = team.people[EDITOR]!.page
  await openShown(editor, team, orgPath(team), editor.locator('[data-results-empty]'))
  await expect(editor.locator('body')).not.toContainText('Storefront checkout')

  const { request } = await signedInRequestContext('member@globex.test')
  try {
    for (const path of [`spec-projects/${project.id}/results`, `spec-projects/${project.id}/results/sentBack`, `spec-projects/${project.id}/results-file`, 'spec-results', 'spec-results/file']) {
      const response = await request.get(`/api/v1/orgs/${team.orgId}/${path}`)
      expect([path, response.status()]).toEqual([path, 404])
      expect(await response.text(), path).not.toMatch(/Storefront|WHOS|basket/)
    }
  } finally {
    await request.dispose()
  }

  const programme = await client.call('specs.programmes.create', { params: { orgId: team.orgId }, body: { name: 'Shop of tomorrow', key: 'TMRW', visibility: 'organisation', description: null } })
  await openShown(page, team, pathOf(team, programme.key), notFound(page))
  await openShown(page, team, orgPath(team), line(page, project.key))
  expect(await lines(page)).toEqual([project.key])
})
