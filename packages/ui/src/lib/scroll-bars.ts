/**
 * For browser tests: what a page of the web app or of the Console does wrong where a scroll bar takes room. On Windows, on Linux and on a Mac with a mouse it
 * takes 10 to 15 pixels of each box that scrolls; Playwright starts Chromium without them (`--hide-scrollbars`), so no test sees one by itself. With
 * `NEXGILE_E2E_SCROLL_BARS=<file>` both suites start Chromium with them, each page looks at itself once a second, and what it finds twice in a row is a line of
 * that file (`apps/web/e2e/README.md`, "Scroll bars that take room"). `lostToScrollBars` asks one page once.
 */
import { appendFileSync } from 'node:fs'

/**
 * `little`: a box shows a bar with which it scrolls by a few pixels, so there is nothing to scroll to. `strip`: a bar lies across a box that is as high as a
 * line or two, such as a row of tabs. `sideways`: the whole page scrolls sideways.
 */
export interface LostToScrollBars { kind: 'little' | 'strip' | 'sideways'; path: string; width: number; what: string; box: string; by: number }

/** What is needed of Playwright's `Browser`, which this package does not depend on. */
interface Context {
  addInitScript(script: (mark: string) => void, mark: string): Promise<unknown>
  on(event: 'console', run: (message: { text(): string }) => void): unknown
}
interface Page {
  evaluate<Result, Given>(run: (given: Given) => Result, given: Given): Promise<Result>
  waitForTimeout(ms: number): Promise<void>
}
interface OpensContexts {
  newContext(...options: never[]): Promise<Context>
}

const MARK = '[scroll-bars] '

/** What Chromium is started with, so that its scroll bars take room as those of Windows do. */
export const WITH_SCROLL_BARS = { ignoreDefaultArgs: ['--hide-scrollbars'] }
export const scrollBarsLog = (): string | undefined => process.env.NEXGILE_E2E_SCROLL_BARS || undefined

/** Runs in the page: with a mark before its own scripts, and then for as long as the page is there; without one it looks once and returns what it found. */
function lookAtScrollBars(mark: string | null): Omit<LostToScrollBars, 'path' | 'width'>[] {
  const EVERY_MS = 1_000
  /** As wide as a bar: one that comes for the other direction takes that much. */
  const LITTLE_PX = 16
  /** A list that is as high as its window and three lines longer is a list that scrolls; the same in a box of a few lines is a mistake. */
  const isLittle = (by: number, high: number) => by <= (high < 200 ? LITTLE_PX : 3)
  const STRIP_PX = 64
  // kept now: a test may stop the page's clock later (`page.clock`)
  const later = window.setTimeout.bind(window)
  type Lost = Omit<LostToScrollBars, 'path' | 'width'>

  const nameOf = (element: Element): string => {
    const said = (element.getAttribute('aria-label') ?? element.getAttribute('placeholder') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
    return `${element.tagName.toLowerCase()}${element.className && typeof element.className === 'string' ? `.${element.className.split(' ').slice(0, 6).join('.')}` : ''} "${said}"`
  }
  const placeOf = (element: Element): string => {
    const near = element.closest('dialog, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], nav, header, aside, form, section, main') ?? document.body
    return `${near.getAttribute('role') ?? near.tagName.toLowerCase()} "${(near.getAttribute('aria-label') ?? near.querySelector('h1, h2, h3')?.textContent ?? '').trim().slice(0, 50)}"`
  }

  function measure(): Map<string, Lost> {
    const now = new Map<string, Lost>()
    const say = (kind: Lost['kind'], what: string, box: string, by: number) => now.set(JSON.stringify([kind, what, box]), { kind, what, box, by: Math.round(by) })
    const root = document.scrollingElement!
    if (root.scrollWidth - root.clientWidth > 1) say('sideways', 'the page', 'the window', root.scrollWidth - root.clientWidth)
    if (innerWidth > root.clientWidth && isLittle(root.scrollHeight - root.clientHeight, root.clientHeight)) say('little', 'the page', 'the window', root.scrollHeight - root.clientHeight)
    for (const box of document.body.querySelectorAll<HTMLElement>('*')) {
      const { clientWidth, clientHeight, scrollWidth, scrollHeight, offsetWidth, offsetHeight } = box
      if (clientWidth < 3 || clientHeight < 3 || offsetWidth === undefined) continue
      if (scrollWidth <= clientWidth && scrollHeight <= clientHeight) continue
      const style = getComputedStyle(box)
      if (!/auto|scroll/.test(style.overflowX + style.overflowY)) continue
      if (!box.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || box.closest('.monaco-editor, .xterm, [aria-hidden="true"]')) continue
      const isDown = offsetWidth - clientWidth - Number.parseFloat(style.borderLeftWidth) - Number.parseFloat(style.borderRightWidth) > 2
      const isAcross = offsetHeight - clientHeight - Number.parseFloat(style.borderTopWidth) - Number.parseFloat(style.borderBottomWidth) > 2
      if (isDown && isLittle(scrollHeight - clientHeight, clientHeight)) say('little', nameOf(box), `${placeOf(box)}, down`, scrollHeight - clientHeight)
      if (isAcross && scrollWidth - clientWidth <= LITTLE_PX) say('little', nameOf(box), `${placeOf(box)}, across`, scrollWidth - clientWidth)
      else if (isAcross && offsetHeight < STRIP_PX) say('strip', nameOf(box), placeOf(box), scrollWidth - clientWidth)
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
        console.debug(mark + JSON.stringify({ ...one, path: location.pathname, width: innerWidth }))
      }
      before = now
    } catch { /* the page is on its way out */ }
    later(again, EVERY_MS)
  }
  if (window === window.top) later(again, EVERY_MS)
  return []
}

/** What is wrong on a page now. It is asked twice, because something may be on its way to its place. */
export async function lostToScrollBars(page: Page): Promise<string[]> {
  const ask = async () => (await page.evaluate(lookAtScrollBars, null)).map(({ kind, what, box, by }) => `${kind}: ${what} in ${box}, by ${by}`)
  const first = await ask()
  if (first.length === 0) return []
  await page.waitForTimeout(600)
  const again = new Set(await ask())
  return first.filter((one) => again.has(one))
}

/** The same browser, whose pages look at their scroll bars when a file is named for it. */
export function withScrollBars<Browser extends OpensContexts>(browser: Browser, log: string | undefined = scrollBarsLog()): Browser {
  if (!log) return browser
  const { newContext } = browser
  browser.newContext = async (...options) => {
    const context = await newContext.apply(browser, options)
    await context.addInitScript(lookAtScrollBars, MARK)
    context.on('console', (message) => {
      if (message.text().startsWith(MARK)) appendFileSync(log, `${message.text().slice(MARK.length)}\n`)
    })
    return context
  }
  return browser
}
