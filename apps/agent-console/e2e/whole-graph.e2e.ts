/**
 * All facts of a knowledge base in one view (KNW-5, #2159): the picture that opens where somebody comes closer, the same as a table, the filters for both, the shortest way, what somebody should look
 * at, and all of it to take along. What the Runtime does behind it is in `packages/agent-runtime/src/knowledge-facts/whole/__tests__`.
 */
import { readFile } from 'node:fs/promises'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { button, FACT_AREA, factsOf, KINDS, main, PLANT, PLANT_FACTS } from './support/facts.ts'
import { listen } from './support/heard.ts'
import { canvas, chosen, FACTS_OF_PLANT, field, find, looks, madePlant, menu, picture, PLANT_KINDS, press, rests, tip, under, WHOLE } from './support/whole-graph.ts'

const PLANT_BASE = { ...madePlant(), map: PLANT_KINDS }
const COUNT = new Intl.NumberFormat('en').format(FACTS_OF_PLANT)

test('somebody opens the graph, goes into the suppliers, finds two that are the same, joins them, and looks again', async ({ page, context, bench }) => {
  const { get } = await factsOf(bench, context, page, { ...PLANT_BASE, path: '/facts' })
  await expect(main(page)).toContainText(`${COUNT} facts`)
  await main(page).getByRole('radio', { name: 'Whole graph' }).check()
  await rests(page)
  // the kinds, and how they hang together
  await expect(picture(page)).toHaveAttribute('data-circles', '7')
  await expect(picture(page)).toHaveAttribute('data-lines', '9')
  await expectAccessible(page)
  await press(page, 'Supplier')
  await expect(chosen(page).getByRole('heading')).toHaveText('Supplier')
  await expect(chosen(page)).toContainText('30 things')
  // each of the 30 is a circle now, in the one of its kind
  await expect(picture(page)).toHaveAttribute('data-circles', '37')
  await expect(picture(page).getByRole('navigation', { name: 'Where you are' })).toHaveText('Everything›Supplier')
  await under(page, 'Northwind lamps')
  await under(page, 'Northwind lamps GmbH')

  await expect(looks(page, 'pairs')).toContainText('Two that are probably the same1')
  await looks(page, 'pairs').getByRole('button').click()
  await expect(looks(page, 'pairs')).toContainText('“Northwind lamps” and “Northwind lamps GmbH”')
  await expectAccessible(page)
  await looks(page, 'pairs').getByRole('button', { name: 'The same', exact: true }).click()
  await expect(looks(page, 'pairs')).toContainText('are the same now.')
  // the picture is counted anew, and nobody has to load the page
  await expect(picture(page)).toHaveAttribute('data-circles', '36')
  await expect(chosen(page)).toContainText('29 things')
  await expect(looks(page, 'pairs')).toContainText('Two that are probably the same0')
  expect((await get()).counts).toMatchObject({ approved: FACTS_OF_PLANT, pairs: 0 })
  // and somebody who has pressed too early takes it back
  await looks(page, 'pairs').getByRole('button', { name: 'Undo' }).click()
  await expect(picture(page)).toHaveAttribute('data-circles', '37')
})

test('with the mouse: what is under it, coming closer by a press, a wheel and a button, moving, and back to everything', async ({ page, context, bench }) => {
  await factsOf(bench, context, page, { ...PLANT_BASE, path: WHOLE })
  await rests(page)
  const all = await canvas(page).evaluate((one) => (one as HTMLCanvasElement).toDataURL())
  const seen = (): Promise<string> => canvas(page).evaluate((one) => (one as HTMLCanvasElement).toDataURL())
  await under(page, 'Order')
  await expect(tip(page)).toHaveText('Order300 things900 facts')
  // a line says from what to what
  await under(page, 'Order is placed with Supplier', [20, 7])
  await expect(tip(page)).toContainText('300 facts')
  await page.mouse.move(5, 5)
  await expect(tip(page)).toHaveCount(0)

  // the wheel moves the page, as everywhere, until somebody has pressed into the picture
  await page.setViewportSize({ width: 1280, height: 620 })
  await rests(page)
  const before = await seen()
  await canvas(page).hover()
  await page.mouse.wheel(0, 200)
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(50)
  await page.mouse.move(5, 5)
  await rests(page)
  expect(await seen()).toBe(before)
  await page.evaluate(() => scrollTo(0, 0))
  await page.setViewportSize({ width: 1280, height: 900 })
  await rests(page)

  await press(page, 'Order')
  await expect(picture(page)).toHaveAttribute('data-open', '1')
  const inside = await seen()
  await page.mouse.wheel(0, -300)
  await rests(page)
  expect(await page.evaluate(() => scrollY)).toBe(0)
  expect(await seen()).not.toBe(inside)
  // moving it with the button held down presses nothing
  const what = await chosen(page).getByRole('heading').textContent()
  const { x, y, width, height } = (await canvas(page).boundingBox())!
  await page.mouse.move(x + width / 2, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + width / 2 + 90, y + height / 2 + 40, { steps: 4 })
  await page.mouse.up()
  await expect(chosen(page).getByRole('heading')).toHaveText(what!)

  await button(page, 'Everything').last().click()
  await page.mouse.move(5, 5)
  await rests(page)
  await expect(picture(page)).toHaveAttribute('data-open', '0')
  await button(page, 'Come closer').click()
  await rests(page)
  expect(await seen()).not.toBe(all)
  await button(page, 'Go farther away').click()
  await rests(page)
  // a group of things opens too: the orders of one supplier
  await press(page, 'Order')
  await press(page, /^Around (Supplier \d\d|Northwind lamps)$/)
  await expect(picture(page)).toHaveAttribute('data-open', '2')
  await under(page, /^Order 8\d{3}$/)
  await expect(picture(page).getByRole('navigation', { name: 'Where you are' })).toHaveText(/^Everything›Order›Around /)
  await picture(page).getByRole('navigation').getByRole('button', { name: 'Order' }).click()
  await rests(page)
  await expect(picture(page).getByRole('navigation', { name: 'Where you are' })).toHaveText('Everything›Order')
})

test('whoever can press and not pull reaches every part: coming closer goes to what is chosen (WCAG 2.5.7)', async ({ page, context, bench }) => {
  await factsOf(bench, context, page, { ...PLANT_BASE, path: WHOLE })
  await rests(page)
  const fromMiddle = async ([at, down]: [number, number]): Promise<number> => {
    const { x, y, width, height } = (await canvas(page).boundingBox())!
    return Math.hypot(at - x - width / 2, down - y - height / 2)
  }
  /** Then the mouse is in the middle of the picture. */
  const closer = async (times: number): Promise<void> => {
    for (let n = 0; n < times; n++) await button(page, 'Come closer').click()
    await rests(page)
    await canvas(page).hover()
  }
  // a line: what is seen of it comes to the middle
  const before = await under(page, 'Order is placed with Supplier', [20, 7])
  expect(await fromMiddle(before)).toBeGreaterThan(40)
  await page.mouse.click(...before)
  await expect(chosen(page).getByRole('heading')).toContainText('is placed with')
  await closer(1)
  await expect(tip(page)).toContainText('Order is placed with Supplier')
  // a thing at the edge of its kind
  await button(page, 'Everything').last().click()
  await rests(page)
  await press(page, 'Supplier')
  await rests(page)
  await page.mouse.click(...(await under(page, 'Northwind lamps GmbH')))
  await expect(chosen(page).getByRole('heading')).toHaveText('Northwind lamps GmbH')
  await closer(3)
  await expect(tip(page)).toContainText('Northwind lamps GmbH')
})

test('with the keyboard alone: into a kind, from thing to thing, its facts, and out again, and each step is read out', async ({ page, context, bench }) => {
  await listen(context)
  await factsOf(bench, context, page, { ...PLANT_BASE, path: WHOLE })
  await rests(page)
  const heard = (): Promise<string[]> => page.evaluate(() => (globalThis as unknown as { heardByEar: Array<{ by: string; text: string }> }).heardByEar.filter(({ by }) => by === 'voice').map(({ text }) => text))
  await field(page).focus()
  await expect(field(page)).toHaveAccessibleDescription(/arrow keys/i)
  await page.keyboard.press('ArrowRight')
  // the largest one comes first
  await expect(chosen(page).getByRole('heading')).toHaveText('Order')
  await expect.poll(heard).toContain('Order, 300 things, 900 facts')
  // the arrows come to every kind
  const names = new Set<string>()
  for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowUp', 'ArrowLeft', 'ArrowLeft']) {
    await page.keyboard.press(key)
    names.add((await chosen(page).getByRole('heading').textContent())!)
  }
  expect(names.size).toBeGreaterThanOrEqual(6)
  await button(page, 'Everything').last().click()
  await field(page).focus()
  while ((await chosen(page).getByRole('heading').textContent()) !== 'Unit') await page.keyboard.press(['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'][Math.floor(Math.random() * 4)]!)
  await page.keyboard.press('Enter')
  // the first thing of it is chosen as soon as it is open
  await expect(chosen(page).getByRole('heading')).toHaveText(/^U-\d+$/)
  await expect(picture(page)).toHaveAttribute('data-circles', '27')
  await rests(page)
  await page.keyboard.press('ArrowLeft')
  await expect(chosen(page).getByRole('heading')).toHaveText(/^U-\d+$/)
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(chosen(page).getByRole('heading')).toHaveText('Unit')
  await rests(page)
  await expect(picture(page)).toHaveAttribute('data-open', '0')
  await page.keyboard.press('Escape')
  await expect(chosen(page)).toHaveCount(0)
  await page.keyboard.press('+')
  await page.keyboard.press('-')
  await page.keyboard.press('0')
  await rests(page)

  // from a thing one goes on to its facts, and back comes to the same picture
  await page.keyboard.press('ArrowRight')
  while ((await chosen(page).getByRole('heading').textContent()) !== 'Country') await page.keyboard.press(['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'][Math.floor(Math.random() * 4)]!)
  await page.keyboard.press('Enter')
  await expect(chosen(page).getByRole('heading')).toHaveText('Norway')
  await page.keyboard.press('Enter')
  await expect(main(page).locator('[data-around]').getByRole('heading', { level: 2 })).toHaveText('What the documents say about Country Norway')
  await page.goBack()
  await rests(page)
  await expect(picture(page)).toHaveAttribute('data-circles', '7')
})

test('the filters take away in the picture and in the table alike, the address can be sent to somebody else, and Back leads to the view before', async ({ page, context, bench }) => {
  const { at } = await factsOf(bench, context, page, { ...PLANT_BASE, path: WHOLE })
  await rests(page)
  await menu(page, 'Kind: all').click()
  await main(page).getByRole('checkbox', { name: 'Supplier' }).check()
  await expect(picture(page)).toHaveAttribute('data-circles', '3')
  await expect(picture(page)).toHaveAttribute('data-lines', '2')
  await expect(menu(page, 'Kind: Supplier')).toBeVisible()
  await main(page).getByRole('checkbox', { name: 'Person' }).check()
  await expect(menu(page, 'Kind: 2')).toBeVisible()
  await page.keyboard.press('Escape')
  await menu(page, 'Relation: all').click()
  await main(page).getByRole('checkbox', { name: 'Order was ordered by Person' }).check()
  await page.keyboard.press('Escape')
  await expect(picture(page)).toHaveAttribute('data-lines', '1')
  await menu(page, 'Document').click()
  await main(page).getByRole('searchbox', { name: 'Look for a document' }).fill('june')
  await main(page).getByRole('button', { name: 'Order book, June' }).click()
  await expect(menu(page, 'Document: orders-june')).toBeVisible()
  await menu(page, /^Approved/).click()
  await main(page).getByRole('radio', { name: 'Waiting for a person' }).check()
  await expect(main(page)).toContainText('No fact fits these filters.')
  await main(page).getByRole('radio', { name: 'Approved by a rule' }).check()
  await expect(picture(page)).toBeVisible()
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await menu(page, 'Time').click()
  await main(page).getByRole('radio', { name: 'Last 7 days' }).check()
  // typed key by key, its years 2, 20 and 202 lie before the first day: they stay in the field, and the picture waits for the whole day
  const [to, asked] = [main(page).getByLabel('To this day'), (name: string) => new URL(page.url()).searchParams.get(name)]
  const [since, today] = [asked('since')!, (await to.getAttribute('max'))!]
  const shown = new Set<string | null>()
  page.on('framenavigated', () => shown.add(asked('until')))
  await to.focus()
  // the month comes first in the field of this browser
  await page.keyboard.type(today.slice(5).replace('-', '') + today.slice(0, 4))
  await expect(to).toHaveValue(today)
  await expect.poll(() => asked('until')).toBe(today)
  expect([...shown]).toEqual([today])
  await main(page).getByRole('radio', { name: 'Last 7 days' }).check()
  await expect(to).toHaveValue('')
  await expect.poll(() => [asked('since'), asked('until')]).toEqual([since, null])
  await page.keyboard.press('Escape')
  await expect(picture(page)).toBeVisible()

  const { search } = new URL(page.url())
  expect([...new URLSearchParams(search).keys()].sort()).toEqual(['confirmed', 'document', 'kind', 'link', 'since', 'view'])
  // the table has the same numbers, and a press on one shows these facts
  await main(page).getByRole('radio', { name: 'As a table' }).check()
  const table = main(page).locator('[data-list]')
  await expect(table).toContainText('158 things · 150 facts')
  await expect(table.getByRole('row').filter({ hasText: 'Order' })).toContainText('150')
  await expectAccessible(page)
  await main(page).getByRole('radio', { name: 'Relations' }).check()
  await expect(table.getByRole('row')).toHaveCount(2)
  await table.getByRole('link', { name: 'was ordered by' }).click()
  await expect(table).toContainText('150 facts')
  await expect(table.locator('[data-fact]').first()).toContainText('was ordered by')
  await expectAccessible(page)
  // whoever gets the address sees the same
  const address = page.url()
  const other = await context.newPage()
  await other.goto(address)
  await expect(main(other).locator('[data-list=facts]')).toContainText('150 facts')
  await other.close()
  await page.goBack()
  await expect(main(page).locator('[data-list=relations]')).toBeVisible()
  await page.goBack()
  await page.goBack()
  await expect(picture(page)).toBeVisible()
  await button(page, 'Show everything').click()
  await expect(picture(page)).toHaveAttribute('data-circles', '7')
  // an address that is written wrong is one without the wrong words
  await page.goto(`${at}/facts?view=whole&sure=700&since=yesterday&thing=nobody&confirmed=maybe`)
  await expect(picture(page)).toHaveAttribute('data-circles', '7')
  await page.goto(`${at}/facts?view=whole&kind=nothing`)
  await expect(main(page)).toContainText('No fact fits these filters.')
  await button(page, 'Show everything').first().click()
  await expect(picture(page)).toHaveAttribute('data-circles', '7')
})

test('the table has every thing and every fact: looked for, sorted, by its kind and page after page', async ({ page, context, bench }) => {
  await factsOf(bench, context, page, { ...PLANT_BASE, path: '/facts?view=table' })
  const table = main(page).locator('[data-list]')
  await expect(table).toContainText(`455 things · ${COUNT} facts`)
  await table.getByRole('link', { name: 'Supplier' }).click()
  await expect(table).toContainText('30 things')
  await expect(main(page).getByRole('combobox', { name: 'Kind of thing' })).toHaveValue('supplier')
  await main(page).getByRole('combobox', { name: 'Order' }).selectOption('By name')
  await expect(table.getByRole('row').nth(1)).toContainText('Northwind lamps')
  await main(page).getByRole('combobox', { name: 'Kind of thing' }).selectOption('all')
  await expect(table).toContainText('455 things')
  const names: string[] = []
  for (;;) {
    names.push(...(await table.getByRole('row').getByRole('link').allTextContents()))
    const next = main(page).getByRole('button', { name: 'Next' })
    if (await next.isDisabled({ timeout: 500 }).catch(() => true)) break
    const before = page.url()
    await next.click()
    await expect.poll(() => page.url()).not.toBe(before)
    await expect(table.getByRole('row').nth(1)).not.toContainText(names.at(-1)!)
    await expect(table.locator('[data-not-yet]')).toHaveCount(0)
  }
  expect([names.length, new Set(names).size]).toEqual([455, 455])
  await page.goto(page.url().replace(/&after=[^&]*/, ''))
  await main(page).getByRole('searchbox', { name: 'Look for a thing' }).fill('hall 3')
  await expect(table).toContainText('1 thing')
  await table.getByRole('link', { name: 'Hall 3' }).click()
  await expect(main(page).locator('[data-around]').getByRole('heading', { level: 2 })).toHaveText('What the documents say about Building Hall 3')
  await page.goBack()
  await expect(main(page).getByRole('searchbox', { name: 'Look for a thing' })).toHaveValue('hall 3')
  // a fact opens its document at the place
  await main(page).getByRole('radio', { name: 'Facts', exact: true }).check()
  await expect(table).toContainText(`${COUNT} facts`)
  await table.locator('[data-fact]').first().getByRole('link').last().click()
  await expect(main(page).locator('[data-marked]')).toContainText('This is the place.')
})

test('a thing is found and flown to, and the shortest way between two is said and marked', async ({ page, context, bench }) => {
  await factsOf(bench, context, page, { facts: PLANT_FACTS, path: WHOLE })
  await rests(page)
  await find(page, 'P-20', 'Pump')
  await expect(chosen(page).getByRole('heading')).toHaveText('P-20')
  await rests(page)
  // it lies in the middle, and is named there
  const { x, y, width, height } = (await canvas(page).boundingBox())!
  await page.mouse.move(x + width / 2, y + height / 2)
  await expect(tip(page)).toHaveText('P-20Pump3 facts')
  await button(page, 'A way from here').click()
  const end = main(page).getByRole('searchbox', { name: 'To' })
  await end.fill('4712')
  await main(page).getByRole('button', { name: /^4712 / }).click()
  const way = main(page).locator('[data-way]')
  await expect(way).toContainText('Shortest way: P-20 → P-18 → U-9 → 4712')
  await expect(way).toContainText('3 facts join them.')
  await expect(way.getByRole('listitem')).toHaveText([/^Pump P-20 replaces Pump P-18/, /^Pump P-18 is built into Unit U-9/, /^Order 4712 waits for Unit U-9/])
  await rests(page)
  await expectAccessible(page)
  // a filter that takes a step away takes the way away
  await menu(page, 'Relation: all').click()
  await main(page).getByRole('checkbox', { name: 'Pump is built into Unit' }).check()
  await expect(way).toContainText('Perhaps a filter leaves it out.')
  await page.keyboard.press('Escape')
  await button(page, 'Show everything').click()
  await expect(way).toHaveAttribute('data-way', '3')
  // it stands in the address
  await page.reload()
  await expect(way).toContainText('Shortest way: P-20 → P-18 → U-9 → 4712')
  await main(page).locator('[data-end=end]').getByRole('button').click()
  await expect(way).toHaveCount(0)
  await end.fill('P-20')
  await main(page).getByRole('button', { name: /^P-20 / }).click()
  await expect(way).toContainText('Both are the same thing.')
  // somebody looks for another thing while a way is there, and for the same one twice
  await find(page, '4711', 'Order')
  await expect(chosen(page).getByRole('heading')).toHaveText('4711')
  await button(page, 'Everything').last().click()
  await rests(page)
  await expect(picture(page)).toHaveAttribute('data-open', '0')
  await find(page, '4711', 'Order')
  await expect(picture(page)).not.toHaveAttribute('data-open', '0')
  await find(page, 'Nordwerk', 'Supplier')
  await expect(page).toHaveURL(/thing=\d+/)
})

test('what somebody should look at: alone, against each other and only one of its kind, each with the way to where it is put right', async ({ page, context, bench }) => {
  const { id, at } = await factsOf(bench, context, page, { ...PLANT_BASE, path: WHOLE })
  await rests(page)
  await expect(looks(page, 'contradictions')).toContainText('1')
  await looks(page, 'contradictions').getByRole('button').click()
  await expect(looks(page, 'contradictions')).toContainText('Pump P-101 “is built into”: 2 things, and there can be only one')
  await looks(page, 'contradictions').getByRole('button', { name: 'P-101' }).click()
  await expect(chosen(page).getByRole('heading')).toHaveText('P-101')
  await looks(page, 'contradictions').getByRole('link', { name: 'Show its facts' }).click()
  const around = main(page).locator('[data-around]')
  await expect(around).toContainText('What the documents say about Pump P-101')
  // the fact that is not true goes out, and the picture says so at once
  await around.locator('[data-fact]').filter({ hasText: 'U-9' }).getByRole('button', { name: 'Not true' }).click()
  await expect(around).toContainText('Taken out of the answers')
  await page.goBack()
  await expect(looks(page, 'contradictions')).toContainText('0')
  await expect(looks(page, 'contradictions').getByRole('button')).toHaveCount(0)

  await looks(page, 'single').getByRole('button').click()
  await expect(looks(page, 'single')).toContainText('Country: Country Norway')
  await expect(looks(page, 'single').getByRole('link')).toHaveAttribute('href', /\/facts\/kinds$/)
  // a thing of which only a fact that waits says something
  await bench.tell('facts', { area: 'almanack', base: id, isWaiting: true })
  await page.goto(at + WHOLE)
  await expect(main(page)).toContainText('There is no approved fact yet, or none that you may see.')
  await page.goto(`${at}/facts?view=whole&confirmed=no`)
  await expect(picture(page)).toHaveAttribute('data-circles', '7')
  await looks(page, 'alone').getByRole('button').click()
  await expect(looks(page, 'alone')).toContainText('No approved fact says anything about these.')
  await looks(page, 'alone').getByRole('link', { name: 'Decide about it' }).first().click()
  await expect(main(page).getByRole('checkbox').first()).toBeVisible()
})

test('it is taken along as a picture and as files, with the same facts as the table', async ({ page, context, bench }) => {
  await factsOf(bench, context, page, { ...PLANT_BASE, path: `${WHOLE}&link=delivers,built-into` })
  await rests(page)
  const saved = async (press: () => Promise<void>): Promise<{ name: string; bytes: Buffer }> => {
    await menu(page, 'Save as').click()
    const [file] = await Promise.all([page.waitForEvent('download'), press()])
    return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) }
  }
  const png = await saved(() => button(page, 'Picture as you see it (PNG)').click())
  expect(png.name).toMatch(/^facts-.*\.png$/)
  expect(png.bytes.subarray(1, 4).toString()).toBe('PNG')
  // twice as fine as the picture on the page, with its name below it
  const box = (await canvas(page).boundingBox())!
  expect([png.bytes.readUInt32BE(16), png.bytes.readUInt32BE(20) > box.height * 2]).toEqual([Math.round(box.width * 2), true])

  const json = await saved(() => main(page).getByRole('link', { name: 'Everything with its words (JSON)' }).click())
  const { count, things, facts } = JSON.parse(json.bytes.toString()) as { count: number; things: unknown[]; facts: Array<{ link: string }> }
  await main(page).getByRole('radio', { name: 'As a table' }).check()
  await expect(main(page).locator('[data-list]')).toContainText(`${things.length} things · ${count} facts`)
  expect([facts.length, new Set(facts.map(({ link }) => link))]).toEqual([count, new Set(['delivers', 'built-into'])])
  // a table is no picture
  await menu(page, 'Save as').click()
  await expect(button(page, 'Picture as you see it (PNG)')).toHaveCount(0)
  await page.keyboard.press('Escape')
  const graphml = await saved(() => main(page).getByRole('link', { name: 'Nodes and relations (GraphML)' }).click())
  expect(graphml.bytes.toString().match(/<edge /g)).toHaveLength(count)
  expect(graphml.bytes.toString().match(/<node /g)).toHaveLength(things.length)
})

test('as soon as a model has read everything, the picture has the facts that the number above it counts', async ({ page, context, bench }) => {
  const isView = (url: URL) => url.pathname.endsWith('/facts')
  let isRead = false
  await context.route(isView, async (route) => {
    if (isRead || route.request().resourceType() === 'document') return route.continue()
    const answer = await route.fetch()
    await route.fulfill({ response: answer, json: { ...(await answer.json()), readings: [{ number: 1, state: 'open', documents: 3, documentsRead: 1 }] } })
  })
  const { id } = await factsOf(bench, context, page, { path: WHOLE, facts: PLANT_FACTS.filter(({ document }) => document === 'parts-list') })
  await rests(page)
  await expect(picture(page)).toHaveAttribute('data-circles', '2')
  await bench.tell('facts', { area: FACT_AREA, base: id, ...KINDS, facts: PLANT_FACTS })
  await expect(main(page)).toContainText(`${PLANT_FACTS.length} facts`)
  await expect(picture(page)).toHaveAttribute('data-circles', '2')
  isRead = true
  await expect(picture(page)).toHaveAttribute('data-circles', '4')
})

test('one fact, one thing more, and none: the page says what comes first, and a small graph is a picture too', async ({ page, context, bench }) => {
  const { at } = await factsOf(bench, context, page, { changes: [PLANT], facts: PLANT_FACTS.slice(0, 1), path: WHOLE })
  await rests(page)
  await expect(picture(page)).toHaveAttribute('data-circles', '2')
  await expect(picture(page)).toHaveAttribute('data-lines', '1')
  await expect(main(page)).toContainText('1 fact')
  await under(page, 'Pump')
  await page.goto(`${at}/facts?view=table&list=facts`)
  await expect(main(page).locator('[data-fact]')).toHaveCount(1)
  // with no fact at all there is no other view to choose
  const empty = await factsOf(bench, context, page, { path: WHOLE })
  await expect(main(page)).toContainText('Questions that need several documents')
  await expect(main(page).getByRole('radio', { name: 'Whole graph' })).toHaveCount(0)
  expect(empty.at).not.toBe(at)
})
