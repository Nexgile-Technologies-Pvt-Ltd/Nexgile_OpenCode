/**
 * The page bar in Chromium (UIK-1): one line of 38 pixels whatever stands in it and however wide it is, what left the line
 * is in the menu with the same words, and the menu answers to the keys of a menu.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import { inItsPlace } from '@nexgile/ui/from-right'
import type { PageBarPage } from './fixtures/page-bar-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/page-bar-entry.tsx'))
/** What the app's base styles do to these elements, and the few tokens that have a size. */
const BASE = `*, ::before, ::after { box-sizing: border-box; margin: 0; padding: 0; border: 0 solid }
  ul { list-style: none } button { font: inherit; color: inherit }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%) }
  :root { --fs-label: .875rem; --fs-label-sm: .8125rem; --fs-caption: .75rem; --font-sans: sans-serif; --z-dropdown: 50; --z-modal: 100; --background: #fff; --border: #ccc }`

type Next = Parameters<PageBarPage['set']>[0]

describe.skipIf(fixture.isMissing)('the page bar', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const open = (work: (page: Page) => Promise<void>, viewport = { width: 1920, height: 900 }) => fixture.open(async page => {
    await page.setViewportSize(viewport)
    await page.addStyleTag({ content: BASE })
    await page.addStyleTag({ path: join(import.meta.dir, '../page-bar.css') })
    await page.locator('[data-page-bar]').waitFor()
    await work(page)
  })
  const settle = (page: Page) => page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 0)))))
  const show = async (page: Page, next: Next) => {
    await page.evaluate(value => (window as unknown as PageBarPage).set(value), next)
    await settle(page)
  }
  /** The menu moves the focus in a step of its own. */
  const press = async (page: Page, key: string) => {
    await page.keyboard.press(key)
    await settle(page)
  }
  const ran = (page: Page) => page.evaluate(() => (window as unknown as PageBarPage).ran)

  /** The parts that are seen, from left to right, and everything that is wrong with their boxes. */
  const line = (page: Page) => page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>('[data-page-bar]')!
    const box = bar.getBoundingClientRect()
    const wrong: string[] = []
    if (box.height !== 38) wrong.push(`the bar is ${box.height} high`)
    if (bar.scrollWidth > bar.clientWidth) wrong.push(`its contents are ${bar.scrollWidth} wide in ${bar.clientWidth}`)
    const parts = [...bar.querySelectorAll<HTMLElement>('[data-bar-part]')].map(part => ({ part, rect: part.getBoundingClientRect() })).filter(({ rect }) => rect.width > 0)
    parts.forEach(({ part, rect }, index) => {
      const name = part.dataset.barPart
      if (rect.top < box.top || rect.bottom > box.bottom) wrong.push(`${name} stands outside the line`)
      if (rect.left < box.left || rect.right > box.right + 0.5) wrong.push(`${name} stands outside the bar`)
      const before = parts[index - 1]
      if (before && rect.left < before.rect.right - 0.5) wrong.push(`${name} lies over ${before.part.dataset.barPart}`)
    })
    return { parts: parts.map(({ part }) => part.dataset.barPart!), wrong }
  })
  /** The menu is there and listens (it does so two late drawings after it is seen). */
  const isOpen = async (page: Page) => {
    const menu = page.locator('[data-page-bar-entries]')
    await menu.waitFor()
    await page.waitForTimeout(300)
    return menu
  }
  const openMenu = async (page: Page) => {
    await page.locator('[data-page-bar-menu]').click()
    return isOpen(page)
  }
  /** What the menu says, and closed again. */
  const menuText = async (page: Page) => {
    const menu = await openMenu(page)
    const words = { text: await menu.innerText(), about: await menu.locator('[data-about]').evaluateAll(lines => lines.map(node => (node as HTMLElement).dataset.about)), entries: await menu.locator('[data-bar-entry]').evaluateAll(entries => entries.map(node => (node as HTMLElement).dataset.barEntry)) }
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'detached' })
    return words
  }
  /** Each part that is not there whole stands in the menu, word for word. */
  const isReadable = async (page: Page, whole: Record<string, string>) => {
    const missing = await page.evaluate(() => {
      const seen = (name: string) => document.querySelector<HTMLElement>(`[data-page-bar] [data-bar-part="${name}"]`)
      const isWhole = (part: HTMLElement | null) => {
        if (!part || part.getBoundingClientRect().width === 0) return false
        if (part.dataset.barAction) return true
        const words = part.querySelector<HTMLElement>('span:last-child') ?? part
        // `scrollWidth` is a whole number, and half a pixel is enough for "…"
        const range = document.createRange()
        range.selectNodeContents(words)
        return range.getBoundingClientRect().width <= words.getBoundingClientRect().width + 0.02
      }
      return ['title', 'state', 'fact', 'approve', 'agent'].filter(name => seen(name) && !isWhole(seen(name)))
    })
    if (missing.length === 0) return missing
    const { text } = await menuText(page)
    for (const name of missing) expect(text).toContain(whole[name]!)
    return missing
  }

  const LONG = 'Zahlungsmittelverwaltung'.repeat(9).slice(0, 200)
  const READ_AT = [320, 390, 640, 900, 1280]
  const TITLES = { short: 'Cart', usual: 'Checkout with saved cards', '200 letters without a space': LONG, Arabic: 'الدفع بالبطاقات المحفوظة في المتجر الإلكتروني', emoji: '👩‍👩‍👧‍👦 Family cart 🛒' }

  test.each(Object.entries(TITLES))('38 pixels, nothing over another and nothing lost at any width: a name that is %s', async (_, title) => {
    await open(async page => {
      for (const [people, buttons] of [[0, 2], [1, 2], [3, 2], [4, 2], [40, 2], [4, 1], [4, 0]] as const) {
        for (const width of [320, 390, 520, 640, 768, 900, 1024, 1280, 1440, 1920]) {
          const words = { title, state: 'Waiting for approval', fact: 'Version 3, changed two days ago', approve: 'Ask for approval', agent: 'Ask the agent' }
          await show(page, { width, title, state: words.state, fact: words.fact, people, buttons })
          const { parts, wrong } = await line(page)
          const at = `${width} pixels, ${people} people, ${buttons} buttons`
          expect({ at, wrong }).toEqual({ at, wrong: [] })
          expect(parts.slice(0, 2)).toEqual(['title', 'state'])
          if (people === 40 && READ_AT.includes(width)) await isReadable(page, words)
        }
      }
    })
  }, 120_000)

  test('the agent panel takes 300 pixels: the fact goes, the people stay; it closes and all is back', async () => {
    await open(async page => {
      await show(page, { width: 960, people: 4 })
      expect((await line(page)).parts).toEqual(['title', 'state', 'fact', 'people', 'approve', 'agent', 'menu'])
      await show(page, { width: 660 })
      expect((await line(page)).parts).toEqual(['title', 'state', 'people', 'approve', 'agent', 'menu'])
      await show(page, { width: 560 })
      expect((await line(page)).parts).toEqual(['title', 'state', 'approve', 'agent', 'menu'])
      const { about } = await menuText(page)
      expect(about).toEqual(['fact', 'people'])
      await show(page, { width: 960 })
      expect((await line(page)).parts).toEqual(['title', 'state', 'fact', 'people', 'approve', 'agent', 'menu'])
      // each of them has a face or is in the list behind the number: the menu does not say it once more
      expect((await menuText(page)).about).toEqual([])
    })
  }, 60_000)

  test('somebody spreads the letters while the page is open (WCAG 1.4.12): what has no room any more goes into the menu, and comes back with the usual letters', async () => {
    await open(async page => {
      for (const width of [420, 560, 660, 800, 960, 1280]) {
        await show(page, { width, people: 4 })
        const before = await line(page)
        const { parts, wrong } = await page.evaluate(() => {
          const spread = Object.assign(document.createElement('style'), { id: 'spread', textContent: '* { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important }' })
          document.head.append(spread)
        }).then(() => settle(page)).then(() => line(page))
        expect({ width, wrong }).toEqual({ width, wrong: [] })
        expect(before.parts).toEqual(expect.arrayContaining(parts))
        await page.evaluate(() => document.getElementById('spread')!.remove())
        await settle(page)
        expect({ width, ...(await line(page)) }).toEqual({ width, ...before })
      }
    })
  }, 60_000)

  test('its words change while what stands beside it lets go of the room for a moment: no part stands outside the bar afterwards', async () => {
    await open(async page => {
      await show(page, { width: 420, people: 0, fact: null })
      const before = (await line(page)).parts
      // a side sheet that is drawn anew: the room is free, the bar is drawn with other words, and the sheet has the room again, all in one step
      await page.evaluate(() => {
        const box = document.getElementById('box')!
        box.style.minWidth = '1200px'
        ;(window as unknown as PageBarPage).set({ fact: 'Version 3, changed two days ago' })
        box.style.minWidth = ''
      })
      await settle(page)
      expect(await line(page)).toEqual({ parts: before, wrong: [] })
    })
  }, 60_000)

  test('forty people: the number after the faces opens the list of them all, whoever looks first, then by name; keys move it and Escape leads back', async () => {
    await open(async page => {
      const names = ['Priya Okafor', 'Zoe Martin', 'Élodie Durand', 'anna Berg', 'لينا حداد', 'María del Carmen Fernández-Villaverde y Ruiz de la Torre']
      await show(page, { width: 900, people: 40, names })
      const button = page.locator('[data-everybody-here]')
      expect(await button.innerText()).toContain('+37')
      expect(await page.getByRole('button', { name: '37 more people' }).count()).toBe(1)
      expect(await button.getAttribute('title')).toStartWith(`anna Berg, ${inItsPlace('لينا حداد')}, María del Carmen`)
      expect(await button.getAttribute('title')).toEndWith('and 17 more people')
      await button.click()
      const list = page.locator('[data-everybody]')
      await list.waitFor()
      const said = await list.locator('li > :last-child').allInnerTexts()
      expect(said).toHaveLength(40)
      expect(said.slice(0, 3)).toEqual(['Priya Okafor (you)', 'anna Berg', 'Élodie Durand'])
      expect(said.indexOf('Zoe Martin')).toBeGreaterThan(said.indexOf('Person 40'))
      expect(await page.getByRole('dialog', { name: 'People here' }).count()).toBe(1)
      // nothing of a long name is lost, and the list stays in the window
      expect(await list.evaluate(box => [...box.querySelectorAll('li')].filter(li => li.scrollWidth > li.clientWidth).length)).toBe(0)
      const box = (await list.boundingBox())!
      expect(box.y + box.height).toBeLessThanOrEqual(900)
      const scrolled = () => list.locator('ul').evaluate(ul => ul.scrollTop)
      await page.waitForFunction(() => document.activeElement?.tagName === 'UL')
      expect(await scrolled()).toBe(0)
      // beside other tests the browser may lay the list out only after the first press
      for (let presses = 0; presses < 20 && (await scrolled()) === 0; presses++) {
        await page.keyboard.press('End')
        await page.waitForTimeout(150)
      }
      expect(await scrolled()).toBeGreaterThan(0)
      // somebody goes while it is open
      await show(page, { people: 39 })
      expect(await list.locator('li').count()).toBe(39)
      await page.keyboard.press('Escape')
      await list.waitFor({ state: 'detached' })
      await page.waitForFunction(() => document.activeElement?.hasAttribute('data-everybody-here'), undefined, { timeout: 5_000 })
      expect((await menuText(page)).about).toEqual([])
      // and by keyboard
      await button.focus()
      await page.keyboard.press('Enter')
      await list.waitFor()
      await page.waitForTimeout(300)
      await page.keyboard.press('Escape')
      await list.waitFor({ state: 'detached' })
      await show(page, { people: 3, names: undefined })
      expect(await button.count()).toBe(0)
    })
  }, 60_000)

  test('what left the line is in the menu once, with the same words, and does the same', async () => {
    await open(async page => {
      await show(page, { width: 390 })
      const { parts } = await line(page)
      expect(parts).not.toContain('agent')
      const { text, entries } = await menuText(page)
      expect(text).toContain('Ask the agent')
      expect(entries.filter(entry => entry === 'agent')).toHaveLength(1)
      await openMenu(page)
      await page.getByRole('menuitem', { name: 'Ask the agent' }).click()
      await page.locator('[data-page-bar-entries]').waitFor({ state: 'detached' })
      expect(await ran(page)).toEqual(['agent'])
    })
  }, 60_000)

  test('without a menu of its own there are no dots, until something leaves the line', async () => {
    await open(async page => {
      await show(page, { hasMenu: false, buttons: 0, people: 0 })
      expect(await page.locator('[data-page-bar-menu]').count()).toBe(0)
      await show(page, { width: 390, buttons: 2 })
      expect(await page.locator('[data-page-bar-menu]').count()).toBe(1)
      expect((await menuText(page)).text).toContain('Version 3, changed two days ago')
      await show(page, { width: 1200 })
      expect(await page.locator('[data-page-bar-menu]').count()).toBe(0)
    })
  }, 60_000)

  test('with nothing to choose, only words that the line has no room for, it is no menu: a screen reader hears the words', async () => {
    await open(async page => {
      const title = 'Checkout with saved cards for customers who come back to the shop'
      await show(page, { hasMenu: false, buttons: 0, people: 0, title, fact: 'Version 3, changed two days ago', width: 640 })
      expect(await page.locator('[data-page-bar-menu]').getAttribute('aria-haspopup')).toBe('dialog')
      await page.locator('[data-page-bar-menu]').focus()
      await page.keyboard.press('Enter')
      await isOpen(page)
      expect(await page.getByRole('menu').count()).toBe(0)
      const box = page.getByRole('dialog', { name: 'More actions', description: /Version 3, changed two days ago/ })
      expect(await box.evaluate(one => one.contains(document.activeElement))).toBe(true)
      await page.keyboard.press('Escape')
      await box.waitFor({ state: 'detached' })
      expect(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.pageBarMenu)).toBe('')
      // with one entry it is a menu again, and the words above it are said with it
      await show(page, { buttons: 2, width: 390 })
      await openMenu(page)
      expect(await page.getByRole('menu', { description: /Version 3, changed two days ago/ }).count()).toBe(1)
    })
  }, 60_000)

  test('the keys of a menu: arrows go round, Home, End, a letter, Enter once, Escape gives the focus back', async () => {
    await open(async page => {
      const dots = page.locator('[data-page-bar-menu]')
      const at = () => page.evaluate(() => (document.activeElement as HTMLElement).dataset.barEntry ?? null)
      await dots.focus()
      await press(page, 'Enter')
      await isOpen(page)
      expect(await at()).toBe('history')
      await press(page, 'ArrowDown')
      expect(await at()).toBe('search')
      await press(page, 'End')
      expect(await at()).toBe('archive')
      await press(page, 'ArrowDown')
      expect(await at()).toBe('history')
      await press(page, 'ArrowUp')
      expect(await at()).toBe('archive')
      await press(page, 'Home')
      expect(await at()).toBe('history')
      await press(page, 'w')
      expect(await at()).toBe('watch')
      await press(page, 'Escape')
      await page.locator('[data-page-bar-entries]').waitFor({ state: 'detached' })
      expect(await dots.evaluate(node => node === document.activeElement)).toBe(true)
      expect(await ran(page)).toEqual([])

      await press(page, 'ArrowDown')
      await isOpen(page)
      await press(page, 'c')
      await press(page, 'Enter')
      await page.locator('[data-page-bar-entries]').waitFor({ state: 'detached' })
      expect(await ran(page)).toEqual(['link'])
      expect(await dots.evaluate(node => node === document.activeElement)).toBe(true)
    })
  }, 60_000)

  test('what cannot be done now says why, does nothing and leaves the menu open', async () => {
    await open(async page => {
      await openMenu(page)
      const entry = page.getByRole('menuitem', { name: 'Archive' })
      expect(await entry.innerText()).toContain('Only an admin can do this')
      await entry.click({ force: true })
      await settle(page)
      expect(await page.locator('[data-page-bar-entries]').count()).toBe(1)
      expect(await ran(page)).toEqual([])
    })
  }, 60_000)

  test('the button that has the focus leaves the line: the keyboard goes on at the three dots', async () => {
    await open(async page => {
      await page.locator('[data-bar-action="agent"]').focus()
      await show(page, { width: 390 })
      expect(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.barPart)).toBe('menu')
    })
  }, 60_000)

  test('on a phone the menu is a sheet from below, as wide as the page, with room for a finger', async () => {
    await open(async page => {
      await show(page, { width: 390 })
      const menu = await openMenu(page)
      await menu.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
      const box = (await menu.boundingBox())!
      expect([box.x, box.width, Math.round(box.y + box.height)]).toEqual([0, 390, 844])
      const heights = await menu.locator('[data-bar-entry]').evaluateAll(entries => entries.map(entry => entry.getBoundingClientRect().height))
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(44)
      await page.mouse.click(200, 60)
      await menu.waitFor({ state: 'detached' })
      expect(await ran(page)).toEqual([])
    }, { width: 390, height: 844 })
  }, 60_000)

  const names = (page: Page) => page.locator('[data-bar-entry]').allInnerTexts()
  const focused = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement).innerText || document.activeElement?.tagName)

  test('in a narrow window the sheet opens under the mouse: letting go chooses nothing, a press in the sheet does', async () => {
    await open(async page => {
      await page.addStyleTag({ content: '#box { margin-top: 220px }' })
      await show(page, { width: 600, many: 5 })
      const dots = (await page.locator('[data-page-bar-menu]').boundingBox())!
      const [x, y] = [dots.x + dots.width / 2, dots.y + dots.height / 2]
      const menu = page.locator('[data-page-bar-entries]')
      const under = () => page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest<HTMLElement>('[data-bar-entry]')?.dataset.barEntry, [x, y])
      for (const held of [0, 400]) {
        await page.mouse.move(x, y)
        await page.mouse.down()
        await menu.waitFor()
        await page.waitForTimeout(held)
        // an entry has come under the mouse
        if (held > 0) expect(await under()).toBeTruthy()
        await page.mouse.up()
        await isOpen(page)
        expect(await ran(page)).toEqual([])
        // dragged out of the sheet and let go there: nothing is chosen, and the next opening is no choice either
        await page.mouse.down()
        await page.mouse.move(x, 10)
        await page.mouse.up()
        expect(await ran(page)).toEqual([])
        await page.keyboard.press('Escape')
        await menu.waitFor({ state: 'detached' })
      }
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.up()
      await isOpen(page)
      const entry = (await under())!
      await page.mouse.down()
      await page.mouse.up()
      await menu.waitFor({ state: 'detached' })
      expect(await ran(page)).toEqual([entry])
    }, { width: 600, height: 400 })
  }, 60_000)
  test('in a wide window an entry can still be chosen with one press: hold, move to it, let go', async () => {
    await open(async page => {
      await show(page, { width: 900 })
      await page.locator('[data-page-bar-menu]').hover()
      await page.mouse.down()
      await isOpen(page)
      await page.locator('[data-bar-entry="link"]').hover()
      await page.mouse.up()
      await page.locator('[data-page-bar-entries]').waitFor({ state: 'detached' })
      expect(await ran(page)).toEqual(['link'])
    })
  }, 60_000)
  test('with more than twelve entries there is a field over them: letters go into it from everywhere, Enter takes the first', async () => {
    await open(async page => {
      await show(page, { many: 8 })
      await openMenu(page)
      expect(await page.locator('[data-page-bar-search]').count()).toBe(1)
      const before = await names(page)
      expect(before.length).toBe(13)
      for (const letter of 'part 7') await press(page, letter === ' ' ? 'Space' : letter)
      expect(await page.locator('[data-page-bar-search]').inputValue()).toBe('part 7')
      expect(await names(page)).toEqual(['Insert part 7'])
      await press(page, 'Enter')
      expect(await ran(page)).toEqual(['add-7'])
      expect(await page.locator('[data-page-bar-entries]').count()).toBe(0)
      // the next time nothing is searched for
      await openMenu(page)
      expect(await names(page)).toEqual(before)
    })
  }, 60_000)

  test('the name of a group finds its entries, nothing found is said, and Escape closes', async () => {
    await open(async page => {
      await show(page, { many: 8 })
      await openMenu(page)
      const field = page.locator('[data-page-bar-search]')
      await field.fill('add to')
      expect((await names(page)).length).toBe(8)
      await field.fill('zebra')
      expect(await names(page)).toEqual([])
      expect(await page.locator('.page-bar-none').innerText()).toContain('zebra')
      await press(page, 'Enter')
      expect(await ran(page)).toEqual([])
      await press(page, 'Escape')
      expect(await page.locator('[data-page-bar-entries]').count()).toBe(0)
      expect(await page.locator('[data-page-bar-menu]').evaluate(node => node === document.activeElement)).toBe(true)
    })
  }, 60_000)

  test('who does not know the name finds it by other words: after what has them in its name, so that Enter does nothing else', async () => {
    await open(async page => {
      await show(page, { many: 8 })
      await openMenu(page)
      const field = page.locator('[data-page-bar-search]')
      const meant = page.locator('[data-bar-group="meant"]')
      await field.fill('look')
      expect(await names(page)).toEqual(['Watch'])
      expect(await meant.innerText()).toContain('Perhaps you mean')
      expect(await page.locator('.page-bar-none').innerText()).toBe('')
      // the one with the word in its name comes first, and none stands there twice
      await field.fill('insert')
      const found = await names(page)
      expect([found.length, found[0], found.at(-1)]).toEqual([9, 'Insert part 1', 'Copy link'])
      await field.fill('watch')
      expect(await names(page)).toEqual(['Watch'])
      expect(await meant.count()).toBe(0)
      // two letters are in too many words
      await field.fill('lo')
      expect(await names(page)).toEqual([])
      await field.fill('Look')
      await press(page, 'Enter')
      expect(await ran(page)).toEqual(['watch'])
    })
  }, 60_000)

  test('the arrows go from the field to the entries and back', async () => {
    await open(async page => {
      await show(page, { many: 8 })
      await openMenu(page)
      const field = page.locator('[data-page-bar-search]')
      await field.focus()
      await press(page, 'ArrowDown')
      expect(await focused(page)).toBe('History')
      await press(page, 'ArrowDown')
      expect(await focused(page)).toBe('Search')
      await press(page, 'ArrowUp')
      await press(page, 'ArrowUp')
      expect(await focused(page)).toBe('INPUT')
      await press(page, 'ArrowUp')
      expect(await focused(page)).toBe('Insert part 8')
    })
  }, 60_000)

  test('twelve entries need no field', async () => {
    await open(async page => {
      await show(page, { many: 7 })
      await openMenu(page)
      expect([(await names(page)).length, await page.locator('[data-page-bar-search]').count()]).toEqual([12, 0])
    })
  }, 60_000)

  test('Shift+F10 on the name of the page opens the menu, in the bar and in the text, and the focus goes back to the name', async () => {
    await open(async page => {
      for (const namedInText of [false, true]) {
        await show(page, { namedInText })
        const name = page.locator('[data-names-page]')
        expect(await name.count()).toBe(1)
        await name.focus()
        await press(page, 'Shift+F10')
        await page.locator('[data-page-bar-entries]').waitFor()
        await press(page, 'Escape')
        await page.locator('[data-page-bar-entries]').waitFor({ state: 'detached' })
        expect(await name.evaluate(node => node === document.activeElement)).toBe(true)
      }
      // elsewhere it is the browser's own menu
      await page.locator('[data-bar-action="agent"]').focus()
      await press(page, 'Shift+F10')
      expect(await page.locator('[data-page-bar-entries]').count()).toBe(0)
    })
  }, 60_000)

  test('another bar takes the place of this one while the page loads: a menu that is open stays open, and one that is closed stays closed', async () => {
    await open(async page => {
      const entries = page.locator('[data-page-bar-entries]')
      const focused = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.barEntry ?? null)
      await openMenu(page)
      await show(page, { bar: 2, many: 1 })
      await isOpen(page)
      expect(await entries.count()).toBe(1)
      await entries.locator('[data-bar-entry="add-1"]').waitFor()
      // the keys go on in it, and Escape leads to the three dots that are there now
      await press(page, 'Home')
      await press(page, 'ArrowDown')
      expect(await focused()).toBe('search')
      await press(page, 'Escape')
      await entries.waitFor({ state: 'detached' })
      expect(await page.locator('[data-page-bar-menu]').evaluate(node => node === document.activeElement)).toBe(true)
      await show(page, { bar: 3 })
      await page.waitForTimeout(100)
      expect(await entries.count()).toBe(0)
      // what was chosen closes it for the next one too
      await openMenu(page)
      await entries.locator('[data-bar-entry="link"]').click()
      await entries.waitFor({ state: 'detached' })
      await show(page, { bar: 4 })
      await page.waitForTimeout(100)
      expect(await entries.count()).toBe(0)
      expect(await ran(page)).toEqual(['link'])
      // also when what was chosen is what leads to the page with the next one
      await show(page, { leadsOn: true })
      for (const entry of ['next', 'history']) {
        await openMenu(page)
        await entries.locator(`[data-bar-entry="${entry}"]`).click()
        await page.waitForTimeout(300)
        expect([entry, await entries.count()]).toEqual([entry, 0])
      }
      expect(await page.evaluate(() => window.location.pathname)).toBe('/history')
    })
  }, 60_000)

  test('the name of the page arrives while the menu is open: the menu stays, and the keys go on in it', async () => {
    await open(async page => {
      const entries = page.locator('[data-page-bar-entries]')
      const isNamed = () => page.evaluate(() => document.activeElement?.hasAttribute('data-names-page') ?? false)
      await show(page, { namedInText: true })
      expect(await isNamed()).toBe(true)
      await openMenu(page)
      for (const next of [{ name: 2 }, { name: 3, bar: 2 }, { bar: 3 }, { name: 4 }]) {
        await show(page, next)
        await page.waitForTimeout(100)
        expect(await entries.count()).toBe(1)
        await press(page, 'Home')
        expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.barEntry)).toBe('history')
      }
      // a press on the name closes it, and an entry that leads on gives the focus to the name of the next page
      await page.locator('[data-names-page]').click()
      await entries.waitFor({ state: 'detached' })
      await openMenu(page)
      await entries.locator('[data-bar-entry="history"]').click()
      await entries.waitFor({ state: 'detached' })
      await page.waitForTimeout(100)
      expect(await isNamed()).toBe(true)
    })
  }, 60_000)

  test('thirty entries on a phone: the list scrolls, the field stays, and every entry has room for a finger', async () => {
    await open(async page => {
      await show(page, { width: 320, many: 25 })
      const menu = await openMenu(page)
      await menu.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
      const box = (await menu.boundingBox())!
      expect([box.x, box.width]).toEqual([0, 320])
      expect(box.y).toBeGreaterThanOrEqual(0)
      const last = page.locator('[data-bar-entry]').last()
      await last.scrollIntoViewIfNeeded()
      expect(await page.locator('[data-page-bar-search]').isVisible()).toBe(true)
      expect((await page.locator('[data-page-bar-search]').boundingBox())!.y).toBeGreaterThanOrEqual(box.y)
      expect((await last.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await last.click()
      expect(await ran(page)).toEqual(['add-25'])
    }, { width: 320, height: 640 })
  }, 60_000)
})
