/**
 * Which buttons count when the notices look for a place in a chat (`buttonsNear`, toast-place.ts), in Chromium, which knows what is seen and what scrolls.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const HELPER = new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(join(import.meta.dir, '../toast-place.ts'), 'utf8')).replace(/^export /gm, '')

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
if (typeof browser === 'string') console.warn(`toast-place.browser.test.ts skipped: ${browser}`)
const page = (typeof browser === 'string' ? null : await browser.newPage({ viewport: { width: 1000, height: 600 } })) as Page
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
})

/** A chat that ends 100 px above the lower edge, where its message box stands, and is scrolled down but for so many pixels. */
async function counted(atTheEnd: string, left = 0): Promise<string[]> {
  await page.setContent(`<!doctype html><style>* { margin: 0; box-sizing: border-box } button { height: 30px } .row { height: 40px } main { height: 500px; overflow-y: auto }</style>
    <main><div style="height:900px">An answer</div>${atTheEnd}</main><div data-message-box style="height:100px"><button>Send</button></div><script>{${HELPER}; window.near = buttonsNear}</script>`)
  return page.evaluate((rest) => {
    const main = document.querySelector('main')!
    main.scrollTop = main.scrollHeight - main.clientHeight - rest
    const near = (window as unknown as { near(corner: object, right: number): DOMRect[] }).near({ left: 10, width: 356, bottom: 108 }, 1000)
    return near.map(({ left: x, top }) => document.elementFromPoint(x + 5, top + 5)!.textContent!)
  }, left)
}

describe.skipIf(typeof browser === 'string')('the buttons that notices keep free', () => {
  test('are those of the last card, at both ends of the box, and not that of the box itself', async () => {
    expect(await counted('<div class="row"><button>Start</button><button>Edit</button><button style="float:right">More</button></div>')).toEqual(['Start', 'Edit', 'More'])
  })

  test('are not those that the person can scroll out from under them, nor any of an answer far above', async () => {
    const card = '<div class="row"><button>Start</button></div>'
    expect(await counted(card, 20)).toEqual(['Start'])
    expect(await counted(`${card}<div style="height:400px">And so on</div>`, 380)).toEqual([])
    expect(await counted(`<div class="row"><button>Old</button></div><div style="height:420px">And so on</div>${card}`)).toEqual(['Start'])
  })

  test('are not those that nobody sees, or that have only a picture, such as Copy', async () => {
    expect(await counted(`<div class="row"><button aria-label="Copy"><svg width="16" height="16"></svg></button><button style="opacity:0">Later</button><button hidden>Off</button><span role="button">Merge</span></div>`))
      .toEqual(['Merge'])
  })
})

/** How far above the window's lower edge the toasts stand over a dialog of 900 x 560 px whose page is scrolled down but for so many pixels. */
async function inDialog(page_: string, { left = 0, footer = '' } = {}): Promise<number> {
  await page.setContent(`<!doctype html><style>* { margin: 0; box-sizing: border-box } button { height: 30px }</style><button style="position:fixed;left:400px;bottom:40px">Behind</button>
    <div data-slot="dialog-content" style="position:fixed;left:50px;top:20px;width:900px;height:560px;display:flex;flex-direction:column"><main style="flex:1;overflow-y:auto"><div style="height:900px">A page</div>${page_}</main>${footer}</div>
    <script>{${HELPER}; window.bottom = toastBottomInDialog}</script>`)
  return page.evaluate((rest) => {
    const main = document.querySelector('main')!
    main.scrollTop = main.scrollHeight - main.clientHeight - rest
    return (window as unknown as { bottom(dialog: Element, height: number): number }).bottom(document.querySelector('[data-slot]')!, innerHeight)
  }, left)
}

describe.skipIf(typeof browser === 'string')('over a dialog the notices keep free', () => {
  const end = '<div style="height:50px;padding:10px 280px"><button>Take over</button></div>'
  test('the last button of its page, which cannot be scrolled out from under them, and not one of the page behind the dialog', async () => {
    expect(await inDialog('')).toBe(32)
    // The button begins 60 px above the lower edge of the window: 20 under the dialog, 10 under the button, 30 itself
    expect(await inDialog(end)).toBe(68)
  })

  test('no button that the person can scroll up, and no more than the row of buttons where there is one', async () => {
    expect(await inDialog(`${end}<div style="height:300px"></div>`, { left: 290 })).toBe(32)
    expect(await inDialog('', { footer: '<div data-slot="dialog-footer" style="height:50px;padding:10px 400px"><button>Save</button></div>' })).toBe(78)
  })
})

/** The list of the toasts as the library draws it: a line at the edge from which they come, 356 px wide and 16 px from it. */
const toasts = (at: 'top' | 'bottom', each: readonly { state?: string; style?: string }[] = [{}]) =>
  `<ol data-sonner-toaster data-y-position="${at}" style="position:fixed;list-style:none;padding:0;left:10px;width:356px;${at}:16px">${each.map(({ state = '', style = '' }) =>
    `<li data-sonner-toast ${state} style="position:absolute;${at}:0;left:0;width:356px;height:60px;${style}">Saved</li>`).join('')}</ol>`
const at = (left: number, top: number, width = 200, height = 300) => `style="position:fixed;left:${left}px;top:${top}px;width:${width}px;height:${height}px"`

async function isOver(html: string): Promise<boolean> {
  await page.setContent(`<!doctype html><style>* { margin: 0; box-sizing: border-box }</style>${html}<script>{${HELPER}; window.over = menuOverToasts}</script>`)
  return page.evaluate(() => (window as unknown as { over(): boolean }).over())
}

describe.skipIf(typeof browser === 'string')('the toasts wait under a menu', () => {
  // the toast in front takes 524 to 584, and the edges of those behind it reach up to 476
  const low = at(50, 280)

  test('of every kind that is open where they stand', async () => {
    expect(await isOver(`${toasts('bottom')}<div role="menu" ${low}></div>`)).toBe(true)
    expect(await isOver(`${toasts('bottom')}<div class="popover-styled" role="listbox" ${low}></div>`)).toBe(true)
    expect(await isOver(`${toasts('bottom')}<div data-radix-popper-content-wrapper><div role="listbox" ${low}></div></div>`)).toBe(true)
    expect(await isOver(`${toasts('bottom')}<div data-inline-menu ${low}></div>`)).toBe(true)
  })

  test('not when it is elsewhere, and not when it closes', async () => {
    expect(await isOver(`${toasts('bottom')}<div role="menu" ${at(400, 280)}></div>`)).toBe(false)
    expect(await isOver(`${toasts('bottom')}<div role="menu" ${at(50, 100)}></div>`)).toBe(false)
    expect(await isOver(`${toasts('bottom')}<div role="menu" data-state="closed" ${low}></div>`)).toBe(false)
    expect(await isOver(`${toasts('bottom')}<div role="menu" data-state="open" ${low}></div>`)).toBe(true)
  })

  test('not for a list that belongs to the page, which nobody closes', async () => {
    expect(await isOver(`${toasts('bottom')}<div role="listbox" ${low}></div>`)).toBe(false)
  })

  test('not without a toast that somebody sees', async () => {
    const menu = `<div role="menu" ${low}></div>`
    expect(await isOver(menu)).toBe(false)
    expect(await isOver(toasts('bottom', []) + menu)).toBe(false)
    expect(await isOver(toasts('bottom', [{ state: 'data-visible="false"' }]) + menu)).toBe(false)
  })

  test('also one that is still on its way, and a pile that is open', async () => {
    const outside = [{ style: 'transform:translateY(200%)' }]
    expect(await isOver(`${toasts('bottom', outside)}<div role="menu" ${low}></div>`)).toBe(true)
    const pile = [{}, { style: 'transform:translateY(-74px)' }, { style: 'transform:translateY(-148px)' }]
    expect(await isOver(`${toasts('bottom', pile)}<div role="menu" ${at(50, 100, 200, 320)}></div>`)).toBe(true)
    expect(await isOver(`${toasts('bottom')}<div role="menu" ${at(50, 100, 200, 320)}></div>`)).toBe(false)
  })

  test('on a phone, where they come from above', async () => {
    expect(await isOver(`${toasts('top')}<div role="menu" ${at(50, 50)}></div>`)).toBe(true)
    expect(await isOver(`${toasts('top')}<div role="menu" ${at(50, 280)}></div>`)).toBe(false)
  })
})
