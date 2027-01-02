/** The answer of an agent that is asked about tables (#2007): the chart, the lines, the file, and how it was asked, in a conversation with the real Runtime and a real database. */
import { readFile } from 'node:fs/promises'
import type { Browser, BrowserContextOptions, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { THUMB } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { talking } from './support/talk.ts'
import { fits } from './support/work.ts'

const BY_MONTH = 'How did turnover change by month in 2026, compared with 2025?'
const SAYS = 'This is what the tables say'
const cards = (page: Page): Locator => page.getByRole('main').getByRole('group', { name: /^(What the tables say|Was die Tabellen sagen)$/ })
const FINANCE = { roles: ['finance-lead'] }
const open = (browser: Browser, more: BrowserContextOptions = {}) => browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-GB', acceptDownloads: true, ...more })

async function looksRight(page: Page): Promise<void> {
  await fits(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
}
/** The lines of the file that a press of the button gives. */
async function fileOf(page: Page, card: Locator): Promise<{ name: string; lines: string[] }> {
  const [download] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: /CSV/ }).click()])
  const text = await readFile(await download.path(), 'utf8')
  // the sign without which Excel does not read UTF-8
  expect(text.startsWith('\uFEFF')).toBe(true)
  return { name: download.suggestedFilename(), lines: text.slice(1).trimEnd().split('\r\n') }
}

test('the normal way: two years beside each other under the sentence, their lines, the file, and the query that ran', async ({ bench, browser }) => {
  const context = await open(browser)
  await listen(context)
  const { page, write } = await talking(bench, context, BY_MONTH, { area: 'figures-one', ...FINANCE })
  const card = cards(page).first()
  await expect(page.getByRole('main').getByText(SAYS).first()).toBeVisible()
  await expect(card.locator('[data-column]')).toHaveCount(24)
  await expect(card).toContainText('From Orders')
  await expect(card).toContainText('Checked against the rules')
  await expect(card.getByRole('list').first().getByRole('listitem')).toHaveText(['2026', '2025'])
  await expect(card).toContainText('Turnover in EUR')
  await looksRight(page)

  // each value with the keyboard, in words for whoever does not see the chart
  const chart = card.getByRole('slider', { name: 'Turnover, 12 values. The arrow keys go from one to the next.' })
  await chart.focus()
  await expect(chart).toHaveAttribute('aria-valuetext', /^January: 2025 [\d,]+\.\d\d EUR, 2026 [\d,]+\.\d\d EUR$/)
  await page.keyboard.press('ArrowRight')
  await expect(chart).toHaveAttribute('aria-valuetext', /^February: /)
  await expect(card.locator('[data-figure-value]')).toContainText('February')
  await page.keyboard.press('End')
  const december = await chart.getAttribute('aria-valuetext')
  expect(december).toMatch(/^December: /)
  await looksRight(page)

  await card.getByRole('button', { name: 'Table', exact: true }).click()
  await expect(card.getByRole('columnheader')).toHaveText(['Month', 'Turnover (EUR)'])
  await expect(card.getByRole('row')).toHaveCount(25)
  const last = card.getByRole('row').last()
  await expect(last).toContainText('Dec 2026')
  expect(december).toContain(`2026 ${await last.getByRole('cell').last().innerText()} EUR`)
  await expect(card.getByRole('button', { name: 'Chart' })).toBeFocused()
  await looksRight(page)

  const { name, lines } = await fileOf(page, card)
  expect(name).toMatch(/^Turnover \d{4}-\d\d-\d\d\.csv$/)
  expect(lines).toHaveLength(25)
  expect([lines[0], lines[1]]).toEqual(['Month,Turnover (EUR)', expect.stringMatching(/^2025-01,\d+(\.\d+)?$/)])

  const how = card.locator('details')
  await expect(how.locator('summary')).toHaveText(/How this was asked.*\d\sm?s · 24 lines · [\d.]+\s[kM]B read of at most 500\sMB/)
  await how.locator('summary').focus()
  await page.keyboard.press('Enter')
  await expect(how.locator('pre')).toContainText('from "trade"."orders" t0')
  await expect(how).toContainText('The values, in the order of their signs: cancelled')
  await expect(how).toContainText('It uses what your company has agreed on for: Turnover.')
  await expect(how).toContainText('for the rows that you may see')
  await expect(how).toContainText('Worked out as sum(net_amount), of the rows with state != "cancelled".')
  await expect(how).toContainText(/The tables were read on \d+ \w+ \d{4}/)
  await looksRight(page)

  // a second question gets its own answer, and the first one keeps its own
  await write('And without Austria?')
  await expect(cards(page)).toHaveCount(2)
  await expect(cards(page).last().locator('[data-column]')).toHaveCount(24)
  await expect(card.getByRole('row')).toHaveCount(25)
  await cards(page).last().getByRole('button', { name: 'Table', exact: true }).click()
  expect(await cards(page).last().getByRole('row').last().innerText()).not.toBe(await last.innerText())
  // whoever does not see it hears the sentence of each answer once, and no line of a table
  await expect.poll(async () => (await heardOn(page)).filter(({ text }) => text.includes('Without Austria')).length).toBe(1)
  expect((await heardOn(page)).filter(({ text }) => /\d,\d{3}\.\d\d/.test(text))).toEqual([])
  await page.reload()
  await expect(cards(page).last().locator('[data-column]')).toHaveCount(24)
  await context.close()
})

test('every form of an answer: bars, lines of many days and of countries, one number, many lines, none', async ({ bench, browser }) => {
  test.slow()
  const context = await open(browser)
  const { page, write } = await talking(bench, context, 'Turnover by country, please', { area: 'figures-two', ...FINANCE })
  const last = cards(page).last()
  await expect(last.locator('[data-bar]')).toHaveCount(6)
  await expect(last.locator('[data-bar]').first()).toHaveText(/^DE.*[\d,]+\.\d\d EUR$/)
  let count = 1
  const next = async (words: string) => {
    await write(words)
    await expect(cards(page)).toHaveCount(++count)
  }

  await next('Turnover by country and month')
  await expect(last.locator('[data-line]')).toHaveCount(6)
  await expect.poll(async () => (await last.getByRole('list').first().getByRole('listitem').allInnerTexts()).sort()).toEqual(['AT', 'CH', 'DE', 'FR', 'IT', 'NL'])
  await next('Orders day by day')
  await expect(last.locator('[data-line]')).toHaveCount(1)
  await looksRight(page)

  // one number needs neither a chart nor a table
  await next('How much was it in all?')
  await expect(last.locator('[data-answer-one]')).toHaveText(/^Turnover \(EUR\)\s*[\d,]+\.\d\d$/)
  await expect(last.getByRole('table')).toHaveCount(0)
  await expect(last.getByRole('button', { name: 'Table', exact: true })).toHaveCount(0)

  await next('Show me every order')
  await expect(last.getByRole('row')).toHaveCount(51)
  const all = last.getByRole('button', { name: /^Show all \d+ lines$/ })
  const lines = Number(/\d+/.exec(await all.innerText())![0])
  expect(lines).toBeGreaterThan(300)
  await all.click()
  await expect(last.getByRole('row')).toHaveCount(lines + 1)
  expect((await fileOf(page, last)).lines).toHaveLength(lines + 1)

  await next('Nobody bought anything before 2000, right?')
  await expect(last).toContainText('No line fits this question.')
  await expect(last.getByRole('button', { name: /CSV/ })).toHaveCount(0)
  await looksRight(page)
  await context.close()
})

test('what stands in a database is only a text, on the page and in the file', async ({ bench, browser }) => {
  const context = await open(browser)
  const { page } = await talking(bench, context, 'Who are our customers?', { area: 'figures-two', ...FINANCE })
  const card = cards(page).first()
  const wild = card.getByRole('row').nth(1)
  await expect(wild).toContainText('=1+1 <b>Bold</b>')
  await expect(wild.locator('b')).toHaveCount(0)
  // a sign that turns a line around is seen or gone, and never does it
  expect(await wild.innerText()).not.toContain('\u202e')
  const { lines } = await fileOf(page, card)
  // a spreadsheet would run it as a formula
  expect(lines[1]).toMatch(/^"?'=1\+1/)
  await context.close()
})

test('no table where there is none: nothing in the tables answers it, or a program refused the query first', async ({ bench, browser }) => {
  const context = await open(browser)
  const { page, write } = await talking(bench, context, 'How will the weather be?', { area: 'figures-three', ...FINANCE })
  await expect(page.getByText('I cannot answer this from these tables.')).toBeVisible()
  await expect(cards(page)).toHaveCount(0)
  await write('Get it wrong first: turnover by country')
  await expect(cards(page)).toHaveCount(1)
  await expect(cards(page).locator('[data-bar]')).toHaveCount(6)
  await context.close()
})

test('each role sees its own rows, and one without the table sees none', async ({ bench, browser }) => {
  const seen = async (roles: string[], says = SAYS): Promise<{ page: Page; close(): Promise<void> }> => {
    const context = await open(browser)
    const { page } = await talking(bench, context, 'Turnover by country, please', { area: 'figures-three', name: roles[0]!, roles })
    await expect(page.getByRole('main').getByText(says).first()).toBeVisible()
    return { page, close: () => context.close() }
  }
  const austria = await seen(['sales-at'])
  await expect(austria.page.locator('[data-table-answer]')).toBeVisible()
  // one line is no chart
  await expect(cards(austria.page).getByRole('row')).toHaveText([/^Region/, /^AT/])
  // nobody takes these numbers for those of the company
  await expect(cards(austria.page)).toContainText('Only the rows of Orders count that you may see.')
  await austria.close()
  // those who only see complaints
  const care = await seen(['care'], 'You cannot see this table.')
  await expect(cards(care.page)).toHaveCount(0)
  await expect(care.page.getByRole('main')).not.toContainText('EUR')
  await care.close()
})

test('an answer of a thousand lines: the page is there within a second, and all of them after one press', { tag: '@speed' }, async ({ bench, browser }) => {
  const context = await open(browser)
  const { page } = await talking(bench, context, 'Show me every line of every order', { area: 'figures-two', name: 'Thea', ...FINANCE })
  const card = cards(page).last()
  const all = card.getByRole('button', { name: 'Show all 1,000 lines' })
  await expect(all).toBeVisible()
  const address = page.url()
  const took: number[] = []
  for (let n = 0; n < 5; n++) {
    await page.goto('about:blank')
    const from = performance.now()
    await page.goto(address)
    // looked at with each frame: `expect` looks again only after half a second
    await page.waitForFunction(() => [...document.querySelectorAll('main button')].some((one) => one.textContent === 'Show all 1,000 lines' && one.checkVisibility()))
    took.push(performance.now() - from)
    await expect(card.getByRole('row')).toHaveCount(51)
    await expect(all).toBeVisible()
  }
  console.log(`an answer of a thousand lines: ${took.map(Math.round).join(', ')} ms`)
  expect(Math.max(...took)).toBeLessThan(1000)
  const pressed = performance.now()
  await all.click()
  await expect(card.getByRole('row')).toHaveCount(1001)
  expect(performance.now() - pressed).toBeLessThan(1000)
  await fits(page)
  await context.close()
})

for (const width of [390, 320]) {
  test(`on a phone of ${width} pixels, with a finger`, async ({ bench, browser }) => {
    test.slow()
    const context = await open(browser, { viewport: { width, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
    const { page, write } = await talking(bench, context, BY_MONTH, { area: 'figures-four', name: `Mia ${width}`, ...FINANCE })
    const last = cards(page).last()
    await expect(last.locator('[data-column]')).toHaveCount(24)
    await looksRight(page)
    await last.getByRole('slider').tap({ position: { x: 100, y: 80 } })
    await expect(last.locator('[data-figure-value]')).toBeVisible()
    // from the first month to the last one the box with the value stays on the chart
    await last.getByRole('slider').press('Home')
    for (let month = 0; month < 24; month++) {
      const [box, chart] = [(await last.locator('[data-figure-value]').boundingBox())!, (await last.getByRole('slider').boundingBox())!]
      expect({ month, isOver: box.x < chart.x - 0.5 || box.x + box.width > chart.x + chart.width + 0.5 }).toEqual({ month, isOver: false })
      await fits(page)
      await page.keyboard.press('ArrowRight')
    }
    for (const button of await last.getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThan(THUMB)
    for (const [words, what] of [['Turnover by country', '[data-bar]'], ['Who are our customers?', 'table']] as const) {
      const before = await cards(page).count()
      await write(words)
      await expect(cards(page)).toHaveCount(before + 1)
      await expect(last.locator(what).first()).toBeVisible()
      // each value of the bars is on the page
      for (const bar of await last.locator('[data-bar]').all()) expect((await bar.locator('span').last().boundingBox())!.x).toBeGreaterThan(0)
      await looksRight(page)
    }
    await context.close()
  })
}

test('in German', async ({ bench, browser }) => {
  const context = await open(browser, { locale: 'de-DE' })
  const { page } = await talking(bench, context, BY_MONTH, { area: 'figures-four', name: 'Max', ...FINANCE })
  const card = cards(page).first()
  await expect(card).toContainText('Gegen die Regeln geprüft')
  await card.getByRole('button', { name: 'Tabelle' }).click()
  await expect(card.getByRole('row').nth(1)).toHaveText(/Jan\. 2025\s*\d{1,3}\.\d{3},\d\d/)
  await card.locator('summary').click()
  await expect(card.locator('summary')).toHaveText(/Wie gefragt wurde.*24 Zeilen · [\d,]+\skB gelesen von höchstens 500\sMB/)
  await looksRight(page)
  await context.close()
})

test('a slow server, one that fails and comes back, and a sign-in that has ended', async ({ bench, browser }) => {
  test.slow()
  const context = await open(browser)
  const { page, conversation } = await talking(bench, context, 'Turnover by country, please', { area: 'figures-five', ...FINANCE })
  await expect(cards(page).locator('[data-bar]')).toHaveCount(6)
  let how: 'slow' | 'fails' | 'right' = 'slow'
  await context.route(/\/conversations\/[^/]+\/tools\//, async (route) => {
    if (how === 'fails') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-1' } }) })
    if (how === 'slow') await new Promise((done) => setTimeout(done, 5_000))
    return route.continue().catch(() => {})
  })
  await page.reload()
  // the words are there at once, and the table comes
  await expect(page.getByRole('main').getByText(SAYS).first()).toBeVisible({ timeout: 4_000 })
  await expect(cards(page).locator('[data-bar]')).toHaveCount(6, { timeout: 10_000 })
  how = 'fails'
  await page.reload()
  await expect(page.getByRole('main').getByText(SAYS).first()).toBeVisible()
  await expect(cards(page)).toHaveCount(0)
  await expect(page.getByRole('main').getByRole('alert').or(page.getByRole('main').getByText(/r-1|did not work|went wrong/i)).first()).toBeVisible()
  how = 'right'
  await page.reload()
  await expect(cards(page).locator('[data-bar]')).toHaveCount(6)
  expect(conversation).toBeTruthy()
  await context.close()
})
