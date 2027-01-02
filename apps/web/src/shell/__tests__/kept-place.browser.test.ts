/** In Chromium: a page stands where the person left it after Back and Forward (`kept-place.ts`, #1635 and #1865). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Page } from '@playwright/test'
import { join } from 'node:path'
import { browserPage } from './fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/kept-place-entry.tsx'))
const LIST = '/o/acme/specs/SHOP/items'
const down = (page: Page, of = 'main') => page.locator(of).evaluate((one) => Math.round(one.scrollTop))
const wait = (page: Page, ms = 500) => page.evaluate((for_) => new Promise((done) => setTimeout(() => done(null), for_)), ms)
/** At the list with all of its rows, and `to` pixels down. */
const atList = (work: (page: Page) => Promise<void>, to = 1200) => fixture.open(async (page) => {
  await page.evaluate((path) => (window as unknown as { go(path: string): void }).go(path), LIST)
  await page.locator('#row-59').waitFor()
  await page.locator('main').evaluate((main, top) => { main.scrollTop = top }, to)
  await work(page)
})
const follow = async (page: Page, row: number) => {
  await page.locator(`#row-${row} a`).press('Enter')
  await page.locator('h1', { hasText: `SHOP-${row}` }).waitFor()
}
const back = async (page: Page) => {
  await page.goBack()
  await page.locator('#row-59').waitFor()
  await wait(page)
}

describe.skipIf(fixture.isMissing)('the place of a page', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  test('Back: as far down as before, though the rows come late, with the keyboard at the link of the list and not at the one of the menu', async () => {
    await atList(async (page) => {
      await follow(page, 30)
      expect(await down(page)).toBe(0)
      await back(page)
      expect(await down(page)).toBe(1200)
      expect(await page.evaluate(() => document.activeElement?.closest('[id^="row-"]')?.id)).toBe('row-30')
      await page.goForward()
      await page.locator('h1', { hasText: 'SHOP-30' }).waitFor()
      expect(await down(page)).toBe(0)
    })
  }, 60_000)

  test('a link to another page: what the two have in common begins at the top, also where the page scrolls in a part of `main`; the menu stays', async () => {
    await atList(async (page) => {
      for (const [of, to] of [['#below-the-bar', 90], ['nav', 70]] as const) await page.locator(of).evaluate((one, top) => { one.scrollTop = top }, to)
      await follow(page, 30)
      expect([await down(page), await down(page, '#below-the-bar'), await down(page, 'nav')]).toEqual([0, 0, 70])
    })
  }, 60_000)

  test('something new stands above: the same row is at the edge; where that row is another one, the same number of pixels', async () => {
    await atList(async (page) => {
      const seen = await page.locator('#row-30').evaluate((row) => Math.round(row.getBoundingClientRect().top))
      await follow(page, 30)
      await page.goBack()
      await page.evaluate(() => (window as unknown as { setNotes(count: number): void }).setNotes(3))
      await page.locator('#row-59').waitFor()
      await wait(page)
      const now = await page.locator('#row-30').evaluate((row) => Math.round(row.getBoundingClientRect().top))
      // the place is counted in children: the third one before is another row, so only the pixels count
      expect(now - seen).toBe(120)
      expect(await down(page)).toBe(1200)
    })
  }, 60_000)

  test('what stays at the edge while the rest scrolls, such as the choice of a page on a phone: the row below it is where it was', async () => {
    for (const style of ['main > h1 { position: sticky; top: 0; height: 40px; margin: 0; background: white }', 'main > h1 { position: sticky; top: 8px; height: 30px; margin: 0; background: white } #more { position: sticky; top: 30px; height: 30px; background: white }']) {
      await atList(async (page) => {
        await page.addStyleTag({ content: style })
        await page.locator('main').evaluate((main) => { main.scrollTop = 1210 })
        await follow(page, 30)
        await page.goBack()
        await page.locator('#row-59').waitFor()
        await wait(page)
        expect(await down(page), style).toBe(1210)
      })
    }
  }, 60_000)

  test('a sheet that opens and closes beside the list moves nothing, wherever the list was meanwhile', async () => {
    await atList(async (page) => {
      await page.locator('#row-30 button').click()
      await page.locator('#close').waitFor()
      await page.locator('main').evaluate((main) => { main.scrollTop = 700 })
      await page.locator('#close').click()
      await page.locator('#close').waitFor({ state: 'detached' })
      await wait(page)
      expect(await down(page)).toBe(700)
      await page.goForward()
      await page.locator('#close').waitFor()
      await wait(page)
      expect(await down(page)).toBe(700)
      // from the sheet to a page and back: the list and its sheet
      await page.locator('main').evaluate((main) => { main.scrollTop = 900 })
      await follow(page, 25)
      await back(page)
      await page.locator('#close').waitFor()
      expect(await down(page)).toBe(900)
    })
  }, 60_000)

  test('what was unfolded is unfolded again, a menu is not', async () => {
    await atList(async (page) => {
      await page.locator('#more summary').click()
      await page.locator('#menu').evaluate((menu: HTMLDetailsElement) => { menu.open = true })
      await follow(page, 2)
      await back(page)
      expect(await page.locator('#more').getAttribute('open')).toBe('')
      expect(await page.locator('#menu').getAttribute('open')).toBeNull()
    }, 0)
  }, 60_000)

  test('the row goes again, such as that of what was just deleted: the keyboard goes on at the heading, not at the top of the app', async () => {
    await atList(async (page) => {
      await follow(page, 30)
      await back(page)
      await page.evaluate(() => (window as unknown as { setGone(row: number): void }).setGone(30))
      await page.locator('#row-30').waitFor({ state: 'detached' })
      await wait(page)
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Items')
      expect(await down(page)).toBe(1200)
    })
  }, 60_000)

  test('whoever scrolls before the rows are there stays where they are', async () => {
    await atList(async (page) => {
      await follow(page, 30)
      await page.goBack()
      await page.locator('main').dispatchEvent('wheel')
      await page.locator('#row-59').waitFor()
      await wait(page)
      expect(await down(page)).toBe(0)
    })
  }, 60_000)

  test('a list that grew with its button has as many lines again, all at once or one part after the other, and an open group is open; another question begins anew', async () => {
    await fixture.open(async (page) => {
      const go = (path: string) => page.evaluate((to) => (window as unknown as { go(path: string): void }).go(to), path)
      const lines = () => page.evaluate(() => ['most', 'group', 'part'].map((id) => document.querySelectorAll(`#${id} li`).length))
      const asked = () => page.evaluate(() => (window as unknown as { asked: number }).asked)
      await go('/o/acme/specs/SHOP/grows')
      await page.getByRole('button', { name: 'More parts' }).click()
      await page.locator('#part li').nth(39).waitFor()
      await page.getByRole('button', { name: 'More of most' }).click()
      await page.getByRole('button', { name: 'More of most' }).click()
      await page.getByRole('button', { name: 'Group' }).click()
      expect(await lines()).toEqual([60, 1, 40])
      expect(await asked()).toBe(2)
      const link = page.getByRole('link', { name: 'part 35' })
      await link.scrollIntoViewIfNeeded()
      const stood = await link.evaluate((one) => Math.round(one.getBoundingClientRect().top))
      await link.press('Enter')
      await page.locator('h1', { hasText: 'SHOP-part35' }).waitFor()
      await page.goBack()
      await page.locator('#part li').nth(39).waitFor()
      await wait(page)
      expect(await lines()).toEqual([60, 1, 40])
      // two parts, and no third one
      expect(await asked()).toBe(4)
      expect(Math.abs(await link.evaluate((one) => Math.round(one.getBoundingClientRect().top)) - stood)).toBeLessThan(2)
      expect(await link.evaluate((one) => one === document.activeElement)).toBe(true)

      // a reload is the same
      await page.reload()
      await page.locator('#part li').nth(39).waitFor()
      await wait(page)
      expect(await lines()).toEqual([60, 1, 40])

      // another question, and a visit by a link
      await go('/o/acme/specs/SHOP/grows?find=a')
      await wait(page)
      expect((await lines())[0]).toBe(20)
      await go(LIST)
      await go('/o/acme/specs/SHOP/grows')
      await wait(page)
      expect(await lines()).toEqual([20, 0, 20])
    })
  }, 60_000)

  test('a reload before the list was there again, and one without a connection: the next one still finds what was open', async () => {
    await fixture.open(async (page) => {
      await page.evaluate((to) => (window as unknown as { go(path: string): void }).go(to), '/o/acme/specs/SHOP/grows')
      const line = page.getByRole('button', { name: 'Late line' })
      const isOpen = () => line.getAttribute('aria-expanded')
      await line.click()
      await page.getByRole('button', { name: 'More of most' }).click()
      expect(await isOpen()).toBe('true')

      // the answer with the list does not come, and the person reloads again
      await page.evaluate(() => sessionStorage.setItem('hold', ''))
      await page.reload()
      await page.locator('#part li').first().waitFor()
      expect(await line.count()).toBe(0)
      await page.evaluate(() => sessionStorage.removeItem('hold'))
      await page.reload()
      await line.waitFor()
      expect(await isOpen()).toBe('true')
      expect(await page.locator('#most li').count()).toBe(40)

      // no connection: the browser shows a page of its own, and the entry of its history has lost its name
      await page.context().setOffline(true)
      await page.reload().catch(() => {})
      await page.context().setOffline(false)
      await page.reload()
      await line.waitFor()
      expect(await isOpen()).toBe('true')
      expect(await page.locator('#most li').count()).toBe(40)

      // what the person closed stays closed
      await line.click()
      await page.reload()
      await line.waitFor()
      expect(await isOpen()).toBe('false')

      // a visit by a link begins anew
      await line.click()
      await page.evaluate((to) => (window as unknown as { go(path: string): void }).go(to), LIST)
      await page.evaluate((to) => (window as unknown as { go(path: string): void }).go(to), '/o/acme/specs/SHOP/grows')
      await line.waitFor()
      expect(await isOpen()).toBe('false')
      const address = page.url()
      await page.goto('about:blank')
      await page.goto(address)
      await line.waitFor()
      expect(await isOpen()).toBe('false')
    })
  }, 60_000)

  test('after Back, an address of the same page with other words in it is a visit of its own, although the history is no longer than before', async () => {
    await fixture.open(async (page) => {
      const go = (to: string) => page.evaluate((path) => (window as unknown as { go(path: string): void }).go(path), to)
      const line = page.getByRole('button', { name: 'Late line' })
      const grows = '/o/acme/specs/SHOP/grows'
      await go(`${grows}?find=basket`)
      await line.click()
      await go(LIST)
      await page.goBack()
      await line.waitFor()
      expect(await line.getAttribute('aria-expanded')).toBe('true')
      const length = await page.evaluate(() => window.history.length)
      // the new entry takes the place of the one that Back left
      await page.goto(new URL(grows, page.url()).href)
      await line.waitFor()
      expect(await page.evaluate(() => window.history.length)).toBe(length)
      expect(await line.getAttribute('aria-expanded')).toBe('false')
    })
  }, 60_000)

  test('places that another version of the app has kept in another form: the page begins anew, and does not stop', async () => {
    for (const values of [null, 7, { most: 'many', groups: 7, part: {} }, { groups: [7, null, [1]] }]) {
      await fixture.open(async (page) => {
        const errors: string[] = []
        page.on('pageerror', ({ message }) => errors.push(message))
        await page.evaluate(() => (window as unknown as { go(path: string): void }).go('/o/acme/specs/SHOP/grows'))
        await page.getByRole('button', { name: 'More of most' }).click()
        // the page writes what holds when it goes, so the other form is put in its place before the next one begins
        await page.addInitScript((other) => {
          const all = JSON.parse(sessionStorage.getItem('nexgile.studio.places') ?? '[]') as [string, { values: unknown }][]
          for (const [, kept] of all) kept.values = other
          sessionStorage.setItem('nexgile.studio.places', JSON.stringify(all))
        }, values)
        await page.reload()
        await page.locator('#part li').first().waitFor()
        await wait(page)
        expect(await page.evaluate(() => document.querySelectorAll('#most li').length)).toBe(20)
        expect(errors).toEqual([])
      })
    }
  }, 60_000)

  test('a board stands as far to the side as it did, and a visit by a link begins at its first column', async () => {
    await fixture.open(async (page) => {
      const go = (path: string) => page.evaluate((to) => (window as unknown as { go(path: string): void }).go(to), path)
      const aside = () => page.locator('#board').evaluate((one) => one.scrollLeft)
      await go('/o/acme/specs/SHOP/grows')
      await page.locator('#part li').nth(19).waitFor()
      await page.locator('#board').evaluate((one) => { one.scrollLeft = 700 })
      // the keyboard alone: a mouse would bring the link, which stands at the left, into the window
      await page.locator('#board a').evaluate((one: HTMLElement) => one.focus({ preventScroll: true }))
      await page.keyboard.press('Enter')
      await page.locator('h1', { hasText: 'SHOP-card' }).waitFor()
      await page.goBack()
      await page.locator('#part li').nth(19).waitFor()
      await wait(page)
      expect(await aside()).toBe(700)
      await go(LIST)
      await go('/o/acme/specs/SHOP/grows')
      await page.locator('#part li').nth(19).waitFor()
      await wait(page)
      expect(await aside()).toBe(0)
    })
  }, 60_000)

  test('a part that does not come any more is asked for twice, and the page is left in peace', async () => {
    await fixture.open(async (page) => {
      const asked = () => page.evaluate(() => (window as unknown as { asked: number }).asked)
      await page.evaluate(() => (window as unknown as { go(path: string): void }).go('/o/acme/specs/SHOP/grows'))
      await page.getByRole('button', { name: 'More parts' }).click()
      await page.locator('#part li').nth(39).waitFor()
      await page.getByRole('link', { name: 'part 15' }).press('Enter')
      await page.locator('h1', { hasText: 'SHOP-part15' }).waitFor()
      await page.evaluate(() => Object.assign(window, { loses: true }))
      await page.goBack()
      await page.locator('#part li').nth(19).waitFor()
      await wait(page, 1_500)
      // two before, the first part, and two tries
      expect(await asked()).toBe(5)
      expect(await page.locator('#part li').count()).toBe(20)
      // the button works as ever
      await page.evaluate(() => Object.assign(window, { loses: false }))
      await page.getByRole('button', { name: 'More parts' }).click()
      await page.locator('#part li').nth(39).waitFor()
      expect(await asked()).toBe(6)
    })
  }, 60_000)
})
