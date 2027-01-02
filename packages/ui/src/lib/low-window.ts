/**
 * For browser tests: what a page of the web app or of the Console loses in a window that is low. Many office laptops have 1,366 x 768 pixels, drawn at
 * 125 %, and then some 1,093 x 500 are left between the bars of the browser; a telephone on its side has 844 x 390. With `NEXGILE_E2E_LOW_WINDOW=500` no
 * window of a test is higher than that, whatever the test asks for, so a test that presses something below the edge fails by itself. With
 * `NEXGILE_E2E_LOW_WINDOW_LOG=<file>` each page looks at itself once a second as well, and what it finds twice in a row is a line of that file
 * (`apps/web/e2e/README.md`, "A low window"). `lostInLowWindow` asks one page once.
 */
import { appendFileSync } from 'node:fs'

/**
 * `out`: something to press or to fill in lies outside of the window, and nothing scrolls there. `squeezed`: of a part that scrolls only a strip is left.
 * `bars`: what stays in its place takes more than half of the window. `held`: what stays in its place while the page moves is higher than the window, so its
 * end comes only with the end of what stands beside it.
 */
export interface LostInLowWindow { kind: 'out' | 'squeezed' | 'bars' | 'held'; path: string; width: number; height: number; what: string; box: string; by: number }

interface Size { width: number; height: number }

/** What is needed of Playwright's `Browser`, which this package does not depend on. */
interface Page {
  evaluate<Result, Given>(run: (given: Given) => Result, given: Given): Promise<Result>
  waitForTimeout(ms: number): Promise<void>
  setViewportSize(size: Size): Promise<void>
}
interface Context {
  addInitScript(script: (mark: string) => void, mark: string): Promise<unknown>
  on(event: 'console', run: (message: { text(): string }) => void): unknown
  newPage(): Promise<Pick<Page, 'setViewportSize'>>
}
interface OpensContexts {
  newContext(options?: never, ...more: never[]): Promise<Context>
}

const MARK = '[low-window] '
/** What Playwright gives a window of which nobody says how large it is. */
const USUAL: Size = { width: 1280, height: 720 }

/** Runs in the page: with a mark before its own scripts, and then for as long as the page is there; without one it looks once and returns what it found. */
function lookAtLowWindow(mark: string | null): Omit<LostInLowWindow, 'path' | 'width' | 'height'>[] {
  const EVERY_MS = 1_000
  /** So much of a part that scrolls has to be seen: three lines, or a field with its name. */
  const STRIP_PX = 90
  const MOST_BARS = 0.5
  const PRESSED = 'button, a[href], input:not([type="hidden"]), select, textarea, summary, [contenteditable="true"], [role="switch"], [role="tab"], [role="button"], [role="option"], [role="menuitem"]'
  // kept now: a test may stop the page's clock later (`page.clock`)
  const later = window.setTimeout.bind(window)
  type Lost = Omit<LostInLowWindow, 'path' | 'width' | 'height'>

  const nameOf = (element: Element): string => {
    const said = (element.getAttribute('aria-label') ?? element.getAttribute('placeholder') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
    return `${element.tagName.toLowerCase()} "${said}"`
  }
  const placeOf = (element: Element): string => {
    const near = element.closest('dialog, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], nav, header, aside, form, section, main') ?? document.body
    return `${near.getAttribute('role') ?? near.tagName.toLowerCase()} "${(near.getAttribute('aria-label') ?? near.querySelector('h1, h2, h3')?.textContent ?? '').trim().slice(0, 50)}"`
  }
  const isShown = (element: Element): boolean => element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  const scrollsUp = (box: Element): boolean => /auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight + 1

  /** How far it stays outside of what a person can bring into sight, or 0. */
  const outBy = (element: Element): number => {
    let at = element.getBoundingClientRect()
    if (at.width < 3 || at.height < 3) return 0
    let middle = at.top + at.height / 2
    let isFixed = getComputedStyle(element).position === 'fixed'
    for (let box = element.parentElement; box && box !== document.body && box !== document.documentElement && !isFixed; box = box.parentElement) {
      const { overflowY, position } = getComputedStyle(box)
      const edge = box.getBoundingClientRect()
      if (scrollsUp(box)) [at, middle] = [edge, edge.top + Math.min(edge.height / 2, 20)]
      else if (/hidden|clip/.test(overflowY) && edge.height > 3 && (middle > edge.bottom || middle < edge.top)) return Math.max(middle - edge.bottom, edge.top - middle)
      isFixed = position === 'fixed'
    }
    const root = document.scrollingElement!
    // the page itself scrolls, unless a window over it holds it
    const canScroll = !isFixed && !/hidden|clip/.test(getComputedStyle(document.body).overflowY + getComputedStyle(root).overflowY)
    if (canScroll) return middle + root.scrollTop < 0 ? -(middle + root.scrollTop) : 0
    return Math.max(0, middle - innerHeight, -middle)
  }

  /** The window that lies over the page and holds the keyboard: nobody presses what is behind it. */
  const topLayer = (): Element => [...document.querySelectorAll('dialog:modal, [role="dialog"][aria-modal="true"], [role="alertdialog"], [role="dialog"][data-state="open"]')].filter(isShown).at(-1) ?? document.body

  function measure(): Map<string, Lost> {
    const now = new Map<string, Lost>()
    const say = (kind: Lost['kind'], what: string, box: string, by: number) => now.set(JSON.stringify([kind, what, box]), { kind, what, box, by: Math.round(by) })
    const layer = topLayer()
    for (const one of [...layer.querySelectorAll(PRESSED)].slice(0, 1_500)) {
      if (!isShown(one) || one.closest('[inert], .sr-only, .cm-editor, .monaco-editor')) continue
      const by = outBy(one)
      if (by > 4) say('out', nameOf(one), placeOf(one), by)
    }
    for (const box of layer.querySelectorAll('*')) {
      const { position, top } = getComputedStyle(box)
      if (position === 'sticky' && top !== 'auto' && isShown(box)) {
        const over = box.clientHeight + Number.parseFloat(top) - innerHeight
        const beside = (box.parentElement?.clientHeight ?? 0) - box.clientHeight
        if (over > 8 && beside > 200 && box.querySelector(PRESSED)) say('held', nameOf(box), placeOf(box), over)
      }
      if (box.clientHeight < 1 || box.clientHeight >= STRIP_PX || box.scrollHeight < box.clientHeight + 24 || box.matches('textarea, select, pre, code') || !scrollsUp(box) || !isShown(box)) continue
      say('squeezed', nameOf(box), placeOf(box), box.clientHeight)
    }
    if (layer === document.body) {
      let [bars, all] = [0, 0]
      let largest = ''
      let most = 0
      const seen = new Map<Element, number>()
      for (const x of [0.3, 0.5, 0.7]) for (let y = 4; y < innerHeight; y += 8) {
        all++
        for (let at = document.elementFromPoint(innerWidth * x, y); at && at !== document.body; at = at.parentElement) {
          const { position } = getComputedStyle(at)
          if (position !== 'fixed' && position !== 'sticky') continue
          const high = at.getBoundingClientRect().height
          // a column beside the page that stays, or a sheet over it, is as high as the window below the header, or has a part that scrolls: it covers nothing that somebody needs
          if (high >= innerHeight * 0.8 || [at, ...at.querySelectorAll('*')].some((part) => scrollsUp(part) && part.clientHeight >= STRIP_PX)) break
          bars++
          const count = (seen.get(at) ?? 0) + 1
          seen.set(at, count)
          if (count > most) [most, largest] = [count, nameOf(at)]
          break
        }
      }
      if (bars / all > MOST_BARS) say('bars', largest, placeOf(document.querySelector('main') ?? document.body), (bars / all) * 100)
    }
    return now
  }
  if (mark === null) return [...measure().values()]

  const told = new Set<string>()
  let before = new Map<string, Lost>()
  const again = () => {
    try {
      const now = document.body && document.visibilityState === 'visible' ? measure() : before
      for (const [key, one] of now) {
        if (!before.has(key) || told.has(`${innerWidth}${key}`)) continue
        told.add(`${innerWidth}${key}`)
        console.debug(mark + JSON.stringify({ ...one, path: location.pathname, width: innerWidth, height: innerHeight }))
      }
      before = now
    } catch { /* the page is on its way out */ }
    later(again, EVERY_MS)
  }
  if (window === window.top) later(again, EVERY_MS)
  return []
}

/** What a page loses now. It is asked twice, because something may be on its way to its place. */
export async function lostInLowWindow(page: Pick<Page, 'evaluate' | 'waitForTimeout'>): Promise<string[]> {
  const ask = async () => (await page.evaluate(lookAtLowWindow, null)).map(({ kind, what, box, by }) => ({ what: `${kind}: ${what} in ${box}`, by }))
  const first = await ask()
  if (first.length === 0) return []
  await page.waitForTimeout(600)
  const again = new Set((await ask()).map(({ what }) => what))
  return first.filter(({ what }) => again.has(what)).map(({ what, by }) => `${what}, ${by}`)
}

/** The height that `NEXGILE_E2E_LOW_WINDOW` gives, or null. */
export const lowWindow = (text: string | undefined = process.env.NEXGILE_E2E_LOW_WINDOW): number | null => {
  if (!text) return null
  const height = Number(text)
  if (!Number.isInteger(height) || height < 200) throw new Error('NEXGILE_E2E_LOW_WINDOW is the height of the window in pixels, such as 500')
  return height
}

/** The same browser, whose windows are never higher than this. */
export function withLowWindow<Browser extends OpensContexts>(browser: Browser, height: number | null, log: string | undefined = process.env.NEXGILE_E2E_LOW_WINDOW_LOG): Browser {
  if (height === null) return browser
  const low = (size: Size): Size => ({ ...size, height: Math.min(size.height, height) })
  const { newContext } = browser
  browser.newContext = async (options?: never, ...more: never[]) => {
    const given = (options ?? {}) as { viewport?: Size | null }
    const context = await newContext.call(browser, { ...given, ...(given.viewport !== null && { viewport: low(given.viewport ?? USUAL) }) } as never, ...more)
    const { newPage } = context
    context.newPage = async () => {
      const page = await newPage.call(context)
      const { setViewportSize } = page
      page.setViewportSize = (size) => setViewportSize.call(page, low(size))
      return page
    }
    if (log) {
      await context.addInitScript(lookAtLowWindow, MARK)
      context.on('console', (message) => {
        if (message.text().startsWith(MARK)) appendFileSync(log, `${message.text().slice(MARK.length)}\n`)
      })
    }
    return context
  }
  return browser
}
