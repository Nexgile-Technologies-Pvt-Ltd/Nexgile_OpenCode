/** In Chromium: the field that somebody types in stays where it is while something comes above it, also at the very top of a page (`typing-place.ts`, #2500). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Page } from '@playwright/test'
import { join } from 'node:path'
import { browserPage } from '../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/typing-place-entry.tsx'))

/** What the page shows is set and drawn: the fixture draws 120 ms late. */
const change = (page: Page, what: 'setAgents' | 'setLines' | 'setBelow' | 'setOwn', next: unknown) =>
  page.evaluate(
    ([what, next]) => {
      ;(window as unknown as Record<string, (next: unknown) => void>)[what](next)
      return new Promise((done) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => done(null))), 180))
    },
    [what, next] as const,
  )
const topOf = (page: Page, id = 'question') => page.locator(`#${id}`).evaluate((one) => Math.round(one.getBoundingClientRect().top))
const down = (page: Page) => page.locator('main').evaluate((main) => Math.round(main.scrollTop))

describe.skipIf(fixture.isMissing)('the field that somebody types in stays where it is', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  test('an agent begins above it, another one, and both are done', () => fixture.open(async (page) => {
    await page.locator('#question').pressSequentially('How')
    await change(page, 'setAgents', 125)
    expect([await topOf(page), await down(page)]).toEqual([40, 125])
    await page.keyboard.type(' long')
    await change(page, 'setAgents', 186)
    expect(await topOf(page)).toBe(40)
    await change(page, 'setAgents', 0)
    expect([await topOf(page), await down(page)]).toEqual([40, 0])
    await change(page, 'setAgents', 60)
    expect(await topOf(page)).toBe(40)
    expect(await page.locator('#question').inputValue()).toBe('How long')
  }), 60_000)

  test('it is never drawn at another place, not for one picture', () => fixture.open(async (page) => {
    await page.locator('#question').pressSequentially('How')
    const seen = await page.evaluate(async () => {
      const tops = new Set<number>()
      // asked after the one of `typing-place.ts`, and before the picture is drawn
      const looks = new ResizeObserver(() => tops.add(Math.round(document.getElementById('question')!.getBoundingClientRect().top)))
      looks.observe(document.querySelector('main > div')!)
      for (const high of [50, 120, 180, 30, 0]) {
        ;(window as unknown as { setAgents(high: number): void }).setAgents(high)
        await new Promise((done) => setTimeout(done, 250))
      }
      looks.disconnect()
      return [...tops]
    })
    expect(seen).toEqual([40])
  }), 60_000)

  test('before the first letter, after a press, Enter and Escape, and for a tick or the text of a document the page stands as it is', () => fixture.open(async (page) => {
    const comes = async (what: string) => {
      await change(page, 'setAgents', 100)
      expect(await down(page), what).toBe(0)
      await change(page, 'setAgents', 0)
    }
    await page.locator('#question').focus()
    await comes('only the focus')
    await page.keyboard.type('How')
    await page.locator('h1').click()
    await page.locator('#question').focus()
    await comes('a press')
    await page.keyboard.type('?')
    await page.keyboard.press('Escape')
    await comes('Escape')
    await page.locator('#all').check()
    await comes('a tick')
    await page.locator('#text').click()
    await page.keyboard.type('New: ')
    await comes('the text of a document')
    await page.locator('#question').focus()
    await page.keyboard.type('!')
    await page.locator('#question').blur()
    await comes('the field is left')
    // and the next letter counts again
    await page.locator('#question').focus()
    await page.keyboard.type('!')
    await change(page, 'setAgents', 100)
    expect([await topOf(page), await down(page)]).toEqual([40, 100])
  }), 60_000)

  test('a field that grows with its words, a list that somebody has scrolled, one that holds its places itself, and a page with nothing to scroll', () => fixture.open(async (page) => {
    await page.locator('#question').pressSequentially('How')
    await change(page, 'setLines', 8)
    expect([await topOf(page), await down(page)]).toEqual([40, 0])
    await change(page, 'setAgents', 90)
    expect(await topOf(page)).toBe(40)
    await change(page, 'setAgents', 0)
    // scrolled by hand, with the name still at the edge: the browser holds the name. With only the field there it holds the field, and nothing is moved twice
    for (const to of [20, 40, 60]) {
      await page.locator('main').evaluate((main, to) => { main.scrollTop = to }, to)
      await change(page, 'setAgents', 90)
      expect([await topOf(page), await down(page)], `${to} down`).toEqual([40 - to, to + 90])
      await change(page, 'setAgents', 0)
      expect([await topOf(page), await down(page)], `${to} down again`).toEqual([40 - to, to])
    }
    await page.locator('main').evaluate((main) => { main.scrollTop = 0 })
    await change(page, 'setOwn', true)
    await page.keyboard.type('?')
    await change(page, 'setAgents', 90)
    expect([await topOf(page), await down(page)]).toEqual([130, 0])
    await change(page, 'setAgents', 0)
    await change(page, 'setOwn', false)
    await change(page, 'setBelow', 10)
    await page.keyboard.type('?')
    await change(page, 'setAgents', 90)
    expect([await topOf(page), await down(page)]).toEqual([130, 0])
  }), 60_000)
})
