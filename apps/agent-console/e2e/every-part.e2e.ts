/**
 * An area in which every new part is on (RDY-2, #2128): the menu has all of its pages in groups, each one opens in time, has room at 390 pixels and by keyboard, and
 * people with each role see what is theirs. The other area of the same person has none of it.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { lostInHighContrast } from '@nexgile/ui/high-contrast'
import { lostInLowWindow } from '@nexgile/ui/low-window'
import { lostOnPaper } from '@nexgile/ui/on-paper'
import { palePartsOf } from '@nexgile/ui/pale-parts'
import { allowsNothing, hasNoEncryption, hasNoRoom } from '@nexgile/ui/strict-browser'
import { lostWithWideText } from '@nexgile/ui/wide-text'
import { API_ROUTES } from '../src/api/routes.ts'
import { PAGES } from '../src/pages/index.ts'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { walkTo } from './support/walk.ts'

const AREA = 'panorama'
const WITHOUT = 'island'
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true }

const main = (page: Page) => page.getByRole('main')
const menu = (page: Page) => page.getByRole('navigation', { name: 'Pages' })
const openMenu = (page: Page) => menu(page).getByRole('button', { name: /All pages$/ })
/** Everything on the page has its answer. */
const isThere = async (page: Page) => {
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  await expect(main(page).locator('[data-not-yet]')).toHaveCount(0)
}
async function open(bench: Bench, context: BrowserContext, roles: string[], path = 'overview', name = 'Adam Admin') {
  await bench.signInAs(context, name, { [AREA]: roles, [WITHOUT]: roles })
  await bench.asWritten(WITHOUT)
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/${path}`)
  await isThere(page)
  return page
}
const linksOf = async (page: Page): Promise<string[]> => (await menu(page).getByRole('listitem').getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''))).map((href) => href.split(`/areas/${AREA}/`)[1] ?? href)

test('the menu of an administrator has every page once, in three groups and in one order, and the area beside it has only those of before', async ({ context, bench }) => {
  const page = await open(bench, context, ['administrator'])
  for (const group of ['Work', 'Knowledge and files', 'Set up']) await expect(menu(page).getByRole('list', { name: group })).toBeVisible()
  const links = await linksOf(page)
  expect(new Set(links).size).toBe(links.length)
  const every = PAGES.filter(({ isByLink }) => !isByLink).map(({ path }) => path)
  expect(links, 'in the order of the pages').toEqual(every.filter((path) => links.includes(path)))
  // what agents promise, the mails that came back and what people ask about their own data are for operators and auditors, and the door for the help of the vendor is there as soon as somebody has set one up
  expect(every.filter((path) => !links.includes(path))).toEqual(['promises', 'came-back', 'requests', 'help'])
  await expect(menu(page).getByRole('link', { name: 'Page for employees' })).toBeVisible()
  // what each part does fills three screens, so the first page says how many there are, and shows them to somebody who wants to see them (#2211)
  const on = main(page).getByRole('region', { name: 'New parts that are switched on here' })
  await expect(on.getByRole('term').first()).toBeHidden()
  const all = on.getByText(/^Show all \d+ parts$/)
  await all.click()
  await expect(on.getByRole('term')).toHaveCount(Number(/\d+/.exec(await all.innerText())![0]))
  await expect(on.getByRole('term').last()).toBeVisible()
  await expectAccessible(page)

  await page.goto(`${bench.address}/areas/${WITHOUT}/overview`)
  await isThere(page)
  const parts = new Set(PAGES.filter(({ feature }) => feature !== undefined).map(({ path }) => path))
  expect((await menu(page).getByRole('listitem').getByRole('link').evaluateAll((all) => all.map((link) => (link.getAttribute('href') ?? '').split('/').at(-1)!))).filter((path) => parts.has(path))).toEqual([])
  await expect(menu(page).getByRole('link', { name: 'Page for employees' })).toHaveCount(0)
})

for (const role of ['administrator', 'operator', 'builder', 'approver', 'auditor'])
  test(`each page of the menu opens in time for somebody who is ${role}`, async ({ context, bench }) => {
    test.setTimeout(180_000)
    const page = await open(bench, context, [role])
    const times: number[] = []
    for (const path of await linksOf(page))
      await test.step(path, async () => {
        const began = Date.now()
        await menu(page).locator(`a[href$="/${AREA}/${path}"]`).click()
        await expect(page).toHaveURL(new RegExp(`/${AREA}/${path}`))
        await isThere(page)
        times.push(Date.now() - began)
        await expect(page.getByRole('alert'), 'no page says that something went wrong').toHaveCount(0)
        await expect(menu(page).locator('[aria-current="page"]')).toHaveAttribute('href', new RegExp(`/${AREA}/${path}$`))
        for (const colorScheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme })
          await expectAccessible(page)
        }
      })
    // ten times of what is allowed: other tests work on this machine too. The guide has the numbers of a quiet one
    expect(Math.max(...times)).toBeLessThan(10_000)
  })

/** What stands on a page, without what a minute later has other words: its headings and its buttons and fields. */
const standsOn = async (page: Page): Promise<string[]> => {
  await isThere(page)
  return main(page).evaluate((all) => [...all.querySelectorAll('h1, h2, h3, button, input, select, [role=tab]')]
    .filter((one) => one.checkVisibility())
    .map((one) => `${one.tagName} ${(one.getAttribute('aria-label') ?? (one.tagName === 'SELECT' || one.tagName === 'INPUT' ? (one as HTMLInputElement).labels?.[0]?.textContent : one.textContent) ?? '').trim()}`))
}

test('Back, Forward, a reload in the middle and a second tab show each page as it was', async ({ context, bench }) => {
  test.setTimeout(300_000)
  const page = await open(bench, context, ['administrator', 'operator', 'auditor'])
  const broken: string[] = []
  page.on('pageerror', (error) => broken.push(`${page.url()}: ${error.message}`))
  const links = await linksOf(page)
  const seen = new Map<string, string[]>()
  for (const path of links) {
    await menu(page).locator(`a[href$="/${AREA}/${path}"]`).click()
    await expect(page).toHaveURL(new RegExp(`/${AREA}/${path}`))
    seen.set(path, await standsOn(page))
  }
  const same = async (shown: Page, path: string, how: string) => {
    await expect(shown, `${path}, ${how}`).toHaveURL(new RegExp(`/${AREA}/${path}(\\?|$)`))
    await expect.poll(() => standsOn(shown), `${path}, ${how}`).toEqual(seen.get(path))
  }
  for (const path of links.slice(0, -1).toReversed()) {
    await page.goBack()
    await same(page, path, 'after Back')
  }
  const second = await context.newPage()
  second.on('pageerror', (error) => broken.push(`${second.url()}: ${error.message}`))
  for (const path of links.slice(1)) {
    await page.goForward()
    // it is asked for again before its answers are there
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.reload()
    await same(page, path, 'after Forward and two reloads')
    await second.goto(`${bench.address}/areas/${AREA}/${path}`)
    await same(second, path, 'in a second tab')
  }
  expect(broken).toEqual([])
})

for (const [browser, strict] of Object.entries({ 'keeps nothing and refuses what it can': allowsNothing, 'got the page without encryption': hasNoEncryption, 'has no room left': hasNoRoom }))
  test(`in a browser that ${browser}, each page shows what it shows in any other`, async ({ context, bench }) => {
    test.setTimeout(240_000)
    const page = await open(bench, context, ['administrator', 'operator', 'auditor'])
    const other = await context.newPage()
    const broken: string[] = []
    other.on('pageerror', (error) => broken.push(`${other.url()}: ${error.message}`))
    await other.addInitScript(strict)
    for (const path of await linksOf(page)) {
      await page.goto(`${bench.address}/areas/${AREA}/${path}`)
      const stands = await standsOn(page)
      await other.goto(`${bench.address}/areas/${AREA}/${path}`)
      await expect.soft.poll(() => standsOn(other), path).toEqual(stands)
    }
    expect(broken).toEqual([])
  })

test('words that somebody looked for and a filter are still there after a reload, after Back and in a second tab', async ({ context, bench }) => {
  test.setTimeout(240_000)
  const page = await open(bench, context, ['administrator', 'operator', 'auditor'])
  const fieldsOf = (shown: Page) => main(shown).locator('input[type=search]:visible')
  const searched: string[] = []
  for (const path of await linksOf(page)) {
    await menu(page).locator(`a[href$="/${AREA}/${path}"]`).click()
    await expect(page).toHaveURL(new RegExp(`/${AREA}/${path}`))
    await isThere(page)
    if ((await fieldsOf(page).count()) === 0) continue
    searched.push(path)
    await fieldsOf(page).first().fill('refund')
    await fieldsOf(page).first().press('Enter')
    await expect.soft(page, path).toHaveURL(/refund/)
    await isThere(page)
    const address = page.url()
    await page.reload()
    await isThere(page)
    await expect.soft(fieldsOf(page).first(), `${path}, after a reload`).toHaveValue('refund')
    await menu(page).locator('a[href$="/overview"]').click()
    await expect(page).toHaveURL(/overview/)
    await page.goBack()
    await isThere(page)
    expect.soft(page.url(), `${path}, after Back`).toBe(address)
    await expect.soft(fieldsOf(page).first(), `${path}, after Back`).toHaveValue('refund')
    const second = await context.newPage()
    await second.goto(address)
    await isThere(second)
    await expect.soft(fieldsOf(second).first(), `${path}, in a second tab`).toHaveValue('refund')
    await second.close()
  }
  // a list with few entries has no search, so these are not all of them
  expect(searched).toEqual(expect.arrayContaining(['inbox', 'runs', 'agents', 'changes']))
})

/** What slides, turns or grows: everything that moves beside a colour and a shadow. */
const moving = (all: Element) => [...all.querySelectorAll('*')].flatMap((one) => ['', '::before', '::after'].flatMap((part) => {
  const { transitionProperty, transitionDuration, animationName, animationDuration, scrollBehavior } = getComputedStyle(one, part)
  const lasts = (times: string) => times.split(',').some((time) => Number.parseFloat(time) * (time.trim().endsWith('ms') ? 1 : 1000) > 1)
  const isMoved = lasts(transitionDuration) && /all|transform|translate|rotate|scale|width|height|top|right|bottom|left|inset|margin|padding|grid|flex/.test(transitionProperty)
  const words = [isMoved && `changes ${transitionProperty}`, animationName !== 'none' && lasts(animationDuration) && `plays ${animationName}`, scrollBehavior === 'smooth' && 'scrolls smoothly'].filter((word) => word !== false)
  return words.length > 0 ? [`${one.tagName.toLowerCase()}${part}.${one.getAttribute('class') ?? ''}: ${words.join(', ')}`] : []
}))
test('nothing slides or turns on any page for somebody who wants less movement', async ({ browser, bench }) => {
  test.setTimeout(180_000)
  const page = await open(bench, await browser.newContext({ reducedMotion: 'reduce' }), ['administrator', 'operator', 'auditor'])
  for (const path of await linksOf(page)) {
    await menu(page).locator(`a[href$="/${AREA}/${path}"]`).click()
    await expect(page).toHaveURL(new RegExp(`/${AREA}/${path}`))
    // also while the page waits for its answers
    expect.soft(await page.locator('body').evaluate(moving), `${path}, while it waits`).toEqual([])
    await isThere(page)
    expect.soft(await page.locator('body').evaluate(moving), path).toEqual([])
  }
})

/** What somebody misses who listens: one heading of the first level, no level that is skipped on the way down, and a head for each row of a table. */
const unheard = (main: Element): string[] => {
  const isSeen = (one: Element) => one.checkVisibility() && !one.closest('[aria-hidden="true"]')
  const heads = [...main.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter(isSeen)
  const level = (one: Element) => Number(one.tagName.slice(1))
  const first = heads.filter((one) => level(one) === 1).length
  const rows = [...main.querySelectorAll('tbody tr')].filter((row) => isSeen(row) && row.querySelectorAll('td').length > 1 && !row.querySelector('th'))
  return [
    ...(first === 1 ? [] : [`${first} headings of the first level`]),
    ...heads.flatMap((one, at) => (at > 0 && level(one) > level(heads[at - 1]!) + 1 ? [`${heads[at - 1]!.tagName} and then ${one.tagName} ${one.textContent.trim().slice(0, 60)}`] : [])),
    ...rows.slice(0, 1).map((row) => `a row without a head: ${row.textContent.trim().slice(0, 60)}`),
  ]
}
test('whoever listens goes through each page by its headings and hears the head of each row', async ({ context, bench }) => {
  test.setTimeout(180_000)
  const page = await open(bench, context, ['administrator', 'operator', 'builder', 'approver', 'auditor'])
  for (const path of await linksOf(page)) {
    await menu(page).locator(`a[href$="/${AREA}/${path}"]`).click()
    await expect(page).toHaveURL(new RegExp(`/${AREA}/${path}`))
    await isThere(page)
    expect.soft(await main(page).evaluate(unheard), path).toEqual([])
  }
})

test('on a phone 390 pixels wide the menu stands behind one button, and each page has room', async ({ browser, bench }) => {
  test.setTimeout(180_000)
  const context = await browser.newContext(PHONE)
  const page = await open(bench, context, ['administrator'])
  await expect(menu(page).getByRole('listitem').first()).toBeHidden()
  await openMenu(page).tap()
  await expect(openMenu(page)).toHaveAttribute('aria-expanded', 'true')
  await fits(page)
  await expectAccessible(page)
  const small = await menu(page).getByRole('link').evaluateAll((links) => links.filter((link) => link.getBoundingClientRect().height < 24).map((link) => link.textContent))
  expect(small, 'a finger finds each one').toEqual([])
  const paths = await linksOf(page)
  await openMenu(page).tap()
  for (const path of paths)
    await test.step(path, async () => {
      await openMenu(page).tap()
      await menu(page).locator(`a[href$="/${AREA}/${path}"]`).tap()
      await expect(page).toHaveURL(new RegExp(`/${AREA}/${path}`))
      await expect(menu(page).getByRole('listitem').first(), 'the menu goes away again').toBeHidden()
      await isThere(page)
      await fits(page)
    })
  await context.close()
})

// WCAG 1.4.12, the colours that somebody chose for the whole system, and WCAG 1.4.11
test('no page loses anything with wider spaces between letters and lines or in a contrast theme, and nothing without words is too pale', async ({ context, bench, browserName }) => {
  test.skip(browserName !== 'chromium', 'one browser says it for all')
  test.setTimeout(240_000)
  const page = await open(bench, context, ['administrator', 'operator', 'builder', 'approver', 'auditor'])
  const lost: string[] = []
  for (const path of await linksOf(page))
    await test.step(path, async () => {
      // so high that the whole page is in the window, where both look
      await page.setViewportSize({ width: 1280, height: 2600 })
      await page.goto(`${bench.address}/areas/${AREA}/${path}`)
      await isThere(page)
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme })
        // with the line of the focus, at so many presses of Tab
        lost.push(...(await palePartsOf(page, { stops: 25 })).map((what) => `${path}, ${colorScheme}: ${what}`))
      }
      lost.push(...(await lostInHighContrast(page, { stops: 0 })).map((what) => `${path}, in a contrast theme: ${what}`))
      for (const width of [1280, 320]) {
        await page.setViewportSize({ width, height: 2600 })
        lost.push(...(await lostWithWideText(page)).map((what) => `${path} at ${width}, with wider spaces: ${what}`))
      }
    })
  expect(lost).toEqual([])
})

// an office laptop that draws everything at 125 %, and a telephone on its side
test('in a low window each button and field of a page can be reached, and what stays in its place leaves room', async ({ context, bench, browserName }) => {
  test.skip(browserName !== 'chromium', 'one browser says it for all')
  test.setTimeout(240_000)
  const page = await open(bench, context, ['administrator', 'operator', 'builder', 'approver', 'auditor'])
  const lost: string[] = []
  for (const path of await linksOf(page))
    await test.step(path, async () => {
      await page.goto(`${bench.address}/areas/${AREA}/${path}`)
      await isThere(page)
      for (const [width, height] of [[1093, 500], [844, 390]] as const) {
        await page.setViewportSize({ width, height })
        lost.push(...(await lostInLowWindow(page)).map((what) => `${path} at ${width} x ${height}: ${what}`))
      }
    })
  expect(lost).toEqual([])
})

test('each page is whole on paper, and every word stands out from white although the page is dark', async ({ context, bench, browserName }) => {
  test.skip(browserName !== 'chromium', 'one browser says it for all')
  test.setTimeout(240_000)
  const page = await open(bench, context, ['administrator', 'operator', 'builder', 'approver', 'auditor'])
  await page.emulateMedia({ colorScheme: 'dark' })
  const lost: string[] = []
  for (const path of await linksOf(page))
    await test.step(path, async () => {
      await page.goto(`${bench.address}/areas/${AREA}/${path}`)
      await isThere(page)
      lost.push(...(await lostOnPaper(page, { words: true })).map((what) => `${path}: ${what}`))
    })
  expect(lost).toEqual([])
})

test('with the keyboard alone, in German: along the whole menu to its last page, and past it with one press', async ({ browser, bench }) => {
  const context = await browser.newContext({ locale: 'de-DE' })
  const page = await open(bench, context, ['administrator'])
  const pages = page.getByRole('navigation', { name: 'Seiten' })
  const last = pages.getByRole('listitem').getByRole('link').last()
  await walkTo(page, last)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/new-parts$/)
  await expect(main(page).getByRole('heading', { level: 1 })).toBeFocused()
  await expect(main(page)).toContainText(/(\d+) von \1 an/)

  // nobody has to go through thirty links on each page
  await page.reload()
  await isThere(page)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(main(page)).toBeFocused()
  await context.close()
})

test('an employee sees the page for employees and nothing of the parts behind it', async ({ context, bench }) => {
  await bench.signInAs(context, 'Mia Member', { [AREA]: ['employee'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}`)
  await expect(page).toHaveURL(new RegExp(`/work/${AREA}`))
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  await expectAccessible(page)
  for (const route of ['new_parts.list', 'models.list', 'secrets.list', 'budgets.list', 'webhooks.list', 'box.get'] as const)
    expect((await context.request.get(`${bench.address}${API_ROUTES[route].path.replace('{area}', AREA)}`)).status(), route).toBe(403)
})

test('after a mistake of the Runtime one press on "Try again" brings the whole page back, and not one part of it', async ({ context, bench }) => {
  test.setTimeout(180_000)
  const page = await open(bench, context, ['administrator', 'operator'])
  const headings = () => main(page).getByRole('heading').allInnerTexts()
  const isAnswer = (url: URL) => /\/api\/v1\//.test(url.pathname) && !url.pathname.endsWith('/api/v1/me')
  // each of them asks more than one question, and some of these only once an hour
  for (const path of ['programs', 'sealed-box', 'access', 'problems', 'changes/print']) {
    await page.goto(`${bench.address}/areas/${AREA}/${path}`)
    await isThere(page)
    await expect.poll(async () => (await headings()).length, path).toBeGreaterThan(path === 'problems' ? 0 : 1)
    const whole = await headings()
    await page.route(isAnswer, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong', requestId: 'made-up-1' } } }))
    await page.reload()
    const again = main(page).getByRole('button', { name: 'Try again' })
    await expect(again.first(), path).toBeVisible()
    await expect(main(page).getByText('Something went wrong in the Runtime.').first()).toBeVisible()
    await page.unroute(isAnswer)
    await again.first().click()
    await expect(again, path).toHaveCount(0)
    await isThere(page)
    await expect.poll(headings, path).toEqual(whole)
  }

  // one question of several fails: the page says that a part is missing, and never that there is none
  await page.goto(`${bench.address}/areas/${AREA}/programs`)
  await expect(main(page).getByRole('heading', { name: 'gRPC' })).toBeVisible()
  await page.route('**/api/v1/areas/*/grpc', (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong', requestId: 'made-up-2' } } }))
  await page.reload()
  const missing = main(page).getByRole('alert').filter({ hasText: 'A part of this page is missing, because something went wrong.' })
  await expect(missing).toBeVisible()
  await expect(main(page).getByRole('heading', { name: 'gRPC' })).toHaveCount(0)
  await expectAccessible(page)
  await page.unroute('**/api/v1/areas/*/grpc')
  await missing.getByRole('button', { name: 'Try again' }).click()
  await expect(main(page).getByRole('heading', { name: 'gRPC' })).toBeVisible()
  await expect(missing).toHaveCount(0)
})
