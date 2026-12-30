/** In Chromium with its own way switched off, as in Safari: what stands at the upper edge of a list stays there while something above it comes or goes (`steady-place.ts`, #1865). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Page } from '@playwright/test'
import { join } from 'node:path'
import { browserPage } from '../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/steady-place-entry.tsx'))
type Shown = Record<'setRows' | 'setNotice' | 'setWords' | 'setShift' | 'setTall', (next: unknown) => void> & { all: string[]; hold(): void; stop(): void }

const wait = (page: Page, ms = 300) => page.evaluate((ms) => new Promise((done) => setTimeout(() => done(null), ms)), ms)
const down = (page: Page) => page.locator('main').evaluate((main) => main.scrollTop)
const topOf = (page: Page, id: string) => page.locator(`#${id}`).evaluate((row) => Math.round(row.getBoundingClientRect().top))
/** Scrolled down so far, and still. */
const scroll = async (page: Page, to: number) => {
  await page.locator('main').evaluate((main, to) => { main.scrollTop = to }, to)
  await wait(page)
}
const change = async (page: Page, what: Exclude<keyof Shown, 'all' | 'hold' | 'stop'>, next: unknown) => {
  await page.evaluate(([what, next]) => (window as unknown as Shown)[what as 'setRows'](next), [what, next] as const)
  await wait(page)
}
const rows = (page: Page, make: string) => page.evaluate((make) => {
  const { all, setRows } = window as unknown as Shown
  setRows(new Function('all', `return ${make}`)(all))
}, make).then(() => wait(page))

const open = (work: (page: Page) => Promise<void>) => fixture.open(async (page) => {
  await page.locator('#row-59').waitFor()
  await page.evaluate(() => (window as unknown as Shown).hold())
  await work(page)
})

describe.skipIf(fixture.isMissing)('what is read stays where it is', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  test('rows, a notice, words and a picture come above it and go again', () => open(async (page) => {
    await scroll(page, 1000)
    const [was, row] = [await down(page), await topOf(page, 'row-25')]
    await rows(page, '["new-1", "new-2", ...all]')
    expect([await topOf(page, 'row-25'), await down(page)]).toEqual([row, was + 100])
    // one right after the other, without a pause to scroll in
    await rows(page, '["new-0", "new-1", "new-2", ...all]')
    await change(page, 'setNotice', 120)
    await change(page, 'setWords', 'Three questions wait for an answer.')
    await change(page, 'setTall', 333)
    expect(await topOf(page, 'row-25')).toBe(row)
    await change(page, 'setNotice', 0)
    await change(page, 'setWords', '')
    await change(page, 'setTall', 0)
    await rows(page, 'all')
    expect([await topOf(page, 'row-25'), await down(page)]).toEqual([row, was])
    // under it nothing has to move
    await rows(page, 'all.slice(0, 50)')
    expect([await topOf(page, 'row-25'), await down(page)]).toEqual([row, was])
  }), 60_000)

  test('lines that are no whole number of pixels high: what is rounded does not add up', () => open(async (page) => {
    await scroll(page, 1000)
    const top = () => page.locator('#row-25').evaluate((row) => row.getBoundingClientRect().top)
    const was = await top()
    for (const height of [1.4, 17.45, 34.9, 52.35, 69.8, 87.25, 104.7, 1.4, 0]) {
      await change(page, 'setNotice', height)
      expect(Math.abs(await top() - was), `${height} px`).toBeLessThanOrEqual(1)
    }
  }), 60_000)

  test('it is never drawn at another place, not for one picture', () => open(async (page) => {
    await scroll(page, 1000)
    const seen = await page.evaluate(async () => {
      const { all, setRows, setNotice } = window as unknown as Shown
      const [row, tops] = [document.getElementById('row-25')!, new Set<number>()]
      const until = performance.now() + 1500
      let step = 0
      while (performance.now() < until) {
        await new Promise((drawn) => requestAnimationFrame(drawn))
        // after the changes of this picture, right before it is drawn
        await new Promise((done) => queueMicrotask(() => done(null)))
        tops.add(Math.round(row.getBoundingClientRect().top))
        step += 1
        if (step % 10 === 0) setRows([`new-${step}`, ...all])
        if (step % 10 === 5) setNotice(step)
      }
      return [...tops]
    })
    expect(seen).toHaveLength(1)
  }), 60_000)

  test('at the very top the new row is seen, and after the person has scrolled on it is the row that stands there now', () => open(async (page) => {
    await rows(page, '["new-1", ...all]')
    expect(await down(page)).toBe(0)
    await scroll(page, 700)
    await scroll(page, 0)
    await rows(page, '["new-1", "new-2", ...all]')
    expect(await down(page)).toBe(0)
    await scroll(page, 700)
    await scroll(page, 1700)
    const row = await topOf(page, 'row-40')
    // between the row of before and the one of now
    await rows(page, '["new-1", "new-2", ...all.slice(0, 20), "new-3", ...all.slice(20)]')
    expect(await topOf(page, 'row-40')).toBe(row)
  }), 60_000)

  test('the row at the edge is taken out or put elsewhere: the list does not follow it', () => open(async (page) => {
    await scroll(page, 1000)
    const was = await down(page)
    const first = await page.evaluate(() => (window as unknown as Shown).all.find((id) => document.getElementById(id)!.getBoundingClientRect().top >= 70)!)
    await rows(page, `all.filter((id) => id !== "${first}")`)
    expect(await down(page)).toBe(was)
    await rows(page, 'all')
    await rows(page, `[...all.filter((id) => id !== "${first}"), "${first}"]`)
    expect(await down(page)).toBeLessThan(was + 60)
    expect(await topOf(page, first)).toBeGreaterThan(400)
  }), 60_000)

  test('near the end, where the list gets shorter than it was scrolled', () => open(async (page) => {
    await scroll(page, 100_000)
    await scroll(page, await down(page) - 60)
    const row = await topOf(page, 'row-58')
    await rows(page, 'all.slice(10)')
    expect(await topOf(page, 'row-58')).toBe(row)
  }), 60_000)

  test('nothing moves for rows that make room for one that is dragged, for a list that holds its place itself, and after it was switched off', () => open(async (page) => {
    await scroll(page, 1000)
    const was = await down(page)
    await change(page, 'setShift', 50)
    await change(page, 'setShift', 0)
    expect(await down(page)).toBe(was)
    await page.locator('main').evaluate((main) => { main.style.setProperty('overflow-anchor', 'none') })
    await rows(page, '["new-1", ...all]')
    expect(await down(page)).toBe(was)
    await page.locator('main').evaluate((main) => { main.style.removeProperty('overflow-anchor') })
    await rows(page, 'all')
    await scroll(page, was)
    await page.evaluate(() => (window as unknown as Shown).stop())
    await rows(page, '["new-1", ...all]')
    expect(await down(page)).toBe(was)
  }), 60_000)

  test('a list that is being scrolled is not moved', () => open(async (page) => {
    await scroll(page, 1000)
    const moved = await page.evaluate(async () => {
      const { all, setRows } = window as unknown as Shown
      const main = document.querySelector('main')!
      let by = 0
      for (let step = 0; step < 30; step++) {
        const to = main.scrollTop + 7
        main.scrollTop = to
        if (step === 10) setRows(['new-1', ...all])
        await new Promise((drawn) => requestAnimationFrame(drawn))
        by += Math.abs(main.scrollTop - to)
      }
      return by
    })
    expect(moved).toBe(0)
  }), 60_000)
})
