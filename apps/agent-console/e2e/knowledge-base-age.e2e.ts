/**
 * Newer documents count more (KNW-9), on the pages of one knowledge base and of several as one: the slider that moves the parts while somebody looks at them, the day that
 * counts, the setting that is kept, and the known questions with and without it. What happens when the answer to a button goes wrong is in `buttons.e2e.ts`.
 */
import { utimesSync, writeFileSync } from 'node:fs'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { lostInHighContrast } from '@nexgile/ui/high-contrast'
import { expectAccessible } from './support/axe.ts'
import { BASE_AREA, type GivenBase, type GivenText, madeBase } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'
import { walkTo } from './support/walk.ts'

const main = (page: Page): Locator => page.getByRole('main')
const dialog = (page: Page): Locator => page.getByRole('dialog')
const button = (page: Page, name: string | RegExp): Locator => main(page).getByRole('button', { name, exact: true })
const slider = (page: Page): Locator => main(page).getByRole('slider', { name: 'Newer counts more' })
const parts = (page: Page): Locator => main(page).locator('[data-part]')
const titles = async (page: Page): Promise<string[]> => (await parts(page).getByRole('heading', { level: 3 }).allInnerTexts()).map((text) => text.replace(/^\d+\.\s*/, '').split(/ (?:Version|from|·)/)[0]!.trim())
const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString()

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October']
/** Ten lists of ten months, the last one of them the newest. All fit the question alike. */
const LISTS: GivenText[] = MONTHS.map((month, at) => ({
  key: `prices-${String(at + 1).padStart(2, '0')}`, title: `Prices of ${month}`, text: `# Prices of ${month}\n\nThe price of a lamp is ${100 - at} euros.`,
  changedOn: daysAgo(30 * (10 - at)), ...(at < 7 && { fields: { 'valid from': [daysAgo(20 * (at + 1)).slice(0, 10)] } }),
}))

async function opened(bench: Bench, context: BrowserContext, page: Page, { roles = ['administrator', 'support'], path = '/test', ...base }: GivenBase & { roles?: string[]; path?: string } = {}) {
  const area = base.area ?? BASE_AREA
  const id = await madeBase(bench, { title: 'Price lists', changes: [LISTS], ...base })
  await bench.signInAs(context, 'Ada Admin', { [area]: roles })
  const api = `${bench.address}/api/v1/areas/${area}`
  const get = async (more: string): Promise<any> => (await page.request.get(`${api}/${more}`)).json()
  const send = async (method: string, more: string, data: object = {}): Promise<any> => {
    const answer = await page.request.fetch(`${api}/${more}`, { method, headers: { origin: new URL(bench.address).origin }, data })
    if (!answer.ok()) throw new Error(`${more}: ${answer.status()} ${await answer.text()}`)
    return answer.json()
  }
  const age = async (age: object | null, of = id): Promise<unknown> => send('PATCH', `knowledge-bases/${of}/settings`, { age, seen: (await get(`knowledge-bases/${of}/settings`)).seen })
  const at = `${bench.address}/areas/${area}/knowledge-bases`
  await page.goto(`${at}/${id}${path}`)
  return { id, at, get, send, age }
}
async function search(page: Page, question = 'What is the price of a lamp?'): Promise<void> {
  await main(page).getByLabel('Question', { exact: true }).fill(question)
  await button(page, 'Search').click()
  await expect(parts(page).first()).toBeVisible()
}
const YEAR = { day: 'changed', field: null, days: 400, floor: 0.3 }

test('the slider moves the newest list to the first place while somebody looks at it, and says why it stands there', async ({ page, context, bench }) => {
  const { id, get } = await opened(bench, context, page)
  await expect(slider(page)).toHaveValue('0')
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'The age of a document does not count.')
  // nothing that belongs to it is there before it counts
  await expect(main(page).getByLabel('Which day counts')).toHaveCount(0)
  await search(page)
  const before = await titles(page)
  await expect(parts(page).locator('[data-weight]')).toHaveCount(0)

  const asked: unknown[] = []
  page.on('request', (request) => request.url().endsWith('/search') && asked.push(request.postDataJSON()))
  await slider(page).fill('4')
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'After 400 days half as much, never below 0.3.')
  await expect(parts(page).first()).toContainText('Prices of October')
  await expect.poll(() => titles(page)).toEqual(MONTHS.toReversed().slice(0, before.length).map((month) => `Prices of ${month}`))
  // half of it after 400 days: 30 days are 0.949, cut like the score that it stands beside
  await expect(parts(page).first().locator('[data-weight]')).toHaveText(/× 0\.94/)
  await expect(parts(page).first().locator('[data-weight]')).toContainText(new RegExp(String(new Date(daysAgo(30)).getUTCFullYear())))
  // nobody who moves it over all places asks for each of them
  asked.length = 0
  for (const place of ['5', '6', '7', '6', '5']) await slider(page).fill(place)
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'After 180 days half as much, never below 0.3.')
  await expect.poll(() => asked.length).toBe(1)
  await expect(parts(page).first().locator('[data-weight]')).toHaveText(/× 0\.89/)
  // back to where it was: exactly the order of before
  await slider(page).fill('0')
  await expect.poll(() => titles(page)).toEqual(before)
  await expect(parts(page).locator('[data-weight]')).toHaveCount(0)
  // trying it changes nothing for anybody
  expect((await get(`knowledge-bases/${id}/settings`)).settings.age).toBeNull()
  expect((await get(`knowledge-bases/${id}`)).latest).toBe(1)
})

test('what somebody keeps is a new version that answers from then on, and the version of before can come back', async ({ page, context, bench, browser }) => {
  const { id, at, get } = await opened(bench, context, page)
  await search(page)
  const before = await titles(page)
  await slider(page).fill('4')
  await expect(parts(page).first()).toContainText('Prices of October')
  await settled(page)
  await button(page, 'Keep these settings').click()
  await expect(dialog(page)).toContainText('after 400 days half as much, never below 0.3, by the day it was changed')
  await page.waitForTimeout(800)
  await dialog(page).getByRole('button', { name: 'Keep them' }).click()
  await expect(dialog(page)).toHaveCount(0)
  expect((await get(`knowledge-bases/${id}/settings`)).settings.age).toEqual(YEAR)

  // somebody who only searches has it from then on, and no slider
  const other = await browser.newContext()
  await bench.signInAs(other, 'Sven Search', { [BASE_AREA]: ['support'] })
  const his = await other.newPage()
  await his.goto(`${at}/${id}/test`)
  await search(his)
  await expect(parts(his).first()).toContainText('Prices of October')
  await expect(his.getByRole('slider')).toHaveCount(0)

  await page.goto(`${at}/${id}/versions`)
  await settled(page)
  await expect(main(page).locator('[data-version="2"]')).toContainText('How it is searched')
  await main(page).locator('[data-version="1"]').getByRole('button', { name: 'Go back to it' }).click()
  await page.waitForTimeout(800)
  await dialog(page).getByRole('button', { name: 'Go back now' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await search2(his)
  expect(await titles(his)).toEqual(before)
  await other.close()

  async function search2(of: Page): Promise<void> {
    await of.reload()
    await search(of)
  }
})

test('the day of a field counts from that day on, the page counts the documents that lack it, and says when no document has it any more', async ({ page, context, bench }) => {
  const { id, at, send, age } = await opened(bench, context, page, { path: '/how' })
  const day = main(page).getByLabel('Which day counts')
  await slider(page).fill('4')
  await expect(day).toHaveValue('changed')
  await expect(main(page).locator('[data-lacks]')).toHaveCount(0)
  await day.selectOption({ label: 'Field “valid from”' })
  await expect(main(page).locator('[data-lacks]')).toHaveText('3 documents have no such day. They count neither as new nor as old.')
  await day.selectOption({ label: 'The day it was made' })
  await expect(main(page)).toContainText('No document has such a day, so all count alike.')

  // a field that somebody writes: nothing is not one, and the keyboard goes there
  await day.selectOption({ label: 'Another field…' })
  await settled(page)
  await button(page, 'Keep these settings').click()
  await expect(main(page)).toContainText('Write the name of a field, which begins with a letter.')
  await expect(main(page).locator('[data-field="age.field"] input')).toBeFocused()
  await main(page).locator('[data-field="age.field"] input').fill('Valid from')
  // the same field, as the documents write it
  await expect(day).toHaveValue('field:valid from')

  // own numbers, and what cannot be
  await main(page).getByText('Own numbers').click()
  await main(page).getByLabel('Days until half as much').fill('0')
  await button(page, 'Keep these settings').click()
  await expect(main(page)).toContainText('Write a whole number from 1 to 36,500.')
  await expect(main(page).getByLabel('Days until half as much')).toBeFocused()
  await main(page).getByLabel('Days until half as much').fill('45')
  await main(page).getByLabel('Never below').fill('1.5')
  await button(page, 'Keep these settings').click()
  await expect(main(page)).toContainText('Write a number from 0.05 to 0.95.')
  await expect(main(page).getByLabel('Never below')).toBeFocused()
  await main(page).getByLabel('Never below').fill('0.25')
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'After 45 days half as much, never below 0.25.')
  await button(page, 'Keep these settings').click()
  await page.waitForTimeout(800)
  await dialog(page).getByRole('button', { name: 'Keep them' }).click()
  await expect(dialog(page)).toHaveCount(0)

  // by its field January is the newest list
  await page.goto(`${at}/${id}/test`)
  await search(page)
  expect((await titles(page))[0]).toBe('Prices of January')

  // the next version has the field in no document
  await send('POST', `knowledge-bases/${id}/changes`, { put: LISTS.map(({ key, title, text }) => ({ name: key, title, text: `${text} And more.`, fields: {} })) })
  const said = main(page).getByText(/^No document has a day in the field/)
  await expect(async () => {
    await page.reload()
    await expect(said).toHaveCount(1)
  }).toPass({ timeout: 20_000 })
  // somebody who only searches cannot repair it, and is not told
  await age(null)
  await page.reload()
  await expect(main(page).getByLabel('Question', { exact: true })).toBeVisible()
  await expect(said).toHaveCount(0)
})

test('several bases as one: each as its settings say, one setting for all of them that is tried, measured and kept', async ({ page, context, bench }) => {
  test.slow()
  const label = `prices-${crypto.randomUUID().slice(0, 8)}`
  const of = { labels: [label], owner: 'support' }
  const { id, at, get, send, age } = await opened(bench, context, page, { ...of, roles: ['support'], title: 'Prices of lamps', changes: [LISTS.slice(0, 5)] })
  const second = await madeBase(bench, { ...of, title: 'Prices of the shop', changes: [LISTS.slice(5)] })
  await age(YEAR, second)
  await send('POST', `knowledge-bases/${second}/questions`, { question: 'What is the price of a lamp?', right: [{ document: 'prices-10' }] })

  await page.goto(`${at}/_test?label=${label}`)
  await expect(slider(page)).toHaveAttribute('aria-valuetext', /^In 1 of 2 knowledge bases newer documents count more, as the settings of each say\./)
  await search(page)
  await expect(parts(page).first()).not.toContainText('Prices of October')
  // it stands at the place of the one that counts the age, and a press there means this place for all
  await expect(slider(page)).toHaveValue('4')
  await slider(page).dispatchEvent('click')
  await expect(slider(page)).toHaveAttribute('aria-valuetext', /^After 400 days half as much/)
  await expect(parts(page).first()).toContainText('Prices of October')
  // the sum of all of them
  await main(page).getByLabel('Which day counts').selectOption({ label: 'Field “valid from”' })
  await expect(main(page).locator('[data-lacks]')).toHaveText('3 documents have no such day. They count neither as new nor as old.')
  await main(page).getByLabel('Which day counts').selectOption({ label: 'The day it was changed' })

  const known = main(page).getByRole('region', { name: 'Against 1 known question' })
  await expect(known.locator('[data-way]')).toHaveCount(2)
  await expect(known.locator('[data-way=own]')).toContainText('Not yet')
  await settled(page)
  await known.getByRole('button', { name: 'Measure both' }).click()
  await expect(known.locator('[data-way=own]')).toContainText('100%')
  await expect(known.locator('[data-way=not]')).toContainText('%')
  await expect(known.getByRole('button')).toHaveCount(0)

  // one more that belongs to others: they alone change it, and with it only they could measure all of them
  const theirs = await madeBase(bench, { ...of, title: 'Prices of others', owner: 'librarian', changes: [[{ key: 'old', title: 'An old list', text: '# An old list\n\nThe price of a lamp is 7 euros.', changedOn: daysAgo(3000) }]] })
  await page.reload()
  await expect(slider(page)).toHaveAttribute('aria-valuetext', /^In 1 of 3 knowledge bases/)
  await expect(known).toHaveCount(0)
  await settled(page)
  await slider(page).dispatchEvent('click')
  await button(page, 'Keep it for 1 knowledge base').click()
  await expect(dialog(page)).toContainText('Prices of lamps')
  await expect(dialog(page)).toContainText('It stays as it is in “Prices of others”, which other people change.')
  await page.waitForTimeout(800)
  await dialog(page).getByRole('button', { name: 'Keep them' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(slider(page)).toHaveAttribute('aria-valuetext', /^In 2 of 3 knowledge bases/)
  expect(await Promise.all([id, second, theirs].map(async (one) => (await get(`knowledge-bases/${one}/settings`)).settings.age))).toEqual([YEAR, YEAR, null])
})

test('with the keyboard alone, and without movement for whoever wants none', async ({ page, context, bench, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari goes to buttons with Alt and Tab')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await opened(bench, context, page)
  await search(page)
  await walkTo(page, slider(page))
  const moved = page.evaluate(() => new Promise<number>((resolve) => {
    let most = 0
    const until = performance.now() + 1500
    const look = (): void => {
      most = Math.max(most, [...document.querySelectorAll('[data-part]')].flatMap((one) => one.getAnimations()).length)
      performance.now() < until ? requestAnimationFrame(look) : resolve(most)
    }
    look()
  }))
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
  await expect(slider(page)).toHaveValue('4')
  await expect(parts(page).first()).toContainText('Prices of October')
  expect(await moved).toBe(0)
  await expect(slider(page)).toBeFocused()
  await walkTo(page, main(page).getByLabel('Which day counts'))
  await page.keyboard.press('Home')
})

test('a file says when it was changed on the computer that it comes from, and a document when it was made', async ({ page, context, bench }) => {
  const { id, at, send } = await opened(bench, context, page, { path: '', changes: [[{ key: 'first', title: 'First', text: '# First\n\nThe first text.' }]] })
  // the browser hands over the day of the file, and nothing in this text says another one
  const file = test.info().outputPath('chairs.md')
  writeFileSync(file, '# The list\n\nThe price of a chair is 40 euros.')
  utimesSync(file, new Date('2024-01-08T09:00:00Z'), new Date('2024-01-08T09:00:00Z'))
  await page.locator('[data-chooser="files"]').setInputFiles(file)
  await expect.poll(async () => (await page.request.get(`${bench.address}/api/v1/areas/${BASE_AREA}/knowledge-bases/${id}/document?name=chairs.md`)).status()).toBe(200)
  await page.goto(`${at}/${id}/document?name=chairs.md`)
  await expect(main(page)).toContainText('changed on 8 Jan 2024')
  await send('POST', `knowledge-bases/${id}/changes`, { put: [{ name: 'made', title: 'Made', text: '# Made\n\nA text that was made before it was changed.', madeOn: '2023-05-04T10:00:00Z', changedOn: '2024-06-07T10:00:00Z' }] })
  await expect(async () => {
    await page.goto(`${at}/${id}/document?name=made`)
    await expect(main(page)).toContainText(/changed on 7 Jun 2024.*made on 4 May 2023/)
  }).toPass({ timeout: 20_000 })
})

const LONG = `${'Prices and what they were in all of the years before '.repeat(4)}`.slice(0, 200).trim()
const LOOKS: Record<string, (page: Page, at: string, id: string, label: string) => Promise<void>> = {
  async 'the test of a search'(page) {
    await search(page)
    await slider(page).fill('4')
    await expect(parts(page).locator('[data-weight]').first()).toBeVisible()
  },
  async 'the settings'(page, at, id) {
    await page.goto(`${at}/${id}/how`)
    await slider(page).fill('7')
    await main(page).getByText('Own numbers').click()
    await main(page).getByLabel('Which day counts').selectOption({ label: 'Another field…' })
  },
  async 'several as one'(page, at, _, label) {
    await page.goto(`${at}/_test?label=${label}`)
    await search(page)
    await slider(page).fill('4')
    await expect(parts(page).locator('[data-weight]').first()).toBeVisible()
    await main(page).getByRole('button', { name: 'Measure both' }).click()
    await expect(main(page).locator('[data-way=own]')).toContainText('%')
  },
}
for (const [name, open] of Object.entries(LOOKS)) {
  test(`${name}: good to read in the light and in the dark, on a phone, at two hundred percent and in German`, async ({ page, context, bench, browserName }) => {
    test.slow()
    const label = `prices-${crypto.randomUUID().slice(0, 8)}`
    const { id, at, send } = await opened(bench, context, page, { labels: [label], title: LONG, changes: [[...LISTS, { key: 'long', title: LONG, text: '# Long\n\nThe price of a lamp is 3 euros.', changedOn: daysAgo(3), fields: { [LONG.slice(0, 60)]: ['2026-01-01'] } }]] })
    await madeBase(bench, { labels: [label], title: 'Another', changes: [LISTS] })
    await send('POST', `knowledge-bases/${id}/questions`, { question: 'What is the price of a lamp?', right: [{ document: 'long' }] })
    await open(page, at, id, label)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectAccessible(page)
    }
    if (browserName !== 'webkit') {
      await page.emulateMedia({ forcedColors: 'active' })
      expect(await lostInHighContrast(page, { stops: 0 })).toEqual([])
      await page.emulateMedia({ forcedColors: null, colorScheme: null })
    }
    for (const width of [1440, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 700 })
      await fits(page)
      if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name.slice(0, 12)}-${width}.png`, fullPage: true })
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
    await expect(page.locator('html')).toHaveAttribute('lang', 'de')
    expect((await main(page).innerText()).replaceAll(LONG, '')).not.toMatch(/\b(after|half|newer|counts?|days?|never|below|setting|field|measure|keep)\b/i)
    await fits(page)
  })
}

test('with 1,000 documents without a day, the page says that none has one, and stands there within a second', { tag: '@speed' }, async ({ page, context, bench }) => {
  const id = `r${crypto.randomUUID().slice(0, 8)}`
  await bench.tell('largeBase', { area: BASE_AREA, id, count: 1000 })
  await bench.signInAs(context, 'Ada Admin', { [BASE_AREA]: ['administrator'] })
  const settings = `${bench.address}/api/v1/areas/${BASE_AREA}/knowledge-bases/${id}/settings`
  const { seen } = await (await page.request.get(settings)).json()
  expect((await page.request.patch(settings, { headers: { origin: new URL(bench.address).origin }, data: { age: YEAR, seen } })).status()).toBe(200)
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    const from = Date.now()
    await page.goto(`${bench.address}/areas/${BASE_AREA}/knowledge-bases/${id}/test`)
    await expect(slider(page)).toHaveAttribute('aria-valuetext', /^After 400 days half as much/)
    await expect(main(page).getByText('No document has such a day, so all count alike.')).toBeVisible()
    times.push(Date.now() - from)
  }
  const [p50, p95] = [9, 18].map((at) => times.toSorted((a, b) => a - b)[at]!)
  console.log(`the test of a search in a base with 1,000 documents: p50 ${p50} ms, p95 ${p95} ms`)
  expect(p95).toBeLessThan(1000)
})
