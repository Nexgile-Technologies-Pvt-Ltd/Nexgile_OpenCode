/** Where the time of a run went, and how long the models take (SEE-1, #2194). */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const DAY_MS = 86_400_000
const main = (page: Page): Locator => page.getByRole('main')
const number = (page: Page, id: string): Locator => main(page).locator(`[data-number="${id}"]`)
const went = (page: Page, name = 'Where the time went'): Locator => main(page).getByRole('region', { name })
const lines = (page: Page): Locator => went(page).locator('li[data-part]')
const calls = (page: Page): Locator => main(page).getByRole('table', { name: 'Calls of the model' })
/** Each number at the top as `name: value`. */
const numbers = async (page: Page): Promise<string[]> =>
  (await main(page).locator('[data-number]').all()).reduce<Promise<string[]>>(async (before, one) => [...(await before), `${await one.locator('dt').innerText()}: ${(await one.locator('dd').innerText()).replace(/\s/g, ' ')}`], Promise.resolve([]))

interface Asked {
  area?: string
  roles?: string[]
  ago?: number
}
async function open(bench: Bench, context: BrowserContext, kind: string, { area = 'equinox', roles = ['operator'], ago }: Asked = {}): Promise<{ page: Page; id: string }> {
  const { id } = await bench.tell('timedRun', { area, kind, ...(ago !== undefined && { ago }) })
  await bench.signInAs(context, 'Olga', { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/runs/${id}/agents`)
  await expect(number(page, 'whole').or(number(page, 'soFar'))).toBeVisible()
  return { page, id }
}

test('a run says how long until the first word, where its time went, and what each call of a model did', async ({ bench, context }) => {
  const { page } = await open(bench, context, 'letter')
  expect(await numbers(page)).toEqual(['until the first word: 900 ms', 'altogether: 14.2 s', 'model: 7.4 s', 'tools: 1.3 s', 'a person was asked: 5.4 s', 'waited in the queue: 100 ms'])
  // the picture for the eye, and a sentence for whoever hears the page
  await expect(lines(page)).toHaveText([
    /^Model: Read the letter: from 100\sms to 4\.5\ss, once, first word after 900\sms/, /^Tool: Read an invoice: from 4\.5\ss to 5\ss, once/, /^Rule: When a refund is allowed: /, /^Wait for “finance head”: from 5\ss to 10\.4\ss, once/,
    /^Tool: Book a refund: /, /^Model: Write the answer: from 11\.2\ss to 14\.2\ss, once, first word after 11\.9\ss/,
  ])
  expect(await lines(page).evaluateAll((all) => all.map((line) => line.getAttribute('data-part')))).toEqual(['model', 'tool', 'rule', 'person', 'tool', 'model'])
  await expect(went(page).locator('[data-first-word]')).toHaveCount(2)
  // each mark stands on its own bar, and each bar begins where the one before ends
  const [bar, mark] = await Promise.all([lines(page).nth(5).locator('span[style*="width"]').boundingBox(), lines(page).nth(5).locator('[data-first-word]').boundingBox()])
  expect((mark!.x + mark!.width / 2 - bar!.x) / bar!.width).toBeCloseTo(680 / 3000, 1)

  const [first, second] = [calls(page).getByRole('row').nth(1), calls(page).getByRole('row').nth(2)]
  await expect(first).toHaveText(/Read the letter.*made-up.*780\sms.*of 4\.4\ss.*62.*2,104.*1,820.*412 · USD\s0\.0041.*188.*it was done/)
  await expect(second).toHaveText(/Write the answer.*made-up-reserve.*680\sms.*of 3\ss.*71.*2,611.*1,820.*not told by the vendor.*240.*it was done/)
  await expect(main(page)).toContainText('“Write the answer” was answered by made-up-reserve. Before that: made-up: it took no more requests for now.')
  // what the page has had before stands below it
  await expect(main(page).getByRole('heading', { name: 'Who asked whom' })).toBeVisible()
  await fits(page)
  await expectAccessible(page)
})

test('the bar under the mouse says from when to when it was', async ({ bench, context }) => {
  const { page } = await open(bench, context, 'letter')
  await expect(lines(page).nth(3).locator('.whitespace-nowrap')).toHaveCount(0)
  await lines(page).nth(3).hover()
  await expect(lines(page).nth(3).locator('.whitespace-nowrap')).toHaveText(/from 5\ss to 10\.4\ss, once/)
  await page.mouse.move(0, 0)
  await expect(lines(page).nth(3).locator('.whitespace-nowrap')).toHaveCount(0)
})

test('in German, in the dark and on a phone it says the same, and nothing stands beside the window', async ({ bench, context }) => {
  const { page } = await open(bench, context, 'letter')
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
  await expect(went(page, 'Wohin die Zeit ging')).toBeVisible()
  expect((await numbers(page))[0]).toBe('bis zum ersten Wort: 900 ms')
  await expect(main(page)).toContainText('sagt der Anbieter nicht')
  await expect(main(page)).toContainText('412 · 0,0041 USD')
  await fits(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  for (const width of [320, 390, 768, 1024, 1280, 1400, 1700]) {
    await page.setViewportSize({ width, height: 900 })
    await fits(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}`).toBe(true)
    // no column of the table is cut off
    expect(await page.getByRole('table', { name: 'Aufrufe des Modells' }).evaluate((table) => table.scrollWidth <= table.parentElement!.clientWidth), `${width}`).toBe(true)
    // and no word of a cell
    expect(await page.getByRole('table', { name: 'Aufrufe des Modells' }).evaluate((table) => [...table.querySelectorAll('td span')].filter((one) => one.getBoundingClientRect().right > table.getBoundingClientRect().right).map((one) => one.textContent)), `${width}`).toEqual([])
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await expectAccessible(page)
})

test('a run from before this was measured says so, and never 0', async ({ bench, context }) => {
  const { page } = await open(bench, context, 'before')
  expect((await numbers(page)).slice(0, 3)).toEqual(['until the first word: not measured', 'altogether: 14.2 s', 'model: not measured'])
  await expect(main(page)).toContainText('Nobody measured the calls of the models in this run. It is from before this was measured, or its program ended in the middle of a call.')
  await expect(went(page)).toHaveCount(0)
  await expect(calls(page).getByRole('row').nth(1)).toHaveText(/Read the letter.*not measured.*not measured.*900.*not measured.*not measured.*80.*not measured/)
  await expect(calls(page)).not.toContainText('not told by the vendor')
})

test('an update in the middle of a run: the call before it was not measured, and the one after it was', async ({ bench, context }) => {
  const { page } = await open(bench, context, 'both')
  await expect(main(page)).toContainText('1 call of a model was not measured. It is from before this was measured, or its program ended in the middle of it. Its time counts for the program itself.')
  await expect(lines(page)).toHaveCount(1)
  await expect(calls(page).getByRole('row').nth(1)).toContainText('not measured')
  await expect(calls(page).getByRole('row').nth(2)).toHaveText(/780\sms.*412 · USD\s0\.0041/)
  await fits(page)
  await expectAccessible(page)
})

test('a run with 1,000 calls is there within a second, with its first lines and calls, and the others on demand', { tag: '@speed' }, async ({ bench, context }) => {
  const { page, id } = await open(bench, context, 'many')
  await page.goto(`${bench.address}/areas/equinox/runs/${id}/steps`)
  await expect(main(page).getByRole('link', { name: 'Agents and costs' })).toBeVisible()
  const ms = await page.evaluate(async () => {
    const began = performance.now()
    ;[...document.querySelectorAll('a')].find((link) => link.textContent === 'Agents and costs')!.click()
    while (!document.querySelector('#where-it-went')) await new Promise(requestAnimationFrame)
    return performance.now() - began
  })
  console.log(`1,000 calls: ${Math.round(ms)} ms until they stand on the page`)
  expect(ms).toBeLessThan(1000)
  await expect(lines(page)).toHaveCount(40)
  // hundreds of marks would hide the bar
  await expect(lines(page).first().locator('[data-first-word]')).toHaveCount(1)
  await expect(calls(page).getByRole('row')).toHaveCount(101)
  await went(page).getByRole('button', { name: 'Show all 152 lines' }).click()
  await expect(lines(page)).toHaveCount(152)
  await main(page).getByRole('button', { name: '100 more' }).click()
  await expect(calls(page).getByRole('row')).toHaveCount(201)
})

test('a run that a step has started counts in the time of the run, and says where it was', async ({ bench, context }) => {
  const { page } = await open(bench, context, 'inside')
  await expect(number(page, 'model')).toContainText(/12\.4\ss/)
  await expect(lines(page).nth(1)).toContainText('Model: Read the letter in “Refund a customer”')
  await expect(calls(page).getByRole('row').nth(2)).toContainText('Read the letter in “Refund a customer”')
})

test('a call that was broken off has its line, with its time, about how many tokens and why, and is no mistake of the model', async ({ bench, context }) => {
  const { page, id } = await open(bench, context, 'cut')
  expect((await numbers(page)).slice(0, 3)).toEqual(['until the first word: 900 ms', 'altogether: 14.2 s', 'model: 13.9 s'])
  // the last bar ends where the call was broken off
  await expect(lines(page).last()).toHaveText(/^Model: Write the answer: from 4\.5\ss to 14\ss, once, first word after 5\.3\ss/)
  await expect(calls(page).getByRole('row').nth(2)).toHaveText(/Write the answer.*made-up.*780\sms.*of 9\.5\ss.*about 2,611.*not told by the vendor.*not told by the vendor.*about 96.*it was broken off/)
  // its program was killed: what the call can have cost at most, and no time
  await expect(calls(page).getByRole('row').nth(3)).toHaveText(/not measured.*about 2,104.*about 4,096.*it was broken off/)
  await expect(calls(page).locator('.text-destructive')).toHaveCount(0)
  await expect(main(page)).toContainText('1 call of a model was not measured.')
  await fits(page)
  await expectAccessible(page)

  await page.goto(`${bench.address}/areas/equinox/runs/${id}/events`)
  await expect(main(page)).toContainText('The call of the model made-up was broken off before its answer was there.')
})

test('a model that took no more requests: the pauses until it was asked again are told, and that they count for the model', async ({ bench, context, browser }) => {
  const { page, id } = await open(bench, context, 'again')
  // three calls of 1.7 s altogether, and 8 s in between
  await expect(number(page, 'model')).toContainText(/14\.1\ss/)
  await expect(calls(page).getByRole('row').nth(1)).not.toContainText('Asked again')
  await expect(calls(page).getByRole('row').nth(2)).toHaveText(/of 50\sms.*It gave no answer: it took no more requests for now.*Asked again after 3\ss/)
  await expect(calls(page).getByRole('row').nth(3)).toHaveText(/of 50\sms.*Asked again after 5\ss/)
  await expect(calls(page).getByRole('row').nth(4)).not.toContainText('Asked again')
  await expect(main(page)).toContainText(/Between these tries the program waited 8\ss altogether\. That counts for the model\./)
  await expect(main(page).locator('dl', { hasText: 'Began' }).first()).toContainText(/, after 14\.2\ss/)
  await fits(page)
  await expectAccessible(page)

  const other = await browser.newContext({ locale: 'de-DE', viewport: { width: 390, height: 800 } })
  await bench.signInAs(other, 'Olga', { equinox: ['operator'] })
  const german = await other.newPage()
  await german.goto(`${bench.address}/areas/equinox/runs/${id}/agents`)
  await expect(main(german)).toContainText(/Noch einmal gefragt nach 3\ss/)
  await expect(main(german)).toContainText(/, nach 14,2\ss/)
  await fits(german)
  await other.close()
})

test('while it runs, the page follows', async ({ bench, context }) => {
  const { page } = await open(bench, context, 'open')
  await expect(number(page, 'soFar')).toContainText('so far')
  const before = await number(page, 'soFar').innerText()
  await expect(number(page, 'soFar')).not.toHaveText(before, { timeout: 10_000 })
  await expect(lines(page).last()).toContainText('Tool: Read an invoice')
})

test('what a model thought stands with its call where the area keeps it, for whoever may read the case', async ({ bench, context }) => {
  const { page, id } = await open(bench, context, 'thought')
  const thought = calls(page).getByRole('region', { name: 'What it thought' })
  await expect(thought).toBeHidden()
  await calls(page).getByText('What it thought').press('Enter')
  await expect(thought).toHaveText('The customer names INV-1.\nThe amount fits.')
  await expect(calls(page)).toContainText('It was longer. Only its beginning is kept.')
  await expectAccessible(page)
  // who may not read the values of a case sees that there is one, and not what it says
  await bench.signInAs(context, 'Bo', { equinox: ['builder'] })
  await page.goto(`${bench.address}/areas/equinox/runs/${id}/agents`)
  await calls(page).getByText('What it thought').click()
  await expect(calls(page)).toContainText('You may not see the values of this case.')
  await expect(page.getByText('The customer names INV-1.')).toHaveCount(0)
})

test('the page of the models has half, 95 and 99 of 100 for each model, and for each day', async ({ bench, context }) => {
  const area = 'zenith'
  const [{ id }] = await Promise.all([bench.tell('timedRun', { area, kind: 'letter' }), bench.tell('timedRun', { area, kind: 'both', ago: 3 * DAY_MS }), bench.tell('timedRun', { area, kind: 'inside', ago: 20 * DAY_MS })])
  await bench.signInAs(context, 'Olga', { [area]: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/runs/${id}/agents`)
  const week = main(page).getByRole('region', { name: 'Models, last 7 days' })
  await expect(week.getByRole('row')).toHaveCount(3)
  await expect(week.getByRole('row').filter({ hasText: 'reserve' })).toHaveText(/680\sms680\sms680\sms/)
  await week.getByRole('link', { name: 'All models' }).click()

  // room for all ten numbers of a model beside each other
  await page.setViewportSize({ width: 1600, height: 900 })
  const card = main(page).getByRole('region', { name: 'How long the models take' })
  const rows = card.getByRole('table').locator('tbody tr')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toHaveText(/^made-up2 calls.*780\sms780\sms780\sms4\.4\ss9\ss9\ss412412412/)
  // of the reserve, the vendor does not tell what it thinks
  await expect(rows.nth(1)).toHaveText(/^made-up-reserve1 call680\sms680\sms680\sms3\ss3\ss3\ssnot told by the vendor/)
  await fits(page)
  await expectAccessible(page)
  const each = card.getByRole('button', { name: 'Each day of made-up' })
  await each.press('Enter')
  await expect(each).toHaveAttribute('aria-expanded', 'true')
  await expect(rows).toHaveCount(4)
  // the newest day first
  await expect(rows.nth(1)).toHaveText(/1 call.*4\.4\ss/)
  await expect(rows.nth(2)).toHaveText(/1 call.*9\ss/)
  // no room: the same numbers in lines, so that nobody has to push the table to the side
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    const groups = card.getByRole('table').locator('tbody')
    await expect(groups).toHaveCount(4)
    await expect(groups.first()).toHaveText(/^made-up2 calls.*Until the first word780\sms780\sms780\smsThe whole call4\.4\ss9\ss9\ssTokens for thinking412412412/)
    await expect(groups.nth(2)).toHaveText(/1 call.*The whole call9\ss9\ss9\ss/)
    await expect(groups.last()).toHaveText(/^made-up-reserve1 call.*Tokens for thinkingnot told by the vendor/)
    await expect(each).toHaveAttribute('aria-expanded', 'true')
    expect(await card.getByRole('table').evaluate((table) => Math.floor(table.getBoundingClientRect().width) - table.parentElement!.clientWidth), `at ${width} pixels`).toBeLessThanOrEqual(0)
    await fits(page)
    await expectAccessible(page)
  }
  await page.setViewportSize({ width: 1600, height: 900 })
  await card.getByRole('radio', { name: '30 days' }).check()
  await expect(rows.first()).toContainText('4 calls')
  await card.getByRole('radio', { name: 'Today' }).check()
  await expect(rows.first()).toContainText('1 call')
  await expect(card.getByRole('button', { name: /^Each day/ })).toHaveCount(0)
})

test('an area without the page of the models has the page of the run as before', async ({ bench, context }) => {
  await bench.asWritten('vista')
  const { id } = await bench.tell('timedRun', { area: 'vista', kind: 'letter' })
  await bench.signInAs(context, 'Olga', { vista: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/vista/runs/${id}/agents`)
  await expect(main(page).getByRole('table').getByRole('row').first()).toContainText('With those it asked')
  await expect(main(page).locator('[data-number]')).toHaveCount(0)
  await expect(main(page).getByRole('heading', { name: 'Who asked whom' })).toHaveCount(0)
})

test('an answer that takes long, is refused or never comes leaves the rest of the page as it is, and somebody can ask again', async ({ bench, context }) => {
  const area = 'equinox'
  const { id } = await bench.tell('timedRun', { area, kind: 'letter' })
  await bench.signInAs(context, 'Olga', { [area]: ['operator'] })
  const page = await context.newPage()
  let isBroken = true
  // the answer comes when the page has said that it waits for it, however long this machine needs
  let hasWaited = Promise.withResolvers<void>()
  await page.route(/\/(runs\/[^/]+|models)\/times/, async (route) => {
    if (!isBroken) return route.fallback()
    await hasWaited.promise
    return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-1' } } })
  })
  for (const [address, there] of [[`runs/${id}/agents`, number(page, 'whole')], ['models', main(page).getByRole('region', { name: 'How long the models take' }).getByRole('table')]] as const) {
    isBroken = true
    hasWaited = Promise.withResolvers<void>()
    await page.goto(`${bench.address}/areas/${area}/${address}`)
    await expect(main(page).getByText('Loading').last()).toBeVisible()
    hasWaited.resolve()
    await expect(main(page).getByRole('alert')).toContainText('r-1')
    await expectAccessible(page)
    const again = main(page).getByRole('button', { name: 'Try again' })
    await again.press('Enter')
    await expect(again).toBeEnabled()
    await expect(there).toHaveCount(0)
    isBroken = false
    await again.press('Enter')
    await expect(there).toBeVisible()
    await expect(main(page).getByRole('alert')).toHaveCount(0)
  }
})
