/**
 * For browser tests of the web app: what stands out over its box. A page that does not scroll sideways can still have a search field that is wider than its card, or a
 * text that runs over the border into the next one, and no test that looks for `sideways` sees it. With `NEXGILE_E2E_STANDS_OUT=<file>` each page looks at itself up to twice a
 * second while the tests go through it, in every state and width that they bring it to, and what stood out in two looks in a row is a line of that file. The tests stay as
 * they are (`apps/web/e2e/README.md`, "What stands out").
 */
import { appendFileSync } from 'node:fs'
import type { Browser } from '@playwright/test'

/** `over`: a field, a button or a text reaches over the border of the nearest box around it. `on`: two things that can be pressed lie on each other. */
export interface StandsOut { kind: 'over' | 'text' | 'on'; path: string; width: number; what: string; box: string; by: number }

const MARK = '[stands-out] '

/** Runs in the page before its own scripts. */
function lookForIt(mark: string): void {
  // one look is enough where a test of the instrument runs under the instrument
  if (mark in window) return
  Object.assign(window, { [mark]: true })
  const EVERY_MS = 500
  const SPARE_PX = 3
  const MOST = 4_000
  // kept now: a test may stop the page's clock later (`page.clock`)
  const later = window.setTimeout.bind(window)
  const told = new Set<string>()
  let before = new Set<string>()
  const nameOf = (element: Element): string => {
    const data = [...element.attributes].find(({ name }) => name.startsWith('data-') && !name.startsWith('data-state'))
    const said = (element.getAttribute('aria-label') ?? element.getAttribute('placeholder') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 50)
    return `${element.tagName.toLowerCase()}${data ? `[${data.name}]` : ''} "${said}"`
  }
  const hasBorder = (style: CSSStyleDeclaration): boolean =>
    [[style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor], [style.borderRightWidth, style.borderRightStyle, style.borderRightColor]]
      .every(([width, line, color]) => Number.parseFloat(width!) > 0 && line !== 'none' && !/^rgba\(.*, 0\)$|\/ 0\)$|^transparent$/.test(color!))
  /** The box that is drawn around an element, and nothing between them that cuts, scrolls or floats. */
  const boxAround = (element: Element): Element | null => {
    if (/absolute|fixed|sticky/.test(getComputedStyle(element).position)) return null
    for (let at = element.parentElement; at && at !== document.body; at = at.parentElement) {
      const style = getComputedStyle(at)
      if (/auto|scroll/.test(style.overflowX)) return null
      if (hasBorder(style) || at.tagName === 'DIALOG') return at
      if (style.overflowX !== 'visible' || /absolute|fixed|sticky/.test(style.position) || style.transform !== 'none') return null
    }
    return null
  }
  /** What is seen of a box: the rest of it is scrolled away or cut off. */
  const seenOf = (element: Element): DOMRect => {
    const at = element.getBoundingClientRect()
    let [left, right, top, bottom] = [at.left, at.right, at.top, at.bottom]
    for (let up = element.parentElement; up && up !== document.body; up = up.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(up)
      const edge = overflowX === 'visible' && overflowY === 'visible' ? null : up.getBoundingClientRect()
      if (edge && overflowX !== 'visible') [left, right] = [Math.max(left, edge.left), Math.min(right, edge.right)]
      if (edge && overflowY !== 'visible') [top, bottom] = [Math.max(top, edge.top), Math.min(bottom, edge.bottom)]
    }
    return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top))
  }
  /** What an element floats in, as a message at the foot of the window: it may lie over the page below it, and is looked at by itself. */
  const floatsIn = (element: Element): Element | null => {
    for (let at: Element | null = element; at && at !== document.body; at = at.parentElement) if (/absolute|fixed|sticky/.test(getComputedStyle(at).position)) return at
    return null
  }
  const isShown = (element: Element): boolean => element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  function look(): void {
    const now = new Map<string, { kind: string; what: string; box: string; by: number }>()
    const say = (kind: string, what: string, box: string, by: number) => now.set(JSON.stringify([kind, what, box]), { kind, what, box, by: Math.round(by) })
    const pressed = [...document.querySelectorAll('button, input:not([type="hidden"]), select, textarea, [role="switch"], [role="tab"]')]
    if (pressed.length > MOST) return
    const boxes: { element: Element; seen: DOMRect; layer: Element | null }[] = []
    for (const element of pressed) {
      const at = element.getBoundingClientRect()
      if (at.width < 5 || at.height < 5 || at.bottom < 0 || at.top > innerHeight || !isShown(element) || element.closest('.sr-only, [aria-hidden="true"], .cm-editor, .monaco-editor, .react-flow')) continue
      const around = boxAround(element)
      if (!around) continue
      boxes.push({ element, seen: seenOf(element), layer: floatsIn(element) })
      const edge = around.getBoundingClientRect()
      const by = Math.max(at.right - edge.right, edge.left - at.left)
      if (by > SPARE_PX) say('over', nameOf(element), nameOf(around), by)
    }
    for (let a = 0; a < boxes.length && boxes.length < 400; a++) for (let b = a + 1; b < boxes.length; b++) {
      const [one, two] = [boxes[a]!, boxes[b]!]
      if (one.layer !== two.layer || one.element.contains(two.element) || two.element.contains(one.element)) continue
      const wide = Math.min(one.seen.right, two.seen.right) - Math.max(one.seen.left, two.seen.left)
      const high = Math.min(one.seen.bottom, two.seen.bottom) - Math.max(one.seen.top, two.seen.top)
      if (wide > SPARE_PX && high > SPARE_PX) say('on', nameOf(one.element), nameOf(two.element), Math.min(wide, high))
    }
    const range = document.createRange()
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let read = 0
    for (let node = walk.nextNode(); node && read < MOST; node = walk.nextNode()) {
      const parent = node.parentElement
      if (!parent || !node.textContent?.trim() || parent.closest('script, style, noscript, svg, .sr-only, [aria-hidden="true"], .cm-editor, .monaco-editor, .react-flow, .xterm')) continue
      read++
      range.selectNodeContents(node)
      const at = range.getBoundingClientRect()
      if (at.width < 3 || at.height < 3 || at.bottom < 0 || at.top > innerHeight || getComputedStyle(parent).overflowX !== 'visible') continue
      const around = boxAround(parent)
      if (!around) continue
      const edge = around.getBoundingClientRect()
      const by = Math.max(at.right - edge.right, edge.left - at.left)
      if (edge.width > 2 && by > SPARE_PX && isShown(parent)) say('text', nameOf(parent), nameOf(around), by)
    }
    for (const [key, one] of now) {
      if (!before.has(key) || told.has(`${innerWidth}${key}`)) continue
      told.add(`${innerWidth}${key}`)
      console.debug(mark + JSON.stringify({ ...one, path: location.pathname, width: innerWidth }))
    }
    before = new Set(now.keys())
  }
  // A page that stands still is looked at twice and then left alone, and a large one is looked at less often: the tests share the computer with it
  let looksLeft = 2
  const changed = () => { looksLeft = 2 }
  const watcher = new MutationObserver(changed)
  addEventListener('resize', changed)
  const again = () => {
    const from = performance.now()
    try {
      if (document.body && looksLeft > 0) {
        watcher.observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
        looksLeft--
        look()
      }
    } catch { /* the page is on its way out */ }
    later(again, Math.max(EVERY_MS, 20 * (performance.now() - from)))
  }
  later(again, EVERY_MS)
}

/** A browser whose pages look at themselves, when a file is named for it. */
export function withStandsOut(browser: Browser, log: string | undefined = process.env.NEXGILE_E2E_STANDS_OUT): Browser {
  if (!log) return browser
  const { newContext } = browser
  browser.newContext = async (options) => {
    const context = await newContext.call(browser, options)
    await context.addInitScript(lookForIt, MARK)
    context.on('console', (message) => {
      if (message.text().startsWith(MARK)) appendFileSync(log, `${message.text().slice(MARK.length)}\n`)
    })
    return context
  }
  return browser
}
