/**
 * GRF-1: the company map as a graph, on the page of a development build that shows it with made-up entries (`/dev/map`, `apps/web/src/dev/MapPage.tsx`).
 * Where the boxes stand and that no text lies on another one: `packages/agent-picture/src/map/__tests__`. What the filters leave:
 * `packages/agent-ontology/src/graph/__tests__`.
 */
import type { Locator, Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { expectNoSeriousViolations } from './support/axe.ts'
import { savedAt } from './support/downloads'
import { expect, test } from './support/fixtures.ts'
import { englishLeft, said } from './support/languages.ts'
import { layoutProblems, withLongerTexts } from './support/layout.ts'
import { budgetCounts } from './support/perf.ts'
import { stack } from './support/stack.ts'
import { steady } from './support/waits.ts'

test.beforeAll(async ({ request }) => {
  const client = await request.get(`${stack.web}/@vite/client`)
  test.skip(!/javascript/.test(client.headers()['content-type'] ?? ''), 'The page with made-up entries is only in a development build')
})

const open = async (page: Page, query = ''): Promise<void> => {
  await page.goto(`/dev/map${query && `?${query}`}`)
  await expect(page.locator('[data-map-view]')).toBeVisible()
}
/** The transparent button over a box, where the mouse and a finger press the picture. */
const box = (page: Page, key: string): Locator => page.locator(`[data-stop="${key}"]`)
const middle = async (one: Locator): Promise<{ x: number; y: number }> => {
  const { x, y, width, height } = (await one.boundingBox())!
  return { x: x + width / 2, y: y + height / 2 }
}
const pressBox = async (page: Page, key: string): Promise<void> => {
  const { x, y } = await middle(box(page, key))
  await page.mouse.click(x, y)
}
const entry = (page: Page): Locator => page.locator('[data-map-entry]')
const find = (page: Page): Locator => page.getByRole('combobox', { name: 'Find an entry' })
const address = (page: Page): URLSearchParams => new URL(page.url()).searchParams
/** Nothing flies any more. */
const rests = async (page: Page): Promise<void> => {
  await steady(() => page.locator('[data-stop]').first().evaluate((one) => one.parentElement?.style.transform), 150, { what: 'the picture' })
}
const taken = async (page: Page, name: string): Promise<{ name: string; content: Buffer }> => {
  await page.getByRole('button', { name: 'Take along' }).click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name }).click()])
  return { name: download.suggestedFilename(), content: await readFile(await savedAt(download)) }
}

test('somebody finds the customer, follows a line to the order, goes back, groups by source and takes the picture along', async ({ page }) => {
  await open(page)
  await find(page).fill('cust')
  await expect(page.locator('[data-found]').first()).toHaveAttribute('data-found', 'thing/customer')
  await expect(page.locator('[data-found]').first()).toHaveAttribute('aria-selected', 'true')
  // the object of the ERP stands in the box of the customer
  await expect(page.locator('[data-found="object/erp-customer"]')).toContainText('Object, part of Customer')
  await find(page).press('Enter')
  await expect(entry(page)).toHaveAttribute('data-map-entry', 'thing/customer')
  await expect(entry(page).getByRole('heading', { name: 'Customer' })).toBeFocused()
  await expect(entry(page)).toContainText('CRM, ERP, Support')
  await expect(find(page)).toHaveValue('')

  // how a complaint reaches an order, line by line
  await expect(entry(page).locator('[data-entry-lines]')).toContainText('Complaint comes from Customer')
  await entry(page).getByRole('link', { name: 'Order', exact: true }).click()
  await expect(entry(page)).toHaveAttribute('data-map-entry', 'object/order')
  expect(address(page).get('entry')).toBe('object/order')
  await expect(box(page, 'object/order')).toHaveAttribute('aria-current', 'true')
  await page.goBack()
  await expect(entry(page)).toHaveAttribute('data-map-entry', 'thing/customer')
  await page.goForward()
  await expect(entry(page)).toHaveAttribute('data-map-entry', 'object/order')

  await page.getByLabel('Groups').selectOption('By source')
  await expect(page.getByRole('button', { name: 'Fold ERP' })).toBeVisible()
  await page.getByRole('button', { name: 'Fold all' }).click()
  // the customer stands in three sources, and is in the group of the one that leads
  await expect(page.getByRole('button', { name: /^Unfold ERP, 8 entries/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Unfold CRM, 6 entries/ })).toBeVisible()
  await expect(page.locator('[data-stop]')).toHaveCount(3)
  // the address keeps all of it: somebody else sees the same
  await page.reload()
  await expect(page.locator('[data-stop]')).toHaveCount(3)
  await expect(entry(page)).toHaveAttribute('data-map-entry', 'object/order')
  await page.getByRole('button', { name: 'Unfold all' }).click()

  const svg = await taken(page, 'As a drawing (SVG)')
  expect(svg.name).toMatch(/^company-map-\d{4}-\d\d-\d\d\.svg$/)
  for (const word of ['Customer', 'was placed by', 'Open claims', 'ERP', 'Lumina Lamps', 'Broken lines are not approved yet']) expect(svg.content.toString()).toContain(word)
  const png = await taken(page, 'As a picture (PNG)')
  expect(png.content.subarray(1, 4).toString()).toBe('PNG')
  // twice as fine as the screen
  expect(png.content.readUInt32BE(16)).toBeGreaterThan(1500)
  await expectNoSeriousViolations(page)
})

test('with the mouse: a box, a line, the wheel, the buttons and a press beside everything', async ({ page }) => {
  await open(page)
  await rests(page)
  await pressBox(page, 'object/invoice')
  await expect(entry(page)).toHaveAttribute('data-map-entry', 'object/invoice')
  // the line between two boxes that stand beside each other, near one of its ends where no word is
  const [from, to] = [await middle(box(page, 'object/complaint')), await middle(box(page, 'thing/customer'))]
  const wide = (await box(page, 'object/complaint').boundingBox())!.width
  await page.mouse.move(from.x + Math.sign(to.x - from.x) * (wide / 2 + 8), from.y)
  await expect(page.locator('[data-map-tip]')).toContainText('Complaint comes from Customer')
  await page.mouse.down()
  await page.mouse.up()
  await expect(entry(page)).toHaveAttribute('data-map-entry', 'link/from')
  await expect(entry(page).locator('[data-link-ends]')).toContainText('Complaint comes from Customer')
  await page.mouse.click(from.x, from.y - 200)
  await expect(entry(page)).toHaveCount(0)

  // closer, and the box shows its fields; then everything again
  const before = (await box(page, 'object/order').boundingBox())!
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
  await page.mouse.wheel(0, -240)
  await rests(page)
  const after = (await box(page, 'object/order').boundingBox())!
  expect(after.width).toBeGreaterThan(before.width * 1.3)
  expect(Math.abs(after.x + after.width / 2 - before.x - before.width / 2)).toBeLessThan(3)
  await page.getByRole('button', { name: 'Fit: show everything' }).click()
  await rests(page)
  expect((await box(page, 'object/order').boundingBox())!.width).toBeCloseTo(before.width, 0)
  await page.getByRole('button', { name: 'Closer' }).click()
  await rests(page)
  expect((await box(page, 'thing/customer').boundingBox())!.width).toBeGreaterThan(before.width * 1.2)
  await page.getByRole('button', { name: 'Farther away' }).click()
  await rests(page)
  // it is moved by its ground
  const at = (await box(page, 'object/order').boundingBox())!
  const room = (await page.locator('[data-map-picture]').boundingBox())!
  await page.mouse.move(room.x + 40, room.y + room.height / 2 + 160)
  await page.mouse.down()
  await page.mouse.move(room.x + 100, room.y + room.height / 2 + 100, { steps: 4 })
  await page.mouse.up()
  await rests(page)
  const moved = (await box(page, 'object/order').boundingBox())!
  expect([Math.round(moved.x - at.x), Math.round(moved.y - at.y)]).toEqual([60, -60])
})

test('with the keyboard alone: from box to box, open, follow a line, close, fold a group, as a list and back', async ({ page }) => {
  await open(page)
  await find(page).focus()
  // the picture is one stop of the tab key
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Take along' })).toBeFocused()
  await page.keyboard.press('Tab')
  const at = (): Promise<string | undefined> => page.evaluate(() => (document.activeElement as HTMLElement).dataset.stop)
  expect(await at()).toBeTruthy()
  const seen = new Set<string>()
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowLeft']) {
    await page.keyboard.press(key)
    await expect.poll(at).toBeTruthy()
    seen.add((await at())!)
  }
  expect(seen.size).toBeGreaterThanOrEqual(5)
  await box(page, 'thing/customer').focus()
  await expect(box(page, 'thing/customer')).toHaveAccessibleName('Customer, Thing in CRM, ERP, and Support, 4 links, Approved')
  await page.keyboard.press('Enter')
  await expect(entry(page).getByRole('heading', { name: 'Customer' })).toBeFocused()
  await entry(page).getByRole('link', { name: 'Complaint' }).press('Enter')
  await expect(entry(page)).toHaveAttribute('data-map-entry', 'object/complaint')
  await page.keyboard.press('Escape')
  await expect(entry(page)).toHaveCount(0)
  await expect(box(page, 'object/complaint')).toBeFocused()
  // what has the focus is seen
  expect(await box(page, 'object/complaint').evaluate((one) => getComputedStyle(one).outlineStyle)).toBe('solid')

  await page.getByLabel('Groups').focus()
  await page.getByLabel('Groups').selectOption('By area')
  await page.getByRole('button', { name: 'Fold Sales' }).press('Enter')
  await expect(page.getByRole('button', { name: /^Unfold Sales/ })).toBeFocused()
  await page.keyboard.press(' ')
  await expect(page.getByRole('button', { name: 'Fold Sales' })).toBeFocused()

  await page.getByRole('button', { name: 'As a list' }).press('Enter')
  await expect(page.locator('[data-map-list]')).toBeVisible()
  // whoever pressed a button that is gone now goes on in what came for it
  await expect(page.locator('[data-list-row] a:focus')).toHaveCount(1)
  await page.locator('[data-list-row="object/order"]').getByRole('link', { name: 'Order', exact: true }).press('Enter')
  await expect(entry(page)).toHaveAttribute('data-map-entry', 'object/order')
  await entry(page).getByRole('button', { name: 'Show it in the graph' }).press('Enter')
  await expect(box(page, 'object/order')).toHaveAttribute('aria-current', 'true')
})

test('arrow keys go along the links and say them, one key is for each thing, and a card says which', async ({ page }) => {
  await open(page)
  const keys = page.locator('[data-map-keys]')
  const said = page.locator('[data-map-picture] > p[role="status"]')
  const at = (key: string) => expect(box(page, key)).toBeFocused()
  await expect(keys).toHaveCount(0)
  // with the mouse nobody is told of keys
  await box(page, 'thing/customer').evaluate((one) => { const { x, y, width, height } = one.getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2 } }).then(({ x, y }) => page.mouse.click(x, y))
  await expect(entry(page)).toBeVisible()
  await expect(keys).toHaveCount(0)
  await entry(page).getByRole('button', { name: 'Close' }).click()
  await page.keyboard.press('Tab')
  await box(page, 'thing/customer').focus()
  await expect(keys.getByRole('heading', { name: 'Without a mouse' })).toBeVisible()
  await at('thing/customer')
  // four links go out from the customer: each arrow key takes one of them, and says what it is
  const sentences = new Set<string>()
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
    await box(page, 'thing/customer').focus()
    await page.keyboard.press(key)
    const sentence = await said.textContent()
    if (sentence) {
      expect(sentence).toMatch(/Customer/)
      sentences.add(sentence)
    }
  }
  expect(sentences.size).toBeGreaterThanOrEqual(2)
  // the card goes with the key that it names, and comes back with it; the one who works stays where they are
  await box(page, 'object/order').focus()
  await page.keyboard.press('?')
  await expect(keys).toHaveCount(0)
  await at('object/order')
  await page.keyboard.press('?')
  await expect(keys.getByRole('heading')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(keys).toHaveCount(0)
  await at('object/order')
  // and it is not there the next time
  await page.reload()
  await box(page, 'object/order').focus()
  await page.keyboard.press('ArrowRight')
  await expect(keys).toHaveCount(0)

  // the same as a list, at the same entry, and back
  await box(page, 'object/order').focus()
  await page.keyboard.press('t')
  const row = (key: string) => page.locator(`[data-list-row="${key}"] > div > a`)
  await expect(row('object/order')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(row('object/order')).not.toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(row('object/order')).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('[data-list-row] > div > a').last()).toBeFocused()
  await page.keyboard.press('Home')
  await expect(page.locator('[data-list-row] > div > a').first()).toBeFocused()
  await row('object/order').focus()
  await page.keyboard.press('t')
  await at('object/order')

  // a letter in a field is a letter, and with Ctrl it is the browser's
  await find(page).focus()
  await page.keyboard.type('t?')
  await expect(find(page)).toHaveValue('t?')
  await expect(page.locator('[data-map-list]')).toHaveCount(0)
  await find(page).fill('')
  // on a keyboard with other letters it is the key at the same place
  await box(page, 'object/order').focus()
  await box(page, 'object/order').dispatchEvent('keydown', { key: 'е', code: 'KeyT', bubbles: true, cancelable: true })
  await expect(row('object/order')).toBeFocused()
})

test('as a list it is the same, with the same filters, and the words of the field leave what fits', async ({ page }) => {
  await open(page, 'source=ERP&states=approved')
  const inPicture = (await taken(page, 'As a drawing (SVG)')).content.toString()
  expect(inPicture).toContain('Shows 12 of 17 entries')
  await page.getByRole('button', { name: 'As a list' }).click()
  const rows = page.locator('[data-list-row]')
  await expect(page.locator('[data-map-list]')).toHaveAttribute('data-map-list', '12')
  const titles = await rows.locator('a:first-child').evaluateAll((all) => all.map((one) => one.textContent!.trim()))
  for (const title of ['Order', 'Invoice', 'Product', 'Customer', 'Turnover', 'contains', 'is billed as']) {
    expect(titles).toContain(title)
    expect(inPicture).toContain(title)
  }
  for (const title of ['Complaint', 'Contract', 'Open claims']) {
    expect(titles).not.toContain(title)
    expect(inPicture).not.toContain(title)
  }
  const field = page.getByRole('textbox', { name: 'Find an entry' })
  await field.fill('invoice')
  await expect(rows).toHaveCount(1)
  expect(address(page).get('q')).toBe('invoice')
  await field.fill('nobody has this')
  await expect(page.locator('[data-map-nothing]')).toContainText('Nothing fits what you chose.')
  await page.locator('[data-map-nothing]').getByRole('button', { name: 'Show everything' }).click()
  await expect(page.locator('[data-map-list]')).toHaveAttribute('data-map-list', '17')
  await expect(field).toHaveValue('')
  await expectNoSeriousViolations(page)
  // one press of an arrow key is one row, whatever links a row has besides
  const names = page.locator('[data-list-row] > div > a')
  const at = () => names.evaluateAll((all) => all.indexOf(document.activeElement as HTMLAnchorElement))
  await names.first().focus()
  for (const [key, row] of [['ArrowDown', 1], ['ArrowDown', 2], ['ArrowUp', 1], ['End', 16], ['ArrowDown', 16], ['Home', 0], ['ArrowUp', 0]] as const) {
    await page.keyboard.press(key)
    expect(await at(), key).toBe(row)
  }
})

test('what somebody moved stays there, and a new entry throws nobody around', async ({ page }) => {
  await page.clock.install()
  await open(page)
  await rests(page)
  const places = (): Promise<Record<string, { x: number; y: number }>> => page.evaluate(() => Object.fromEntries(window.mapSample!.places.none))
  await expect.poll(async () => Object.keys(await places()).length).toBe(8)
  const before = await places()
  const from = await middle(box(page, 'number/turnover'))
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x - 200, from.y + 30, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await places())['number/turnover']!.x).toBeLessThan(before['number/turnover']!.x - 100)
  const moved = await places()
  for (const [key, place] of Object.entries(before)) if (key !== 'number/turnover') expect(moved[key]).toEqual(place)
  // pressing it after that opens it, and does not move it
  await pressBox(page, 'number/turnover')
  await expect(entry(page)).toHaveAttribute('data-map-entry', 'number/turnover')
  expect(await places()).toEqual(moved)

  // somebody else adds an entry: it comes by itself, to a free place
  await page.evaluate(() => {
    window.mapSample!.entries = [...window.mapSample!.entries, { kind: 'number', id: 'late-orders', title: 'Late orders', state: 'draft', sources: ['ERP'], about: ['object/order'] }]
  })
  await page.clock.fastForward(70_000)
  await expect.poll(async () => Object.keys(await places()).length).toBe(9)
  await page.getByRole('button', { name: 'Fit: show everything' }).click()
  await expect(box(page, 'number/late-orders')).toBeVisible()
  const { 'number/late-orders': late, ...others } = await places()
  expect(others).toEqual(moved)
  expect(late).toBeDefined()

  // with the keyboard, and a step is said
  await box(page, 'number/late-orders').focus()
  await page.keyboard.press('Alt+ArrowRight')
  await expect(page.getByRole('status').filter({ hasText: 'Late orders was moved.' })).toHaveCount(1)
  await expect.poll(async () => (await places())['number/late-orders']).not.toEqual(late)
  await expect(box(page, 'number/late-orders')).toBeFocused()
})

test('whoever only looks moves nothing for others', async ({ page }) => {
  await open(page, 'may=no')
  await rests(page)
  const from = await middle(box(page, 'number/turnover'))
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x - 100, from.y - 50, { steps: 4 })
  await page.mouse.up()
  await rests(page)
  // the whole picture went along, as it does on its ground
  expect(Math.round((await middle(box(page, 'number/turnover'))).x - from.x)).toBe(-100)
  expect(await page.evaluate(() => window.mapSample!.kept)).toEqual([])
  await expect(page.getByText('With Alt and the arrow keys')).toHaveCount(0)
})

test('an answer that takes long, one that fails, and one that fails later', async ({ page, consoleGuard }) => {
  void consoleGuard
  await page.goto('/dev/map?wait=1500')
  await expect(page.getByRole('status').filter({ hasText: 'Loading the map' })).toBeVisible()
  await expect(page.locator('[data-map-view]')).toBeVisible()
  await page.goto('/dev/map?fail=1')
  await expect(page.getByText('The map could not be loaded.')).toBeVisible()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('The map could not be loaded.')).toBeVisible()
  // where the boxes stand could not be kept: it is said, and the boxes stay where somebody put them
  await open(page, 'fail=keep')
  await rests(page)
  const from = await middle(box(page, 'number/turnover'))
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x - 200, from.y + 20, { steps: 4 })
  await page.mouse.up()
  await expect(page.getByText('Where the boxes stand could not be saved.')).toBeVisible()
  expect((await middle(box(page, 'number/turnover'))).x).toBeLessThan(from.x - 100)
  await expectNoSeriousViolations(page)
})

test('nothing, one, sixty at one thing, a circle, several lines between the same two, and names that are hard to draw', async ({ page }) => {
  await page.goto('/dev/map?sample=none')
  await expect(page.getByRole('heading', { name: 'Nothing is in the map yet' })).toBeVisible()
  for (const [sample, boxes] of [['one', 1], ['star', 61], ['circle', 6], ['twins', 3], ['names', 5]] as const) {
    await open(page, `sample=${sample}`)
    await expect(page.locator('[data-map-picture]')).toHaveAttribute('data-map-picture', String(boxes))
  }
  // a name is a text wherever it stands
  await expect(box(page, 'object/html')).toHaveAccessibleName(/^<b>Kunden<\/b> & "Gäste" <img/)
  await pressBox(page, 'object/long')
  await expect(entry(page).getByRole('heading').first()).toHaveText(/^The list of all customers.*$/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  const file = (await taken(page, 'As a drawing (SVG)')).content.toString()
  expect(file).not.toContain('<img')
  expect(file).toContain('Invoice[U+202E')
  await page.getByRole('button', { name: 'As a list' }).click()
  await expect(page.locator('[data-list-row="object/html"]')).toContainText('<b>Kunden</b> & "Gäste"')
  expect(await page.locator('[data-map-list] b, [data-map-list] img').count()).toBe(0)
})

for (const width of [390, 360]) {
  test(`on a phone that is ${width} pixels wide`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 780 }, hasTouch: true, ...(test.info().project.name === 'firefox' ? {} : { isMobile: true }) })
    const page = await context.newPage()
    await page.goto('/dev/map')
    // the one on which most hangs stands in the middle, with everything that goes with it around it
    const around = page.locator('[data-map-around]')
    await expect(around).toHaveAttribute('data-map-around', 'thing/customer')
    await expect(page.locator('[data-map-picture]')).toHaveCount(0)
    expect(await page.locator('[data-around-box]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.aroundBox).sort())).toEqual(['object/complaint', 'object/contract', 'object/invoice', 'object/order'])
    // every one of them can be hit with a thumb, and nothing of it is cut
    const isWhole = async (): Promise<void> => {
      for (const one of await page.locator('button:visible').all()) {
        const size = (await one.boundingBox())!
        expect(Math.min(size.width, size.height), (await one.textContent()) || (await one.getAttribute('aria-label')) || '').toBeGreaterThanOrEqual(43.5)
      }
      expect(await page.locator('[data-map-around] [data-stop]').evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth || one.scrollHeight > one.clientHeight).map(({ textContent }) => textContent))).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    }
    await isWhole()
    await expectNoSeriousViolations(page)

    // a press on another one brings it to the middle, and says more about it below; nothing lies over the others
    await box(page, 'object/order').tap()
    await expect(around).toHaveAttribute('data-map-around', 'object/order')
    await expect(entry(page)).toHaveAttribute('data-map-entry', 'object/order')
    await expect(box(page, 'thing/customer')).toBeVisible()
    const [sheet, place] = [(await page.locator('[data-map-sheet]').boundingBox())!, (await around.boundingBox())!]
    expect(place.y + place.height).toBeLessThanOrEqual(sheet.y)
    const chosen = (await box(page, 'object/order').boundingBox())!
    expect(chosen.y >= place.y && chosen.y + chosen.height <= place.y + place.height).toBe(true)
    await page.locator('[data-sheet-size]').tap()
    expect((await page.locator('[data-map-sheet]').boundingBox())!.height).toBeGreaterThan(sheet.height)
    await page.locator('[data-sheet-size]').tap()
    await expectNoSeriousViolations(page)
    // a link is opened by its word, and the middle stays
    await page.locator('[data-around-link]').first().tap()
    await expect(entry(page)).toHaveAttribute('data-map-entry', /^link\//)
    await expect(around).toHaveAttribute('data-map-around', 'object/order')
    await page.goBack()
    await expect(entry(page)).toHaveAttribute('data-map-entry', 'object/order')
    await page.getByRole('button', { name: 'Close Order' }).tap()
    await expect(page.locator('[data-map-sheet]')).toHaveCount(0)
    await expect(around).toHaveAttribute('data-map-around', 'object/order')
    await isWhole()

    // what is found, and what is left out
    await find(page).fill('compl')
    await page.getByRole('option', { name: /Complaint/ }).first().tap()
    await expect(around).toHaveAttribute('data-map-around', 'object/complaint')
    await page.getByRole('button', { name: 'Close Complaint' }).tap()
    await page.getByRole('button', { name: 'Show', exact: true }).tap()
    await page.getByRole('button', { name: /^Sales/ }).tap()
    await expect.poll(() => address(page).get('area')).toBe('Sales')
    await page.getByRole('button', { name: 'Close', exact: true }).tap()

    // the whole map is there too, and the list. Somebody who turns the phone has more room, and comes back to where they were
    await page.getByRole('button', { name: 'Whole map' }).tap()
    await expect(page.locator('[data-map-picture]')).toBeVisible()
    await rests(page)
    await page.getByRole('button', { name: 'Close-up' }).tap()
    await expect(around).toBeVisible()
    await box(page, 'object/order').or(page.locator('[data-around-middle] [data-stop]')).first().tap()
    const open = (await entry(page).getAttribute('data-map-entry'))!
    await page.setViewportSize({ width: 780, height: width })
    await expect(page.locator('[data-map-picture]')).toBeVisible()
    await expect(entry(page)).toHaveAttribute('data-map-entry', open)
    await page.setViewportSize({ width, height: 780 })
    await expect(around).toHaveAttribute('data-map-around', open)
    await expect(entry(page)).toHaveAttribute('data-map-entry', open)
    await context.close()
  })
}

test('in the dark, as a graph, in groups and as a list', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  for (const query of ['entry=thing/customer', 'by=source&entry=link/signed-by', 'view=list&entry=object/order&by=area']) {
    await open(page, query)
    await expect(entry(page)).toBeVisible()
    await expectNoSeriousViolations(page)
  }
})

const LANGUAGE = 'nexgile.web.language'
/** What people wrote, and what scrolls by itself. */
const THEIRS = '[data-map-entry] h2, [data-goes-to], [data-list-row], [data-stop], dd, select, h1'

test('in German nothing is left in English, and the picture speaks German too', async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, 'de'), LANGUAGE)
  await open(page, 'by=source&entry=thing/customer')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await expect(entry(page)).toContainText(said('de', 'companyMap.kind.thing'))
  expect(await englishLeft(page, 'de', THEIRS)).toEqual([])
  await page.getByRole('button', { name: said('de', 'companyMap.graph.take.label') }).click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: said('de', 'companyMap.graph.take.svg') }).click()])
  const svg = await readFile(await savedAt(download), 'utf8')
  expect(download.suggestedFilename()).toContain(said('de', 'companyMap.graph.take.fileName'))
  expect(svg).toContain(said('de', 'companyMap.kind.number'))
  expect(svg).not.toContain('Number')
  await page.getByRole('button', { name: said('de', 'companyMap.graph.asList') }).click()
  expect(await englishLeft(page, 'de', THEIRS)).toEqual([])
})

test('it holds on every screen with texts that are 40 % longer', async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, 'de'), LANGUAGE)
  await withLongerTexts(page)
  const found: string[] = []
  for (const query of ['', 'entry=object/order', 'entry=thing/customer&view=list&by=area', 'source=CRM&states=outdated']) {
    await open(page, query)
    for (const [width, height] of [[360, 740], [390, 844], [768, 1024], [1024, 768], [900, 600], [1440, 900], [2560, 1440]] as const) {
      await page.setViewportSize({ width, height })
      await steady(() => page.locator('[data-map-view]').evaluate((one) => one.innerHTML.length), 150, { what: 'the page' })
      for (const { kind, text, where } of await layoutProblems(page, '[data-stop], h1')) if (kind !== 'cut hint' || width > 390) found.push(`${width} ${query}: ${kind}, ${text} (${where})`)
    }
  }
  expect(found).toEqual([])
})

test('the picture goes on at once when the page gets another size', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, 'entry=object/order')
  for (const size of [{ width: 768, height: 1024 }, { width: 1440, height: 900 }, { width: 640, height: 300 }, { width: 360, height: 740 }]) {
    await page.setViewportSize(size)
    const longest = await page.evaluate(() => new Promise<number>((done) => {
      const start = performance.now()
      let [last, most] = [start, 0]
      const next = (now: number): void => { most = Math.max(most, now - last); last = now; if (now - start < 600) requestAnimationFrame(next); else done(most) }
      requestAnimationFrame(next)
    }))
    expect(longest, JSON.stringify(size)).toBeLessThan(2_000)
  }
})

test('a phone on its side, where there is little height: the page scrolls, and the picture can be seen and passed', async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 360 })
  await open(page)
  const room = (await page.locator('[data-map-picture]').boundingBox())!
  expect(room.height).toBeGreaterThanOrEqual(280)
  expect(await page.locator('[data-map-picture] canvas').evaluate((one) => getComputedStyle(one.parentElement!).touchAction)).toBe('pan-y')
})

test('whoever can press and not pull reaches an entry at the edge: Closer goes to what is chosen (WCAG 2.5.7)', async ({ page }) => {
  await open(page)
  await rests(page)
  // the entry that is farthest from the middle
  const key = await page.locator('[data-map-picture]').evaluate((picture) => {
    const room = picture.getBoundingClientRect()
    const far = (one: Element): number => {
      const { x, y, width, height } = one.getBoundingClientRect()
      return Math.hypot(x + width / 2 - room.x - room.width / 2, y + height / 2 - room.y - room.height / 2)
    }
    return [...picture.querySelectorAll('[data-stop]')].sort((a, b) => far(b) - far(a))[0]!.getAttribute('data-stop')!
  })
  const before = (await box(page, key).boundingBox())!
  await box(page, key).focus()
  await page.keyboard.press('Enter')
  await expect(entry(page)).toBeVisible()
  await rests(page)
  for (let n = 0; n < 4; n++) await page.getByRole('button', { name: 'Closer' }).click()
  await rests(page)
  const after = (await box(page, key).boundingBox())!
  expect(after.width).toBeGreaterThan(before.width * 1.5)
  const room = (await page.locator('[data-map-picture]').boundingBox())!
  expect(Math.abs(after.x + after.width / 2 - room.x - room.width / 2)).toBeLessThan(room.width / 4)
  expect(Math.abs(after.y + after.height / 2 - room.y - room.height / 2)).toBeLessThan(room.height / 4)
  // the same with the keys, from the box that has the keyboard
  await page.getByRole('button', { name: 'Fit: show everything' }).click()
  await rests(page)
  await box(page, key).focus()
  for (let n = 0; n < 4; n++) await page.keyboard.press('+')
  await rests(page)
  await expect(box(page, key)).toBeFocused()
  await expect(box(page, key)).toBeInViewport({ ratio: 0.9 })
})

test('who wants less movement is there at once, and with colours of their own everything is still seen', async ({ page, browserName }) => {
  await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' })
  await open(page)
  const before = (await box(page, 'object/order').boundingBox())!
  await page.getByRole('button', { name: 'Closer' }).click()
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  expect((await box(page, 'object/order').boundingBox())!.width).toBeGreaterThan(before.width * 1.3)
  // a pressed button has the two colours that the theme of the person has for what is chosen: the made-up themes of Firefox and WebKit
  // have white on a light blue there, which is not ours to change
  await expectNoSeriousViolations(page, browserName === 'chromium' ? {} : { allow: [{ rule: 'color-contrast', selector: '[aria-pressed="true"], [aria-pressed="true"] *' }] })
})

test('@speed 500 entries are drawn within a second and move smoothly, and the list of 1,000 is there within a second', async ({ page, browserName }) => {
  // the numbers count for one browser that has the machine to itself; the others say that it works at all
  const counts = browserName === 'chromium' && test.info().config.workers === 1
  // from the answer until what it brought has been on the screen for one picture
  await page.addInitScript(() => {
    const look = (): void => {
      const answer = performance.getEntriesByName('company-map-answer')[0]
      if (answer && document.querySelector('[data-stop], [data-list-row]')) requestAnimationFrame((now) => Object.assign(window, { drawnAfter: Math.round(now - answer.startTime) }))
      else requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  })
  const drawnAfter = async (): Promise<number> => (await page.waitForFunction(() => (window as unknown as { drawnAfter?: number }).drawnAfter)).jsonValue() as Promise<number>
  const firsts: number[] = []
  for (let i = 0; i < (counts ? 20 : 2); i++) {
    await page.goto('/dev/map?sample=500')
    firsts.push(await drawnAfter())
  }
  const { x, y } = await middle(page.locator('[data-map-picture]'))
  await page.mouse.move(x, y)
  const frames = page.evaluate(() => new Promise<number[]>((done) => {
    const all: number[] = []
    const next = (now: number): void => { all.push(now); if (now - all[0]! < 1_500) requestAnimationFrame(next); else done(all.slice(1).map((at, i) => at - all[i]!)) }
    requestAnimationFrame(next)
  }))
  await page.mouse.down()
  for (let i = 0; i < 90; i++) await page.mouse.move(x + 150 * Math.sin(i / 8), y + 100 * Math.cos(i / 8))
  await page.mouse.up()
  const took = await frames
  const perSecond = Math.round(1_000 / (took.reduce((sum, one) => sum + one, 0) / took.length))
  await open(page, 'sample=1000&view=list')
  await expect(page.locator('[data-list-row]')).toHaveCount(200)
  const list = await drawnAfter()
  firsts.sort((a, b) => a - b)
  const p95 = firsts[Math.min(firsts.length - 1, Math.floor(firsts.length * 0.95))]!
  console.log(`[company map] 500 entries: first picture p95 ${p95} ms of ${firsts.length}, ${perSecond} pictures a second while it moves; list of 1,000: ${list} ms`)
  if (!counts) return
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  expect(perSecond).toBeGreaterThanOrEqual(50)
  expect(list).toBeLessThan(1_000)
})

test('on paper the map stands alone on its sheet', async ({ page }) => {
  await open(page)
  await page.evaluate(() => { window.print = () => { document.documentElement.dataset.printed = String(document.querySelectorAll('.company-map-sheet img').length) } })
  await page.getByRole('button', { name: 'Take along' }).click()
  await page.getByRole('menuitem', { name: 'Print' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-printed', '1')
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.company-map-sheet img')).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Find an entry' })).toBeHidden()
  await page.emulateMedia({ media: 'screen' })
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await expect(page.locator('.company-map-sheet')).toHaveCount(0)
})
