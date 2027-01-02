/** A page of the Console that breaks in the browser: the person reads a number, and the log of the Runtime has one line with it (docs/agents/log.md#from-a-number-to-the-line). */
import type { Page } from '@playwright/test'
import { expect, test } from './support/bench.ts'

// here the pages have to break
test.use({ isRefusal: /TypeError|The above error occurred|hidden-word|a word/ })
const ROLES = { finance: ['administrator', 'operator', 'builder', 'approver', 'auditor'] }

/** An answer that the page cannot read. */
const breaks = (page: Page, path: RegExp, body: object) => page.route(path, (route) => route.fulfill({ json: body }))
const NUMBER = /^Number for the people who run this: ([0-9a-f-]{36})$/
const numberOn = async (page: Page): Promise<string> => NUMBER.exec(await page.getByText(NUMBER).innerText())![1]!

test('one page breaks: the others go on, and its number stands in the log with the place and no word of the page', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', ROLES)
  // the list of runs as it is without further parts: with them the page asks something else
  await bench.asWritten('finance')
  await breaks(page, /\/api\/v1\/areas\/finance\/runs(\?|$)/, { runs: [null], next: null })
  await page.goto(`${bench.address}/areas/finance/runs`)
  await expect(page.getByRole('alert').getByText('This page has a mistake')).toBeVisible()
  const number = await numberOn(page)
  const { lines } = await bench.tell('brokenPages')
  const line = lines.find(({ request }: { request: string }) => request === number)
  expect(line).toMatchObject({ level: 'error', page: 'runs', error: 'TypeError', at: expect.stringMatching(/^[\w.-]+\.js:\d+:\d+/) })
  expect(line).not.toHaveProperty('stands')
  // one tap takes all of it, to send it along
  await page.getByText(NUMBER).click()
  expect(await page.evaluate(() => String(getSelection()))).toContain(number)

  await page.getByRole('navigation').getByRole('link', { name: 'Agents', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Agents' })).toBeVisible()
  await page.goBack()
  await expect(page.getByText('This page has a mistake')).toBeVisible()
  // the same one is written once, and has the same number
  expect(await numberOn(page)).toBe(number)
  expect((await bench.tell('brokenPages')).lines).toHaveLength(lines.length)
})

test('all of it breaks: no white page, but a sentence, the number and a way on', async ({ page, context, bench }) => {
  const { id } = await bench.signInAs(context, 'Adam Admin', ROLES)
  const me = /\/api\/v1\/me(\?|$)/
  await breaks(page, me, { kind: 'person', id, name: 'Adam', email: null, version: '1', areas: [null] })
  await page.goto(`${bench.address}/areas/finance/runs`)
  await expect(page.getByText('Load it again. If it comes back, tell the people who run this.')).toBeVisible()
  const number = await numberOn(page)
  expect((await bench.tell('brokenPages')).lines.some(({ request }: { request: string }) => request === number)).toBe(true)
  await page.unroute(me)
  await page.getByRole('button', { name: 'Load again' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()
})

test('the Runtime is away as well: the page says what it has, without a number', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', ROLES)
  // the list of runs as it is without further parts: with them the page asks something else
  await bench.asWritten('finance')
  await breaks(page, /\/api\/v1\/areas\/finance\/runs(\?|$)/, { runs: [null], next: null })
  await page.route(/\/api\/v1\/broken-pages$/, (route) => route.abort())
  await page.goto(`${bench.address}/areas/finance/runs`)
  await expect(page.getByText('This page has a mistake')).toBeVisible()
  await expect(page.getByText('Number for the people')).toHaveCount(0)
})

test('something does nothing because of a mistake: the log has it, and what is not ours stays out', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', ROLES)
  await page.goto(`${bench.address}/areas/finance/agents`)
  await expect(page.getByRole('heading', { level: 1, name: 'Agents' })).toBeVisible()
  const before = (await bench.tell('brokenPages')).lines.length
  await page.evaluate(() => {
    const failing = (name: string, stack: string) => Object.assign(new Error('hidden-word'), { name, stack })
    const ours = `${new URL('assets/', document.baseURI).href}AgentPage-BxK2.js:1:77`
    const reject = (error: unknown) => void Promise.reject(error)
    reject(failing('Error', 'Error: hidden-word\n    at f (chrome-extension://abc/assets/content.js:1:2)'))
    reject(failing('ApiError', `ApiError\n    at f (${ours})`))
    reject('a word')
    for (let times = 0; times < 20; times++) reject(failing('RangeError', `RangeError: hidden-word\n    at f (${ours})`))
  })
  await expect.poll(async () => (await bench.tell('brokenPages')).lines.length).toBe(before + 1)
  const line = (await bench.tell('brokenPages')).lines.at(-1)
  expect(line).toMatchObject({ page: 'agents', error: 'RangeError', at: 'AgentPage-BxK2.js:1:77', stands: true })
  expect(JSON.stringify(line)).not.toContain('hidden-word')
  await expect(page.getByText('This page has a mistake')).toHaveCount(0)
})
