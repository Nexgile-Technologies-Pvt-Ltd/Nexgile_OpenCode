/**
 * How crowded a screen is, in numbers (UIK-5, plan #1848). `specs-screen-measures.e2e.ts` holds every page of a project to them;
 * any other browser test can use one of them for its own screen.
 *
 * - `openStill(page, address)`: opens a page and waits until every answer it asked for is there, also a slow one, and closes the
 *   messages in the corner. Something that arrives late moves the text, so the others need a page that stands still. With
 *   `inApp` it goes on from the page of the app that is open, as a press on a link does: a second, not five. The app then knows
 *   what it knew before, so not an organisation or a switch that came since. A page that asks somebody to sign in who is signed in is an error.
 * - `firstTextLine(page, container)`: where the first line of the content starts, in pixels from the top of the window when the
 *   page is turned to its top, and what it says. It waits until the content is there, the fonts are loaded and the line stands still. A page whose content
 *   never comes is an error, never 0 pixels.
 * - `controlsAbove(page, y)`: the names of the buttons, links and fields a person sees above that line, in the order of the
 *   page. The project's side menu (`SIDE_MENU`) is not counted, as it is the same on every page. With the height of the window
 *   as `y` it is what they see without scrolling.
 * - `overflow(page)`: what is wider than the window (`../../support/sideways.ts`, which `responsive.e2e.ts` uses too).
 * - `pressesTo(page, from, to)`: how many presses lead from one address to another; `pressesToEach` for many addresses.
 * - `rowsShown(page, rows)`: how many rows of a list stand whole in the window.
 *
 * "Sees" means drawn: a control that is hidden, folded away, scrolled out of its own list or there for screen readers only does
 * not count. A choice that is drawn as its label counts, and one control inside another counts once.
 */
import { expect, type Frame, type Page, type Request, type Response } from '@playwright/test'
import { sideways } from '../../support/sideways.ts'
import { animationsDone, steady } from '../../support/waits.ts'

/** The project's side menu (SHL-1). Whatever carries this attribute is left out of the count, with all that is in it. */
export const SIDE_MENU = '[data-project-menu]'

export interface FirstLine {
  /** Pixels from the top of the window, rounded. */
  top: number
  /** What the line says (its first 80 letters), so that a failure tells what was measured. */
  text: string
}

/** How long the content of a page may take to come. */
const CONTENT_MS = 30_000
/** How long a number has to stay the same to count. */
const STILL_MS = 200

/** Nothing was asked for or answered for this long: the page has all it wants. */
const QUIET_MS = 300
/** A worker that the page ended leaves its modules unanswered for ever: after this long without anything new they do not count. */
const ENDED_MS = 3_000
/** The messages in the corner of the window (sonner). They go by themselves, so they are no part of a page. */
const MESSAGE_CLOSE = '[data-sonner-toast] [data-close-button]'

export async function openStill(page: Page, address: string, { inApp = false, timeout = CONTENT_MS, again = 2 }: { inApp?: boolean; timeout?: number; again?: number } = {}): Promise<void> {
  const waiting = new Set<Request>()
  let last = Date.now()
  let leaves: Request | null = null
  const asked = (request: Request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) leaves = request
    waiting.add(request)
    last = Date.now()
  }
  // What the page before still asked for ends with that page, and the browser does not always say so
  const navigated = (frame: Frame) => {
    if (leaves === null || frame !== page.mainFrame()) return
    for (const request of waiting) if (request !== leaves) waiting.delete(request)
    leaves = null
  }
  const done = (request: Request) => {
    if (waiting.delete(request)) last = Date.now()
  }
  // A stream of events is answered when it is open; it never ends
  const answered = (response: Response) => {
    if (response.headers()['content-type']?.startsWith('text/event-stream')) done(response.request())
  }
  page.on('request', asked).on('requestfinished', done).on('requestfailed', done).on('response', answered).on('framenavigated', navigated)
  try {
    if (inApp) {
      await page.evaluate(to => {
        window.history.pushState(null, '', to)
        window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
      }, address)
    } else await page.goto(address)
    const state = async () => {
      const quiet = Date.now() - last
      const left = quiet < ENDED_MS ? [...waiting] : [...waiting].filter(request => request.resourceType() !== 'script')
      if (left.length > 0) return left.map(request => request.url()).join(', ')
      if (quiet < QUIET_MS) return 'the last answer came just now'
      // The answers are there, and on a busy machine the page may still be working on them; or it says that it is, or that its
      // live connection is being made again
      const busy = await page.evaluate(() => new Promise<string | null>(resolve => {
        // Safari has no requestIdleCallback
        const whenIdle = window.requestIdleCallback ?? ((then: () => void) => setTimeout(then, 100))
        whenIdle(() => resolve([...document.querySelectorAll('[aria-busy="true"], [data-live-paused]')].find(part => part.checkVisibility())?.outerHTML.slice(0, 120) ?? null), { timeout: 2_000 })
      }))
      if (busy) return `busy: ${busy}`
      return Date.now() - last < QUIET_MS ? 'the page asked for more' : 'still'
    }
    await expect.poll(state, { timeout, intervals: [50], message: `${address}: what the page still waits for` }).toBe('still')
  } finally {
    page.off('request', asked).off('requestfinished', done).off('requestfailed', done).off('response', answered).off('framenavigated', navigated)
  }
  await page.locator(MESSAGE_CLOSE).evaluateAll(buttons => buttons.forEach(button => (button as HTMLElement).click()))
  const isSignIn = (url: string) => new URL(url, page.url()).pathname === '/sign-in'
  if (!isSignIn(page.url()) || isSignIn(address) || !(await page.context().cookies()).some(cookie => cookie.name.endsWith('session'))) return
  // Playwright's WebKit sends a request without the session's cookie now and then: a test that goes on would look at the page "Sign in"
  const isWebKit = page.context().browser()?.browserType().name() === 'webkit'
  if (!isWebKit || again === 0) throw new Error(`${address} says "Sign in" to somebody who is signed in`)
  await openStill(page, address, { timeout, again: again - 1 })
}

/**
 * Turns the page to its top, as a person does with the wheel. A document whose text is below the window opens further down and
 * holds that place until somebody moves (`apps/web/src/specs/editor/open-at-text.ts`); what stands above the text is there all
 * the same. Runs in the page.
 */
function turnToTop(): void {
  const main = document.getElementById('main')
  ;(main ?? document.body).dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -1 }))
  for (const scroller of [document.documentElement, document.body, document.getElementById('root'), main, document.querySelector('[data-page-scroll]')]) if (scroller) scroller.scrollTop = 0
}

/** The first drawn line of text in the first `container` that has one, or null. Runs in the page. */
function readFirstLine(container: string): FirstLine | null {
  for (const box of document.querySelectorAll(container)) {
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
    let first: FirstLine | null = null
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue ?? ''
      const parent = node.parentElement
      if (!/\S/.test(text) || !parent || !parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      // For screen readers only: cut down to a point
      const cut = getComputedStyle(parent)
      if (cut.clipPath === 'inset(50%)' || cut.clip === 'rect(0px, 0px, 0px, 0px)') continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const line = [...range.getClientRects()].find(rect => rect.width > 1 && rect.height > 1)
      if (line && (first === null || line.top < first.top)) first = { top: line.top, text: text.trim().replace(/\s+/g, ' ').slice(0, 80) }
    }
    if (first) return { ...first, top: Math.round(first.top) }
  }
  return null
}

/** The names of the drawn controls whose middle lies above `y`. Runs in the page. */
function readControls({ y, sideMenu }: { y: number; sideMenu: string }): string[] {
  const CONTROLS = [
    'button', 'a[href]', 'input:not([type="hidden"])', 'select', 'textarea', 'summary',
    ...['button', 'link', 'tab', 'checkbox', 'radio', 'switch', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'treeitem'].map(role => `[role="${role}"]`),
  ].join(', ')
  // What scrolls the page itself cuts nothing off: its lower part is a turn of the wheel away
  const pageScrollers = new Set<Element | null>([document.documentElement, document.body, document.getElementById('root'), document.getElementById('main')])
  const middleOf = (element: Element): number | null => {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null
    const box = element.getBoundingClientRect()
    let { left, right, top, bottom } = box
    for (let around: Element | null = element; around; around = around.parentElement) {
      const style = getComputedStyle(around)
      if (style.clipPath === 'inset(50%)' || style.clip === 'rect(0px, 0px, 0px, 0px)') return null
      if (around === element || pageScrollers.has(around)) continue
      const edge = around.getBoundingClientRect()
      if (style.overflowX !== 'visible') [left, right] = [Math.max(left, edge.left), Math.min(right, edge.right)]
      if (style.overflowY !== 'visible') [top, bottom] = [Math.max(top, edge.top), Math.min(bottom, edge.bottom)]
      if (style.position === 'fixed') break
    }
    // A sliver at the edge of a list that scrolls is not a control somebody sees
    if (right - left < 4 || bottom - top < 4 || right <= 0 || left >= window.innerWidth) return null
    return (box.top + box.bottom) / 2
  }
  const words = (text: string | null | undefined) => (text ?? '').trim().replace(/\s+/g, ' ')
  const nameOf = (element: Element): string => {
    const labelled = words((element.getAttribute('aria-labelledby') ?? '').split(/\s+/).map(id => (id && document.getElementById(id)?.textContent) || '').join(' '))
    const label = 'labels' in element ? words((element as HTMLInputElement).labels?.[0]?.textContent) : ''
    const text = element instanceof HTMLSelectElement ? '' : words(element.textContent)
    const name = words(element.getAttribute('aria-label')) || labelled || label || text || words(element.getAttribute('placeholder')) || words(element.getAttribute('title')) || words(element.querySelector('img')?.alt)
    return `${element.getAttribute('role') ?? (element instanceof HTMLAnchorElement ? 'link' : element.tagName.toLowerCase())} "${name.slice(0, 60)}"`
  }
  // A choice drawn as a chip: the field itself is for screen readers only, and people press its label
  const middleOfField = (element: Element): number | null => {
    const label = 'labels' in element ? (element as HTMLInputElement).labels?.[0] : undefined
    return middleOf(element) ?? (label ? middleOf(label) : null)
  }
  return [...document.querySelectorAll(CONTROLS)]
    // A message in the corner that came after `openStill` closed the others goes by itself: it is no part of the page
    .filter(element => !element.closest(sideMenu) && !element.closest('[data-sonner-toast]') && !element.parentElement?.closest(CONTROLS))
    .filter(element => {
      const middle = middleOfField(element)
      return middle !== null && middle < y
    })
    .map(nameOf)
}

export async function firstTextLine(page: Page, container: string, { timeout = CONTENT_MS }: { timeout?: number } = {}): Promise<FirstLine> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await page.waitForFunction(readFirstLine, container, { timeout, polling: 100 }).catch((error: Error) => {
    throw new Error(`${page.url()}: no text in ${container} within ${timeout / 1000} s, so there is nothing to measure (${error.message.split('\n')[0]})`)
  })
  await animationsDone(page)
  await page.evaluate(turnToTop)
  const line = await steady(() => page.evaluate(readFirstLine, container), STILL_MS, { what: `the first line of ${container}`, timeout })
  if (!line) throw new Error(`${page.url()}: the text of ${container} went away while it was measured`)
  return line
}

export async function controlsAbove(page: Page, y: number): Promise<string[]> {
  await page.evaluate(turnToTop)
  return steady(() => page.evaluate(readControls, { y, sideMenu: SIDE_MENU }), STILL_MS, { what: `the controls above ${y} px`, timeout: CONTENT_MS })
}

/** What is wider than the window, each as `<what> <width>><window>: <the elements that reach past its edge>`. */
export const overflow = (page: Page): Promise<string[]> => sideways(page)

export async function rowsShown(page: Page, rows: string): Promise<number> {
  await page.evaluate(turnToTop)
  return steady(() => page.evaluate(selector => [...document.querySelectorAll(selector)].filter(row => {
    const { top, bottom, height } = row.getBoundingClientRect()
    return height > 0 && top >= 0 && bottom <= window.innerHeight
  }).length, rows), STILL_MS, { what: `the rows ${rows}` })
}

/** How long a menu may take to open. */
const MENU_MS = 2_000
/** The most presses `pressesTo` tries: one on the page itself, one in a menu that opens or on a page of the menu. */
export const MOST_PRESSES = 2

/**
 * How many presses lead from the page at `from` to the one at `to` (paths of the app; the search and the hash of a link do not
 * count): 0 on the same page, 1 with a link on it, 2 with a link in a menu that a button opens or on a page that the project's
 * menu leads to. More than that is null.
 */
export async function pressesTo(page: Page, from: string, to: string): Promise<number | null> {
  return (await pressesToEach(page, from, [to])).get(to)!
}

/** `pressesTo` for many addresses at once: every menu and every page is opened and read a single time. */
export async function pressesToEach(page: Page, from: string, addresses: readonly string[]): Promise<Map<string, number | null>> {
  const pathOf = (address: string) => new URL(address, page.url()).pathname
  const open = async (address: string) => {
    if (pathOf(page.url()) !== pathOf(address)) await openStill(page, address)
  }
  /** The paths of the links a person sees now. */
  const links = async () => new Set(await page.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>('a[href]')]
    .filter(link => link.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && link.getBoundingClientRect().width > 1)
    .map(link => link.pathname)))
  const presses = new Map<string, number | null>(addresses.map(to => [to, pathOf(from) === pathOf(to) ? 0 : null]))
  const left = () => [...presses].filter(([, count]) => count === null).map(([to]) => to)
  const found = (paths: ReadonlySet<string>, count: number) => {
    for (const to of left()) if (paths.has(pathOf(to))) presses.set(to, count)
  }
  if (left().length === 0) return presses
  await open(from)
  found(await steady(links, STILL_MS, { what: 'the links of the page' }), 1)
  const opened = page.locator('[role="menu"]:visible, [role="dialog"]:visible, [role="listbox"]:visible')
  // The menus that are closed: each opened, read, and closed again
  const closed = page.locator('button[aria-haspopup="menu"]:visible, button[aria-haspopup="dialog"]:visible, button[aria-haspopup="true"]:visible')
  for (let at = 0; left().length > 0 && at < (await closed.count()); at++) {
    const button = closed.nth(at)
    if (!(await button.isEnabled())) continue
    const before = await links()
    await button.click()
    // On a busy machine a menu comes late. One that never comes leads nowhere, which is no error
    const isOpen = async () => (await opened.count()) > 0 || [...(await links())].some(path => !before.has(path))
    await expect.poll(isOpen, { timeout: MENU_MS, intervals: [50] }).toBe(true).catch(() => undefined)
    found(await steady(links, 150, { what: 'the links of the menu' }), 2)
    await page.keyboard.press('Escape')
  }
  if (left().length === 0) return presses
  // The pages of the project's side menu, such as All tools
  const places = await page.locator(`${SIDE_MENU} a[href]:visible`).evaluateAll(all => all.map(link => (link as HTMLAnchorElement).pathname))
  for (const place of places) {
    if (left().length === 0) break
    await open(place)
    found(await steady(links, STILL_MS, { what: 'the links of the page' }), 2)
  }
  return presses
}
