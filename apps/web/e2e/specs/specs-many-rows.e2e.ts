/**
 * QAL-1, one thing done with many rows of a long list, in the web app on the local stack (a fresh organisation, SPC-16's `specsTeam`).
 *
 * In Work, Test cases and Feedback, each with more rows than one page: a row far down is ticked, and the bar is in sight without a row that
 * moves; what came of it is said where it was pressed, has the focus, and the list is as long as before. Clear selection gives the focus back
 * to the list. With the keyboard, on a phone and in a low window the bar leaves at least half of the window to the list; on a phone it is
 * one line until somebody presses Change. A row that the bar would cover when it comes stands above it.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { pageScroller } from '../support/page-scroller.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, guardOf, openShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const MIA = 'member@acme.test'
const KEY = 'LONG'

const foot = (page: Page) => page.locator('[data-at-foot]')
const topOf = (at: Locator) => at.evaluate((e) => Math.round(e.getBoundingClientRect().top))
const partOfWindow = (bar: Locator) => bar.evaluate((e) => e.getBoundingClientRect().height / window.innerHeight)

/** One after another in groups, as many as the server takes at once. */
async function many(count: number, make: (n: number) => Promise<unknown>): Promise<void> {
  for (let n = 1; n <= count; n += 8) await Promise.all(Array.from({ length: Math.min(8, count - n + 1) }, (_, i) => make(n + i)))
}

async function longProject(team: SpecsTeam) {
  const project = await createProject(team, { name: 'Long lists', key: KEY })
  await addProjectMember(team, project.id, MIA, 'editor')
  return { params: { orgId: team.orgId, projectId: project.id }, client: clientOf(team), path: specsPaths.project(team.orgSlug, KEY) }
}

/** Ticks `box` where it stands: the bar comes into the window, and the row stays under the pointer. */
async function tickFarDown(page: Page, box: Locator, bar: Locator): Promise<void> {
  await box.scrollIntoViewIfNeeded()
  await page.mouse.move(0, 0)
  const before = await topOf(box)
  await box.click()
  await expect(bar).toBeInViewport({ ratio: 1 })
  expect(await topOf(box)).toBe(before)
}

/** The bar in the windows of a phone and of a low notebook: in sight, at most half of it, nothing wider than the window. */
async function fitsSmall(page: Page, bar: Locator): Promise<void> {
  const open = bar.locator('[data-bulk-open]')
  const letGo = bar.locator('[data-bulk-clear]')
  const fits = async (part: number) => {
    await expect(bar).toBeInViewport({ ratio: 1 })
    expect(await partOfWindow(bar)).toBeLessThanOrEqual(part)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  }
  for (const size of [{ width: 390, height: 844 }, { width: 320, height: 640 }]) {
    await page.setViewportSize(size)
    await expect(letGo).toBeHidden()
    await fits(0.12)
    await open.click()
    await expect(open).toHaveAttribute('aria-expanded', 'true')
    await expect(letGo).toBeVisible()
    await fits(0.51)
    await expectNoSeriousViolations(page)
    await open.click()
    await expect(letGo).toBeHidden()
  }
  await page.setViewportSize({ width: 910, height: 512 })
  await expect(open).toBeHidden()
  await expect(letGo).toBeVisible()
  await fits(0.51)
  await page.setViewportSize({ width: 1280, height: 800 })
}

/** Ticks the lowest row that stands whole in the window, where the bar comes: it is above the bar then. */
async function tickAtTheEdge(page: Page, boxes: Locator, bar: Locator): Promise<void> {
  const at = await boxes.evaluateAll((all) => {
    const main = document.querySelector('main')!.getBoundingClientRect()
    return all.findLastIndex((e) => e.getBoundingClientRect().bottom < Math.min(main.bottom, window.innerHeight) - 12)
  })
  const box = boxes.nth(at)
  const { x, y, width, height } = (await box.boundingBox())!
  await page.mouse.click(x + width / 2, y + height / 2)
  await expect(bar).toBeInViewport({ ratio: 1 })
  await expect(box).toBeChecked()
  expect(await box.evaluate((e) => {
    const { left, top, width: w, height: h } = e.getBoundingClientRect()
    return document.elementFromPoint(left + w / 2, top + h / 2) === e
  }), 'the ticked row is not behind the bar').toBe(true)
  await box.click()
  await expect(bar).toHaveCount(0)
}

test('Work: 130 items, some of them given to Mia from far down in the list, with the mouse and with the keyboard', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: MIA, orgRole: 'editor' }])
  const { params, client, path } = await longProject(team)
  await many(130, (n) => client.call('specs.workItems.create', { params, body: { title: `Item ${n}` } }, { idempotencyKey: randomUUID() }))
  const page = team.owner.page
  const row = (key: string) => page.locator(`[data-work-item-row="${key}"]`)
  const box = (key: string) => page.locator(`[data-select-row="${key}"]`)
  const bar = page.locator('[data-bulk-bar]')
  await openShown(page, team, `${path}/items`, row(`${KEY}-1`).or(row(`${KEY}-130`)).first())

  const keys = await page.locator('[data-work-item-row]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-work-item-row')!))
  const [one, other] = keys.slice(-6) as [string, string]
  await row(one).hover()
  await tickFarDown(page, box(one), bar)
  await box(other).click()
  await expect(page.locator('[data-bulk-count="2"]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await fitsSmall(page, bar)

  // let go: the focus is in the list again
  await bar.locator('[data-bulk-clear]').click()
  await expect(bar).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[role$="grid"]') !== null)).toBe(true)
  await tickAtTheEdge(page, page.locator('[data-select-row]'), bar)

  // with the keyboard: a row, Tab to the bar, a person, Apply
  await box(one).focus()
  await page.keyboard.press('Space')
  await expect(bar).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Tab')
  await expect(bar.locator(':focus')).toHaveCount(1)
  await bar.locator('[data-bulk-field="assignee"]').selectOption(userIdOf(team, MIA))
  await bar.locator('[data-bulk-apply]').focus()
  await page.keyboard.press('Enter')
  const said = page.locator('[data-bulk-done]')
  await expect(said).toBeInViewport({ ratio: 1 })
  await expect(said).toBeFocused()
  await expect(said).toContainText(en('specs.views.bulk.done_one', { count: 1 }))
  await expect(row(one)).toBeInViewport()
  await expect(row(one)).toContainText('Mia Member')
  await said.locator('[data-said-dismiss]').click()
  await expect(said).toHaveCount(0)

  // refused, far down: said where one is
  guardOf(team, page)!.allow('409 (Conflict)')
  await page.route(/\/work-items\/bulk/, (route) => route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'stale', details: { stale: [other] }, requestId: 'r' } } }))
  await row(other).hover()
  await box(other).click()
  await bar.locator('[data-bulk-field="priority"]').selectOption('high')
  await bar.locator('[data-bulk-apply]').click()
  await expect(page.locator('[data-views-failure]')).toBeInViewport({ ratio: 1 })
  await expect(bar).toBeInViewport({ ratio: 1 })
})

test('Work: 230 items, more than one call of the server takes, changed at once and taken back', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: MIA, orgRole: 'editor' }])
  const { params, client, path } = await longProject(team)
  await many(230, (n) => client.call('specs.workItems.create', { params, body: { title: `Item ${n}` } }, { idempotencyKey: randomUUID() }))
  const page = team.owner.page
  const rows = page.locator('[data-work-item-row]')
  const boxes = page.locator('[data-select-row]')
  await openShown(page, team, `${path}/items`, rows.first())
  await rows.first().hover()
  await boxes.first().click()
  // the last ones of the 200 that are read get other names from somebody else, and are not lost for it
  const readAgain = page.waitForResponse((r) => /\/work-items\?.*\bid=/.test(r.url()) && r.ok())
  await many(8, async (n) => {
    const { version } = await client.call('specs.workItems.get', { params: { orgId: team.orgId, key: `${KEY}-${192 + n}` } })
    await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: `${KEY}-${192 + n}` }, body: { version, title: `Renamed ${n}` } })
  })
  await readAgain
  // the rows come while somebody goes down, and only those near the window are drawn
  await expect(async () => {
    await pageScroller(page).evaluate((scroller) => scroller.scrollTo(0, scroller.scrollHeight))
    expect(Number(await page.locator('[role$="grid"] [role="row"]:has([data-select-row])').last().getAttribute('aria-rowindex'))).toBeGreaterThanOrEqual(230)
  }).toPass({ timeout: 30_000 })
  await boxes.last().click({ modifiers: ['Shift'] })
  await expect(page.locator('[data-bulk-count="230"]')).toBeVisible()
  const priorities = async () => {
    const read = await Promise.all([1, 100, 200, 201, 230].map((n) => client.call('specs.workItems.get', { params: { orgId: team.orgId, key: `${KEY}-${n}` } })))
    return read.map((i) => i.priority)
  }
  const before = await priorities()
  await page.locator('[data-bulk-field="priority"]').selectOption('urgent')
  await page.locator('[data-bulk-apply]').click()
  const said = page.locator('[data-bulk-done]')
  await expect(said).toContainText(en('specs.views.bulk.done_other', { count: 230 }))
  await expect(said).toBeFocused()
  expect(await priorities()).toEqual(before.map(() => 'urgent'))
  await said.locator('[data-bulk-undo]').click()
  await expect(said).toContainText(en('specs.views.bulk.back_other', { count: 230 }))
  await expect(said).toBeFocused()
  expect(await priorities()).toEqual(before)
})

test('Test cases: 130, changed on the second page of the list, which stays as long as it was', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: MIA, orgRole: 'editor' }])
  const { params, client, path } = await longProject(team)
  await many(130, (n) => client.call('specs.testCases.create', { params, body: { title: `Case ${n}`, status: 'active', steps: [{ action: 'Order', expected: 'It is sent' }] } }, { idempotencyKey: randomUUID() }))
  const page = team.owner.page
  const ticks = page.locator('[data-case-tick]')
  const bar = page.locator('[data-tests-bulk]')
  await openShown(page, team, `${path}/tests`, ticks.first())
  const scroll = page.locator('.project-page-scroll')
  expect(await topOf(scroll)).toBe(await page.locator('.project-page-list > .specs-project-header').evaluate(header => Math.round(header.getBoundingClientRect().bottom)))
  await page.locator('[data-tests-more]').click()
  await expect(ticks).toHaveCount(130)

  await tickFarDown(page, ticks.nth(125), bar)
  await ticks.nth(126).click()
  await expect(bar).toContainText(en('specs.tests.bulk.selected_other', { count: 2 }))
  await scroll.evaluate(el => { el.scrollTop = el.scrollHeight })
  const last = page.locator('[data-case-row]').last()
  await expect(last).toBeInViewport({ ratio: 1 })
  expect(await last.evaluate(row => row.getBoundingClientRect().bottom)).toBeLessThanOrEqual(await topOf(bar))
  await expectNoSeriousViolations(page)
  await fitsSmall(page, bar)
  await bar.locator('[data-bulk-status]').selectOption('draft')
  await bar.locator('[data-tests-bulk-apply]').click()
  await expect(page.locator('[data-tests-bulk-result]')).toContainText(en('specs.tests.bulk.done_other', { count: 2 }))
  await expect(page.locator('[data-tests-bulk-result] [role="status"]')).toBeInViewport({ ratio: 1 })
  await expect(ticks).toHaveCount(130)
  await expect(ticks.nth(125)).toBeInViewport()

  await ticks.nth(120).click()
  await bar.locator('[data-bulk-clear]').click()
  await expect(page.locator('[data-tests-tick-all]')).toBeFocused()
  await ticks.nth(60).scrollIntoViewIfNeeded()
  await tickAtTheEdge(page, ticks, bar)
})

test('Feedback: 60, sorted away on the second page of the list, which stays as long as it was', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: MIA, orgRole: 'editor' }])
  const { params, client, path } = await longProject(team)
  await many(60, (n) => client.call('specs.feedback.submit', { params, body: { title: `Word ${n}`, body: `The basket was empty, for the ${n}. time.` } }, { idempotencyKey: randomUUID() }))
  const page = team.owner.page
  const ticks = page.locator('[data-feedback-row] input[type="checkbox"]')
  const bar = page.locator('[data-feedback-bulk]')
  await openShown(page, team, `${path}/feedback?view=list`, ticks.first())
  await page.locator('[data-feedback-more]').click()
  await expect(ticks).toHaveCount(60)

  await tickFarDown(page, ticks.nth(55), bar)
  await expectNoSeriousViolations(page)
  await fitsSmall(page, bar)
  await bar.locator('[data-bulk-status]').selectOption('declined')
  await bar.locator('[data-feedback-bulk-apply]').click()
  await expect(page.locator('[data-feedback-bulk-result]')).toContainText(en('specs.feedback.bulk.done_one', { count: 1 }))
  await expect(page.locator('[data-feedback-bulk-result]')).toBeInViewport({ ratio: 1 })
  await expect(ticks).toHaveCount(60)
  await expect(foot(page)).toHaveCount(1)
})
