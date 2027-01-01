/**
 * UIK-2 (#1867): the side sheet, on the table of work items.
 *
 * - A row opens beside the list with Enter or a press; the content is there within 100 ms (`press`), nothing moves (CLS) and
 *   the list stands at the same pixel after ten times open and closed. Escape gives the focus back to the row. Another
 *   row changes the content and the address; J and K go on, bring the row into sight and do nothing while somebody types.
 * - Back closes it, Forward opens it, and neither leaves the page. The address shows another person the same list with
 *   the same sheet; so do a reload and a second tab. Open as a page, then Back: the list with the sheet.
 * - Filters that are chosen while it is open stay in the address, whichever way it closes.
 * - What does not exist, what is in a project the person may not see and what is deleted meanwhile are one sentence, without a title. The list stays.
 * - The last of 500 rows: the button for the next one is off. The rows after the first page are read as the person goes on.
 * - Loading fails: Try again in the sheet. Slow answers: what the row knows is there at once, and a double press opens it once.
 * - Under 900 pixels of page it covers the list, which nobody can reach meanwhile; under 640 it is a page with an arrow
 *   back. From 1440 the agent's drawer stands beside it; below it is folded to its edge and comes back. Turning a tablet,
 *   zooming and 320 pixels: nothing is wider than the window, and the focus is never lost.
 * - Words that are not stored yet: closing asks once, by the button, Escape and Back alike; without them it never asks.
 * - axe finds nothing serious, light and dark, beside the list, over it and as a page.
 */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { tabOpenedBy } from '../support/new-tab.ts'
import { PAGE_SCROLLER, pageScroller } from '../support/page-scroller.ts'
import { REPO_ROOT } from '../support/people.ts'
import { budgetCounts, onDevelopmentServer } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { steady } from '../support/waits.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { seedLarge } from './support/work-items.ts'

const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'

const sheet = (page: Page) => page.locator('[data-side-sheet]')
const shows = (page: Page, key: string) => page.locator(`[data-side-sheet="item:${key}"]`)
const title = (page: Page) => page.locator('[data-sheet-title]')
const text = (page: Page) => page.locator('[data-item-sheet-text]')
const closeButton = (page: Page) => page.locator('[data-sheet-close]')
const row = (page: Page, key: string) => page.locator(`[data-work-item-row="${key}"]`)
const link = (page: Page, key: string) => row(page, key).locator('[data-work-item-title]')
const cell = (page: Page, key: string, column: string) => row(page, key).locator(`[data-cell="${column}"]`)
const region = (page: Page) => page.locator('[data-table-region]')
const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const drawerEdge = (page: Page) => page.locator('[data-agent-drawer-edge]')
const query = (page: Page) => new URL(page.url()).searchParams
const openIn = (page: Page) => query(page).get('sheet')
const places = (page: Page) => page.evaluate((scroller) => [document.querySelector('[data-table-region]')!.scrollTop, document.querySelector(scroller)!.scrollTop], PAGE_SCROLLER)
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

interface Shop {
  team: SpecsTeam
  projectId: string
  list: string
}

/** A project and `n` items, which Eddie may change and Victor may read. */
async function shop(team: SpecsTeam, n = 30): Promise<Shop> {
  const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await addProjectMember(team, project.id, VICTOR, 'viewer')
  const client = clientOf(team)
  // One after the other: the table shows them in the order of their keys
  for (let i = 1; i <= n; i++) {
    await client.call('specs.workItems.create', {
      params: { orgId: team.orgId, projectId: project.id },
      body: { title: `Task ${i} of the shop`, priority: i % 2 ? 'high' : 'low', description: { purpose: `What task ${i} is for.`, acceptance: [`Part ${i} works`] } },
    })
  }
  return { team, projectId: project.id, list: `${specsPaths.project(team.orgSlug, 'SHOP')}/items` }
}

const TEAM = [{ email: EDDIE, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]

/** Every focus on the page's body from now on: the place of the person in the page is lost then. */
async function watchFocus(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const lost: string[] = []
    ;(window as unknown as { __lostFocus: string[] }).__lostFocus = lost
    const look = () => {
      if (document.activeElement === document.body && !document.hidden) lost.push(window.location.search)
      requestAnimationFrame(look)
    }
    // From the next focus on: a page that was just pressed has none
    window.addEventListener('focusin', () => requestAnimationFrame(look), { once: true })
  })
  return () => page.evaluate(() => [...new Set((window as unknown as { __lostFocus: string[] }).__lostFocus)])
}

test.describe('the side sheet', () => {
  test('@speed a row opens beside the list, which stays where it is; the keys, another row, Back, Forward and the whole page', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, list } = await shop(await specsTeam(browser, TEAM), 40)
    const { page, consoleGuard } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    // The table, which scrolls by itself inside the page
    await openShown(page, team, `${list}?look=table`, row(page, 'SHOP-3'))
    // … and a page that is higher than the window, as with a small window or many filters: its own place is kept too
    await region(page).evaluate((element) => { element.style.marginBlockEnd = '300px' })
    await region(page).evaluate((element) => element.scrollBy(0, 211))
    await pageScroller(page).evaluate((element) => element.scrollBy(0, 97))
    await expect.poll(() => places(page)).toEqual([211, 97])

    // A press: how long until its text is there, and what moved
    await page.evaluate(() => {
      const seen = { ms: -1, shift: 0 }
      ;(window as unknown as { __sheet: typeof seen }).__sheet = seen
      new PerformanceObserver((entries) => {
        for (const entry of entries.getEntries()) seen.shift += (entry as unknown as { value: number }).value
      }).observe({ type: 'layout-shift' })
      document.addEventListener('click', () => {
        const from = performance.now()
        const look = () => {
          if (document.querySelector('[data-item-sheet-text] h3')) seen.ms = performance.now() - from
          else requestAnimationFrame(look)
        }
        look()
      }, { capture: true, once: true })
    })
    const lostFocus = await watchFocus(page)
    await link(page, 'SHOP-12').click()
    await expect(shows(page, 'SHOP-12')).toHaveAttribute('data-sheet-place', 'beside')
    await expect(text(page)).toContainText('Task 12 of the shop')
    await expect(text(page)).toContainText('Part 12 works')
    await expect(title(page)).toBeFocused()
    await expect(row(page, 'SHOP-12').locator('[aria-current="true"]')).toHaveCount(2)
    expect(openIn(page)).toBe('item:SHOP-12')
    const seen = await page.evaluate(() => (window as unknown as { __sheet: { ms: number; shift: number } }).__sheet)
    test.info().annotations.push({ type: 'press', description: `${Math.round(seen.ms)} ms, layout shift ${seen.shift.toFixed(4)}` })
    expect(seen.ms).toBeGreaterThanOrEqual(0)
    if (await budgetCounts(page)) expect(seen.ms).toBeLessThan(100)
    expect(seen.shift).toBeLessThan(0.05)

    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expect(cell(page, 'SHOP-12', 'title')).toBeFocused()
    expect(openIn(page)).toBeNull()

    // Ten times, by the button and by Escape: not one pixel
    for (let n = 0; n < 10; n++) {
      await link(page, `SHOP-${8 + n}`).click()
      await expect(shows(page, `SHOP-${8 + n}`)).toBeVisible()
      if (n % 2) await page.keyboard.press('Escape')
      else await closeButton(page).click()
      await expect(sheet(page)).toHaveCount(0)
      await expect(cell(page, `SHOP-${8 + n}`, 'title')).toBeFocused()
      expect(await places(page)).toEqual([211, 97])
    }

    // With the keyboard: Enter on the row, and the arrow keys go on from it afterwards
    await page.keyboard.press('ArrowDown')
    await expect(cell(page, 'SHOP-18', 'title')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(shows(page, 'SHOP-18')).toBeVisible()
    await expect(title(page)).toBeFocused()
    // Another row while it is open: the sheet and the address change, with no step more in the history
    const steps = await page.evaluate(() => history.length)
    await link(page, 'SHOP-9').click()
    await expect(text(page)).toContainText('Task 9 of the shop')
    expect([openIn(page), await page.evaluate(() => history.length)]).toEqual(['item:SHOP-9', steps])
    await page.keyboard.press('j')
    await expect(shows(page, 'SHOP-10')).toBeVisible()
    await page.keyboard.press('k')
    await page.keyboard.press('k')
    await expect(shows(page, 'SHOP-8')).toBeVisible()
    await expect(title(page)).toBeFocused()
    // The keys of the browser and of a field are left alone
    await page.keyboard.press('Shift+K')
    await page.locator('input[type="search"]').first().focus()
    await page.keyboard.type('kj')
    await expect(shows(page, 'SHOP-8')).toBeVisible()
    await page.locator('input[type="search"]').first().fill('')

    // The buttons say what comes, and keep the focus
    await page.locator('[data-sheet-neighbour="after"]').focus()
    for (const key of ['SHOP-9', 'SHOP-10', 'SHOP-11']) {
      await page.keyboard.press('Enter')
      await expect(shows(page, key)).toBeVisible()
      await expect(page.locator('[data-sheet-said]')).toContainText(key)
      await expect(page.locator('[data-sheet-neighbour="after"]')).toBeFocused()
    }
    // Far down with J: the row comes into sight, and has the focus when the sheet closes
    for (let n = 12; n <= 40; n++) await page.keyboard.press('j')
    await expect(shows(page, 'SHOP-40')).toBeVisible()
    await expect(link(page, 'SHOP-40')).toBeInViewport()
    await expect(page.locator('[data-sheet-neighbour="after"]')).toHaveAttribute('aria-disabled', 'true')
    await page.keyboard.press('j')
    await page.locator('[data-sheet-neighbour="after"]').click({ force: true })
    await expect(shows(page, 'SHOP-40')).toBeVisible()
    await closeButton(page).click()
    await expect(cell(page, 'SHOP-40', 'key')).toBeFocused()

    // Back closes it and Forward opens it; both stay on the page
    await link(page, 'SHOP-39').click()
    await expect(shows(page, 'SHOP-39')).toBeVisible()
    await page.evaluate(() => { (window as unknown as { __same: boolean }).__same = true })
    await page.goBack()
    await expect(sheet(page)).toHaveCount(0)
    await expect(cell(page, 'SHOP-39', 'title')).toBeFocused()
    await expect(page).toHaveURL((url) => url.pathname === list && !url.searchParams.has('sheet'))
    await page.goForward()
    await expect(shows(page, 'SHOP-39')).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { __same?: boolean }).__same)).toBe(true)

    expect(await lostFocus(), 'the focus was never lost').toEqual([])

    // As a page, and back to the list with the sheet
    await page.locator('[data-sheet-open-full]').click()
    await expect(page).toHaveURL((url) => url.pathname === specsPaths.item(team.orgSlug, 'SHOP', 'SHOP-39'))
    await expect(page.getByRole('heading', { name: 'Task 39 of the shop' }).first()).toBeVisible()
    await expect(sheet(page)).toHaveCount(0)
    await page.goBack()
    await expect(shows(page, 'SHOP-39')).toBeVisible()
    await expect(text(page)).toContainText('Task 39 of the shop')
    // Whoever comes back goes on at the link that led away, and Escape there closes the sheet too
    await expect(page.locator('[data-sheet-open-full]')).toBeFocused()
    // The list is read again and brings the row into sight: the focus can go there
    await expect(cell(page, 'SHOP-39', 'key')).toBeInViewport()
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expect(page).toHaveURL((url) => url.pathname === list && !url.searchParams.has('sheet'))
    await expect(cell(page, 'SHOP-39', 'key')).toBeFocused()
    consoleGuard.check()
  })

  test('its address is the list with the sheet: for another person, after a reload, in a second tab, with filters chosen meanwhile', async ({ browser, specsTeam }) => {
    test.setTimeout(180_000)
    const { team, list } = await shop(await specsTeam(browser, TEAM), 6)
    const { page, context } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, `${list}?priority=high`, row(page, 'SHOP-5'))
    await expect(row(page, 'SHOP-2')).toHaveCount(0)
    await link(page, 'SHOP-3').click()
    await expect(text(page)).toContainText('Part 3 works')
    const address = page.url()
    expect(new URL(address).search).toBe('?priority=high&sheet=item:SHOP-3')

    const same = async (other: Page) => {
      await expect(shows(other, 'SHOP-3')).toBeVisible()
      await expect(text(other)).toContainText('Part 3 works')
      await expect(row(other, 'SHOP-5')).toBeVisible()
      await expect(row(other, 'SHOP-2')).toHaveCount(0)
      expect(other.url()).toBe(address)
    }
    await reloadShown(page, team, sheet(page))
    await same(page)
    const victor = team.people[VICTOR]!.page
    await openShown(victor, team, address, sheet(victor))
    await same(victor)
    // Opened with the link: closing it leaves the list, not the page
    await closeButton(victor).click()
    await expect(sheet(victor)).toHaveCount(0)
    await expect(row(victor, 'SHOP-5')).toBeVisible()
    expect(new URL(victor.url()).search).toBe('?priority=high')
    // a Viewer chooses no rows: the title is the first cell
    await expect(row(victor, 'SHOP-3').locator('[data-list-stop$=":0"]')).toBeFocused()

    // Ctrl and a press: the item's page in a new tab, and nothing opens here
    await victor.keyboard.press('Escape')
    const opened = await tabOpenedBy(victor, () => link(victor, 'SHOP-5').click({ modifiers: ['ControlOrMeta'] }))
    expect(opened.pathname).toBe(specsPaths.item(team.orgSlug, 'SHOP', 'SHOP-5'))
    await expect(sheet(victor)).toHaveCount(0)
    const second = await context.newPage()
    await openShown(second, team, address, sheet(second))
    await same(second)
    await second.close()

    // The table is sorted while the sheet is open: that stays with each way to close it
    await openShown(page, team, `${list}?priority=high&look=table`, row(page, 'SHOP-5'))
    for (const [column, close] of [['title', () => page.keyboard.press('Escape')], ['priority', () => page.goBack()]] as const) {
      if ((await sheet(page).count()) === 0) await link(page, 'SHOP-3').click()
      await expect(shows(page, 'SHOP-3')).toBeVisible()
      await page.locator(`[data-sort-column="${column}"]`).focus()
      await page.keyboard.press('Enter')
      await expect.poll(() => query(page).get('sort')).toContain(column)
      expect(openIn(page)).toBe('item:SHOP-3')
      await close()
      await expect(sheet(page)).toHaveCount(0)
      await expect.poll(() => new URL(page.url()).search).toMatch(new RegExp(`priority=high.*sort=[^&]*${column}`))
    }
  })

  test('what does not exist, what the person may not see and what is deleted meanwhile: one sentence, no title, and the list stays', async ({ browser, specsTeam }) => {
    test.setTimeout(180_000)
    const { team, list } = await shop(await specsTeam(browser, TEAM), 5)
    const client = clientOf(team)
    const hidden = await createProject(team, { name: 'Plans nobody knows', key: 'PLAN' })
    await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: hidden.id }, body: { title: 'Buy the other shop' } })
    const { page, consoleGuard } = team.people[VICTOR]!
    await page.setViewportSize({ width: 1280, height: 800 })
    consoleGuard.allow(/status of 404/)
    for (const id of ['SHOP-999', 'PLAN-1', 'nonsense', '%22%3E%3Cb%3E', '__proto__']) {
      await openShown(page, team, `${list}?sheet=item:${id}`, page.locator('[data-sheet-missing]'))
      await expect(page.locator('[data-sheet-missing]')).toHaveText(en('specs.sheet.missing'))
      await expect(title(page)).toHaveText(en('specs.sheet.missingTitle'))
      await expect(page.locator('[data-sheet-open-full]')).toHaveCount(0)
      await expect(page.locator('main')).not.toContainText('Buy the other shop')
      await expect(row(page, 'SHOP-5')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(sheet(page)).toHaveCount(0)
      await expect(row(page, 'SHOP-5')).toBeVisible()
    }
    // What is no sheet at all is left alone, and so is one that this list does not know
    for (const search of ['?sheet=', '?sheet=SHOP-1', '?sheet=release:4']) {
      await openShown(page, team, `${list}${search}`, row(page, 'SHOP-5'))
      await expect(sheet(page)).toHaveCount(0)
    }

    // Somebody deletes it while it is open
    await link(page, 'SHOP-4').click()
    await expect(text(page)).toContainText('Task 4 of the shop')
    await client.call('specs.workItems.delete', { params: { orgId: team.orgId, key: 'SHOP-4' } })
    await expect(page.locator('[data-sheet-missing]')).toBeVisible()
    await expect(sheet(page)).not.toContainText('Task 4')
    await expect(row(page, 'SHOP-4')).toHaveCount(0)
    await expect(row(page, 'SHOP-5')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true)

    // Somebody changes it: the sheet says so without a reload
    await link(page, 'SHOP-5').click()
    await expect(text(page)).toContainText('Part 5 works')
    const { version } = await client.call('specs.workItems.get', { params: { orgId: team.orgId, key: 'SHOP-5' } })
    await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: 'SHOP-5' }, body: { version, title: 'Another name', description: { purpose: 'Another reason.', acceptance: [], outOfScope: '' } } })
    await expect(text(page)).toContainText('Another name')
    await expect(text(page)).toContainText('Another reason.')
    await expect(text(page)).not.toContainText('Part 5 works')
  })

  test('a comment that is being written when somebody else deletes the thing stands there to copy, in the sheet and on the page', async ({ browser, specsTeam }) => {
    const { team, list } = await shop(await specsTeam(browser, TEAM), 3)
    const client = clientOf(team)
    const { page, consoleGuard } = team.people[EDDIE]!
    await page.setViewportSize({ width: 320, height: 640 })
    consoleGuard.allow(/status of 404/)
    const box = page.locator('[data-item-comment-input]')
    const typed = page.locator('[data-typed-on-it]')
    const words = 'Ask the customer before you take the old basket away.'

    await openShown(page, team, `${list}?sheet=item:SHOP-1`, sheet(page).locator('[data-item-comment-input]'))
    await box.fill(words)
    await client.call('specs.workItems.delete', { params: { orgId: team.orgId, key: 'SHOP-1' } })
    await expect(page.locator('[data-sheet-missing]')).toBeVisible()
    await expect(typed).toContainText(words)
    await expect(typed).toContainText(en('specs.sheet.missingTyped'))
    expect(await sideways(page)).toBe(0)
    // Another thing that is gone, and in which nobody typed, shows none of these words
    await openShown(page, team, `${list}?sheet=item:SHOP-999`, page.locator('[data-sheet-missing]'))
    await expect(typed).toHaveCount(0)

    await openShown(page, team, `${list}/SHOP-2`, box)
    await box.fill(words)
    await client.call('specs.workItems.delete', { params: { orgId: team.orgId, key: 'SHOP-2' } })
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
    await expect(typed).toContainText(words)
  })

  test('@slow the last of 500 rows: nothing after it, no error; the rows of the next pages are read on the way', async ({ browser, specsTeam }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, [])
    await seedLarge(team, 'BIG', 500)
    const { page } = team.owner
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, `${specsPaths.project(team.orgSlug, 'BIG')}/items?look=table`, page.locator('[data-work-item-row]').first())
    // The last row of the first page (200): the next ones are read, and J goes on
    await expect(async () => {
      await region(page).evaluate((element) => element.scrollTo(0, 199 * 40))
      await expect(page.locator('[aria-rowindex="200"]')).toBeVisible({ timeout: 1_000 })
    }).toPass()
    await page.locator('[aria-rowindex="200"] [data-work-item-title]').click()
    await expect(sheet(page)).toBeVisible()
    for (let n = 0; n < 5; n++) {
      const was = openIn(page)
      await expect(page.locator('[data-sheet-neighbour="after"]')).toHaveAttribute('aria-disabled', 'false')
      await page.keyboard.press('j')
      await expect.poll(() => openIn(page)).not.toBe(was)
    }
    // To the end
    await expect(async () => {
      await region(page).evaluate((element) => element.scrollTo(0, element.scrollHeight))
      await expect(page.locator('[aria-rowindex="501"]')).toBeVisible({ timeout: 1_000 })
    }).toPass({ timeout: 60_000 })
    await page.locator('[aria-rowindex="501"] [data-work-item-title]').click()
    const last = await page.locator('[aria-rowindex="501"]').getAttribute('data-work-item-row')
    await expect(shows(page, last!)).toBeVisible()
    await expect(page.locator('[data-sheet-neighbour="after"]')).toHaveAttribute('aria-disabled', 'true')
    // a forced press does not wait until the button stands still: the line of the sheet moves once when the item is there
    await steady(() => page.locator('[data-sheet-neighbour="after"]').boundingBox(), 300)
    await page.locator('[data-sheet-neighbour="after"]').click({ force: true })
    await page.keyboard.press('j')
    await expect(shows(page, last!)).toBeVisible()
    await page.keyboard.press('k')
    await expect(shows(page, last!)).toHaveCount(0)
    await expect(sheet(page)).toBeVisible()
  })

  test('an answer that fails or is slow: Try again in the sheet, what the row knows at once, and one sheet for a double press', async ({ browser, specsTeam }) => {
    test.setTimeout(180_000)
    const { team, list } = await shop(await specsTeam(browser, TEAM), 5)
    const { page, consoleGuard } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1280, height: 800 })
    consoleGuard.allow(/status of 503/)
    const detail = /\/api\/v1\/orgs\/[^/]+\/work-items\/SHOP-\d+(?:\?|$)/
    let asked = 0
    await page.route(detail, (route) => {
      asked += 1
      return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'No.', requestId: 'x' } }) })
    })
    await openShown(page, team, list, row(page, 'SHOP-2'))
    await link(page, 'SHOP-2').click()
    const retry = sheet(page).getByRole('button', { name: en('specs.project.retry') })
    await expect(retry).toBeVisible()
    await expect(row(page, 'SHOP-3')).toBeVisible()
    const before = asked
    await retry.click()
    // The client asks more than once by itself. Meanwhile it says that it reads, and there is nothing to press
    await expect(text(page)).toHaveAttribute('aria-busy', 'true')
    await expect(retry).toHaveCount(0)
    await expect(retry).toBeVisible()
    expect(asked).toBeGreaterThan(before)
    await page.unroute(detail)

    // Three seconds for each answer
    await page.route(detail, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      await route.continue().catch(() => undefined)
    })
    await retry.click()
    await expect(text(page)).toContainText('Part 2 works')
    await page.keyboard.press('Escape')
    const steps = await page.evaluate(() => history.length)
    await link(page, 'SHOP-4').dblclick()
    await expect(text(page)).toContainText('Task 4 of the shop', { timeout: 1_500 })
    await expect(text(page)).not.toContainText('Part 4 works')
    await expect(text(page)).toContainText('Part 4 works')
    // The step that Escape left, again
    expect(await page.evaluate(() => history.length)).toBe(steps)
    // Gone on before the answer: the one that comes late does not take the place of the new one
    await page.keyboard.press('k')
    await page.keyboard.press('k')
    await expect(text(page)).toContainText('Part 2 works')
    await expect(text(page)).toContainText('Task 2 of the shop')
    await closeButton(page).dblclick()
    await expect(sheet(page)).toHaveCount(0)
    await expect(page).toHaveURL((url) => url.pathname === list)
  })

  test('its three widths, a narrow page, a phone, a tablet that is turned, zoom, print and the agent beside it; axe', async ({ browser, specsTeam }) => {
    test.setTimeout(300_000)
    const { team, list } = await shop(await specsTeam(browser, TEAM), 12)
    const { page } = team.people[EDDIE]!
    const box = async () => (await sheet(page).boundingBox())!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, list, row(page, 'SHOP-2'))
    await link(page, 'SHOP-2').click()
    await expect(text(page)).toContainText('Part 2 works')
    await expectNoSeriousViolations(page)

    // The edge: arrow keys, a press, dragging. The choice stays after a reload
    const edge = page.locator('[data-sheet-edge]')
    await expect(edge).toHaveAttribute('aria-valuenow', '66')
    await edge.focus()
    await page.keyboard.press('ArrowRight')
    await expect(edge).toHaveAttribute('aria-valuenow', '50')
    // Half of the page, which has the window without the side menu of the project
    const menu = (await page.locator('[data-project-menu]').boundingBox())!.width
    expect(Math.abs((await box()).width - (1440 - menu) / 2)).toBeLessThan(2)
    await page.keyboard.press('ArrowRight')
    await expect(edge).toHaveAttribute('aria-valuenow', '50')
    const dragTo = async (x: number) => {
      const at = (await edge.boundingBox())!
      await page.mouse.move(at.x + 5, at.y + 100)
      await page.mouse.down()
      await page.mouse.move(x, at.y + 120, { steps: 5 })
      await page.mouse.up()
    }
    await dragTo(500)
    await expect(sheet(page)).toHaveAttribute('data-sheet-width', 'wide')
    await dragTo(30)
    await expect(sheet(page)).toHaveAttribute('data-sheet-width', 'full')
    // As wide as the page: the list behind cannot be reached
    await expect(row(page, 'SHOP-2').locator('xpath=ancestor-or-self::*[@inert]')).not.toHaveCount(0)
    await expectNoSeriousViolations(page)
    await reloadShown(page, team, text(page))
    await expect(sheet(page)).toHaveAttribute('data-sheet-width', 'full')
    await edge.click()
    await expect(sheet(page)).toHaveAttribute('data-sheet-width', 'half')
    await expect(page.locator('[inert]')).toHaveCount(0)

    // Dark, and the agent's drawer beside it
    await page.emulateMedia({ colorScheme: 'dark' })
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await page.locator('[data-agent-drawer-toggle]').click()
    await expect(drawer(page)).toBeVisible()
    await link(page, 'SHOP-3').click()
    await expect(text(page)).toContainText('Part 3 works')
    await expect(drawer(page)).toBeVisible()
    expect((await box()).x + (await box()).width).toBeLessThanOrEqual((await drawer(page).boundingBox())!.x + 1)
    // No room for both: the drawer goes to its edge, with what was typed in it, and comes back when the sheet closes
    const typed = drawer(page).locator('textarea, [contenteditable="true"]').first()
    const isTyped = (await typed.count()) > 0
    if (isTyped) await typed.fill('Half a question')
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect(drawer(page)).toBeHidden()
    await expect(drawerEdge(page)).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.emulateMedia({ colorScheme: 'light' })
    await page.locator('[data-sheet-title]').focus()
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expect(drawer(page)).toBeVisible()
    await expect(drawerEdge(page)).toHaveCount(0)
    if (isTyped) await expect(typed).toHaveText('Half a question').catch(() => expect(typed).toHaveValue('Half a question'))
    // Opened at its edge, it stands there: the person asked for it
    await link(page, 'SHOP-3').click()
    await drawerEdge(page).click()
    await expect(drawer(page)).toBeVisible()
    await expect(sheet(page)).toHaveAttribute('data-sheet-place', 'over')
    await page.locator('[data-agent-drawer] [data-agent-drawer-close]').click()
    await expect(drawer(page)).toHaveCount(0)

    // Tablets, a small one beside the project's menu, turned while it is open; a browser at 200 %; phones
    for (const [width, height, place] of [[1024, 1366, 'over'], [820, 1180, 'page'], [1180, 820, 'beside'], [720, 450, 'over'], [640, 400, 'over'], [390, 844, 'page'], [320, 640, 'page']] as const) {
      await page.setViewportSize({ width, height })
      await expect(sheet(page)).toHaveAttribute('data-sheet-place', place)
      expect(await sideways(page), `sideways at ${width}`).toBeLessThanOrEqual(0)
      // The frame of the app follows the window in the next moment
      await expect.poll(async () => { const at = await box(); return at.x >= 0 && at.x + at.width <= width + 0.5 }, { message: `the sheet stands in a window of ${width}` }).toBe(true)
      if (place !== 'beside') await expect(title(page), `the focus at ${width}`).toBeFocused()
      // Every button can be hit with a thumb, and none lies outside
      for (const button of await sheet(page).locator('header :is(button, a)').filter({ visible: true }).all()) {
        const at = (await button.boundingBox())!
        expect(Math.min(at.width, at.height)).toBeGreaterThanOrEqual(36)
        expect(at.x + at.width).toBeLessThanOrEqual(width)
      }
      if (width === 390 || width === 820) await expectNoSeriousViolations(page)
    }
    await expect(closeButton(page)).toHaveAccessibleName(en('specs.sheet.back'))
    // Nobody can get behind it with Tab
    for (let n = 0; n < 12; n++) {
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => document.activeElement?.closest('[data-work-item-row], [data-table-region]') === null)).toBe(true)
    }
    // The browser's Back closes it on a phone too
    await page.goBack()
    await expect(sheet(page)).toHaveCount(0)
    await expect(row(page, 'SHOP-3')).toBeVisible()
    await expect(page).toHaveURL((url) => url.pathname === list)
    expect(await sideways(page)).toBeLessThanOrEqual(0)

    // What is open is printed, not the list behind it
    await link(page, 'SHOP-3').click()
    await expect(text(page)).toContainText('Part 3 works')
    await page.emulateMedia({ media: 'print' })
    await expect(text(page)).toBeVisible()
    await expect(row(page, 'SHOP-3')).toBeHidden()
    await expect(closeButton(page)).toBeHidden()
  })

  test('words that are not stored yet: closing asks once, whichever way; without them it never asks', async ({ browser, specsTeam }) => {
    test.setTimeout(180_000)
    const { team, list } = await shop(await specsTeam(browser, TEAM), 2)
    const { page } = team.people[EDDIE]!
    test.skip(!(await onDevelopmentServer(page)), 'the sheet with a text comes from the development server, until a screen has one (WRK-1)')
    await page.setViewportSize({ width: 1440, height: 900 })
    const words = page.getByRole('textbox', { name: 'Text' })
    const asks = page.locator('dialog, [role="dialog"], [role="alertdialog"]').filter({ hasText: en('specs.sheet.leave.title') })
    const leave = page.locator('[data-sheet-leave]')
    const stay = asks.getByRole('button', { name: en('specs.sheet.leave.stay') })
    const start = async (keepsText: boolean) => {
      await openShown(page, team, list, row(page, 'SHOP-2'))
      await page.evaluate(async ({ from, keeps }) => ((await import(/* @vite-ignore */ from)) as { show(keepsText: boolean): void }).show(keeps), { from: `/@fs${join(REPO_ROOT, 'apps/web/e2e/specs/support/sheet-with-text.tsx')}`, keeps: keepsText })
    }
    const open = async () => {
      await page.evaluate(() => {
        history.pushState({ sheetSteps: 1 }, '', '?sheet=note:1')
        window.dispatchEvent(new Event('nexgile:shell-path'))
      })
      await expect(words).toBeVisible()
    }
    await start(false)
    const ways = { button: () => closeButton(page).click(), Escape: () => page.keyboard.press('Escape'), Back: () => page.evaluate(() => history.back()) }
    for (const [name, close] of Object.entries(ways)) {
      await test.step(name, async () => {
        // Nothing written: it closes. Written and stored: it closes
        for (const isStored of [false, true]) {
          await open()
          if (isStored) {
            await words.fill('Kept')
            await page.getByRole('button', { name: 'Save', exact: true }).click()
          }
          await close()
          await expect(sheet(page)).toHaveCount(0)
          await expect(asks).toHaveCount(0)
        }
        await open()
        await words.fill('Not kept')
        await close()
        await expect(asks).toBeVisible()
        await expectNoSeriousViolations(page)
        await stay.click()
        await expect(asks).toHaveCount(0)
        await expect(words).toHaveValue('Not kept')
        expect(openIn(page)).toBe('note:1')
        await close()
        await expect(asks).toBeVisible()
        await leave.click()
        await expect(sheet(page)).toHaveCount(0)
        await expect(asks).toHaveCount(0)
        await expect(page).toHaveURL((url) => url.pathname === list && !url.searchParams.has('sheet'))
      })
    }
    // J in the text is a letter. The next one asks, too
    await open()
    await words.pressSequentially('jk')
    await expect(words).toHaveValue('jk')
    expect(openIn(page)).toBe('note:1')
    await page.locator('[data-sheet-neighbour="after"]').click()
    await expect(asks).toBeVisible()
    await leave.click()
    await expect(title(page)).toHaveText('Note 2')

    // A sheet that keeps the words of each asks only when it closes
    await start(true)
    await open()
    await words.fill('One')
    await page.locator('[data-sheet-neighbour="after"]').click()
    await expect(title(page)).toHaveText('Note 2')
    await expect(asks).toHaveCount(0)
    await page.locator('[data-sheet-neighbour="before"]').click()
    await expect(words).toHaveValue('One')
    await closeButton(page).click()
    await expect(asks).toBeVisible()
    await leave.click()
    await expect(sheet(page)).toHaveCount(0)
  })
})
