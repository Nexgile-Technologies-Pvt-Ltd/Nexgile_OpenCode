/**
 * ONE-4 (#2444): "Look at these" on the local stack (docs/agents/matching.md). Somebody looks at the doubtful pairs of a match with the keyboard, says what they are, takes an answer back, and
 * the program learns. Two people at once, a source that is away, a service that fails. Who is right is looked up in the truth of the made-up lists.
 */
import type { Browser, Page } from '@playwright/test'
import type { MatchRow } from '../../../packages/data-across/bench/match/lists.ts'
import { setCompanyMap } from './support/company-map-ask.ts'
import { connectLists, keptMatch, type Lists, MATCH } from './support/company-map-match.ts'
import { checked, closeShop, inShop, setDatabases } from './support/databases.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { steady } from './support/waits.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const pathOf = (org: TestOrg, query = '') => `/o/${org.slug}/map/entries?entry=match/${MATCH.id}${query}`
const words = (key: string): string => en(`companyMap.match.${key}`)
const card = (page: Page) => page.locator('[data-match-look]')
const beside = (page: Page) => page.locator('[data-match-beside]')
/** The two keys of the pair on the page. */
const keysOn = async (page: Page): Promise<[string, string]> => (await beside(page).getAttribute('data-match-beside', { timeout: 30_000 }))!.split(' ') as [string, string]
const numberOf = async (page: Page, name: string): Promise<number> => Number((await page.locator(`[data-match-number="${name}"] dd`).textContent())!.replace(/\D/g, ''))
const matchOf = (page: Page, org: TestOrg) => platformClient(page.request).call('companyMap.match.get', { params: { orgId: org.id, entryId: MATCH.id } })
const answersOf = (page: Page, org: TestOrg) => platformClient(page.request).call('companyMap.match.answers', { params: { orgId: org.id, entryId: MATCH.id }, query: {} })

let lists: Lists | undefined
test.beforeEach(() => test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not'))
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (lists) await closeShop(lists.shop)
  lists = undefined
})

const LONG = `Norddeutsche ${'Werkzeugmaschinenhandelsgesellschaft '.repeat(4)}Hafen`
/** Two that are written from the right, and two with a name as long as a field takes. Nothing but the name agrees, so a person has to look at both pairs. */
const MORE: { left: MatchRow[]; right: MatchRow[] } = {
  left: [['rtl-1', 'شركة الميناء للتجارة', '12 شارع الميناء', '21500', 'الإسكندرية', 'Egypt', '+20 3 555 0101', null], ['long-1', LONG, 'Hafenstr. 12', '20457', 'Hamburg', 'DE', '+49 40 555 0102', null]],
  right: [['C-RTL', 'شركة الميناء للتجارة', null, null, null, null, null, null], ['C-LONG', LONG, null, null, null, null, null, null]],
}
async function open(page: Page, org: TestOrg): Promise<void> {
  await page.goto(pathOf(org))
  await page.locator('[data-match-look-at]').click()
  await expect(beside(page)).toBeVisible({ timeout: 30_000 })
}
/** A pair that has just come is not decided by the second press of a double one. */
const isReadable = (page: Page) => steady(() => keysOn(page), 260, { what: 'the pair' })
async function say(page: Page, key: string): Promise<void> {
  const before = await isReadable(page)
  await page.keyboard.press(key)
  await expect(page.locator(`[data-match-beside="${before.join(' ')}"]`)).toHaveCount(0)
}
const truthOf = async (page: Page): Promise<'y' | 'n'> => { const [left, right] = await keysOn(page); return lists!.lists.truth.get(left) === right || left.startsWith('long') ? 'y' : 'n' }
const isStored = (page: Page, org: TestOrg, count: number) => expect.poll(async () => (await matchOf(page, org)).answers?.said ?? 0, { timeout: 20_000 }).toBe(count)

test('somebody looks at the pairs: the same, two things, later, taken back, what people said, in both themes, with other letters and on a phone', async ({ page, org, addMember }) => {
  test.setTimeout(300_000)
  await addMember(org, 'editor@acme.test', 'editor')
  lists = await connectLists(page, org, {}, MORE)
  await keptMatch(page, org, 'editor@acme.test')
  await page.setViewportSize(WIDE)
  await page.goto(pathOf(org))
  await expect(card(page)).toHaveAttribute('data-match-look', 'closed')
  const look = await numberOf(page, 'look')
  const same = await numberOf(page, 'same')
  await shot(page, 'look-closed')

  await page.locator('[data-match-look-at]').click()
  await expect(beside(page)).toBeVisible({ timeout: 30_000 })
  await expect(card(page)).toBeFocused()
  await expect(page.locator('[data-match-count]')).toHaveText(`1 of ${look}`)
  await expect(page).toHaveURL(/look=1/)
  await shot(page, 'look-open')
  await inBothThemes(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'look-open-dark')
  await page.emulateMedia({ colorScheme: 'light' })

  // the two that somebody has to read from the right, and the very long ones, wherever they stand in the queue
  const seen = new Set<string>()
  let [yes, no, later] = [0, 0, 0]
  while (!(seen.has('rtl-1') && seen.has('long-1')) && await beside(page).isVisible()) {
    const [left] = await keysOn(page)
    seen.add(left)
    if (left === 'rtl-1' || left === 'long-1') {
      await expectNoSidewaysScroll(page, `the pair ${left}`)
      await shot(page, `look-${left}`)
      await page.setViewportSize({ width: 360, height: 740 })
      await expectNoSidewaysScroll(page, `the pair ${left} on a phone`)
      await beside(page).evaluate((node) => node.scrollIntoView())
      await shot(page, `look-${left}-phone`)
      await page.setViewportSize(WIDE)
    }
    if (left === 'rtl-1') { await say(page, 's'); later++ } else if (await truthOf(page) === 'y') { await say(page, 'y'); yes++ } else { await say(page, 'n'); no++ }
  }
  expect([...seen]).toEqual(expect.arrayContaining(['rtl-1', 'long-1']))
  await isStored(page, org, yes + no)
  await expect(page.locator('[data-match-later]')).toHaveAttribute('data-match-later', String(later))

  // the numbers go with the answers, and the last answer is taken back
  const now = await matchOf(page, org)
  await expect.poll(() => numberOf(page, 'same')).toBe(now.kept!.numbers!.same)
  expect(now.kept!.numbers!.same).toBeGreaterThanOrEqual(same)
  await shot(page, 'look-all')
  await page.locator('[data-match-take-back]').click()
  await expect(page.locator('[data-match-beside="long-1 C-LONG"]')).toBeVisible()
  await isStored(page, org, yes + no - 1)
  // those that were put off come when somebody wants them
  await say(page, 'y')
  await isStored(page, org, yes + no)
  await page.locator('[data-match-later-now]').click()
  await expect(page.locator('[data-match-beside="rtl-1 C-RTL"]')).toBeVisible()
  await isReadable(page)
  await page.locator('[data-match-say="same"]').click()
  await isStored(page, org, yes + no + 1)
  await expect(page.locator('[data-match-later]')).toHaveCount(0)

  // what people said, and one of them is taken back there
  await page.locator('[data-match-close]').click()
  await expect(card(page)).toHaveAttribute('data-match-look', 'closed')
  // every pair is decided, so there is no button to go back to, and the focus stays at the card
  await expect(card(page)).toBeFocused()
  await page.locator('[data-match-said] summary').click()
  const rows = page.locator('[data-match-said] tbody tr')
  await expect(rows.first()).toBeVisible()
  await shot(page, 'look-said')
  await inBothThemes(page)
  const count = (await matchOf(page, org)).answers!.said
  await rows.first().getByRole('button').click()
  await isStored(page, org, count - 1)

  // the same on a phone: the buttons are there, and nothing runs out of the page
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(pathOf(org, '&look=1'))
  await expect(beside(page)).toBeVisible({ timeout: 30_000 })
  await expectNoSidewaysScroll(page, 'the pairs on a phone')
  await card(page).evaluate((node) => node.scrollIntoView())
  await shot(page, 'look-phone')
  await inBothThemes(page)
})

test('with the keyboard alone: 60 pairs, each one there at the press, and the program learns from the answers', async ({ page, org, addMember }) => {
  test.setTimeout(300_000)
  await addMember(org, 'editor@acme.test', 'editor')
  lists = await connectLists(page, org, { left: 1_500, right: 1_400, both: 1_100, people: 0.35 })
  await keptMatch(page, org, 'editor@acme.test')
  await open(page, org)
  // from the press to the next pair in the page, as the browser measures it
  await page.evaluate(() => {
    const marks = (window as unknown as { marks: number[] }).marks = []
    let pressed = 0
    addEventListener('keydown', (event) => { if (/^[yns]$/.test(event.key)) pressed = performance.now() }, { capture: true })
    new MutationObserver(() => {
      if (pressed > 0 && document.querySelector('[data-match-beside]')?.getAttribute('data-match-beside') !== (window as unknown as { was: string }).was) { (marks as number[]).push(performance.now() - pressed); pressed = 0 }
      ;(window as unknown as { was?: string | null }).was = document.querySelector('[data-match-beside]')?.getAttribute('data-match-beside')
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-match-beside'] })
  })
  const began = Date.now()
  let [said, hasLearned] = [0, 0]
  const twice = new Set<string>()
  for (let at = 0; at < 60; at++) {
    const pair = (await keysOn(page)).join(' ')
    expect(twice.has(pair), `${pair} came twice`).toBe(false)
    twice.add(pair)
    await say(page, await truthOf(page))
    said++
    hasLearned += await page.locator('[data-match-learned]').count()
  }
  const took = (Date.now() - began) / 1000
  await isStored(page, org, said)
  const marks = (await page.evaluate(() => (window as unknown as { marks: number[] }).marks)).sort((a, b) => a - b)
  const p95 = marks[Math.floor(marks.length * 0.95)]!
  test.info().annotations.push({ type: 'measured', description: `${said} pairs in ${took.toFixed(0)} s, press to next pair p50 ${marks[Math.floor(marks.length / 2)]!.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms, the longest ${marks.at(-1)!.toFixed(0)} ms` })
  console.log(test.info().annotations.at(-1)!.description)
  expect(marks.length).toBeGreaterThanOrEqual(59)
  expect(p95).toBeLessThan(150)
  expect(hasLearned).toBeGreaterThan(0)
  const { answers } = await matchOf(page, org)
  expect(answers!.taughtAt).not.toBeNull()
  await expect(page.locator('[data-match-about]')).toContainText(`${said} pairs that people looked at`)
  // Escape ends it, and the focus goes to the button that opened it
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-match-look-at]')).toBeFocused()
  await page.keyboard.press('y')
  expect((await matchOf(page, org)).answers!.said).toBe(said)
})

async function asSomebodyElse(browser: Browser, email: string, path: string, what: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ viewport: WIDE })
  try {
    const own = await context.newPage()
    await signInAs(own, email, path)
    await what(own)
  } finally {
    await context.close()
  }
}

test('two people at once: the first answer holds, the second person is told and can say otherwise; whoever may not decide has no buttons', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.setTimeout(300_000)
  consoleGuard.allow(/status of 409/)
  for (const [email, role] of [['editor@acme.test', 'editor'], ['admin@acme.test', 'admin'], ['viewer@acme.test', 'viewer']] as const) await addMember(org, email, role)
  lists = await connectLists(page, org)
  await keptMatch(page, org, 'editor@acme.test')
  await page.setViewportSize(WIDE)
  await open(page, org)
  await asSomebodyElse(browser, 'admin@acme.test', '/account', async (other) => {
    await open(other, org)
    const pair = await keysOn(page)
    expect(await keysOn(other)).toEqual(pair)
    await say(other, 'y')
    await isStored(page, org, 1)
    await say(page, 'n')
    const first = page.locator('[data-match-first]')
    await expect(first).toBeVisible()
    await expect(first).toContainText('Adam Admin was faster')
    expect((await answersOf(page, org)).answers.map(({ said, person }) => [said, person?.name])).toEqual([['same', 'Adam Admin']])
    await shot(page, 'look-faster')
    await inBothThemes(page)
    await first.locator('[data-match-instead]').click()
    await expect(first).toHaveCount(0)
    await expect.poll(async () => (await answersOf(page, org)).answers.map(({ said, person }) => [said, person?.name])).toEqual([['other', 'Olivia Owner']])
    // both go on, each pair is decided once
    await Promise.all([page, other].map(async (own) => { for (let at = 0; at < 4; at++) await say(own, await truthOf(own)) }))
    await expect.poll(async () => { const { answers } = await answersOf(page, org); return answers.length - new Set(answers.map(({ from, to }) => JSON.stringify([from, to]))).size }).toBe(0)
  })
  for (const email of ['editor@acme.test', 'viewer@acme.test']) await asSomebodyElse(browser, email, pathOf(org, '&look=1'), async (other) => {
    await expect(other.locator('main')).not.toBeEmpty()
    await other.waitForLoadState('load')
    await expect(other.locator('[data-match-say], [data-match-look-at], [data-match-beside]')).toHaveCount(0)
  })
})

test('a source that is away, a service that fails and one that is slow: no answer is lost, and the page says what happened', async ({ page, org, addMember, consoleGuard }) => {
  test.setTimeout(300_000)
  consoleGuard.allow(/status of (409|500|502|503)|Failed to load resource|net::ERR_FAILED/)
  await addMember(org, 'editor@acme.test', 'editor')
  lists = await connectLists(page, org)
  await keptMatch(page, org, 'editor@acme.test')
  await page.setViewportSize(WIDE)

  const { shop } = lists
  const away = (isAway: boolean) => inShop(shop, `alter database ${shop.database} connection limit ${isAway ? 0 : -1}; ${isAway ? 'select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid();' : ''}`)
  await away(true)
  await page.goto(pathOf(org))
  await page.locator('[data-match-look-at]').click()
  await expect(page.locator('[data-match-look-why]')).toBeVisible({ timeout: 60_000 })
  await shot(page, 'look-away')
  await inBothThemes(page)
  await away(false)
  // it was looked after in the meantime, and it could not be reached then: whoever looks after it lets it be checked again
  for (const connectionId of Object.values(lists.sources)) {
    await platformClient(page.request).call('data.check', { params: { orgId: org.id, connectionId } })
    await checked(page.request, org, connectionId)
  }
  await page.locator('[data-match-look-again]').click()
  await expect(beside(page)).toBeVisible({ timeout: 30_000 })

  // the service does not take the answers: they wait, and none is lost
  const answers = /\/matches\/[\w-]+\/answers$/
  let sent = 0
  await page.route(answers, async (route) => { if (route.request().method() !== 'POST') return route.fallback(); sent++; await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"no"}}' }) })
  await card(page).focus()
  for (let at = 0; at < 3; at++) await say(page, await truthOf(page))
  await expect(page.locator('[data-match-unsent]')).toHaveAttribute('data-match-unsent', '3')
  expect(sent).toBeGreaterThan(0)
  await shot(page, 'look-unsent')
  await inBothThemes(page)
  expect((await matchOf(page, org)).answers?.said ?? 0).toBe(0)
  // closing the pairs loses none of them, and whoever wants to go to another page is asked first
  await page.keyboard.press('Escape')
  await expect(card(page)).toHaveAttribute('data-match-look', 'closed')
  await expect(page.locator('[data-match-unsent]')).toHaveAttribute('data-match-unsent', '3')
  await page.getByRole('link', { name: 'Versions', exact: true }).click()
  const question = page.getByRole('dialog').or(page.getByRole('alertdialog'))
  await expect(question).toContainText(words('beside.leaving'))
  await shot(page, 'look-leaving')
  await page.keyboard.press('Escape')
  await expect(question).toHaveCount(0)
  await expect(page.locator('[data-match-unsent]')).toBeVisible()

  // and now it takes five seconds for each
  await page.unroute(answers)
  await page.route(answers, async (route) => { await new Promise((resolve) => setTimeout(resolve, 5_000)); await route.continue() })
  await page.locator('[data-match-unsent]').getByRole('button').first().click()
  await page.locator('[data-match-look-at]').click()
  await say(page, await truthOf(page))
  await isStored(page, org, 4)
  await expect(page.locator('[data-match-unsent]')).toHaveCount(0)
})
