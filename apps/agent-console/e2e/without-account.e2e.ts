/**
 * Systems that tell everybody the same, arXiv and Hacker News (APP-3, #2148): the catalogue says that no account is needed, one press connects one, and an agent
 * reads there at once. The connection of the test leads to the made-up copies, as every other test does; nothing else of what the page sends is touched.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const AREA = 'tinworks'
const main = (page: Page) => page.getByRole('main')
/** Neither the page nor a table in it is wider than its place. */
async function nothingIsCut(page: Page): Promise<void> {
  await fits(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
}
interface Systems { work: { url: string } }

async function open(bench: Bench, context: BrowserContext, path: string, { name = 'Adam Admin', roles = ['administrator'], language = 'en' } = {}) {
  await bench.signInAs(context, name, { [AREA]: roles })
  const page = await context.newPage()
  const { work: { url } } = (await bench.tell('systems')) as Systems
  const sent: unknown[] = []
  await page.route(/\/api\/v1\/areas\/[^/]+\/connections\/(arxiv|hacker-news)[^/]*$/, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    const body = route.request().postDataJSON() as { settings: object }
    sent.push(body)
    await route.fallback({ postData: JSON.stringify({ ...body, settings: { ...body.settings, made_up: url }, test: true }) })
  })
  await page.goto(`${bench.address}/areas/${AREA}/${path}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  if (language !== 'en') await page.getByLabel('Language').selectOption(language)
  await settled(page)
  const reads = (connection: string, action: string, input: object): Promise<unknown> => bench.tell('reads', { area: AREA, connection, operation: { app: connection, action, version: '1', limit: 5 }, input })
  const remove = async (connection: string): Promise<void> => {
    await page.goto(`${bench.address}/areas/${AREA}/connections/all/${connection}`)
    await settled(page)
    await main(page).getByRole('button', { name: /^(Remove|Entfernen)$/ }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox').fill('The test is done')
    await dialog.getByRole('button', { name: /^(Remove it now|Jetzt entfernen)$/ }).click()
    await expect(dialog).toHaveCount(0)
  }
  return { page, sent, reads, remove }
}
const cardOf = (page: Page, name: string) => main(page).getByRole('listitem').filter({ has: page.getByRole('button', { name: new RegExp(`^.?.?.?${name}`) }) })

test('arXiv is ready with one press, and an agent finds papers there at once', async ({ context, bench }) => {
  const { page, sent, reads, remove } = await open(bench, context, 'connections?list=ready&find=arxiv')
  const card = cardOf(page, 'arXiv')
  await expect(card).toContainText('No account needed')
  await expect(card).not.toContainText('Not connected')
  await card.getByRole('button').click()
  const panel = main(page).getByRole('region', { name: 'arXiv' })
  await expect(panel).toContainText('arXiv needs no account and no key. One press, and every agent of the area can work with it.')
  await expect(panel.getByRole('textbox')).toHaveCount(0)
  await expectAccessible(page)
  for (const width of [390, 320, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await nothingIsCut(page)
  }
  await settled(page)
  await panel.getByRole('button', { name: 'Connect: arXiv' }).click()
  await expect(panel.getByRole('row', { name: /arxiv/ })).toContainText('No account needed: ready')
  await expect(card).toContainText('No account needed: ready')
  // the button is gone, so whoever uses the keyboard goes on at the name of the system
  await expect(panel.getByRole('heading', { name: 'arXiv' })).toBeFocused()
  await expect(panel.getByRole('button', { name: 'Connect: arXiv' })).toHaveCount(0)
  expect(sent).toEqual([{ kind: 'app', settings: { app: 'arxiv', sign_in: 'none' }, secret: null, test: false, replaces: null, reason: 'Connected with one press on the page of the system. It needs no account.' }])
  await expectAccessible(page)
  expect(((await reads('arxiv', 'find-papers', { words: 'agents' })) as unknown[]).length).toBeGreaterThan(0)
  await remove('arxiv')
})

test('Hacker News is connected in German with the keyboard alone, also when the answer gets lost on the way', async ({ context, bench }) => {
  const { page, reads, remove } = await open(bench, context, 'connections/ready/hacker-news/accounts', { language: 'de' })
  const press = main(page).getByRole('button', { name: 'Verbinden: Hacker News' })
  await expect(main(page)).toContainText('Kein Konto nötig')
  // it arrives, and nobody hears of it
  let isLost = false
  await page.route(/\/connections\/hacker-news$/, async (route) => {
    if (route.request().method() !== 'PUT' || isLost) return route.fallback()
    isLost = true
    const { work: { url } } = (await bench.tell('systems')) as Systems
    const body = route.request().postDataJSON() as { settings: object }
    await route.fetch({ postData: JSON.stringify({ ...body, settings: { ...body.settings, made_up: url }, test: true }) })
    await route.abort('connectionreset')
  })
  await press.focus()
  await page.keyboard.press('Enter')
  const account = main(page).getByRole('region', { name: 'hacker-news' })
  await expect(account).toBeVisible()
  await expect(account).toContainText('Hacker News braucht kein Konto.')
  await expectAccessible(page)
  expect(((await reads('hacker-news', 'top-stories', {})) as unknown[]).length).toBeGreaterThan(0)
  await page.goto(page.url().replace(/\/accounts.*$/, '/test'))
  await settled(page)
  await main(page).getByRole('button', { name: /hacker-news/ }).click()
  await expect(main(page)).toContainText('Hacker News antwortet. Ein Konto ist nicht nötig.')
  await expect(main(page)).toContainText('Kein Konto nötig: bereit')
  await remove('hacker-news')
})

test('whoever may not connect anything sees that no account is needed, and no button', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'connections/ready/arxiv/accounts', { name: 'Otto Operator', roles: ['operator'] })
  await expect(page.getByRole('heading', { name: 'arXiv', level: 1 })).toBeVisible()
  await expect(main(page)).toContainText('No account needed')
  await expect(main(page).getByRole('button', { name: 'Connect: arXiv' })).toHaveCount(0)
  await expect(main(page)).toContainText('sign_in: none')
  await page.goto(page.url().replace(/\/ready\/arxiv.*$/, '?list=ready&find=arxiv'))
  await settled(page)
  await cardOf(page, 'arXiv').getByRole('button').click()
  await expect(main(page).getByRole('region', { name: 'arXiv' }).getByRole('link', { name: 'Set up a connection' })).toBeVisible()
  await expect(main(page).getByRole('button', { name: 'Connect: arXiv' })).toHaveCount(0)
})

test('a second administrator has to agree, or the Runtime says no: the page says which', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'connections/ready/arxiv/accounts')
  const press = main(page).getByRole('button', { name: 'Connect: arXiv' })
  const answers = [
    { status: 403, json: { error: { code: 'forbidden', message: 'Settings are changed in the file of this area.' } } },
    { status: 200, json: { state: 'waits', number: null, proposal: '0190a000-0000-7000-8000-000000000001', secret: 'none' } },
  ]
  await page.route(/\/connections\/arxiv$/, (route) => (route.request().method() === 'PUT' ? route.fulfill(answers.shift()!) : route.fallback()))
  await press.click()
  await expect(main(page).getByRole('alert').filter({ hasText: /\w/ })).toBeVisible()
  await expect(press).toBeEnabled()
  await press.click()
  await expect(main(page)).toContainText('It waits for another administrator, who has to agree. Nothing has changed yet.')
  await expect(press).toBeDisabled()
})
