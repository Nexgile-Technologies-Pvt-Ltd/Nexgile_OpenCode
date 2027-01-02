/**
 * SOU-5 (#2255): why the rules are as they are, in the browser on the local stack, with the switch `specs.full_depth` on for the test's
 * organisation. What a comparison found is made up (`support/rule-reasons.ts`): how it finds it is tested in platform-api.
 *
 * - The whole way: the four numbers and what each of them lists, a rule beside the table with why its ticket fits, one kept there, five kept
 *   and two refused at once, taken back, another ticket than the best one kept, the tickets that fit no rule, and the Excel file.
 * - Who may only read sees it all and is offered nothing.
 * - Two people decide the same: the second one is told, and nothing is overwritten.
 * - Answers that are slow, that fail or that never come; a press twice; Back and Forward; a reload.
 * - A thousand rules: how long the page needs, and that the list is read to its end.
 * - The keyboard alone at 390 pixels; 320 to 1440 pixels; light and dark; names of 200 characters.
 * - Nothing there yet, exactly one, and nothing to compare with; with the switch off nothing of it is offered.
 */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { setFlag } from '../support/admin.ts'
import { budgetCounts } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { card, counts, found, numberOf, openReasons, reasonsPage, REQUESTS_FILE, ruleRow, RULES, said, seedReasons, shopWithTickets } from './support/rule-reasons.ts'
import { expectNoProjectTab, goToProjectTab } from './support/project-tabs.ts'
import { clientOf, createProject, expect, openShown, reloadShown, specsPaths, test } from './support/specs-fixtures.ts'

test.use({ actionTimeout: 20_000 })

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VICTOR = 'viewer@acme.test'
const EDITOR = { email: EDDIE, orgRole: 'editor' as const }
const rows = (page: Page) => page.locator('[data-reason-row]')
const why = (page: Page, which: 'words' | 'lines' | 'time') => page.locator(`[data-reason-why="${which}"] dd`)
const open = (page: Page, rule: string) => ruleRow(page, rule).locator('[data-reason-open]').click()
const tick = (page: Page, rule: string) => ruleRow(page, rule).locator('[data-reason-tick]')
const compare = (page: Page) => page.locator('[data-settings-dialog]').last()
const stateOf = (page: Page, rule: string) => ruleRow(page, rule).getAttribute('data-reason-state')

test('the whole way: five kept, two refused, one taken back, and the tickets that fit no rule', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [EDITOR])
  const shop = await shopWithTickets(team, { members: [[EDDIE, 'editor']] })
  await seedReasons(team, shop.key, found(shop))
  const page = team.people[EDDIE]!.page
  await page.setViewportSize({ width: 1440, height: 900 })

  // the menu leads to it
  await openShown(page, team, shop.features, page.locator('[data-feature-row]').first())
  await goToProjectTab(page, 'ruleReasons')
  await expect(reasonsPage(page)).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`${shop.page}$`))
  await expect(page.locator('[data-reasons-compared]')).toHaveText('4 tickets and 2 change requests were compared with 6 requirements. Nobody has to ask rule by rule.')
  expect(await counts(page)).toEqual([4, 1, 1, 1])
  await expect(rows(page)).toHaveCount(6)

  // the first with a reason stands beside the table; a press on another row shows that one
  await expect(card(page)).toContainText('Audit 2024, finding 3 and REQ-ACC-002')
  await open(page, 'REQ-ORD-014')
  await expect(card(page).getByRole('heading', { level: 2 })).toHaveText(`${shop.tickets.money} and REQ-ORD-014`)
  await expect(card(page).locator('[data-reason-number]')).toHaveText('94 of 100')
  await expect(why(page, 'words')).toHaveText('“cancel”, “paid”, “money back”')
  await expect(why(page, 'lines')).toContainText('cancel-order.ts')
  await expect(why(page, 'time')).toHaveText('done 2 days before the rule was there')
  await expect(card(page).locator('[data-reason-quote]')).toContainText('Two people in accounting give money back by hand.')
  await expect(ruleRow(page, 'REQ-ORD-014')).toContainText('June 2023')
  await expect(page).toHaveURL(/sheet=rule-reason/)
  await page.screenshot({ path: test.info().outputPath('reasons.png') })

  // kept there: the number of rules that have one stays, and the row says that a person kept it
  await card(page).locator('[data-reason-keep]').dblclick()
  await expect(said(page)).toContainText('The reason of 1 requirement is kept.')
  await expect(card(page).locator('[data-reason-decided="kept"]')).toContainText('Eddie Editor')
  await expect(ruleRow(page, 'REQ-ORD-014').locator('[data-reason-kept]')).toBeVisible()
  expect(await counts(page)).toEqual([4, 1, 1, 1])
  await reloadShown(page, team, card(page).locator('[data-reason-decided="kept"]'))
  await expect(card(page).locator('[data-reason-keep]')).toHaveCount(0)

  // a number lists what it counts; the address says so, a reload keeps it, and Back leads to all
  await numberOf(page, 'maybe').click()
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page)).toContainText('REQ-PAY-007')
  await expect(page).toHaveURL(/show=maybe/)
  await reloadShown(page, team, rows(page).first())
  await expect(rows(page)).toHaveCount(1)
  await page.locator('[data-reasons-all]').click()
  await expect(rows(page)).toHaveCount(6)
  await numberOf(page, 'fits').click()
  await expect(rows(page)).toHaveCount(4)
  await numberOf(page, 'fits').click()
  await expect(rows(page)).toHaveCount(6)

  // two are refused at once: one of them has nothing left, and its ticket fits no rule any more
  await tick(page, 'REQ-BSK-004').check()
  await tick(page, 'REQ-PAY-007').check()
  await expect(page.locator('[data-reasons-chosen]')).toHaveAttribute('data-reasons-chosen', '2')
  await page.locator('[data-reasons-bulk="refuse"]').click()
  await expect(ruleRow(page, 'REQ-BSK-004')).toContainText(en('specs.ruleReasons.nothing'))
  await expect.poll(() => counts(page)).toEqual([3, 0, 3, 3])
  await expect(page.locator('[data-reasons-chosen]')).toHaveCount(0)
  // it was one press too many: back with one press
  await page.locator('[data-reasons-undo]').click()
  await expect.poll(() => counts(page)).toEqual([4, 1, 1, 1])
  await expect(page.locator('[data-reasons-undo]')).toHaveCount(0)

  // all that have a reason are ticked with one press, Shift takes those between; five are kept
  await page.locator('[data-reasons-tick-all]').check()
  await expect(page.locator('[data-reasons-chosen]')).toHaveAttribute('data-reasons-chosen', '5')
  await page.locator('[data-reasons-tick-all]').uncheck()
  await expect(page.locator('[data-reasons-chosen]')).toHaveCount(0)
  await tick(page, 'REQ-ACC-002').click()
  await tick(page, 'REQ-PAY-007').click({ modifiers: ['Shift'] })
  await expect(page.locator('[data-reasons-chosen]')).toHaveAttribute('data-reasons-chosen', '5')
  await page.locator('[data-reasons-bulk="keep"]').click()
  await expect(page.locator('[data-reason-row][data-reason-state="kept"]')).toHaveCount(5)
  await expect.poll(() => counts(page)).toEqual([5, 0, 1, 1])

  // another one than the best is kept as well: a rule may have two reasons
  await open(page, 'REQ-ORD-014')
  await card(page).locator('[data-reason-others="more"] [data-reason-other]').click()
  await expect(card(page).getByRole('heading', { level: 2 })).toHaveText(`${shop.tickets.minute} and REQ-ORD-014`)
  await card(page).locator('[data-reason-refuse]').click()
  await expect(card(page).locator('[data-reason-others="refused"], [data-reason-decided="refused"]').first()).toBeVisible()
  await expect(ruleRow(page, 'REQ-ORD-014')).toHaveAttribute('data-reason-state', 'kept')

  // the ticket that fits no rule, with the rule that comes nearest
  await numberOf(page, 'wishes').click()
  await expect(page.locator('[data-wish-row]')).toHaveCount(1)
  await expect(page.locator('[data-wish-row]')).toContainText('A gift card for schools')
  await expect(page.locator('[data-wish-nearest]')).toContainText('REQ-CAT-009')
  await page.screenshot({ path: test.info().outputPath('wishes.png') })
  await page.locator('[data-wish-nearest]').click()
  await expect(page).toHaveURL(/\/features\/[^/?]+\?place=REQ-CAT-009$/)
  await page.goBack()
  await expect(page.locator('[data-wish-row]')).toHaveCount(1)
  await page.locator('[data-reasons-search]').fill('gold')
  await expect(page.locator('[data-reasons-empty]')).toHaveText(en('specs.ruleReasons.noneFound'))
  await page.locator('[data-reasons-all]').click()
  await expect(rows(page)).toHaveCount(6)

  // words find a rule by its id, by its text and by its ticket
  for (const [words, rule] of [['bsk-004', 'REQ-BSK-004'], ['GRACE', 'REQ-ORD-016'], [shop.tickets.money, 'REQ-ORD-014']] as const) {
    await page.locator('[data-reasons-search]').fill(words)
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page)).toContainText(rule)
  }
  await page.locator('[data-reasons-search]').fill('')
  await expect(rows(page)).toHaveCount(6)

  // the report is an Excel file with the name of the project
  const file = page.waitForEvent('download')
  await page.locator('[data-reasons-report]').click()
  const download = await file
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/)
  expect(readFileSync(await savedAt(download)).subarray(0, 2).toString()).toBe('PK')
})

test('who may only read sees it all; two people at once; slow and failed answers', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [EDITOR, { email: MIA, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }])
  const shop = await shopWithTickets(team, { members: [[EDDIE, 'editor'], [MIA, 'editor'], [VICTOR, 'viewer']] })
  await seedReasons(team, shop.key, found(shop))
  const [eddie, mia, victor] = [EDDIE, MIA, VICTOR].map((who) => team.people[who]!.page) as [Page, Page, Page]
  for (const page of [eddie, mia, victor]) await page.setViewportSize({ width: 1440, height: 900 })

  await openReasons(victor, team, shop)
  await open(victor, 'REQ-ORD-014')
  await expect(why(victor, 'words')).toContainText('money back')
  await expect(victor.locator('[data-reason-keep], [data-reason-refuse], [data-reason-tick], [data-reasons-tick-all], [data-reasons-compare]')).toHaveCount(0)
  await expect(victor.locator('[data-reasons-report]')).toBeVisible()

  // both see the same reason, and Mia is faster
  await openReasons(eddie, team, shop)
  await openReasons(mia, team, shop)
  await open(eddie, 'REQ-ORD-016')
  await open(mia, 'REQ-ORD-016')
  let letGo = () => {}
  await eddie.route('**/rule-reasons/decisions', async (route) => {
    await new Promise<void>((resolve) => { letGo = resolve })
    await route.continue()
  }, { times: 1 })
  team.people[EDDIE]!.consoleGuard.allow(/rule-reasons\/decisions/)
  await card(eddie).locator('[data-reason-keep]').click()
  await expect(card(eddie).locator('[data-reason-keep]')).toBeDisabled()
  await card(mia).locator('[data-reason-refuse]').click()
  await expect(card(mia).locator('[data-reason-decided="refused"], [data-reason-none]').first()).toBeVisible()
  letGo()
  await expect(eddie.getByRole('alert')).toContainText('Mia Member')
  await expect(ruleRow(eddie, 'REQ-ORD-016')).toHaveAttribute('data-reason-state', 'none')
  expect(await stateOf(mia, 'REQ-ORD-016')).toBe('none')

  // what somebody else says is there without a reload
  await open(mia, 'REQ-ACC-002')
  await card(mia).locator('[data-reason-keep]').click()
  await expect(ruleRow(eddie, 'REQ-ACC-002')).toHaveAttribute('data-reason-state', 'kept')
  await expect(ruleRow(victor, 'REQ-ACC-002')).toHaveAttribute('data-reason-state', 'kept')

  // the line is gone: one sentence, what was ticked stays, and it goes the second time
  await tick(eddie, 'REQ-BSK-004').check()
  await eddie.route('**/rule-reasons/decisions', (route) => route.abort())
  team.people[EDDIE]!.consoleGuard.allow(/ERR_FAILED/)
  await eddie.locator('[data-reasons-bulk="keep"]').click()
  await expect(eddie.locator('.web-request-error')).toBeVisible()
  await expect(tick(eddie, 'REQ-BSK-004')).toBeChecked()
  await eddie.unroute('**/rule-reasons/decisions')
  await eddie.locator('[data-reasons-bulk="keep"]').click()
  await expect(ruleRow(eddie, 'REQ-BSK-004')).toHaveAttribute('data-reason-state', 'kept')
  await expect(eddie.locator('.web-request-error')).toHaveCount(0)

  // answers that need their time: something is shown meanwhile. One that fails: a way to ask again
  await eddie.route('**/rule-reasons', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    await route.continue()
  })
  await eddie.goto(shop.page)
  await expect(reasonsPage(eddie, 'loading')).toBeVisible()
  await expect(reasonsPage(eddie)).toBeVisible()
  await eddie.unroute('**/rule-reasons')
  await eddie.route('**/rule-reasons', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"no"}}' }))
  team.people[EDDIE]!.consoleGuard.allow(/rule-reasons/)
  await eddie.goto(shop.page)
  const again = reasonsPage(eddie, 'error').getByRole('button', { name: en('specs.project.retry') })
  await expect(again).toBeVisible()
  await eddie.unroute('**/rule-reasons')
  await again.click()
  await expect(reasonsPage(eddie)).toBeVisible()
  await expect(rows(eddie)).toHaveCount(6)

  // only the list fails: the numbers stay
  await eddie.route('**/rule-reasons/rules?*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"no"}}' }))
  await numberOf(eddie, 'fits').click()
  const list = eddie.locator('[data-reasons-list="error"]').getByRole('button', { name: en('specs.project.retry') })
  await expect(list).toBeVisible()
  await expect(numberOf(eddie, 'fits')).toBeVisible()
  await eddie.unroute('**/rule-reasons/rules?*')
  await list.click()
  await expect(rows(eddie).first()).toBeVisible()
})

test('@speed a thousand rules: the page is there at once, and the list is read to its end', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [EDITOR])
  const many = Object.fromEntries(Array.from({ length: 10 }, (_, f) => [`Part ${f + 1}`, Array.from({ length: 100 }, (_, n) => `REQ-P${f + 1}-${String(n + 1).padStart(3, '0')}: The part ${f + 1} takes ${n + 1} at most`)]))
  const shop = await shopWithTickets(team, { members: [[EDDIE, 'editor']], rules: many })
  const { wishes } = found(shop)
  // three of four have a reason, and one ticket is the reason of many
  const reasons = Object.values(many).flat().flatMap((rule, n) => (n % 4 === 3 ? [] : [{ rule: rule.split(':')[0]!, wish: n % 6, fit: 60 + (n % 40), words: ['at most'] }]))
  await seedReasons(team, shop.key, { wishes, reasons })
  const page = team.people[EDDIE]!.page
  await page.setViewportSize({ width: 1440, height: 900 })
  await openReasons(page, team, shop)
  await expect(page.locator('#reasons-heading')).toHaveText('1,000 requirements')
  expect(await counts(page)).toEqual([375, 375, 250, 0])
  const times: number[] = []
  for (let n = 0; n < 20; n++) {
    const entry = page.locator('[data-tool="ruleReasons"] a').first()
    await openShown(page, team, specsPaths.project(team.orgSlug, shop.key) + '/tools', entry)
    // from the press on the tool to the first rows
    times.push(await entry.evaluate(async (link: HTMLElement) => {
      const began = performance.now()
      link.click()
      while (!document.querySelector('[data-reason-row]')) await new Promise((next) => requestAnimationFrame(next))
      return performance.now() - began
    }))
  }
  const p95 = times.sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]!
  console.log(`[sou-5] the page with 1,000 rules: ${times.map((ms) => Math.round(ms)).join(', ')} ms; p95 ${Math.round(p95)} ms`)
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)

  const more = page.locator('[data-reasons-more]')
  await numberOf(page, 'none').click()
  await expect(rows(page).first()).toHaveAttribute('data-reason-state', 'none')
  while (await more.isVisible()) {
    const before = await rows(page).count()
    await more.click()
    await expect.poll(() => rows(page).count()).toBeGreaterThan(before)
  }
  await expect(rows(page)).toHaveCount(250)
  expect(new Set(await rows(page).evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.reasonRow))).size).toBe(250)
})

test('with the keyboard alone on a narrow page, 320 pixels, light and dark', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [EDITOR])
  const long = `${'<b>Größe</b> \u0627\u0644\u0628\u062d\u062b \u{1F50E} Überfälligkeit '.repeat(8)}`.slice(0, 199).trim()
  const shop = await shopWithTickets(team, { members: [[EDDIE, 'editor']], rules: { ...RULES, [long]: [`REQ-LNG-001: ${long}`] } })
  const { wishes, reasons } = found(shop)
  await seedReasons(team, shop.key, { wishes: [...wishes, { file: REQUESTS_FILE, name: 'CR-20', title: long, on: '2024-05-01' }], reasons: [...reasons, { rule: 'REQ-LNG-001', wish: 6, fit: 81, words: [long.slice(0, 60)], quote: long }] })
  const page = team.people[EDDIE]!.page
  await page.setViewportSize({ width: 390, height: 844 })
  await openReasons(page, team, shop)
  await expect(card(page), 'no room beside the list').toHaveCount(0)
  await expect(ruleRow(page, '<b>Größe</b>').first()).toBeVisible()
  expect(await sideways(page)).toEqual([])

  // Enter on a rule opens it over the list; the arrows of the sheet lead to the next; Escape goes back to where it was
  const row = ruleRow(page, 'REQ-ORD-014')
  const sheet = page.locator('[data-reason-sheet]')
  await row.locator('[data-reason-open]').focus()
  await page.keyboard.press('Enter')
  await expect(sheet).toContainText('Money back took nine days by hand')
  expect(await sideways(page)).toEqual([])
  await sheet.locator('[data-reason-keep]').focus()
  await page.keyboard.press('Enter')
  await expect(sheet.locator('[data-reason-decided="kept"]')).toBeVisible()
  expect(await page.evaluate(() => document.activeElement !== document.body), 'the focus is not lost').toBe(true)
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(row.locator('[data-reason-open]')).toBeFocused()
  await expect(row).toHaveAttribute('data-reason-state', 'kept')

  // the box that chooses all can be seen here too, with its words
  const all = page.locator('[data-reasons-tick-all]')
  await all.focus()
  await expect(all).toBeInViewport({ ratio: 1 })
  await expect(page.locator('.reasons-all')).toBeVisible()

  // Space ticks, and what can be done with the ticked ones is behind one button here
  await tick(page, 'REQ-ACC-002').focus()
  await page.keyboard.press('Space')
  await tick(page, 'REQ-BSK-004').focus()
  await page.keyboard.press('Space')
  await expect(page.locator('[data-reasons-chosen]')).toHaveAttribute('data-reasons-chosen', '2')
  await page.locator('[data-bulk-open]').focus()
  await page.keyboard.press('Enter')
  await page.locator('[data-reasons-bulk="keep"]').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-reason-row][data-reason-state="kept"]')).toHaveCount(3)

  // a press on a number with the keyboard
  await numberOf(page, 'wishes').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-wish-row]')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(rows(page)).toHaveCount(7)

  for (const width of [320, 390, 720, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(() => sideways(page), { message: `${width} px` }).toEqual([])
  }
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(card(page)).toBeVisible()
    await tick(page, 'REQ-ORD-016').check()
    await expectNoSeriousViolations(page)
    await tick(page, 'REQ-ORD-016').uncheck()
    await numberOf(page, 'wishes').click()
    await expect(page.locator('[data-wish-row]')).toHaveCount(1)
    await expectNoSeriousViolations(page)
    await numberOf(page, 'wishes').click()
    await page.locator('[data-reasons-compare]').click()
    await expect(compare(page)).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, 'REQ-LNG-001')
    await expect(sheet).toBeVisible()
    expect(await sideways(page)).toEqual([])
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
  }
})

test('nothing there yet, no ticket at all, exactly one; and with the switch off it is offered nowhere', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [EDITOR, { email: VICTOR, orgRole: 'viewer' }])
  const shop = await shopWithTickets(team, { members: [[EDDIE, 'editor'], [VICTOR, 'viewer']], rules: { Orders: [RULES.Orders![0]!] } })
  const [page, victor] = [team.people[EDDIE]!.page, team.people[VICTOR]!.page]

  // a project without any rule says what to do first
  await createProject(team, { name: 'Empty', key: 'NONE', visibility: 'organisation' })
  const empty = specsPaths.project(team.orgSlug, 'NONE')
  await openShown(page, team, `${empty}/requirements/reasons`, page.locator('[data-reasons-never]'))
  await expect(page.locator('[data-reasons-features]')).toBeVisible()
  await expect(page.locator('[data-reasons-start]')).toHaveCount(0)

  // never compared: what it is for, what it may cost, and what cannot be typed
  await openShown(victor, team, shop.page, victor.locator('[data-reasons-never]'))
  await expect(victor.locator('[data-reasons-start]')).toHaveCount(0)
  await expect(victor.locator('[data-reasons-never]')).toContainText(en('specs.ruleReasons.never.who'))
  await openShown(page, team, shop.page, page.locator('[data-reasons-never]'))
  await page.locator('[data-reasons-start]').click()
  await expect(compare(page)).toContainText(en('specs.ruleReasons.compare.title'))
  await page.locator('[data-reasons-budget]').fill('a lot')
  await page.locator('[data-reasons-begin]').click()
  await expect(page.locator('[data-reasons-budget]')).toBeFocused()
  await expect(page.locator('[data-reasons-budget]')).toHaveAttribute('aria-invalid', 'true')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-reasons-start]')).toBeFocused()

  // the report of a run leads here, and the page asks at once; a reload does not ask again, and a viewer is asked nothing
  await openShown(page, team, `${shop.page}?start=1`, compare(page))
  await expect(page).not.toHaveURL(/start=1/)
  await reloadShown(page, team, page.locator('[data-reasons-never]'))
  await expect(page.locator('[data-reasons-budget]')).toHaveCount(0)
  await openShown(victor, team, `${shop.page}?start=1`, victor.locator('[data-reasons-never]'))
  await expect(victor.locator('[data-reasons-budget]')).toHaveCount(0)

  // exactly one rule, with exactly one reason
  await seedReasons(team, shop.key, { wishes: [{ ticket: shop.tickets.money, done: '2023-06-14' }], reasons: [{ rule: 'REQ-ORD-014', wish: 0, fit: 94, words: ['paid'] }] })
  await reloadShown(page, team, rows(page).first())
  await expect(page.locator('#reasons-heading')).toHaveText('1 requirement')
  await expect(page.locator('[data-reasons-compared]')).toHaveText('1 ticket was compared with 1 requirement. Nobody has to ask rule by rule.')
  expect(await counts(page)).toEqual([1, 0, 0, 0])
  await page.locator('[data-reasons-number="wishes"]').click()
  await expect(page.locator('[data-reasons-empty]')).toHaveText(en('specs.ruleReasons.noWishes'))
  await clientOf(team).call('specs.ruleReasons.get', { params: shop.params })

  // the switch goes off: no way to it, and what is there can still be read
  await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
  await openShown(page, team, shop.features, page.locator('[data-feature-row]').first())
  await expectNoProjectTab(page, 'ruleReasons')
  await page.goto(shop.page)
  await expect(page.locator('[data-reasons-off]')).toBeVisible()
  await expect(rows(page)).toHaveCount(1)
  await expect(page.locator('[data-reasons-compare], [data-reason-keep], [data-reason-tick]')).toHaveCount(0)
})
