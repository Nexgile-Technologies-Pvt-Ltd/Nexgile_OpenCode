/** What can go wrong with the whole graph of a knowledge base in daily work (KNW-5, #2159): rights, a Runtime that is slow or makes a mistake, two tabs, very many facts, odd shapes, and somebody who wants less movement. */
import { readFile } from 'node:fs/promises'
import type { Page, Route } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { BASE_AREA, madeBase } from './support/bases.ts'
import { expect, test } from './support/bench.ts'
import { button, dialog, FACT_AREA, fact, factsOf, KINDS, main, PLANT, PLANT_FACTS } from './support/facts.ts'
import { fits } from './support/fits.ts'
import { signInEnds } from './support/sign-in-ends.ts'
import { canvas, chosen, FACTS_OF_PLANT, find, looks, madePlant, menu, picture, PLANT_KINDS, press, rests, under, WHOLE } from './support/whole-graph.ts'

const FIRST = /\/facts\/whole(\?(?!.*(open|thing)=).*)?$/
const DEEP = /\/facts\/whole\?.*(open|thing)=/
const LOOKS = /\/facts\/whole\/looks$/
const NO = { status: 500, json: { error: { code: 'internal', message: 'No.', requestId: 'r-9' } } }
const late = (ms: number) => async (route: Route): Promise<void> => {
  await new Promise((done) => setTimeout(done, ms))
  await route.fallback()
}

test('who sees what: two people see different numbers and no hint of what is left out, whoever only searches decides nothing, and an area without the part has no such page', async ({ context, page, bench, browser }) => {
  const words = ['Order 4799 waits for unit U-7.', 'Order 4799 waits for unit U-9.', 'Supplier Zeta delivers pump P-20.', 'Supplier Zeta Inc delivers pump P-20.']
  const secret = { key: 'secret', title: 'For the board', text: `# For the board\n\n${words.join('\n\n')}`, readers: ['role:board'] }
  const facts = [
    ...PLANT_FACTS, fact('secret', ['order', '4799'], 'waits-for', ['unit', 'U-7'], words[0]!), fact('secret', ['order', '4799'], 'waits-for', ['unit', 'U-9'], words[1]!),
    fact('secret', ['supplier', 'Zeta'], 'delivers', ['part', 'P-20'], words[2]!), fact('secret', ['supplier', 'Zeta Inc'], 'delivers', ['part', 'P-20'], words[3]!),
  ]
  const { at } = await factsOf(bench, context, page, { changes: [[...PLANT, secret]], facts, path: WHOLE })
  const other = await browser.newContext({ acceptDownloads: true })
  await bench.signInAs(other, 'Bea Board', { [FACT_AREA]: ['support', 'board'] })
  const theirs = await other.newPage()
  await theirs.goto(at + WHOLE)
  const seen: Record<string, unknown> = {}
  for (const [who, one] of [['Ada', page], ['Bea', theirs]] as const) {
    await rests(one)
    await under(one, 'Order')
    const orders = await picture(one).locator('.pointer-events-none').innerText()
    await main(one).getByRole('radio', { name: 'As a table' }).check()
    const table = main(one).locator('[data-list]')
    await expect(table).toContainText(/\d+ facts/)
    const all = /\d+ things · \d+ facts/.exec(await table.innerText())![0]
    await menu(one, 'Save as').click()
    const [file] = await Promise.all([one.waitForEvent('download'), main(one).getByRole('link', { name: /JSON/ }).click()])
    const saved = await readFile(await file.path(), 'utf8')
    seen[who] = [orders.split('\n').filter(Boolean), all, JSON.parse(saved).facts.length, /4799|Zeta|secret|For the board/.test(saved), await looks(one, 'pairs').innerText().then((text) => text.replaceAll(/\s+/g, ' '))]
  }
  expect(seen).toEqual({
    Ada: [['Order', '2 things', '2 facts'], '8 things · 7 facts', 7, false, 'Two that are probably the same 1 Join'],
    Bea: [['Order', '3 things', '4 facts'], '11 things · 11 facts', 11, true, 'Two that are probably the same 2 Look'],
  })
  // Bea looks and decides nothing
  await looks(theirs, 'pairs').getByRole('button').click()
  await expect(looks(theirs, 'pairs').getByRole('link', { name: 'All names' })).toBeVisible()
  await expect(main(theirs).getByRole('button', { name: /^(The same|Two things|Not true)$/ })).toHaveCount(0)

  // the address of a thing that only the board knows says no more than one of a thing that nobody knows
  await theirs.goto(at + WHOLE)
  await rests(theirs)
  await find(theirs, '4799', 'Order')
  await expect(theirs).toHaveURL(/thing=\d+/)
  const hidden = /thing=(\d+)/.exec(theirs.url())![1]!
  const said: string[] = []
  for (const thing of [hidden, '999999999']) {
    await page.goto(`${at}${WHOLE}&thing=${thing}`)
    await expect(main(page)).toContainText('This thing is not among the facts that you have chosen.')
    await rests(page)
    // the number itself, and not a figure of it in the name of the base, which is made up anew each time
    said.push((await main(page).innerText()).replaceAll(new RegExp(`\\b${thing}\\b`, 'g'), ''))
  }
  expect(said[0]).toBe(said[1])
  await menu(page, 'Find a thing').click()
  await page.locator('main details[open] input[type=search]').fill('4799')
  await expect(page.locator('main details[open]')).toContainText('Among these facts nothing has such a name.')

  // an area without the part for facts, also where every part is on
  await bench.asWritten(BASE_AREA)
  const without = await madeBase(bench, { title: 'Without', changes: [[PLANT[0]!]] })
  await bench.signInAs(other, 'Bea Board', { [BASE_AREA]: ['administrator'] })
  for (const place of [WHOLE, '/facts?view=table']) {
    await theirs.goto(`${bench.address}/areas/${BASE_AREA}/knowledge-bases/${without}${place}`)
    await expect(main(theirs)).toContainText('There is no such page')
    // and the base of the other area is not there for somebody who has no role in it
    await theirs.goto(at + place)
    await expect(theirs.getByText(/There is no such|not there|no such page/i).first()).toBeVisible()
    await expect(theirs.locator('body')).not.toContainText('P-20')
  }
  await other.close()
})

test('a mistake of the Runtime, a broken line and slow answers: one sentence and a way to ask again, and what stood there stays', async ({ page, context, bench }) => {
  test.slow()
  const { at } = await factsOf(bench, context, page, { facts: PLANT_FACTS, path: '/facts' })
  await page.route(FIRST, (route) => route.fulfill(NO))
  await page.route(LOOKS, (route) => route.fulfill(NO))
  await main(page).getByRole('radio', { name: 'Whole graph' }).check()
  // the picture and the list beside it each say it, and each asks again alone
  await expect(main(page).getByRole('alert')).toHaveCount(2)
  await expect(main(page).getByRole('alert').first()).toContainText('r-9')
  await expectAccessible(page)
  await page.unrouteAll()
  await button(page, 'Try again').first().click()
  await rests(page)
  await expect(picture(page)).toHaveAttribute('data-circles', '4')
  await button(page, 'Try again').click()
  await expect(looks(page, 'pairs')).toBeVisible()
  await expect(main(page).getByRole('alert')).toHaveCount(0)

  // coming closer goes wrong: the picture of before stays
  await page.route(DEEP, (route) => route.fulfill(NO))
  await press(page, 'Order')
  await expect(main(page).getByRole('alert')).toContainText('r-9')
  await expect(picture(page)).toHaveAttribute('data-circles', '4')
  await page.unrouteAll()
  await button(page, 'Try again').click()
  await expect(picture(page)).toHaveAttribute('data-circles', '6')
  await expect(main(page).getByRole('alert')).toHaveCount(0)

  // each answer takes five seconds, and each part says that something is on its way
  await page.route(/\/facts\/whole/, late(5_000))
  await page.goto(at + WHOLE)
  await expect(main(page).locator('[data-not-yet]').first()).toBeVisible()
  await expect(main(page)).toContainText('Loading')
  await expect(picture(page)).toBeVisible({ timeout: 20_000 })
  await rests(page)
  await menu(page, 'Find a thing').click()
  await page.locator('main details[open] input[type=search]').fill('P-20')
  await expect(page.locator('main details[open] [data-not-yet]')).toBeVisible()
  await page.locator('main details[open]').getByRole('button', { name: 'P-20 Pump', exact: true }).click({ timeout: 20_000 })
  await expect(picture(page).locator('[data-not-yet]')).toBeVisible()
  await expect(chosen(page).getByRole('heading')).toHaveText('P-20', { timeout: 20_000 })
  await page.unrouteAll({ behavior: 'ignoreErrors' })

  // the line is gone: the last numbers stay, and somebody who joins two hears that it is not sure
  await page.goto(at + WHOLE)
  await rests(page)
  await looks(page, 'pairs').getByRole('button').click()
  await page.route(/\/facts\/pairs/, (route) => route.abort())
  await looks(page, 'pairs').getByRole('button', { name: 'The same', exact: true }).click()
  await expect(looks(page, 'pairs').getByRole('alert')).toBeVisible()
  await expect(picture(page)).toHaveAttribute('data-circles', '4')
  await page.unrouteAll({ behavior: 'ignoreErrors' })

  // the table says it too
  await page.route(/\/facts\/whole/, (route) => route.fulfill(NO))
  await page.goto(`${at}/facts?view=table`)
  await expect(main(page).getByRole('alert').first()).toContainText('r-9')
  await page.unrouteAll()
  await button(page, 'Try again').first().click()
  await expect(main(page).locator('[data-list]')).toContainText('8 things · 7 facts')
})

test('there is too much to count all of it, or to draw all of it: the page says that it is a part', async ({ page, context, bench }) => {
  const { at } = await factsOf(bench, context, page, { facts: PLANT_FACTS, path: '/facts' })
  const change = (more: object) => async (route: Route): Promise<void> => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, json: { ...((await answer.json()) as object), ...more } })
  }
  await page.route(/\/facts\/whole(\?|\/looks|\/things|$)/, change({ isPart: true }))
  await page.goto(at + WHOLE)
  await rests(page)
  await expect(main(page).getByText('This is only a part: there are too many facts to count all of them now.')).toHaveCount(2)
  await expectAccessible(page)
  await main(page).getByRole('radio', { name: 'As a table' }).check()
  await expect(main(page).locator('[data-list]')).toBeVisible()
  await expect(main(page).getByText('This is only a part: there are too many facts to count all of them now.')).toHaveCount(2)
  await page.unrouteAll()
  await page.route(/\/facts\/whole(\?|$)/, change({ isCrowded: true, left: { lines: 1_234, facts: 5_000 } }))
  await page.goto(at + WHOLE)
  await expect(picture(page)).toContainText('1,234 more lines, the weakest ones, are not drawn.')
  await expect(picture(page)).toContainText('Too much is near you to open all of it at once.')
})

test('pressed twice, in two tabs, loaded again in the middle, Back and Forward, and the sign-in ends: two names are joined once, and every tab shows the same', async ({ page, context, bench }) => {
  const { at, get } = await factsOf(bench, context, page, { facts: PLANT_FACTS, path: WHOLE })
  await rests(page)
  const other = await context.newPage()
  await other.goto(at + WHOLE)
  await rests(other)
  await looks(other, 'pairs').getByRole('button').click()
  await expect(looks(other, 'pairs').getByRole('button', { name: 'The same', exact: true })).toBeVisible()

  await page.bringToFront()
  await looks(page, 'pairs').getByRole('button').click()
  const signIn = await signInEnds(page)
  await looks(page, 'pairs').getByRole('button', { name: 'The same', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await signIn()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(picture(page)).toHaveAttribute('data-circles', '4')

  let sent = 0
  await page.route(/\/facts\/pairs/, async (route) => {
    if (route.request().method() === 'GET') return route.fallback()
    sent++
    return late(800)(route)
  })
  await looks(page, 'pairs').getByRole('button', { name: 'The same', exact: true }).dblclick()
  await page.keyboard.press('Enter')
  await expect(looks(page, 'pairs')).toContainText('are the same now.')
  expect([sent, (await get()).counts.pairs]).toEqual([1, 0])
  // the other tab still offers it. A press there says that somebody was faster, joins nothing twice, and its numbers are those of now
  await other.bringToFront()
  await looks(other, 'pairs').getByRole('button', { name: 'The same', exact: true }).click()
  await expect(looks(other, 'pairs').getByRole('alert')).toContainText('Somebody else was faster.')
  await expect(looks(other, 'pairs')).toContainText('Two that are probably the same0')
  expect((await get('/whole')).things).toBe(7)

  await press(other, 'Supplier')
  await expect(picture(other)).toHaveAttribute('data-circles', '5')
  await other.reload()
  await rests(other)
  await find(other, 'Nordwerk', 'Supplier')
  await expect(chosen(other).getByRole('heading')).toHaveText('Nordwerk')
  await other.reload()
  // the address knows what was found
  await expect(chosen(other).getByRole('heading')).toHaveText('Nordwerk')
  await chosen(other).getByRole('link', { name: 'Show its facts' }).click()
  await expect(main(other).locator('[data-around]')).toContainText('What the documents say about Supplier Nordwerk')
  await other.goBack()
  await expect(chosen(other).getByRole('heading')).toHaveText('Nordwerk')
  await other.goForward()
  await expect(main(other).locator('[data-around]')).toBeVisible()
})

/** So many pictures a second while somebody comes closer and goes farther away without a rest. */
const picturesASecond = (page: Page): Promise<number> =>
  canvas(page).evaluate(async (one) => {
    const { x, y, width, height } = one.getBoundingClientRect()
    const next = (): Promise<number> => new Promise((done) => requestAnimationFrame(done))
    const begun = await next()
    let [count, now] = [0, begun]
    while (now - begun < 2_000) {
      one.dispatchEvent(new WheelEvent('wheel', { deltaY: count % 40 < 20 ? -2 : 2, ctrlKey: true, cancelable: true, clientX: x + width / 2, clientY: y + height / 2 }))
      now = await next()
      count++
    }
    return (count * 1_000) / (now - begun)
  })

test('100,000 facts, and 20,000 more around one thing: there in less than two seconds, and 2,000 marks move smoothly', async ({ page, context, bench, browserName }) => {
  test.slow()
  const { id, at, api, get } = await factsOf(bench, context, page, { ...madePlant(), map: PLANT_KINDS, path: '/facts' })
  const few: number[] = []
  for (let i = 0; i < 10; i++) {
    const begun = Date.now()
    await page.goto(at + WHOLE)
    await expect(picture(page)).toHaveAttribute('data-circles', '7')
    few.push(Date.now() - begun)
  }
  await bench.tell('manyFacts', { area: FACT_AREA, base: id, count: 100_000, hub: 20_000 })
  const { facts, things } = await get('/whole')
  expect(facts).toBeGreaterThan(100_000)
  const times: Record<string, number[]> = { picture: [], table: [] }
  for (let i = 0; i < 5; i++) {
    let begun = Date.now()
    await page.goto(at + WHOLE)
    await expect(picture(page)).toHaveAttribute('data-circles', '7')
    times.picture!.push(Date.now() - begun)
    begun = Date.now()
    await page.goto(`${at}/facts?view=table&list=things&kind=pump`)
    await expect(main(page).locator('[data-list=things]').getByRole('row').nth(20)).toBeVisible()
    times.table!.push(Date.now() - begun)
  }

  // as many marks as there can be: whoever comes closer gets everything that the Runtime opens at once
  const open = PLANT_KINDS.kinds.map((kind) => kind.id)
  for (let more = 1; more > 0 && open.length < 60; ) {
    const inside = (await get(`/whole?open=${open.join()}`)).circles.filter((circle: any) => circle.opens && !circle.isOpen && circle.inside !== null)
    more = Math.min(inside.length, 60 - open.length)
    open.push(...inside.slice(0, more).map((circle: any) => circle.place))
  }
  await page.route(DEEP, (route) => route.continue({ url: `${api}/whole?open=${open.join()}` }))
  await page.goto(at + WHOLE)
  await rests(page)
  await press(page, 'Order')
  await expect(picture(page)).not.toHaveAttribute('data-open', '0')
  // so far away that nearly all of them are in sight, and near enough that nothing closes
  for (let i = 0; i < 2; i++) await button(page, 'Go farther away').click()
  await rests(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/2000-marks.png` })
  const marks = Number(await picture(page).getAttribute('data-circles')) + Number(await picture(page).getAttribute('data-lines'))
  const rates = [await picturesASecond(page), await picturesASecond(page), await picturesASecond(page)].map(Math.round)
  console.log(`      With ${FACTS_OF_PLANT} facts the picture is there after ${few.join(', ')} ms.`)
  console.log(`      ${facts} facts of ${things} things. The picture is there after ${times.picture!.join(', ')} ms, the table after ${times.table!.join(', ')} ms. ${marks} marks: ${rates.join(', ')} pictures a second`)
  expect([marks > 1_900, marks <= 2_000]).toEqual([true, true])
  expect(Math.max(...few, ...times.picture!)).toBeLessThan(2_000)
  // WebKit draws here without a graphics card, which each Safari has
  expect(Math.max(...rates)).toBeGreaterThanOrEqual(browserName === 'webkit' ? 10 : 30)
})

test('odd shapes: one fact alone, forty kinds, a single long chain, and one thing with very many around it', async ({ page, context, bench }) => {
  test.slow()
  const kind = (i: number) => ({ id: `k${i}`, title: `Kind of thing ${i}`, about: '' })
  const kinds = Array.from({ length: 40 }, (_, i) => kind(i))
  const links = kinds.slice(1).map((_, i) => ({ id: `l${i}`, title: 'comes before', back: 'comes after', from: `k${i}`, to: `k${i + 1}`, one: null, about: '' }))
  const texts = links.map((_, i) => `Part A${i} comes before part A${i + 1}.`)
  const { at } = await factsOf(bench, context, page, {
    changes: [[{ key: 'all', title: 'All kinds', text: `# All kinds\n\n${texts.join('\n\n')}` }]], map: { kinds, links }, path: WHOLE,
    facts: links.map(({ id }, i) => fact('all', [`k${i}`, `A${i}`], id, [`k${i + 1}`, `A${i + 1}`], texts[i]!)),
  })
  await rests(page)
  await expect(picture(page)).toHaveAttribute('data-circles', '40')
  await expect(picture(page)).toHaveAttribute('data-lines', '39')
  await under(page, 'Kind of thing 0')
  await under(page, 'Kind of thing 39')
  await expect(looks(page, 'single')).toContainText('Kinds with only one thing40')
  await find(page, 'A0', 'Kind of thing 0')
  await button(page, 'A way from here').click()
  const end = main(page).getByRole('searchbox', { name: 'To' })
  await end.fill('A39')
  await main(page).getByRole('button', { name: 'A39 Kind of thing 39', exact: true }).click()
  await expect(main(page).locator('[data-way]')).toHaveAttribute('data-way', /^(39|none)$/)
  await rests(page)
  await expectAccessible(page)
  await page.goto(`${at}${WHOLE}&link=l3`)
  // exactly one fact
  await expect(picture(page)).toHaveAttribute('data-circles', '2')
  await expect(picture(page)).toHaveAttribute('data-lines', '1')
  await under(page, 'Kind of thing 3 comes before Kind of thing 4', [20, 7])

  const parts = Array.from({ length: 1_000 }, (_, i) => `P-${1_000 + i}`)
  const chain = Array.from({ length: 120 }, (_, i) => `Pump C-${i} replaces pump C-${i + 1}.`)
  const changes = [[{ key: 'big', title: 'The big unit', text: `# The big unit\n\n${parts.map((part) => `Pump ${part} is built into unit BIG.`).join('\n\n')}\n\n## Chain\n\n${chain.join('\n\n')}` }]]
  await factsOf(bench, context, page, {
    changes, path: WHOLE,
    facts: [...parts.map((part) => fact('big', ['part', part], 'built-into', ['unit', 'BIG'], `Pump ${part} is built into unit BIG.`)), ...chain.map((words, i) => fact('big', ['part', `C-${i}`], 'replaces', ['part', `C-${i + 1}`], words))],
  })
  await rests(page)
  await expect(picture(page)).toHaveAttribute('data-circles', '2')
  await find(page, 'C-60', 'Pump')
  await expect(chosen(page).getByRole('heading')).toHaveText('C-60')
  await rests(page)
  await expect(chosen(page)).toContainText('2 facts')
  const { x, y, width, height } = (await canvas(page).boundingBox())!
  await page.mouse.move(x + width / 2, y + height / 2)
  await expect(picture(page).locator('.pointer-events-none')).toHaveText('C-60Pump2 facts')
  await find(page, 'BIG', 'Unit')
  await expect(chosen(page)).toContainText('1,000 facts')
  await fits(page)
})

test('no fact yet: the page says what comes first, and everything else on it still works', async ({ page, context, bench }) => {
  // nobody has read a document: that comes first, also for whoever has the address of the picture
  const { id, at } = await factsOf(bench, context, page, { facts: [], path: WHOLE })
  await expect(main(page)).toContainText('Nobody has read 4 documents for facts yet')
  await expectAccessible(page)
  // there are facts, and nobody has approved one
  await bench.tell('facts', { area: FACT_AREA, base: id, ...KINDS, facts: PLANT_FACTS, isWaiting: true })
  for (const path of [WHOLE, '/facts?view=table', '/facts?view=table&list=relations', '/facts?view=table&list=facts']) {
    await page.goto(at + path)
    await expect(main(page)).toContainText('There is no approved fact yet, or none that you may see.')
    await expectAccessible(page)
  }
  await fits(page)
})

test('with less movement on the screen nothing flies: the next picture is there at once', async ({ browser, bench }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' })
  const page = await context.newPage()
  await factsOf(bench, context, page, { ...madePlant(), map: PLANT_KINDS, path: WHOLE })
  await rests(page)
  // two pictures after a press everything stands where it stays
  const [first, second, last] = await button(page, 'Come closer').evaluate(async (one) => {
    const canvas = one.closest('figure')!.querySelector('canvas')!
    const after = async (count: number): Promise<string> => {
      for (let i = 0; i < count; i++) await new Promise((done) => requestAnimationFrame(done))
      return canvas.toDataURL()
    }
    const first = canvas.toDataURL()
    ;(one as HTMLElement).click()
    return [first, await after(2), await after(40)]
  })
  expect([first === second, second === last]).toEqual([false, true])
  await context.close()
})

test('the numbers of the picture are those of the table and of the file, with twenty filters', async ({ page, context, bench }) => {
  const { get } = await factsOf(bench, context, page, { ...madePlant(), map: PLANT_KINDS, path: WHOLE })
  const day = (days: number): string => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
  const filters = [
    '', 'kind=supplier', 'kind=order,person', 'kind=country', 'link=asks-for', 'link=built-into,stands-in', 'link=replaces', 'document=parts', 'document=orders-may', 'document=halls&kind=building', 'confirmed=person', 'confirmed=rule', 'confirmed=no', 'sure=50',
    `since=${day(-7)}`, `since=${day(2)}`, `until=${day(-3)}`, `since=${day(-7)}&until=${day(1)}`, 'kind=supplier&link=placed-with', 'kind=order&link=placed-with&document=orders-june&confirmed=yes',
  ]
  expect(new Set(filters).size).toBe(20)
  const wrong: unknown[] = []
  for (const filter of filters) {
    const whole = await get(`/whole?${filter}`)
    let after = ''
    let listed = 0
    do {
      const list = await get(`/whole/facts?limit=100&${filter}${after && `&after=${after}`}`)
      listed += list.facts.length
      // it stands on the first page
      if (!after && list.count !== whole.facts) wrong.push([filter, 'count', list.count, whole.facts])
      after = list.next ?? ''
    } while (after)
    const file = await get(`/whole/file?format=json&${filter}`)
    const things = await get(`/whole/things?${filter}`)
    const ofLines = whole.lines.reduce((sum: number, line: any) => sum + line.facts, 0)
    const ofCircles = whole.circles.reduce((sum: number, circle: any) => sum + circle.things, 0)
    const numbers = [[whole.facts, listed, file.facts.length, ofLines], [whole.things, things.count, file.things.length, ofCircles]]
    if (numbers.some((own) => new Set(own).size !== 1)) wrong.push([filter, numbers])
  }
  expect(wrong).toEqual([])
  // and so they stand on the page
  await page.goto(`${page.url()}&link=placed-with`)
  await rests(page)
  await under(page, 'Order is placed with Supplier', [20, 7])
  await expect(picture(page).locator('.pointer-events-none')).toContainText('300 facts')
  expect((await get('/whole')).facts).toBe(FACTS_OF_PLANT)
})
