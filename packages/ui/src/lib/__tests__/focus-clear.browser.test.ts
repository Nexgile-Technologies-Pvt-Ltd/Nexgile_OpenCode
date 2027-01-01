/**
 * What the keyboard comes to beside a bar that stays in the window (focus-clear.ts), in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const CODE = new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(join(import.meta.dir, '..', 'focus-clear.ts'), 'utf8')).replace(/^export (?!\{)/gm, '').replace(/^export \{[^}]*\};?$/gm, '')

const STYLE = `* { box-sizing: border-box } body { margin: 0; font: 16px/20px sans-serif } button, input { display: block; height: 30px; margin: 0; width: 120px }
  .box { height: 300px; width: 400px; overflow: auto } .stays { position: sticky; background: #eee; height: 50px; z-index: 1 } .line { height: 40px }`
const lines = (of: number, name = 'line') => Array.from({ length: of }, (_, n) => `<div class="line"><button id="${name}-${n}">${n}</button></div>`).join('')
const page = (body: string, more = '') => `<!doctype html><html><head><style>${STYLE}${more}</style></head><body>${body}<script>${CODE}\nwindow.over = installFocusClear()</script></body></html>`

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const browser = await launch()
if (typeof browser === 'string') console.warn(`[focus-clear.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

/** Whether no bar lies over what has the focus (`isSeen`), its id, and how far the box has scrolled. A cell that the edge of the box cuts is the browser's business. */
const look = (tab: Page) =>
  tab.evaluate(() => {
    const one = document.activeElement!
    const { left, top, width, height } = one.getBoundingClientRect()
    const isSeen = [0.05, 0.5, 0.95].every((x) => [0.05, 0.5, 0.95].every((y) => {
      for (let at = document.elementFromPoint(left + width * x, top + height * y); at && !at.contains(one); at = at.parentElement) if (getComputedStyle(at).position === 'sticky' && !at.contains(one)) return false
      return true
    }))
    const box = document.querySelector('.box') ?? document.scrollingElement!
    return { id: one.id, isSeen, top: Math.round(box.scrollTop), left: Math.round(box.scrollLeft) }
  })
const rest = (tab: Page) => tab.waitForTimeout(160)

describe.skipIf(typeof browser === 'string')('what the keyboard comes to beside a bar that stays', () => {
  async function on(html: string, does: (tab: Page) => Promise<void>): Promise<void> {
    const tab = await (browser as Browser).newPage({ viewport: { width: 500, height: 400 } })
    try {
      await tab.setContent(html)
      await does(tab)
    } finally {
      await tab.close()
    }
  }
  async function pressed(tab: Page, key: string, times: number): Promise<Array<Awaited<ReturnType<typeof look>>>> {
    const all = []
    for (let n = 0; n < times; n++) {
      await tab.keyboard.press(key)
      await rest(tab)
      all.push(await look(tab))
    }
    return all
  }

  test('the head of a table, on the way back and forth', async () => {
    await on(page(`<div class="box"><div class="stays" style="top: 0">Head</div>${lines(20)}</div>`), async (tab) => {
      const there = await pressed(tab, 'Tab', 20)
      expect(there.filter(({ isSeen }) => !isSeen)).toEqual([])
      const back = await pressed(tab, 'Shift+Tab', 19)
      expect(back.filter(({ isSeen }) => !isSeen)).toEqual([])
      expect(back.at(-1)).toMatchObject({ id: 'line-0', top: 0 })
    })
  }, 30_000)

  test('without it the way back ends behind the head, which is what this is for', async () => {
    await on(page(`<div class="box"><div class="stays" style="top: 0">Head</div>${lines(20)}</div>`), async (tab) => {
      await tab.evaluate('window.over()')
      await pressed(tab, 'Tab', 20)
      const back = await pressed(tab, 'Shift+Tab', 19)
      expect(back.filter(({ isSeen }) => !isSeen).length).toBeGreaterThan(5)
    })
  }, 30_000)

  test('a bar at the foot of the page itself, and one at each end', async () => {
    for (const html of [
      `${lines(20)}<div class="stays" style="bottom: 8px">3 chosen</div>`,
      `<div class="stays" style="top: 0">Head</div>${lines(20)}<div class="stays" style="bottom: 0"><button id="last">Save</button></div>`,
    ]) {
      await on(page(html), async (tab) => {
        for (const key of ['Tab', 'Shift+Tab']) expect((await pressed(tab, key, 20)).filter(({ isSeen, id }) => !isSeen && id !== '')).toEqual([])
      })
    }
  }, 60_000)

  test('a column that stays moves the box sideways, and the corner of a table the shorter way', async () => {
    const cells = Array.from({ length: 12 }, (_, row) => `<tr><th class="side">${row}</th>${Array.from({ length: 8 }, (_, n) => `<td><button id="c-${row}-${n}">${n}</button></td>`).join('')}</tr>`).join('')
    const table = `<div class="box"><table><thead><tr><th class="corner">0</th>${'<th class="head">Column</th>'.repeat(8)}</tr></thead><tbody>${cells}</tbody></table></div>`
    const style = 'table { border-collapse: collapse } th { background: #eee; min-width: 120px; height: 50px } .side { position: sticky; left: 0 } .head { position: sticky; top: 0 } .corner { position: sticky; left: 0; top: 0; z-index: 2 }'
    await on(page(table, style), async (tab) => {
      const there = await pressed(tab, 'Tab', 40)
      expect(there.filter(({ isSeen }) => !isSeen)).toEqual([])
      const back = await pressed(tab, 'Shift+Tab', 39)
      expect(back.filter(({ isSeen }) => !isSeen)).toEqual([])
    })
  }, 60_000)

  test('a text that is longer than the window is left where it is, unless nothing of it is seen', async () => {
    const html = (before: number) => page(`<button id="first">First</button><div style="height: ${before}px"></div><textarea id="text" style="display: block; height: 900px; width: 300px"></textarea><div class="stays" style="bottom: 0">Save</div>`)
    await on(html(100), async (tab) => {
      const [, text] = await pressed(tab, 'Tab', 2)
      expect(text).toMatchObject({ id: 'text', top: 0 })
    })
    // its first line lies behind the bar
    await on(html(325), async (tab) => {
      const [, text] = await pressed(tab, 'Tab', 2)
      expect(text!.id).toBe('text')
      expect(await tab.evaluate(() => 350 - document.querySelector('#text')!.getBoundingClientRect().top)).toBeGreaterThan(20)
    })
  }, 30_000)

  test('nothing moves under a mouse or after a wheel, for what stands in the bar, or for what is beside it', async () => {
    await on(page(`<div class="box"><div class="stays" style="top: 0"><button id="in-bar">All</button></div>${lines(20)}</div>`), async (tab) => {
      await tab.keyboard.press('Shift')
      await tab.evaluate(() => void (document.querySelector('.box')!.scrollTop = 95))
      await tab.evaluate(() => document.querySelector<HTMLElement>('#in-bar')!.focus({ preventScroll: true }))
      await rest(tab)
      expect(await look(tab)).toMatchObject({ id: 'in-bar', top: 95 })
      await tab.evaluate(() => document.querySelector<HTMLElement>('#line-5')!.focus({ preventScroll: true }))
      await rest(tab)
      expect(await look(tab)).toMatchObject({ id: 'line-5', isSeen: true, top: 95 })
      // the third line lies half behind the bar
      const focusHalf = () => tab.evaluate(() => document.querySelector<HTMLElement>('#line-2')!.focus({ preventScroll: true }))
      await tab.mouse.click(200, 200)
      await focusHalf()
      await rest(tab)
      expect(await look(tab)).toMatchObject({ id: 'line-2', isSeen: false, top: 95 })
      await tab.keyboard.press('Shift')
      await tab.mouse.wheel(0, 0)
      await tab.evaluate(() => (document.activeElement as HTMLElement).blur())
      await focusHalf()
      await rest(tab)
      expect(await look(tab)).toMatchObject({ id: 'line-2', top: 95 })
      // and by a key it is brought beside it, just as far as it needs
      await tab.keyboard.press('Shift')
      await tab.evaluate(() => (document.activeElement as HTMLElement).blur())
      await focusHalf()
      await rest(tab)
      expect(await look(tab)).toMatchObject({ id: 'line-2', isSeen: true, top: 74 })
    })
  }, 30_000)

  test('a page that keeps room for its bar by itself is not moved again, and what is over a bar is nobody\'s business', async () => {
    await on(page(`<div class="box" style="scroll-padding-top: 66px"><div class="stays" style="top: 0">Head</div>${lines(20)}</div><div id="note" style="position: fixed; inset: auto 0 0 0; height: 40px; background: #ccc">Saved</div>`), async (tab) => {
      await pressed(tab, 'Tab', 15)
      const back = await pressed(tab, 'Shift+Tab', 12)
      expect(back.filter(({ isSeen }) => !isSeen)).toEqual([])
      const tops = back.map(({ top }) => top)
      expect(tops.every((top, n) => n === 0 || top <= tops[n - 1]!)).toBe(true)
    })
  }, 30_000)
})
