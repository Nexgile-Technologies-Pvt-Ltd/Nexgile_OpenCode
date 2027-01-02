/**
 * ONE-4 (#2444), the corners of "Look at these": a double press and a key that is held, Back and Forward, a reload in the middle, two tabs, 200 % and a small phone, a record that is gone, a
 * sign-in that ends, a name that looks like HTML, 5,000 pairs to look at, and a database of the platform that is away.
 */
import { setCompanyMap } from './support/company-map-ask.ts'
import { answersOf, beside, card, isReadable, isStored, keysOn, matchOf, numberOf, openLook, pathOf, say } from './support/company-map-look.ts'
import { connectLists, keptMatch, type Lists } from './support/company-map-match.ts'
import { closeShop, inShop, setDatabases } from './support/databases.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

let lists: Lists | undefined
test.beforeEach(() => test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not'))
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (lists) await closeShop(lists.shop)
  lists = undefined
})
const nameOnly = (key: string, name: string): [string, string, null, null, null, null, null, null] => [key, name, null, null, null, null, null, null]

test('a double press, a key that is held, Back and Forward, a reload, two tabs, 200 % and 360 pixels: each pair is decided once', async ({ page, org, addMember, context }) => {
  test.setTimeout(240_000)
  await addMember(org, 'editor@acme.test', 'editor')
  const HTML = '<b>Öl & Söhne</b> 🏭'
  lists = await connectLists(page, org, { left: 400, right: 380, both: 300 }, { left: [nameOnly('html-1', HTML)], right: [nameOnly('C-HTML', HTML)] })
  await keptMatch(page, org, 'editor@acme.test')
  await page.setViewportSize({ width: 1280, height: 800 })
  await openLook(page, org)

  // two presses at once are one answer, and so is a key that is held down; on a button too
  const first = await isReadable(page)
  await Promise.all([page.keyboard.press('n'), page.keyboard.press('n')])
  await isStored(page, org, 1)
  const second = await isReadable(page)
  await page.keyboard.down('n')
  for (let at = 0; at < 20; at++) await page.keyboard.down('n')
  await page.keyboard.up('n')
  await isStored(page, org, 2)
  const third = await isReadable(page)
  await page.locator('[data-match-say="other"]').dblclick()
  await isStored(page, org, 3)
  expect((await answersOf(page, org)).answers.map(({ from, to }) => [from[0], to[0]]).reverse()).toEqual([first, second, third])
  // keys of the browser and of the machine are no answers
  await isReadable(page)
  for (const keys of ['Control+Shift+Y', 'Alt+n', 'Meta+s']) await page.locator('[data-match-look]').dispatchEvent('keydown', { key: keys.at(-1)!.toLowerCase(), code: `Key${keys.at(-1)!.toUpperCase()}`, ctrlKey: keys.startsWith('Control'), altKey: keys.startsWith('Alt'), metaKey: keys.startsWith('Meta'), bubbles: true })
  await isStored(page, org, 3)

  // the address says that it is open: Back closes it, Forward and a reload open it, with the next pair
  const now = await keysOn(page)
  await page.goBack()
  await expect(card(page)).toHaveAttribute('data-match-look', 'closed')
  await page.goForward()
  await expect(page.locator(`[data-match-beside="${now.join(' ')}"]`)).toBeVisible({ timeout: 30_000 })
  await page.reload()
  await expect(page.locator(`[data-match-beside="${now.join(' ')}"]`)).toBeVisible({ timeout: 30_000 })

  // the same pair in two tabs: the answer of one of them holds, and the other one goes on with the next
  const tab = await context.newPage()
  await tab.goto(pathOf(org, '&look=1'))
  await expect(tab.locator(`[data-match-beside="${now.join(' ')}"]`)).toBeVisible({ timeout: 30_000 })
  await tab.locator('[data-match-look]').focus()
  await say(tab, 'y')
  await isStored(page, org, 4)
  await card(page).focus()
  await say(page, 'y')
  await expect.poll(async () => (await matchOf(page, org)).answers!.said).toBe(4)
  await expect(page.locator('[data-match-first]')).toHaveCount(0)
  await tab.close()

  // one that looks like HTML is shown as it was typed
  for (let at = 0; at < 40 && (await keysOn(page))[0] !== 'html-1'; at++) await say(page, 's')
  await expect(beside(page).locator('[data-match-field="name"] dd').first()).toHaveText(HTML)
  // 1440 pixels at 200 % are 720
  for (const [name, size] of [['200', { width: 720, height: 450 }], ['360', { width: 360, height: 740 }]] as const) {
    await page.setViewportSize(size)
    await expectNoSidewaysScroll(page, `the pairs at ${name}`)
    await card(page).evaluate((node) => node.scrollIntoView())
    await shot(page, `look-${name}`)
    await inBothThemes(page)
    const sizes = await card(page).locator('button').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().height))
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(24)
  }
})

test('a record that is gone, and a sign-in that ends in the middle: nothing is lost, and nothing is shown from memory', async ({ page, org, addMember, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of 401/)
  await addMember(org, 'editor@acme.test', 'editor')
  lists = await connectLists(page, org)
  await keptMatch(page, org, 'editor@acme.test')
  await page.setViewportSize(WIDE)
  await openLook(page, org)
  const [left, right] = await keysOn(page)
  await inShop(lists.shop, `delete from lists.clients where no = '${left}'`)
  await page.reload()
  await expect(page.locator(`[data-match-beside="${left} ${right}"]`)).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-match-why-pair]')).toContainText(`The record ${left} is not in`)
  await expect(page.locator('[data-match-say], [data-match-field]')).toHaveCount(0)
  await shot(page, 'look-gone')
  await inBothThemes(page)
  await isReadable(page)
  await page.locator('[data-match-pass]').click()
  await expect(page.locator(`[data-match-beside="${left} ${right}"]`)).toHaveCount(0)
  expect((await matchOf(page, org)).answers?.said ?? 0).toBe(0)

  // the sign-in ends: the press leads to the sign-in page, which says so, and nothing is decided. The address brings back to the same pair
  const pair = await keysOn(page)
  const address = new URL(page.url()).pathname + new URL(page.url()).search
  await page.context().clearCookies()
  await card(page).focus()
  await isReadable(page)
  await page.keyboard.press('y')
  await expect(page.locator('input[type="email"]')).toBeVisible({ timeout: 20_000 })
  await expect(beside(page)).toHaveCount(0)
  await signInAs(page, org.owner.email, address)
  // the record that is gone comes first again, until the next match has looked for it
  await expect(page.locator('[data-match-pass]')).toBeVisible({ timeout: 30_000 })
  await isReadable(page)
  await page.locator('[data-match-pass]').click()
  await expect(page.locator(`[data-match-beside="${pair.join(' ')}"]`)).toBeVisible({ timeout: 30_000 })
  expect((await matchOf(page, org)).answers?.said ?? 0).toBe(0)
  // what was read from the sources is not kept in the browser, and its answer may not be kept on the way
  const kept = await page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, (await indexedDB.databases()).map(({ name }) => name), await caches.keys()]))
  const names = (await beside(page).locator('[data-match-field="name"] dd').allInnerTexts()).map((name) => name.trim())
  expect(names.length).toBe(2)
  for (const name of names) expect(kept).not.toContain(name)
  const answer = await Promise.all([page.waitForResponse((one) => one.url().endsWith('/look') && one.request().method() === 'POST'), page.reload()])
  expect(answer[0].headers()['cache-control']).toContain('no-store')
})

test('@speed 5,000 pairs to look at: the page stands within a second, and the next pair is there at the press', async ({ page, org, addMember }) => {
  test.setTimeout(300_000)
  await addMember(org, 'editor@acme.test', 'editor')
  const many = Array.from({ length: 5_000 }, (_, at) => `Werk${(at * 7_919 % 100_003).toString(36).replace(/\d/g, (digit) => 'qwertzuiop'[Number(digit)]!)}hof Nummer ${at}`)
  lists = await connectLists(page, org, { left: 2, right: 2, both: 1 }, { left: many.map((name, at) => nameOnly(`L-${at}`, name)), right: many.map((name, at) => nameOnly(`R-${at}`, name)) })
  await keptMatch(page, org, 'editor@acme.test')
  const firsts: number[] = []
  for (let at = 0; at < 10; at++) {
    await page.goto('about:blank')
    await page.goto(pathOf(org), { waitUntil: 'commit' })
    // by the clock of the page: how often Playwright looks is no part of it
    firsts.push(await page.evaluate(async () => {
      while (!document.querySelector('[data-match-look-at]')) await new Promise(requestAnimationFrame)
      return Math.round(performance.now())
    }))
  }
  expect(await numberOf(page, 'look')).toBeGreaterThan(4_900)
  const begun = performance.now()
  await page.locator('[data-match-look-at]').click()
  await expect(beside(page)).toBeVisible({ timeout: 30_000 })
  const opens = Math.round(performance.now() - begun)
  await page.evaluate(() => {
    const marks = (window as unknown as { marks: number[] }).marks = []
    let pressed = 0
    addEventListener('keydown', () => { pressed = performance.now() }, { capture: true })
    new MutationObserver(() => { if (pressed > 0) { (marks as number[]).push(Math.round(performance.now() - pressed)); pressed = 0 } }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-match-beside'] })
  })
  for (let at = 0; at < 50; at++) await say(page, 'y')
  await isStored(page, org, 50)
  const presses = await page.evaluate(() => (window as unknown as { marks: number[] }).marks)
  const p95 = { page: percentile(firsts, 0.95), press: percentile(presses, 0.95), longest: Math.max(...presses), opens }
  test.info().annotations.push({ type: 'p95 in ms', description: JSON.stringify(p95) })
  console.log('p95 in ms', JSON.stringify(p95))
  if (!await budgetCounts(page)) return
  expect(p95.page).toBeLessThan(1_000)
  expect(p95.press).toBeLessThan(150)
})
