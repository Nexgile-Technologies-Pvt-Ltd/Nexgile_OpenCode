/**
 * For browser tests: what a page of the web app or of the Console loses when a person sets wider spaces between lines, letters and words (WCAG 1.4.12,
 * with the four values that it names). With `NEXGILE_E2E_WIDE_TEXT=<file>` each page looks at itself once a second while the tests go through it: it puts
 * the spaces in, measures, and takes them out again before anything is drawn, so the tests stay as they are. What is right without the spaces and wrong
 * with them, twice in a row, is a line of that file (`apps/web/e2e/README.md`, "Wider spaces, a contrast theme, and what is too pale"). `lostWithWideText` asks one page once.
 */
import { appendFileSync } from 'node:fs'

/**
 * `cut`: a box hides a part of its text. `short`: the same, and it ends in "…". `out`: a text reaches out of its button or field. `on`: two things that
 * can be pressed, or two texts, lie on each other. `sideways`: the whole page scrolls sideways.
 */
export interface LostWithWideText { kind: 'cut' | 'short' | 'out' | 'on' | 'sideways'; path: string; width: number; what: string; box: string; by: number }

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

const MARK = '[wide-text] '

/** Runs in the page: with a mark before its own scripts, and then for as long as the page is there; without one it looks once and returns what it found. */
function lookAtWideText(mark: string | null): Omit<LostWithWideText, 'path' | 'width'>[] {
  const EVERY_MS = 1_000
  const SPARE_PX = 2
  const MOST = 3_000
  // kept now: a test may stop the page's clock later (`page.clock`)
  const later = window.setTimeout.bind(window)
  /** Nothing moves slowly into its place while it is measured, and nothing moves slowly back. */
  const still = new CSSStyleSheet()
  still.replaceSync('*, *::before, *::after { transition: none !important }')
  const wide = new CSSStyleSheet()
  wide.replaceSync('* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important } p { margin-bottom: 2em !important }')
  const NOT_TEXT = 'script, style, noscript, svg, select, .sr-only, [aria-hidden="true"], .cm-editor, .monaco-editor, .xterm, details:not([open]) > :not(summary)'
  /** A bar that decides itself what stands in it: it is told when letters get wider, which takes it a frame, and this look is over before. */
  const FITS_ITSELF = ':has(> [data-width-of-letters]) *'
  const PRESSED = 'button, a[href], input:not([type="hidden"]), select, textarea, [role="switch"], [role="tab"], [role="button"], [role="option"], [role="menuitem"]'

  const nameOf = (element: Element): string => {
    const said = (element.getAttribute('aria-label') ?? element.getAttribute('placeholder') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
    return `${element.tagName.toLowerCase()} "${said}"`
  }
  const isShown = (element: Element): boolean => element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  const isInWindow = (at: DOMRect): boolean => at.width >= 3 && at.height >= 3 && at.bottom > 0 && at.top < innerHeight && at.right > 0 && at.left < innerWidth

  type Lost = Omit<LostWithWideText, 'path' | 'width'>
  /** The nearest box that hides what does not fit into it. Null when one before it scrolls: then a person gets to everything. */
  const hidingBox = (element: Element): { box: Element; x: boolean; y: boolean } | null => {
    for (let at: Element | null = element; at && at !== document.body; at = at.parentElement) {
      const { overflowX, overflowY, position, display } = getComputedStyle(at)
      if (display === 'inline') continue
      const [x, y] = [/hidden|clip/.test(overflowX), /hidden|clip/.test(overflowY)]
      if (/auto|scroll/.test(overflowX + overflowY)) return null
      if (x || y) return { box: at, x, y }
      if (/absolute|fixed/.test(position)) return null
    }
    return null
  }

  /** What floats over the page, such as a window, a menu or a tour: it covers what is below on purpose. */
  const layerOf = (element: Element): Element | null => {
    for (let at: Element | null = element; at; at = at.parentElement) {
      const { position, zIndex } = getComputedStyle(at)
      if (/fixed|sticky/.test(position) || Number(zIndex) >= 10 || at.matches('dialog, [popover], [role="dialog"], [role="menu"], [role="listbox"], [role="tooltip"]')) return at
    }
    return null
  }

  /** The part of a place that a person sees: what a box around it scrolls away or hides lies on nothing. */
  const seenPart = (element: Element, at: DOMRect): DOMRect => {
    let { left, top, right, bottom } = at
    for (let box: Element | null = element; box && box !== document.body; box = box.parentElement) {
      const { overflowX, overflowY, position, display } = getComputedStyle(box)
      if (display !== 'inline' && (overflowX !== 'visible' || overflowY !== 'visible')) {
        const edge = box.getBoundingClientRect()
        ;[left, top, right, bottom] = [Math.max(left, edge.left), Math.max(top, edge.top), Math.min(right, edge.right), Math.min(bottom, edge.bottom)]
      }
      if (position === 'fixed') break
    }
    return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top))
  }

  function measure(): Map<string, Lost> {
    const now = new Map<string, Lost>()
    const say = (kind: Lost['kind'], what: string, box: string, by: number) => now.set(JSON.stringify([kind, what, box]), { kind, what, box, by: Math.round(by) })
    const sideways = document.documentElement.scrollWidth - document.documentElement.clientWidth
    if (sideways > SPARE_PX) {
      // the innermost of those that reach furthest out
      let [furthest, what] = [innerWidth + SPARE_PX, 'the page']
      for (const element of document.querySelectorAll('body *')) {
        const at = element.getBoundingClientRect()
        if (at.width > 0 && at.right >= furthest && seenPart(element, at).right >= furthest && isShown(element)) [furthest, what] = [at.right, nameOf(element)]
      }
      say('sideways', what, 'the window', sideways)
    }

    const texts: { parent: Element; layer: Element | null; lines: DOMRect[] }[] = []
    const range = document.createRange()
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let read = 0
    for (let node = walk.nextNode(); node && read < MOST; node = walk.nextNode()) {
      const parent = node.parentElement
      if (!parent || !node.textContent?.trim() || parent.closest(NOT_TEXT)) continue
      read++
      range.selectNodeContents(node)
      const at = range.getBoundingClientRect()
      if (!isInWindow(at) || !isShown(parent)) continue
      const hides = hidingBox(parent)
      if (hides) {
        const edge = hides.box.getBoundingClientRect()
        // what is hidden altogether is folded in or lies under something on purpose
        if (edge.width < 3 || edge.height < 3 || at.left > edge.right || at.top > edge.bottom) continue
        // the space at which a line broke hangs over its end, and nobody misses it
        const { whiteSpace, fontSize } = getComputedStyle(parent)
        const hangs = /pre-wrap|break-spaces/.test(whiteSpace) ? Number.parseFloat(fontSize) * 0.6 : 0
        const by = Math.max(hides.x ? Math.max(at.right - edge.right - hangs, edge.left - at.left) : 0, hides.y ? Math.max(at.bottom - edge.bottom, edge.top - at.top) : 0)
        if (by > SPARE_PX) {
          const style = getComputedStyle(hides.box)
          say(style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none' ? 'short' : 'cut', nameOf(parent), nameOf(hides.box), by)
          continue
        }
      }
      const pressed = parent.closest('button, [role="tab"], [role="switch"]')
      if (pressed) {
        const edge = pressed.getBoundingClientRect()
        const by = Math.max(at.right - edge.right, edge.left - at.left, at.bottom - edge.bottom, edge.top - at.top)
        // the spaces between the lines are not ink
        if (by > SPARE_PX + 2) say('out', nameOf(parent), nameOf(pressed), by)
      }
      if (texts.length < 400) texts.push({ parent, layer: layerOf(parent), lines: [...range.getClientRects()].map((line) => seenPart(parent, line)).filter((line) => line.width > 2 && line.height > 2) })
    }
    const common = (one: DOMRect, two: DOMRect) => [Math.min(one.right, two.right) - Math.max(one.left, two.left), Math.min(one.bottom, two.bottom) - Math.max(one.top, two.top)] as const
    for (let a = 0; a < texts.length; a++) for (let b = a + 1; b < texts.length; b++) {
      const [one, two] = [texts[a]!, texts[b]!]
      if (one.parent.matches(FITS_ITSELF) || two.parent.matches(FITS_ITSELF)) continue
      if (one.layer !== two.layer || one.parent === two.parent || one.parent.contains(two.parent) || two.parent.contains(one.parent)) continue
      for (const line of one.lines) for (const other of two.lines) {
        const [x, y] = common(line, other)
        if (x > SPARE_PX && y > Math.min(line.height, other.height) * 0.4) say('on', nameOf(one.parent), nameOf(two.parent), Math.min(x, y))
      }
    }
    // a link in a sentence has a place on each line, and the words around it lie between them
    const boxes = [...document.querySelectorAll(PRESSED)].slice(0, 400).flatMap((element) => {
      if (!isShown(element) || element.closest('.cm-editor, .monaco-editor')) return []
      const places = [...element.getClientRects()].map((at) => seenPart(element, at)).filter(isInWindow)
      return places.length > 0 ? [{ element, layer: layerOf(element), places }] : []
    })
    for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
      const [one, two] = [boxes[a]!, boxes[b]!]
      if (one.layer !== two.layer || one.element.contains(two.element) || two.element.contains(one.element)) continue
      if (one.element.matches(FITS_ITSELF) || two.element.matches(FITS_ITSELF)) continue
      for (const at of one.places) for (const other of two.places) {
        const [x, y] = common(at, other)
        if (x > SPARE_PX + 1 && y > SPARE_PX + 1) say('on', nameOf(one.element), nameOf(two.element), Math.min(x, y))
      }
    }
    return now
  }

  /** What is right without the spaces and wrong with them. */
  function look(): Map<string, Lost> {
    const own = [...document.adoptedStyleSheets]
    const usual = measure()
    let found: Map<string, Lost>
    try {
      document.adoptedStyleSheets = [...own, still, wide]
      found = measure()
    } finally {
      // first back to what it was, and then the movements again: the other way round each letter would move
      document.adoptedStyleSheets = [...own, still]
      void document.body.offsetHeight
      getComputedStyle(document.body).letterSpacing
      document.adoptedStyleSheets = own
    }
    for (const key of usual.keys()) found.delete(key)
    return found
  }
  if (mark === null) return [...look().values()]

  const told = new Set<string>()
  let before = new Map<string, Lost>()
  const again = () => {
    try {
      const now = document.body && document.visibilityState === 'visible' ? look() : before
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

/**
 * What a page loses now, in the part of it that the window shows. It is asked twice, because something may be on its way to its place.
 * Without `short`: what ends in "…" was made to, such as the name of an organisation above the page, and its whole text is a press away.
 */
export async function lostWithWideText(page: Page): Promise<string[]> {
  const ask = async () => (await page.evaluate(lookAtWideText, null)).filter(({ kind }) => kind !== 'short').map(({ kind, what, box, by }) => `${kind}: ${what} in ${box}, by ${by}`)
  const first = await ask()
  if (first.length === 0) return []
  await page.waitForTimeout(600)
  // by how much may change with a clock that runs on the page
  const again = new Set((await ask()).map((one) => one.replace(/, by \d+$/, '')))
  return first.filter((one) => again.has(one.replace(/, by \d+$/, '')))
}

/** The same browser, whose pages look at themselves with wider spaces when a file is named for it. */
export function withWideText<Browser extends OpensContexts>(browser: Browser, log: string | undefined = process.env.NEXGILE_E2E_WIDE_TEXT): Browser {
  if (!log) return browser
  const { newContext } = browser
  browser.newContext = async (...options) => {
    const context = await newContext.apply(browser, options)
    await context.addInitScript(lookAtWideText, MARK)
    context.on('console', (message) => {
      if (message.text().startsWith(MARK)) appendFileSync(log, `${message.text().slice(MARK.length)}\n`)
    })
    return context
  }
  return browser
}
