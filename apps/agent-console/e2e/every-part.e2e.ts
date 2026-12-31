/**
 * An area in which every new part is on (RDY-2, #2128): the menu has all of its pages in groups, each one opens in time, has room at 390 pixels and by keyboard, and
 * people with each role see what is theirs. The other area of the same person has none of it.
 */
import type { BrowserContext, Page } from '@playwright/test'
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
  // what people ask about their own data is for operators and auditors, and the door for the help of the vendor is there as soon as somebody has set one up
  expect(every.filter((path) => !links.includes(path))).toEqual(['requests', 'help'])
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

/** Links with no other words beside them, and buttons, that are less than 24 pixels high. */
const tooSmall = (main: Element) => [...main.querySelectorAll('a[href], button')].filter((one) => {
  const { width, height } = one.getBoundingClientRect()
  const beside = (one.parentElement?.textContent.trim().length ?? 0) - one.textContent.trim().length
  return width > 0 && height > 0 && height < 24 && (one.tagName === 'BUTTON' || beside < 4)
}).map((one) => `${one.textContent.trim().slice(0, 60)}: ${Math.round(one.getBoundingClientRect().height)}`)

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
      expect(await page.locator('main').evaluate(tooSmall), 'a thumb finds each link that stands alone, and each button').toEqual([])
    })
  await context.close()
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
