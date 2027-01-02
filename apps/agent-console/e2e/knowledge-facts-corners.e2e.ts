/** What can go wrong with the facts of a knowledge base in daily work (KBS-9, #2002): rights, two people, a broken line, very many facts, names from everywhere, a phone, and the keyboard alone. */
import type { Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { BASE_AREA, madeBase } from './support/bases.ts'
import { expect, test } from './support/bench.ts'
import { allWait, answer, around, ask, button, dialog, FACT_AREA, fact, factsOf, main, PLANT, PLANT_FACTS, QUESTION } from './support/facts.ts'
import { fits } from './support/fits.ts'
import { signInEnds } from './support/sign-in-ends.ts'
import { walkTo } from './support/walk.ts'
import { rests } from './support/whole-graph.ts'


test('who sees what: whoever only searches asks and changes nothing, another role finds no fact of a document that it may not read, and an area without the part has no such page', async ({ context, page, bench, browser }) => {
  await bench.asWritten(BASE_AREA)
  const secret = { key: 'secret', title: 'For the board', text: '# For the board\n\nOrder 4799 waits for unit U-7.', readers: ['role:board'] }
  const { at } = await factsOf(bench, context, page, { changes: [[...PLANT, secret]], facts: [...PLANT_FACTS, fact('secret', ['order', '4799'], 'waits-for', ['unit', 'U-7'], 'Order 4799 waits for unit U-7.')], path: '/facts' })
  await ask(page)
  await expect(answer(page)).toContainText('1 × Order: 4711')
  await expect(page.locator('body')).not.toContainText('4799')

  const other = await browser.newContext()
  await bench.signInAs(other, 'Bea Board', { [FACT_AREA]: ['support', 'board'] })
  const theirs = await other.newPage()
  await theirs.goto(`${at}/facts`)
  await ask(theirs)
  await expect(answer(theirs)).toContainText('2 × Order: 4711, 4799')
  await expect(around(theirs).locator('[data-fact]')).toHaveCount(3)
  // to ask is all that there is to press
  await expect(main(theirs).getByRole('button', { name: /^(Not true|The same|Two things|Let a model read them|Undo)$/ })).toHaveCount(0)
  await expect(main(theirs).locator('[data-readings], [data-same-names]')).toHaveCount(0)
  await theirs.goto(`${at}/facts/kinds`)
  await expect(main(theirs)).toContainText('Order waits for Unit')
  await expect(main(theirs).getByRole('textbox')).toHaveCount(0)
  await expect(button(theirs, 'Save')).toHaveCount(0)

  // somebody who sees that the base is there, and no more: not their role says no, but for whom the base is
  await bench.signInAs(other, 'Ada Auditor', { [FACT_AREA]: ['auditor'] })
  for (const place of ['/facts', '/facts/kinds', '/facts/changes']) {
    await theirs.goto(`${at}${place}`)
    await expect(main(theirs)).toContainText('What stands in it is for the people with the role')
    await expect(main(theirs)).not.toContainText(/Your role does not allow|4711/)
  }

  const without = await madeBase(bench, { title: 'Without', changes: [[PLANT[0]!]] })
  await bench.signInAs(other, 'Bea Board', { [BASE_AREA]: ['administrator'] })
  await theirs.goto(`${bench.address}/areas/${BASE_AREA}/knowledge-bases/${without}`)
  await expect(main(theirs).getByRole('link', { name: 'Test a search' })).toBeVisible()
  await expect(main(theirs).getByRole('link', { name: 'Facts' })).toHaveCount(0)
  for (const place of ['/facts', '/facts/waiting', '/facts/kinds']) {
    await theirs.goto(`${bench.address}/areas/${BASE_AREA}/knowledge-bases/${without}${place}`)
    await expect(main(theirs)).toContainText('There is no such page')
  }
  await other.close()
})

test('two people at the same facts: each hears what the other one has done, and nothing is written over', async ({ page, context, bench, browser }) => {
  const { at, get } = await factsOf(bench, context, page, { facts: PLANT_FACTS, isWaiting: true, path: '/facts/kinds' })
  const other = await browser.newContext()
  await bench.signInAs(other, 'Bea Board', { [FACT_AREA]: ['administrator', 'support'] })
  const theirs = await other.newPage()
  await theirs.goto(`${at}/facts/kinds`)
  await main(theirs).getByLabel('Name', { exact: true }).first().fill('Part')
  await main(page).getByLabel('Name', { exact: true }).first().fill('Piece')
  await button(theirs, 'Save').click()
  await expect(main(theirs).getByText('Saved', { exact: true })).toBeVisible()
  await button(page, 'Save').click()
  await expect(main(page)).toContainText('Somebody else has changed the kinds meanwhile')
  await expect(main(page).getByLabel('Name', { exact: true }).first()).toHaveValue('Piece')
  expect((await get()).kinds[0]).toMatchObject({ id: 'part', title: 'Part' })
  await button(page, 'Take what holds now').click()
  await expect(main(page).getByLabel('Name', { exact: true }).first()).toHaveValue('Part')

  for (const one of [page, theirs]) {
    await one.goto(`${at}/facts/waiting`)
    await main(one).getByRole('link', { name: 'Parts list' }).click()
    await expect(button(one, 'Approve 3')).toBeVisible()
  }
  await main(theirs).getByRole('checkbox').first().uncheck()
  await button(theirs, 'Refuse 2').click()
  await expect(main(theirs)).toContainText('2 facts refused.')
  await button(page, 'Approve 3').click()
  await expect(main(page)).toContainText('1 fact approved. Somebody else has decided 2 in the meantime.')
  // what the other one has decided cannot be taken back from here
  await expect(button(page, 'Undo')).toHaveCount(0)
  expect((await get()).counts).toMatchObject({ approved: 1, draft: 4 })
  await other.close()
})

test('the Runtime makes a mistake, the line breaks, or it takes long: the question stays, and one press asks again', async ({ page, context, bench }) => {
  const { at } = await factsOf(bench, context, page, { facts: PLANT_FACTS })
  const asked = /\/facts\/questions$/
  await page.route(asked, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'No.', requestId: 'r-9' } } }))
  await ask(page)
  await expect(main(page).getByRole('alert')).toContainText('r-9')
  await expect(main(page).getByLabel('Question to the facts')).toHaveValue(QUESTION)
  await page.unrouteAll()
  await page.route(asked, (route) => route.abort())
  await button(page, 'Ask').click()
  await expect(main(page).getByRole('alert')).toContainText('No answer came. Your question is still there.')
  await page.unrouteAll()
  // a second press while it is on its way asks nothing twice
  await expect(main(page)).not.toContainText('This is from')
  let count = 0
  // it is on its way until the test has looked and pressed, also on a slow computer
  const pressed = Promise.withResolvers<void>()
  await page.route(asked, async (route) => {
    count++
    await pressed.promise
    await route.fallback()
  })
  await button(page, 'Ask').click()
  await expect(main(page)).toContainText('A path is being looked for')
  await button(page, 'Ask').click()
  await main(page).getByLabel('Question to the facts').press('Enter')
  pressed.resolve()
  await expect(answer(page)).toContainText('1 × Order: 4711')
  expect(count).toBe(1)
  await page.unrouteAll({ behavior: 'ignoreErrors' })

  // the answer to an approval is lost on its way back, and the page finds out by itself that it holds
  await page.route(/\/facts\/decisions$/, async (route) => {
    await route.fetch()
    await route.abort()
  })
  await around(page).locator('[data-fact]').first().getByRole('button', { name: 'Not true' }).click()
  await expect(around(page).locator('[data-fact]')).toHaveCount(2)
  await expect(around(page)).toContainText('Taken out of the answers')
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  for (const thing of ['999999', 'nobody', '%F0%9F%9A%B2']) {
    await page.goto(`${at}/facts?thing=${thing}`)
    await expect(main(page)).toContainText('There is no fact about this thing any more, or it is not for you.')
    await expect(main(page).getByLabel('Look for a thing')).toBeVisible()
  }
})

test('a reading comes to its amount, waits, and goes on with more', async ({ page, context, bench }) => {
  await factsOf(bench, context, page, { facts: [], changes: [[...PLANT, ...Array.from({ length: 30 }, (_, i) => ({ key: `more-${i}`, title: `More ${i}`, text: `# More ${i}\n\nPump X-${i} is built into unit Y-${i}.` }))]] })
  await button(page, 'Let a model read them').click()
  await dialog(page).getByLabel('The most that it may cost, in US dollars').fill('0.0001')
  await dialog(page).getByRole('button', { name: 'Begin' }).click()
  const reading = main(page).locator('[data-reading]')
  await expect(reading).toHaveAttribute('data-state', 'paused')
  await expect(reading).toContainText('The amount is spent. Give it more, or end it.')
  await expectAccessible(page)
  const more = reading.getByLabel('The new amount, in US dollars')
  await more.fill('0.00001')
  await button(page, 'Go on').click()
  await expect(reading).toContainText('Write an amount above what is spent')
  await more.fill('3')
  await button(page, 'Go on').click()
  await expect(reading).toHaveAttribute('data-state', 'done')
  await expect(reading).toContainText('34 of 34 documents read')
})

test('somebody ends a reading that has come to its amount: what it has found stays, and another one can begin', async ({ page, context, bench }) => {
  const { get } = await factsOf(bench, context, page, { facts: [] })
  const begin = async (usd: string): Promise<void> => {
    await button(page, 'Let a model read them').click()
    await dialog(page).getByLabel('The most that it may cost, in US dollars').fill(usd)
    await dialog(page).getByRole('button', { name: 'Begin' }).click()
  }
  await begin('1,500')
  await expect(dialog(page)).toContainText('This can be read in two ways. Write 1250 or 1.25')
  await dialog(page).getByLabel('The most that it may cost, in US dollars').fill('0.0001')
  await dialog(page).getByRole('button', { name: 'Begin' }).click()
  const reading = main(page).locator('[data-reading]')
  await expect(reading).toHaveAttribute('data-state', 'paused')
  // one reading at a time
  await expect(button(page, 'Let a model read them')).toHaveCount(0)
  await button(page, 'End it').dblclick()
  await expect(reading).toHaveAttribute('data-state', 'stopped')
  await expect(reading.getByRole('button')).toHaveCount(0)
  await begin('1')
  await expect(reading).toHaveAttribute('data-reading', '2')
  await expect(reading).toHaveAttribute('data-state', 'done')
  expect((await get()).counts.draft).toBe(7)
  await main(page).getByText('Earlier readings').click()
  await expect(main(page).locator('[data-readings] details')).toContainText('of 4 documents read')
})

test('the same page in two tabs, a second press, a new load in the middle, and a sign-in that ends while somebody writes', async ({ page, context, bench }) => {
  const { at, get } = await factsOf(bench, context, page, { facts: PLANT_FACTS, isWaiting: true })
  const other = await context.newPage()
  for (const tab of [page, other]) {
    await tab.goto(`${at}/facts/waiting`)
    await main(tab).getByRole('link', { name: 'Parts list' }).click()
    await expect(main(tab).locator('[data-fact]')).toHaveCount(3)
  }
  let sent = 0
  await page.route(/\/facts\/decisions$/, async (route) => {
    sent++
    await new Promise((done) => setTimeout(done, 1_000))
    await route.fallback()
  })
  await button(page, 'Approve 3').dblclick()
  await page.keyboard.press('Enter')
  await expect(main(page)).toContainText('3 facts approved.')
  expect([sent, (await get()).counts.approved]).toEqual([1, 3])
  await other.bringToFront()
  await expect(main(other)).toContainText('Nothing of this document waits any more.', { timeout: 40_000 })
  // Back and Forward, and the address, which says where somebody is
  await button(page, 'Approved').click()
  await expect(main(page).locator('[data-fact]')).toHaveCount(3)
  await page.goBack()
  await expect(main(page)).toContainText('Nothing of this document waits any more.')
  await page.goForward()
  await page.reload()
  await expect(main(page).locator('[data-fact]')).toHaveCount(3)

  await page.goto(`${at}/facts/kinds`)
  await main(page).getByLabel('Name', { exact: true }).first().fill('Something else')
  const signIn = await signInEnds(page)
  await button(page, 'Save').click()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await signIn()
  await page.keyboard.press('Escape')
  await expect(main(page).getByLabel('Name', { exact: true }).first()).toHaveValue('Something else')
  await button(page, 'Save').click()
  await expect(main(page).getByText('Saved', { exact: true })).toBeVisible()
  expect((await get()).kinds[0]).toMatchObject({ id: 'part', title: 'Something else' })
})

test('a unit with a thousand parts and a thousand facts that wait: there within a second, the picture shows some of them and the list says how many more', { tag: '@speed' }, async ({ page, context, bench }) => {
  test.slow()
  const parts = Array.from({ length: 1_000 }, (_, i) => `P-${1_000 + i}`)
  const changes = [[...PLANT, { key: 'big', title: 'The big unit', text: `# The big unit\n\n${parts.map((part) => `Pump ${part} is built into unit BIG.`).join('\n\n')}` }]]
  const facts = parts.map((part) => fact('big', ['part', part], 'built-into', ['unit', 'BIG'], `Pump ${part} is built into unit BIG.`))
  const { at, id, get } = await factsOf(bench, context, page, { changes, facts: [...PLANT_FACTS, ...facts] })
  const thing = (await get('/things?search=BIG')).things[0].id
  const times: number[] = []
  for (let i = 0; i < 5; i++) {
    const begun = Date.now()
    await page.goto(`${at}/facts?thing=${thing}`)
    await expect(around(page).locator('[data-fact]').first()).toBeVisible()
    times.push(Date.now() - begun)
  }
  await expect(main(page)).toContainText('1,007 facts')
  await expect(around(page)).toContainText('more with “contains”')
  await expect(main(page).locator('[data-picture] button')).toHaveCount(11)
  await expect(main(page)).toContainText('990 more facts are not in the picture.')
  await fits(page)
  // the last of them is found by its name
  await main(page).getByLabel('Look for a thing').fill('p-1999')
  await main(page).getByRole('list', { name: 'Things with this name' }).getByRole('button', { name: 'P-1999' }).click()
  await expect(around(page).getByRole('heading')).toHaveText('What the documents say about Pump P-1999')
  await expect(around(page).locator('[data-fact]')).toHaveCount(1)

  await allWait(bench, id)
  await page.goto(`${at}/facts/waiting`)
  await main(page).getByRole('link', { name: 'The big unit' }).click()
  for (let i = 0; i < 5; i++) {
    await expect(button(page, 'Approve 50')).toBeVisible()
    const begun = Date.now()
    await page.reload()
    await expect(button(page, 'Approve 50')).toBeVisible()
    times.push(Date.now() - begun)
  }
  console.log(`      pages with 1,000 entries: ${times.toSorted((a, b) => a - b).join(', ')} ms`)
  expect(Math.max(...times)).toBeLessThan(2_000)
  await button(page, 'Approve 50').click()
  await expect(main(page)).toContainText('50 facts approved.')
  await expect(main(page)).toContainText('Pump P-1050 is built into Unit BIG')
  await button(page, 'The next 50').click()
  await expect(main(page)).toContainText('Pump P-1100 is built into Unit BIG')
  await page.goBack()
  await expect(main(page)).toContainText('Pump P-1050 is built into Unit BIG')
})

const LONG = `<b>Übergröße</b> 🚲 שלום ${'Donaudampfschifffahrtsgesellschaft'.repeat(6)}`.slice(0, 200)
const LOOKS: Record<string, { path: string; open?(page: Page): Promise<unknown> }> = {
  'the facts, with an answer': {
    path: '/facts',
    async open(page) {
      await main(page).getByRole('textbox').fill(QUESTION)
      await main(page).locator('form').getByRole('button').click()
      await expect(answer(page)).toContainText('4711')
    },
  },
  'the whole graph (KNW-5)': {
    path: '/facts?view=whole',
    // everything that can be open beside it is open
    async open(page) {
      await rests(page)
      await main(page).locator('[data-looks] button[aria-expanded]').first().click()
    },
  },
  'the whole graph as a table (KNW-5)': { path: '/facts?view=table&list=facts', open: (page) => expect(main(page).locator('[data-list] [data-fact]').first()).toBeVisible() },
  'what waits, by document': { path: '/facts/waiting' },
  'what one document says': { path: '/facts/waiting', open: (page) => main(page).getByRole('link', { name: 'Übergröße' }).click().then(() => expect(main(page).getByRole('checkbox')).toHaveCount(1)) },
  'names that may mean the same': { path: '/facts/names' },
  'kinds of things and links': { path: '/facts/kinds' },
}
for (const [name, { path, open }] of Object.entries(LOOKS)) {
  test(`${name}: good to read in the light and in the dark, on a phone, at two hundred percent and in German, with names from everywhere`, async ({ browser, bench }) => {
    test.slow()
    const context = await browser.newContext({ hasTouch: true, reducedMotion: 'reduce' })
    const page = await context.newPage()
    const odd = { key: 'odd', title: LONG, text: `# ${LONG}\n\nPump P-20 is built into unit ${LONG}.\n\nPump P-20 is built into unit U-7a.` }
    const facts = [...PLANT_FACTS, fact('odd', ['part', 'P-20'], 'built-into', ['unit', LONG], `Pump P-20 is built into unit ${LONG}.`)]
    const { id, at } = await factsOf(bench, context, page, { title: LONG, changes: [[...PLANT, odd]], facts })
    if (path.includes('waiting')) await allWait(bench, id)
    await page.goto(at + path)
    await expect(main(page)).toContainText('Facts')
    await page.waitForLoadState('networkidle')
    await open?.(page)
    const picture = async (what: string): Promise<void> => void (process.env.PICTURES && (await page.screenshot({ path: `${process.env.PICTURES}/${path.replaceAll(/\W+/g, '-')}-${what}.png`, fullPage: true })))
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectAccessible(page)
      await picture(colorScheme)
    }
    for (const language of ['en', 'de']) {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.getByRole('combobox', { name: /Language|Sprache/ }).selectOption(language)
      await expect(page.locator('html')).toHaveAttribute('lang', language)
      for (const width of [1440, 640, 390, 320]) {
        await page.setViewportSize({ width, height: 700 })
        await fits(page)
        if (width < 1000) await picture(`${language}-${width}`)
        if (width > 400) continue
        const small = await main(page).evaluate((element) => [...element.querySelectorAll<HTMLElement>('button, select, input, summary')].flatMap((one) => {
          const box = (one.matches('input[type=checkbox], input[type=radio]') ? (one.closest('label') ?? one) : one).getBoundingClientRect()
          return box.height === 0 || (box.height >= 44 && box.width >= 44) || one.closest('[aria-hidden=true]') ? [] : [`${one.tagName} ${one.textContent} ${Math.round(box.width)}x${Math.round(box.height)}`]
        }))
        expect({ width, small }).toEqual({ width, small: [] })
      }
      expect(await page.evaluate(() => document.getAnimations().filter(({ playState }) => playState === 'running').length)).toBe(0)
    }
    await expect(main(page).locator('b, img, script')).toHaveCount(0)
    const words = (await main(page).innerText()).replaceAll(/[“„][^”“]*[”“]/gu, '')
    expect(words).not.toMatch(/\b(facts?|kinds?|things?|approved?|refused?|waiting|asks?|question|documents?|same|names|remove|save|links?)\b/i)
    await context.close()
  })
}

test('with the keyboard alone: a question, its document and back, a fact that is not true, and a group approved', async ({ page, context, bench }) => {
  const { at, get, id } = await factsOf(bench, context, page, { facts: PLANT_FACTS })
  const onto = (field: Locator) => walkTo(page, field)
  await onto(main(page).getByLabel('Question to the facts'))
  await page.keyboard.type(QUESTION)
  await page.keyboard.press('Enter')
  await onto(answer(page).getByRole('link', { name: '1 Parts list, Pumps' }))
  await page.keyboard.press('Enter')
  await expect(main(page).locator('[data-marked]')).toBeFocused()
  await page.goBack()
  await expect(answer(page)).toContainText('1 × Order: 4711')
  // no node of the picture is a stop, because the list says the same
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.closest('[data-picture]') !== null)).toBe(false)
  }
  await page.reload()
  await onto(around(page).getByRole('button', { name: 'Not true' }).first())
  await page.keyboard.press('Space')
  await expect(around(page)).toContainText('Taken out of the answers')
  // what was pressed is gone, and the keyboard is still on the page
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true)
  await onto(around(page).getByRole('button', { name: 'Undo' }))
  await page.keyboard.press('Enter')
  await expect(around(page).locator('[data-fact]')).toHaveCount(3)

  await allWait(bench, id)
  await page.goto(`${at}/facts/waiting`)
  await onto(main(page).getByRole('link', { name: 'Parts list' }))
  await page.keyboard.press('Enter')
  await onto(main(page).getByRole('checkbox').nth(1))
  await page.keyboard.press('Space')
  await onto(button(page, 'Approve 2'))
  await page.keyboard.press('Enter')
  await expect(main(page)).toContainText('2 facts approved.')
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true)
  expect((await get()).counts).toMatchObject({ approved: 2, draft: 5 })
})
