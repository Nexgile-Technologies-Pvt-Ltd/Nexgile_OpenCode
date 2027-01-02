/**
 * For browser tests: what stands too close together on a page of the web app or of the Console for a hand that is not steady (WCAG 2.2, 2.5.8): whoever aims
 * at **Download** gets **Remove**. Whether two small links stand so depends on the state of a page, its width and its language, and a look at a few pages sees
 * few of them. With `NEXGILE_E2E_CLOSE_TARGETS=<file>` each page looks at itself once a second while the tests go through it, and what it finds twice in a row is
 * a line of that file (`apps/web/e2e/README.md`, "Too close together"). `tooCloseTogether` asks one page once.
 *
 * As the rule counts: something to press that is at least 24 by 24 pixels is large enough. Of a smaller one a circle of 24 pixels around its middle meets
 * neither another thing to press nor the circle of another small one. A link in a sentence is as high as the line, and no mistake.
 */
import { appendFileSync } from 'node:fs'

/** `what` is the small one, `beside` what stands too close to it, `apart` the pixels from the middle of one to the middle of the other. */
export interface TooClose { path: string; width: number; what: string; beside: string; place: string; apart: number }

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

const MARK = '[close-targets] '

/** Runs in the page: with a mark before its own scripts, and then for as long as the page is there; without one it looks once and returns what it found. */
function lookAtTargets(mark: string | null): Omit<TooClose, 'path' | 'width'>[] {
  const EVERY_MS = 1_000
  const NEEDS = 24
  /** Half a pixel more or less is how a browser rounds. */
  const ROUNDED = 0.5
  const PRESSED = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [role="option"]'
  /** A document that somebody writes, an editor of code, a terminal, a drawing: their links and marks stand where the text or the picture has them. */
  const ELSEWHERE = '[contenteditable="true"], .monaco-editor, .xterm, svg, [aria-hidden="true"], [inert]'
  // kept now: a test may stop the page's clock later (`page.clock`)
  const later = window.setTimeout.bind(window)
  type Lost = Omit<TooClose, 'path' | 'width'>
  interface Target { element: Element; box: DOMRect; x: number; y: number; isSmall: boolean; scroller: Element | null }

  const nameOf = (element: Element): string => {
    const said = (element.getAttribute('aria-label') ?? element.getAttribute('placeholder') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
    return `${element.tagName.toLowerCase()}${element.className && typeof element.className === 'string' ? `.${element.className.split(' ').slice(0, 6).join('.')}` : ''} "${said}"`
  }
  const placeOf = (element: Element): string => {
    const near = element.closest('dialog, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], nav, header, aside, form, section, main') ?? document.body
    return `${near.getAttribute('role') ?? near.tagName.toLowerCase()} "${(near.getAttribute('aria-label') ?? near.querySelector('h1, h2, h3')?.textContent ?? '').trim().slice(0, 50)}"`
  }

  /** The words around it are no target themselves: it stands in a sentence. */
  function isInSentence(element: Element): boolean {
    if (getComputedStyle(element).display !== 'inline') return false
    let block = element.parentElement
    while (block && getComputedStyle(block).display === 'inline') block = block.parentElement
    if (!block) return false
    const words = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
    while (words.nextNode()) {
      const text = words.currentNode
      if (!/\p{L}{2}/u.test(text.textContent ?? '')) continue
      // words of another box of the same block, such as a line above it, are not its sentence
      let around = text.parentElement
      if (around?.closest('a[href], button')) continue
      while (around && around !== block && getComputedStyle(around).display === 'inline') around = around.parentElement
      if (around === block) return true
    }
    return false
  }
  const scrollerOf = (element: Element): Element | null => {
    for (let up = element.parentElement; up; up = up.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(up).overflowY)) return up
    return null
  }

  function targets(): Target[] {
    const found: Target[] = []
    for (const element of document.body.querySelectorAll<HTMLElement>(PRESSED)) {
      if (element.closest(ELSEWHERE) || element.matches(':disabled') || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      if (getComputedStyle(element).pointerEvents === 'none') continue
      let box = element.getBoundingClientRect()
      // its words beside a box to tick press it as well
      const label = element.matches('input[type="checkbox"], input[type="radio"]') ? (element.closest('label') ?? (element as HTMLInputElement).labels?.[0]) : null
      if (label) {
        const words = label.getBoundingClientRect()
        const left = Math.min(box.left, words.left), top = Math.min(box.top, words.top)
        box = new DOMRect(left, top, Math.max(box.right, words.right) - left, Math.max(box.bottom, words.bottom) - top)
      }
      if (box.width < 2 || box.height < 2) continue
      const x = box.left + box.width / 2, y = box.top + box.height / 2
      if (x >= 0 && y >= 0 && x < innerWidth && y < innerHeight) {
        // something lies over it, such as an open window, or it has scrolled out of its list
        const there = document.elementFromPoint(x, y)
        if (!there || !(element.contains(there) || there.contains(element) || label?.contains(there))) continue
      }
      found.push({ element, box, x, y, isSmall: Math.min(box.width, box.height) < NEEDS - ROUNDED, scroller: scrollerOf(element) })
    }
    return found
  }

  function measure(): Map<string, Lost> {
    const now = new Map<string, Lost>()
    const all = targets().sort((a, b) => a.box.top - b.box.top)
    const tallest = Math.max(0, ...all.map(({ box }) => box.height))
    all.forEach((one, at) => {
      if (!one.isSmall) return
      const near: Target[] = []
      for (let i = at - 1; i >= 0 && all[i]!.box.top > one.y - NEEDS - tallest; i--) near.push(all[i]!)
      for (let i = at + 1; i < all.length && all[i]!.box.top < one.y + NEEDS; i++) near.push(all[i]!)
      const close = near.filter((other) => {
        // one in the other is one place to press; what does not scroll together is never beside each other for long
        if (one.element.contains(other.element) || other.element.contains(one.element) || one.scroller !== other.scroller) return false
        const across = Math.max(other.box.left - one.x, 0, one.x - other.box.right), down = Math.max(other.box.top - one.y, 0, one.y - other.box.bottom)
        if (Math.hypot(across, down) < NEEDS / 2 - ROUNDED) return true
        return other.isSmall && Math.hypot(one.x - other.x, one.y - other.y) < NEEDS - ROUNDED
      })
      if (close.length === 0 || isInSentence(one.element)) return
      const what = nameOf(one.element)
      for (const other of close) {
        const beside = nameOf(other.element)
        // said once for the two
        if (now.has(JSON.stringify([beside, what]))) continue
        now.set(JSON.stringify([what, beside]), { what, beside, place: placeOf(one.element), apart: Math.round(Math.hypot(one.x - other.x, one.y - other.y)) })
      }
    })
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

/** What stands too close together on a page now. It is asked twice, because something may be on its way to its place. */
export async function tooCloseTogether(page: Page): Promise<string[]> {
  const ask = async () => (await page.evaluate(lookAtTargets, null)).map(({ what, beside, place, apart }) => `${what} and ${beside} in ${place}, ${apart} pixels apart`)
  const first = await ask()
  if (first.length === 0) return []
  await page.waitForTimeout(600)
  const again = new Set(await ask())
  return first.filter((one) => again.has(one))
}

/** The same browser, whose pages look at what stands too close together when a file is named for it. */
export function withCloseTargets<Browser extends OpensContexts>(browser: Browser, log: string | undefined = process.env.NEXGILE_E2E_CLOSE_TARGETS || undefined): Browser {
  if (!log) return browser
  const { newContext } = browser
  browser.newContext = async (...options) => {
    const context = await newContext.apply(browser, options)
    await context.addInitScript(lookAtTargets, MARK)
    context.on('console', (message) => {
      if (message.text().startsWith(MARK)) appendFileSync(log, `${message.text().slice(MARK.length)}\n`)
    })
    return context
  }
  return browser
}
