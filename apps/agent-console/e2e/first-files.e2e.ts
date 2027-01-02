/**
 * The first files of a page get lost on the way: a laptop changes the network, or a proxy restarts, while the page begins (`packages/ui/src/lib/first-files.ts`).
 * Nothing of ours runs then but the few lines in the document, which the policy of the Runtime lets in by their sum. And the files of a page that is opened
 * later (`packages/ui/src/lib/fetched-first.ts`).
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/bench.ts'
import { answer, inWindow, opener, test as visiting, write } from './support/visitors.ts'

/** Loses the program, or what it needs, in so many loads of the page, and says what was asked for. */
async function loses(page: Page, what: RegExp, times: number): Promise<string[]> {
  const asked: string[] = []
  const left = new Map<string, number>()
  await page.route(/\/assets\//, (route) => {
    const path = new URL(route.request().url()).pathname
    asked.push(path)
    const now = left.get(path) ?? times
    if (!what.test(path) || now === 0) return route.fallback()
    left.set(path, now - 1)
    return route.abort('connectionreset')
  })
  return asked
}
/** What a browser says when the policy does not let something in. */
const refusals = (page: Page): string[] => {
  const all: string[] = []
  page.on('console', (one) => void (one.text().includes('Content Security Policy') && all.push(one.text())))
  return all
}

test('the program of the Console is lost twice, and then the style sheet: the page begins by itself, and looks as ever', async ({ page, bench, context }) => {
  await bench.signInAs(context, 'Ada', { finance: ['administrator'] })
  const refused = refusals(page)
  const asked = await loses(page, /\/index-[\w-]+\.js$/, 2)
  await page.goto(`${bench.address}/areas/finance/overview`)
  await expect(page.locator('main h1')).toBeVisible({ timeout: 15_000 })
  expect(asked.filter((path) => /\/index-[\w-]+\.js$/.test(path))).toHaveLength(3)
  await expect(page.locator('[data-lost]')).toHaveCount(0)
  await page.unroute(/\/assets\//)

  const styles = await loses(page, /\/index-[\w-]+\.css$/, 2)
  await page.reload()
  await expect.poll(() => styles.filter((path) => path.endsWith('.css')).length).toBe(3)
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('system-ui')
  expect(refused).toEqual([])
})

test('nothing comes for a while: the page says so in both languages with a button, stays ours, and begins when the Runtime is back', async ({ page, bench, context }) => {
  await bench.signInAs(context, 'Ada', { finance: ['administrator'] })
  await page.route(/\/assets\//, (route) => route.abort('connectionreset'))
  await page.goto(`${bench.address}/areas/finance/overview`)
  // not even the document
  await page.route(/\/areas\/finance\/overview$/, (route) => route.fulfill({ status: 502, body: 'Bad gateway' }))
  const said = page.getByRole('alert')
  await expect(said).toContainText('The connection was lost while this page was loading. The page tries again by itself. Load again', { timeout: 15_000 })
  await expect(said).toContainText('Die Verbindung ist beim Laden dieser Seite abgebrochen.')
  await expect(said.getByRole('button', { name: 'Neu laden' })).toBeVisible()
  await page.unrouteAll()
  await expect(page.locator('main h1')).toBeVisible({ timeout: 15_000 })
})

test('every file of a page that is opened later is lost for a while: the page opens by itself, and the Console is not loaded again', async ({ page, bench, context }) => {
  await bench.signInAs(context, 'Ada', { finance: ['administrator'] })
  await page.goto(`${bench.address}/areas/finance/overview`)
  await expect(page.getByRole('heading', { level: 1, name: 'Finance' })).toBeVisible()
  await page.evaluate(() => void Object.assign(window, { isSame: true }))
  let since: number | null = null
  let lost = 0
  await page.route(/\/assets\/.*\.js$/, (route) => {
    since ??= Date.now()
    // longer than a file waits until it is asked for once more
    if (Date.now() - since > 700) return route.fallback()
    lost++
    return route.abort('connectionreset')
  })
  await page.getByRole('link', { name: 'People and keys' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'People and keys' })).toBeVisible({ timeout: 15_000 })
  expect(lost).toBeGreaterThanOrEqual(2)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(await page.evaluate(() => 'isSame' in window)).toBe(true)
})

visiting('the page and the window for people without an account begin by themselves too', async ({ page, bench }) => {
  const refused = refusals(page)
  await loses(page, /\/talk-[\w-]+\.js$/, 1)
  await page.goto(`${bench.address}/talk/finance/help`)
  await write(page, 'the first one')
  await expect(answer(page)).toHaveText('You said: the first one')
  await page.unrouteAll()
  await loses(page, /\/talk-[\w-]+\.js$/, 1)
  await page.goto(`${bench.shop}/lamps`)
  await opener(page).click()
  await write(inWindow(page), 'There you are')
  await expect(answer(inWindow(page))).toHaveText('You said: There you are')
  expect(refused).toEqual([])
})
