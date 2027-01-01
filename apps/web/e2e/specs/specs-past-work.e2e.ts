/**
 * PAS-2 (#2269): the work that is already done, in the browser on the local stack, with the switch `specs.full_depth` on for the test's
 * organisation. The past work itself is made up (`support/past-work.ts`): how it is read from a history is tested in platform-api.
 *
 * - The whole way: a wrong feature is corrected with two presses, two items become one, one goes to another phase, one is taken out; all is
 *   taken over with one press; it is folded away in the table, on the board and on the roadmap, and shown with one press; at its feature it
 *   stands under How it came to be; it is taken back with one press.
 * - Who may only read sees the page and who can approve it, and is offered nothing.
 * - Two people correct the same item: the second one is told, and nothing is overwritten.
 * - A thousand items: how long the page needs, and that a long phase is read to its end.
 * - The keyboard alone at 390 pixels; 320 pixels; the four looks of the page for a screen reader; light and dark.
 * - Slow answers, answers with an error, a press twice, Back and Forward.
 * - With the switch off, nothing of it is seen, and what was taken over is still told apart.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { setFlag } from '../support/admin.ts'
import { budgetCounts } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { pressTool, tool } from './support/own-bar.ts'
import { A_SHOP, fromMenu, openPast, pastPage, phaseOf, projectWithPast, rowOf, said, seedPast, unfold } from './support/past-work.ts'
import { addProjectMember, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

test.use({ actionTimeout: 20_000 })

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VICTOR = 'viewer@acme.test'
const EDITOR = { email: EDDIE, orgRole: 'editor' as const }
const dialog = (page: Page) => page.locator('[data-settings-dialog]').last()
const save = (page: Page) => page.locator('[data-past-save]')
const takeOver = (page: Page) => page.locator('[data-past-take-over]')
const fold = (page: Page) => page.locator('p[data-past-fold]')
/** What a person reads: the names of a list without its spaces. */
const titles = (page: Page) => page.locator('[data-past-phase] [data-row] [data-row-stop="name"]').allInnerTexts()

test('the whole way: corrected, taken over, folded away, found at its feature, and taken back', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [EDITOR])
  const past = await projectWithPast(team, fakeGithub, { members: [[EDDIE, 'editor']], leftOut: [{ title: 'typo', day: '2023-02-03', reason: 'typo' }, { title: 'Raise a version', day: '2023-02-04', reason: 'versions' }] })
  const page = team.people[EDDIE]!.page
  // what is planned today stands beside it
  const phase = await past.client.call('specs.phases.create', { params: past.params, body: { name: 'Growth' } })
  await past.client.call('specs.workItems.create', { params: past.params, body: { title: 'Pay with two cards', status: 'in_progress', phaseId: phase.id } })

  await openPast(page, team, past)
  await expect(page.locator('[data-past-heading]')).toHaveText('3 phases, 6 items')
  await expect(page.locator('[data-past-badge]')).toHaveText(en('specs.pastWork.badge'))
  expect(await page.locator('[data-past-phase] h3').allInnerTexts()).toEqual([expect.stringContaining('1 Foundation'), expect.stringContaining('2 Checkout'), expect.stringContaining('3 Search')])
  await expect(phaseOf(page, 'Checkout').locator('[data-past-months]')).toHaveText(/^Jul\s–\sAug 2023$/)
  // the newest phase is open, the others are one line each; its items are asked for when it opens, so they come a moment after its heading
  await expect.poll(() => titles(page)).toEqual(['Find products by meaning'])
  await expect(page.locator('[data-past-show="pull_request"]')).toHaveText(/4$/)
  await expect(page.locator('[data-past-show="commits"]')).toHaveText(/1$/)
  await expect(page.locator('[data-past-show="ticket"]')).toHaveText(/1$/)

  // PAS-3: each feature in the year of its first item, the year between that brought none, and what it is told from
  const years = page.locator('[data-past-panel="years"] [data-past-year]')
  await expect(years).toHaveText([/^2023: 2 features/, /^2024: 0 features/, /^2025: 1 feature/])
  await expect(page.locator('[data-past-panel="years"]')).toContainText('From the code’s history.')

  // a number beside the phases shows only what it counts; the address says so, and Back leads to all
  await page.locator('[data-past-show="ticket"]').click()
  await expect(page.locator('[data-past-heading]')).toHaveText(en('specs.pastWork.show.ticket'))
  await expect(page.locator('[data-row]')).toHaveCount(1)
  await expect(page).toHaveURL(/show=ticket/)
  await page.reload()
  await expect(page.locator('[data-row]')).toHaveCount(1)
  await page.locator('[data-past-show-all]').click()
  await expect(page.locator('[data-past-heading]')).toHaveText('3 phases, 6 items')
  await page.locator('[data-past-not-told="typo"]').click()
  await expect(page.locator('[data-past-left-out-sheet="typo"] [data-past-source]')).toHaveCount(1)
  await page.goBack()
  await expect(page.locator('[data-past-left-out-sheet]')).toHaveCount(0)

  // a wrong feature: a press on it, and one on the right name
  await unfold(page, 'Checkout')
  const refuse = rowOf(page, 'Refuse to cancel')
  await expect(refuse).toContainText('ticket SHP-77')
  await refuse.locator('[data-past-feature]').click()
  await refuse.locator('[data-past-feature-select]').selectOption({ label: 'Cancel an order' })
  await expect(refuse.locator('[data-past-feature]')).toHaveText('Cancel an order')
  // it is a feature of its own now, and the chart follows
  await expect(years.first()).toHaveText(/^2023: 3 features/)

  // two that are the same become one, with the sources of both
  for (const title of ['Place an order in one step', 'Order in a single step']) {
    await rowOf(page, title).hover()
    await rowOf(page, title).locator('[data-row-choose]').click()
  }
  await expect(page.locator('[data-past-chosen]')).toHaveAttribute('data-past-chosen', '2')
  await page.locator('[data-past-bulk="join"]').click()
  await expect(dialog(page).locator('[data-past-about] li')).toHaveCount(2)
  await save(page).click()
  await expect(said(page)).toContainText('2 items are one now.')
  await expect(page.locator('[data-past-heading]')).toHaveText('3 phases, 5 items')
  await rowOf(page, 'Place an order in one step').locator('[data-row-stop="name"]').click()
  await expect(page.locator('[data-past-item-sheet] [data-past-source]')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-past-item-sheet]')).toHaveCount(0)

  // one goes to another phase, and one is wanted nowhere
  await fromMenu(page, 'Refuse to cancel', 'move')
  await dialog(page).locator('[data-past-phase-select]').selectOption({ label: 'Search' })
  await save(page).click()
  await expect(phaseOf(page, 'Search').locator('[data-row]').filter({ hasText: 'Refuse to cancel' })).toBeVisible()
  await unfold(page, 'Foundation')
  await fromMenu(page, 'Sum in the basket', 'take-out')
  await expect(rowOf(page, 'Sum in the basket')).toHaveCount(0)
  await expect(page.locator('[data-past-show="taken_out"]')).toHaveText(/1$/)
  await page.screenshot({ path: test.info().outputPath('past-work.png') })

  // one press, and one more by mistake
  await expect(takeOver(page)).toHaveText('Take over 4 items')
  await takeOver(page).dblclick()
  await expect(said(page)).toContainText('4 ')
  await expect(page.locator('[data-past-taken-over]')).toHaveAttribute('data-past-taken-over', '4')
  await expect(takeOver(page)).toHaveCount(0)
  await expect(rowOf(page, 'Find products by meaning').locator('[data-row-stop="name"]')).toHaveAttribute('href', /\/items\/SHOP-\d+$/)

  // the table: only work of today, and one line for what was before
  await openShown(page, team, `${past.items}?look=table`, fold(page))
  await expect(fold(page)).toHaveAttribute('data-past-count', '4')
  await expect(page.locator('[data-work-item-row]')).toHaveCount(1)
  await page.locator('[data-past-toggle]').click()
  await expect(page.locator('[data-work-item-row]')).toHaveCount(5)
  await expect(page.locator('[data-work-item-row] [data-from-past]')).toHaveCount(4)
  await expect(page).toHaveURL(/fromPast=with/)
  await page.reload()
  await expect(page.locator('[data-work-item-row]')).toHaveCount(5)
  await page.locator('[data-past-toggle]').click()
  await expect(page.locator('[data-work-item-row]')).toHaveCount(1)
  await expect(page).not.toHaveURL(/fromPast/)

  // the list by phases: those from before have no heading until they are asked for
  const headings = page.locator('[data-list-group]')
  await openShown(page, team, `${past.items}?view=phase`, fold(page))
  await expect(headings).toHaveCount(1)
  await expect(headings).toContainText('Growth')
  await page.locator('[data-past-toggle]').click()
  await expect(headings).toHaveCount(4)
  await expect(headings.first()).toContainText('Foundation, from the past')

  // the board: the same line, and the mark on each card
  const cards = page.locator('[data-board-card]')
  await openShown(page, team, `${past.items}/board`, fold(page))
  await expect(cards).toHaveCount(1)
  await page.locator('[data-past-toggle]').click()
  await expect(cards).toHaveCount(5)
  await expect(cards.locator('[data-from-past]')).toHaveCount(4)
  await expect(page.locator('[data-board-column]').filter({ has: cards.locator('[data-from-past]') })).toBeInViewport({ ratio: 0.9 })
  await page.screenshot({ path: test.info().outputPath('board.png') })

  // the roadmap: no bar for them, and then one each, with a border of its own; it opens where the last phase began
  await openShown(page, team, `${past.items}/roadmap`, fold(page))
  await expect(page.locator('[data-roadmap-bar][data-from-past]')).toHaveCount(0)
  await page.locator('[data-past-toggle]').click()
  await expect(page.locator('[data-roadmap-bar][data-from-past]').last()).toBeInViewport()
  await page.screenshot({ path: test.info().outputPath('roadmap.png') })

  // one of them: the same mark, and its real days
  await page.goto(`${past.page}`)
  await expect(pastPage(page)).toBeVisible()
  await rowOf(page, 'Find products by meaning').locator('[data-row-stop="name"]').click()
  await expect(page.locator('[data-work-item] [data-from-past]')).toHaveText(en('specs.pastWork.mark'))

  // at its feature
  await page.goto(past.items.replace(/items$/, 'features'))
  await page.locator('[data-feature-row="cancel-an-order"]').focus()
  await page.keyboard.press('Space')
  const came = page.locator('[data-came-to-be]')
  await expect(came).toHaveAttribute('data-came-to-be', '1')
  await expect(came).toContainText('Refuse to cancel a paid order')
  await expect(came).toContainText('Aug 2023')

  // and back, with one press
  await openPast(page, team, past)
  await page.locator('[data-past-taken-over] a').click()
  await expect(page.locator('[data-work-item-row]')).toHaveCount(4)
  await page.goBack()
  await expect(pastPage(page)).toBeVisible()
  await pressTool(page, '[data-past-take-back]')
  await expect(takeOver(page)).toHaveText('Take over 4 items')
  await openShown(page, team, `${past.items}?look=table`, page.locator('[data-work-item-row]').first())
  await expect(page.locator('[data-work-item-row]')).toHaveCount(1)
  await expect(fold(page)).toHaveCount(0)
})

test('who may only read sees it all, and who can approve it; two people at once; slow and failed answers', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [EDITOR, { email: MIA, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }])
  const past = await projectWithPast(team, fakeGithub, { members: [[EDDIE, 'editor'], [MIA, 'editor'], [VICTOR, 'viewer']] })
  const [eddie, mia, victor] = [EDDIE, MIA, VICTOR].map((who) => team.people[who]!.page) as [Page, Page, Page]

  await openPast(victor, team, past)
  await unfold(victor, 'Checkout')
  await expect(rowOf(victor, 'Refuse to cancel')).toBeVisible()
  await expect(takeOver(victor)).toHaveCount(0)
  await expect(victor.locator('[data-row-choose], button[data-past-feature], [data-past-make]')).toHaveCount(0)
  await expect(victor.locator('[data-past-approvers]')).toContainText('Eddie')
  await rowOf(victor, 'Refuse to cancel').hover()
  await rowOf(victor, 'Refuse to cancel').locator('[data-row-menu]').click()
  expect(await victor.locator('[data-row-action]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.rowAction))).toEqual(['sources'])
  await victor.keyboard.press('Escape')

  // both see the same list; Mia is faster
  await openPast(eddie, team, past)
  await openPast(mia, team, past)
  await fromMenu(eddie, 'Find products', 'rename')
  await dialog(eddie).locator('[data-past-name]').fill('Search in words of one\u2019s own')
  const told = eddie.waitForResponse((r) => r.url().includes('/past-work/corrections'))
  await fromMenu(mia, 'Find products', 'rename')
  await dialog(mia).locator('[data-past-name]').fill('Find by meaning')
  await save(mia).click()
  await expect(rowOf(mia, 'Find by meaning')).toBeVisible()
  team.people[EDDIE]!.consoleGuard.allow(/past-work\/corrections/)
  await save(eddie).click()
  expect((await told).status()).toBe(409)
  await expect(dialog(eddie).getByRole('alert')).toContainText('Find by meaning')
  // nothing that was typed is gone, and nothing of Mia's either
  await expect(dialog(eddie).locator('[data-past-name]')).toHaveValue('Search in words of one\u2019s own')
  await eddie.keyboard.press('Escape')
  await expect(rowOf(eddie, 'Find by meaning')).toBeVisible()

  // the line is gone: one sentence, what was typed stays, and it goes the second time
  await fromMenu(eddie, 'Find by meaning', 'rename')
  await dialog(eddie).locator('[data-past-name]').fill('<b>Größe</b> \u0627\u0644\u0628\u062d\u062b \u{1F50E} ' + 'x'.repeat(170))
  await eddie.route('**/past-work/corrections', (route) => route.abort())
  team.people[EDDIE]!.consoleGuard.allow(/ERR_FAILED/)
  await save(eddie).click()
  await expect(dialog(eddie).getByRole('alert')).toBeVisible()
  await eddie.unroute('**/past-work/corrections')
  await save(eddie).click()
  await expect(rowOf(eddie, '<b>Größe</b>')).toBeVisible()
  expect(await sideways(eddie)).toEqual([])

  // answers that need their time: something is shown meanwhile. One that fails: a way to ask again
  await eddie.route('**/past-work', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    await route.continue()
  })
  await eddie.goto(past.page)
  await expect(eddie.locator('[data-past-work="loading"]')).toBeVisible()
  await expect(pastPage(eddie)).toBeVisible()
  await eddie.unroute('**/past-work')
  await eddie.route('**/past-work', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"no"}}' }))
  team.people[EDDIE]!.consoleGuard.allow(/past-work/)
  await eddie.goto(past.page)
  const again = eddie.locator('[data-past-work="error"]').getByRole('button', { name: en('specs.project.retry') })
  await expect(again).toBeVisible()
  await eddie.unroute('**/past-work')
  await again.click()
  await expect(pastPage(eddie)).toBeVisible()

  // both take it over: it happens once, and the second one is not told of "0 items"
  let letGo = () => {}
  await eddie.route('**/past-work/take-over', async (route) => {
    await new Promise<void>((resolve) => { letGo = resolve })
    await route.continue()
  })
  await takeOver(eddie).click()
  await openPast(mia, team, past)
  await takeOver(mia).click()
  await expect(said(mia)).toContainText(en('specs.pastWork.said.takenOver_other', { number: A_SHOP.length }))
  letGo()
  await expect(said(eddie)).toContainText(en('specs.pastWork.said.takenOverBefore'))
  await expect(eddie.locator('[data-past-taken-over]')).toHaveAttribute('data-past-taken-over', String(A_SHOP.length))
})

test('@speed a thousand items: the page is there at once, a phase is read to its end, and the whole goes over', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [EDITOR])
  const past = await projectWithPast(team, fakeGithub, { members: [[EDDIE, 'editor']], many: 1_000 })
  const page = team.people[EDDIE]!.page
  await openPast(page, team, past)
  await expect(page.locator('[data-past-heading]')).toHaveText('7 phases, 1,000 items')
  const times: number[] = []
  for (let n = 0; n < 20; n++) {
    await openShown(page, team, past.items, page.locator('main h1').first())
    // from the press in the menu to the first rows
    const entry = await tool(page, '[data-past-work-link]')
    times.push(await entry.evaluate(async (link: HTMLElement) => {
      const began = performance.now()
      link.click()
      while (!document.querySelector('[data-past-phase] [data-row]')) await new Promise((next) => requestAnimationFrame(next))
      return performance.now() - began
    }))
  }
  const p95 = times.sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]!
  console.log(`[pas-2] the page with 1,000 items: ${times.map((ms) => Math.round(ms)).join(', ')} ms; p95 ${Math.round(p95)} ms`)
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)

  // a phase of 143 is read page by page to its end; what is not in view is not drawn
  const more = page.locator('[data-past-more]')
  await expect(more).toBeVisible()
  while (await more.isVisible()) {
    const before = await page.locator('[data-past-phase] [data-row-list]').getAttribute('data-row-list')
    await more.click()
    await expect(page.locator('[data-past-phase] [data-row-list]')).not.toHaveAttribute('data-row-list', before!)
  }
  await expect(page.locator('[data-past-phase] [data-row-list]')).toHaveAttribute('data-row-list', /^14[23]$/)
  const began = Date.now()
  await takeOver(page).click()
  await expect(page.locator('[data-past-taken-over="1000"]')).toBeVisible({ timeout: 60_000 })
  console.log(`[pas-2] 1,000 items taken over: ${Date.now() - began} ms`)
  await page.locator('[data-past-undo]').click()
  await expect(takeOver(page)).toHaveAttribute('data-past-take-over', '1000', { timeout: 60_000 })
})

test('with the keyboard alone on a narrow page, 320 pixels, light and dark, and by ear', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [EDITOR])
  const long = `${'Ein sehr langer Name mit Umlauten: Größenänderung und Überfälligkeit '.repeat(3)}`.slice(0, 199)
  const past = await projectWithPast(team, fakeGithub, { members: [[EDDIE, 'editor']], items: [...A_SHOP, { title: long, phase: 'Search', feature: { name: long }, sources: [{ request: 403, title: long, day: '2025-03-11' }] }] })
  const page = team.people[EDDIE]!.page
  await page.setViewportSize({ width: 390, height: 844 })
  await openPast(page, team, past)
  expect(await sideways(page)).toEqual([])

  // Tab to a phase, Enter unfolds it; the arrows go through its rows, Space chooses
  const focused = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-row]')?.innerText ?? (document.activeElement as HTMLElement | null)?.innerText ?? '')
  await phaseOf(page, 'Checkout').locator('[data-past-fold]').focus()
  await page.keyboard.press('Enter')
  await expect(rowOf(page, 'Place an order in one step')).toBeVisible()
  await rowOf(page, 'Place an order in one step').locator('[data-row-stop="name"]').focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Space')
  await expect(page.locator('[data-past-chosen]')).toHaveAttribute('data-past-chosen', '2')
  // what can be done with them is behind one button here
  await page.locator('[data-bulk-open]').focus()
  await page.keyboard.press('Enter')
  await page.locator('[data-past-bulk="join"]').focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  expect(await sideways(page)).toEqual([])
  await dialog(page).locator('[data-past-name]').focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('[data-past-heading]')).toHaveText('3 phases, 6 items')
  expect(await focused(), 'the focus is not lost').not.toBe('')

  // moving one: its menu opens with the keyboard too
  const name = rowOf(page, 'Refuse to cancel').locator('[data-row-stop="name"]')
  await name.focus()
  // A browser tells the page of the keys for a menu with this event. The keys that are pressed for a test reach the page without it in Firefox
  const engine = browser.browserType().name()
  if (engine === 'firefox') await name.dispatchEvent('contextmenu')
  else if (engine === 'webkit') {
    // Safari has no key for a menu: the arrow goes on to its button
    await page.keyboard.press('ArrowRight')
    await expect(rowOf(page, 'Refuse to cancel').locator('[data-row-stop="menu"]')).toBeFocused()
    await page.keyboard.press('Enter')
  } else await page.keyboard.press('Shift+F10')
  await expect(page.locator('[data-row-action="move"]')).toBeVisible()
  await page.locator('[data-row-action="move"]').focus()
  await page.keyboard.press('Enter')
  await dialog(page).locator('[data-past-phase-select]').selectOption({ label: 'Foundation' })
  await save(page).focus()
  await page.keyboard.press('Enter')
  await expect(phaseOf(page, 'Foundation').locator('[data-past-phase-items]')).toHaveAttribute('data-past-phase-items', '3')

  // Escape closes the last one that was opened, and the focus is where it was
  await fromMenu(page, 'Refuse to cancel', 'rename').catch(async () => {
    await unfold(page, 'Foundation')
    await fromMenu(page, 'Refuse to cancel', 'rename')
  })
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  expect(await focused(), 'the focus is not lost').toContain('Refuse to cancel')

  for (const width of [320, 390, 720, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(() => sideways(page), { message: `${width} px` }).toEqual([])
  }
  // two times the size of the letters and the page: half as many pixels
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expectNoSeriousViolations(page)
    await page.locator('[data-past-show="commits"]').click()
    await expectNoSeriousViolations(page)
    await page.locator('[data-past-show-all]').click()
    await rowOf(page, 'Find products by meaning').locator('[data-row-stop="name"]').click()
    await expect(page.locator('[data-past-item-sheet]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await fromMenu(page, 'Find products by meaning', 'move')
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
  }
})

test('nothing there yet, exactly one, a second reading; and with the switch off nothing of it is seen', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [EDITOR, { email: VICTOR, orgRole: 'viewer' }])
  const past = await projectWithPast(team, fakeGithub, { members: [[EDDIE, 'editor'], [VICTOR, 'viewer']], isRead: false })
  const [page, victor] = [team.people[EDDIE]!.page, team.people[VICTOR]!.page]
  // the empty list of items offers it, and the project's page of work leads to it
  await openShown(page, team, past.items, page.locator('[data-past-work-offer]'))
  await openShown(victor, team, past.items, victor.locator('main'))
  await expect(victor.locator('[data-past-work-offer]')).toHaveCount(0)

  // the code is connected and nobody read its history yet: whoever may starts it here, and a viewer learns who can
  await page.locator('[data-past-work-offer]').click()
  await expect(dialog(page)).toContainText(en('specs.pastWork.start.text'))
  await page.keyboard.press('Escape')
  await expect(page.locator('main')).toContainText(en('specs.pastWork.never.text'))
  await page.locator('[data-past-start]').click()
  await expect(dialog(page).locator('input').first()).toHaveValue('3')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-past-start]')).toBeFocused()
  await expectNoSeriousViolations(page)
  await openShown(victor, team, past.page, victor.getByRole('heading', { name: en('specs.pastWork.never.title') }))
  await expect(victor.locator('main')).toContainText(en('specs.pastWork.never.who'))
  await expect(victor.locator('[data-past-start], [data-past-connect]')).toHaveCount(0)
  await seedPast(team, 'SHOP', { items: [A_SHOP[0]!] })

  // a project without a repository: the page says what is missing, and no request of it fails (the guard of the console would tell)
  const none = await createProject(team, { name: 'Nothing yet', key: 'NONE', visibility: 'private' })
  await addProjectMember(team, none.id, EDDIE, 'editor')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, none.key)}/items/past?start=1`, page.getByRole('heading', { name: en('specs.pastWork.never.title') }))
  await expect(page.locator('main')).toContainText(en('specs.pastWork.never.noCode'))
  await expect(page.locator('[data-past-connect]')).toBeVisible()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('[data-past-heading]')).toHaveCount(0)

  await openPast(page, team, past)
  await expect(page.locator('[data-past-heading]')).toHaveText('1 phase, 1 item')
  await expect(takeOver(page)).toHaveText('Take over 1 item')
  await takeOver(page).click()
  await expect(page.locator('[data-past-taken-over="1"]')).toBeVisible()

  // a second reading adds what is new, and only that is taken over
  await seedPast(team, 'SHOP', { items: [A_SHOP[5]!] })
  await page.reload()
  await expect(takeOver(page)).toHaveText('Take over 1 item')
  await takeOver(page).click()
  await expect(page.locator('[data-past-taken-over="2"]')).toBeVisible()

  // the switch goes off: no way to it, no offer; what was taken over keeps its mark and its fold
  await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
  await openShown(page, team, `${past.items}?look=table`, fold(page))
  await expect(fold(page)).toHaveAttribute('data-past-count', '2')
  await page.goto(past.page)
  await expect(page.locator('[data-past-off]')).toBeVisible()
  await expect(takeOver(page)).toHaveCount(0)
})
