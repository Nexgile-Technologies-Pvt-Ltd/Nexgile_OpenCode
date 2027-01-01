/**
 * For browser tests: what moves on a page by itself after it has stood there for a while. An answer that comes late puts a line above what
 * somebody reads already, and the button that they are about to press is somewhere else. With `NEXGILE_E2E_JUMPS=<file>` every page of the web
 * app and of the Console writes down what moved, and what came or went above it (`apps/web/e2e/README.md`, "What jumps").
 *
 * Chromium measures it (`layout-shift`); in the other browsers nothing is written. What moves in the half second after a press is the answer
 * to it, and Chromium leaves it out.
 */
import { appendFileSync } from 'node:fs'

/** What is needed of Playwright's `Browser`, which this package does not depend on. */
interface OpensContexts {
  newContext(...options: never[]): Promise<{
    addInitScript(script: (mark: string) => void, mark: string): Promise<unknown>
    on(event: 'console', listener: (message: { text(): string }) => void): unknown
  }>
}

export interface Jump {
  path: string
  width: number
  /** What moved, from where to where, in pixels from the upper edge of the window; `to` null: out of the window. */
  what: string
  from: number
  to: number | null
  /** It moved to the side: `from` and `to` are from the left edge. */
  aside?: true
  /** How long it had stood there, and how long the last press of a key or a button was ago, in milliseconds. */
  stood: number
  pressed: number | null
  /** The largest part that came in the moment before, and the words of what went. */
  came: string | null
  gone: string | null
}

const MARK = '[jumps] '

/** Runs in the page before its own scripts. What moves only to the side is written down for what is within `asideIn`. */
export function noteJumps(how: string | { mark: string; asideIn: string }): void {
  const { mark, asideIn } = typeof how === 'string' ? { mark: how, asideIn: null } : how
  if (mark in window || !PerformanceObserver.supportedEntryTypes.includes('layout-shift')) return
  Object.assign(window, { [mark]: true })
  /** Long enough for somebody to have seen it and to reach for it. */
  const STOOD_MS = 400
  const MOVED_PX = 12
  /** What came or went this long before is the reason. */
  const REASON_MS = 150
  interface Shift extends PerformanceEntry { hadRecentInput: boolean; sources: readonly { node: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[] }
  const since = new WeakMap<Node, number>()
  let came: { node: Node; at: number }[] = []
  let gone: { words: string; at: number }[] = []
  let pressedAt: number | null = null
  const wordsOf = (node: Node): string => (node.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
  const nameOf = (node: Node): string => {
    const element = node instanceof Element ? node : node.parentElement
    if (!element) return ''
    const data = [...element.attributes].filter(({ name }) => name.startsWith('data-') && !name.startsWith('data-state')).slice(0, 2).map(({ name }) => `[${name}]`).join('')
    return `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}${data} "${element.getAttribute('aria-label') ?? wordsOf(element)}"`
  }
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { pressedAt = performance.now() }, { capture: true, passive: true })
  new MutationObserver((changes) => {
    const at = performance.now()
    came = came.filter((one) => at - one.at < 1_000)
    gone = gone.filter((one) => at - one.at < 1_000)
    for (const { addedNodes, removedNodes } of changes) {
      for (const node of addedNodes) {
        since.set(node, at)
        came.push({ node, at })
      }
      for (const node of removedNodes) if (wordsOf(node)) gone.push({ words: wordsOf(node), at })
    }
  }).observe(document, { subtree: true, childList: true })
  /** When the element came to the place where it was: with the last one of those around it. */
  const stoodSince = (node: Node): number => {
    let at = 0
    for (let up: Node | null = node; up; up = up.parentNode) at = Math.max(at, since.get(up) ?? 0)
    return at
  }
  const edgeOf = (part: Node, edge: 'top' | 'left'): number => {
    if (part instanceof Element) return part.getBoundingClientRect()[edge]
    const range = document.createRange()
    range.selectNodeContents(part)
    return range.getBoundingClientRect()[edge]
  }
  /**
   * A box can begin somewhere else, and what somebody reads in it stays: the box was empty until now, or what came stands in it before the words that were
   * there, where something else stood before. `from` and `to`: where the box began.
   */
  const readsTheSame = (box: Node, edge: 'top' | 'left', from: number, to: number, at: number): boolean => {
    const parts = document.createTreeWalker(box, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    let came: number | null = null
    for (let part: Node | null = box; part; part = parts.nextNode()) {
      if (!(part instanceof Element ? part.matches('img, svg, canvas, video, input, textarea, select') : /\S/.test(part.nodeValue ?? ''))) continue
      const begins = edgeOf(part, edge)
      if (at - stoodSince(part) >= STOOD_MS) return Math.abs(begins - (from + (came ?? begins) - to)) < MOVED_PX
      came ??= begins
    }
    return true
  }
  const highest = (at: number): string | null => {
    let best: { name: string; height: number } | null = null
    for (const one of came) {
      if (one.at > at + 20 || at - one.at > REASON_MS || !(one.node instanceof Element) || !one.node.isConnected) continue
      const { height } = one.node.getBoundingClientRect()
      if (height > (best?.height ?? 0)) best = { name: nameOf(one.node), height }
    }
    return best ? `${Math.round(best.height)} px ${best.name}` : null
  }
  new PerformanceObserver((list) => {
    for (const shift of list.getEntries() as Shift[]) {
      const at = shift.startTime
      if (!shift.hadRecentInput) for (const { node, previousRect: before, currentRect: now } of shift.sources) {
        // what was out of the window before, nobody saw
        if (!node?.isConnected || before.height === 0) continue
        const part = node instanceof Element ? node : node.parentElement
        // notices lie on each other, and the next one pushes those back that are there
        if (part?.closest('[data-sonner-toaster]')) continue
        const stood = at - stoodSince(node)
        const isOut = now.height === 0
        const isAside = !isOut && Math.abs(now.y - before.y) < MOVED_PX
        if (isAside && !(asideIn !== null && Math.abs(now.x - before.x) >= MOVED_PX && part?.closest(asideIn))) continue
        if (stood >= STOOD_MS && !(isAside ? readsTheSame(node, 'left', before.x, now.x, at) : readsTheSame(node, 'top', before.y, now.y, at))) {
          const words = gone.filter((one) => one.at <= at + 20 && at - one.at <= REASON_MS).map((one) => one.words)
          console.debug(mark + JSON.stringify({
            path: location.pathname + location.search, width: innerWidth, what: nameOf(node), from: Math.round(isAside ? before.x : before.y), to: isOut ? null : Math.round(isAside ? now.x : now.y), ...(isAside ? { aside: true } : {}), stood: Math.round(stood),
            pressed: pressedAt === null ? null : Math.round(at - pressedAt), came: highest(at), gone: words[0] ?? null,
          }))
        }
      }
      for (const { node } of shift.sources) if (node) since.set(node, at)
    }
  }).observe({ type: 'layout-shift', buffered: true })
}

/** A browser whose pages write down what jumps, when a file is named for it. */
export function withJumps<Browser extends OpensContexts>(browser: Browser, log: string | undefined = process.env.NEXGILE_E2E_JUMPS): Browser {
  if (!log) return browser
  const { newContext } = browser
  browser.newContext = async (...options) => {
    const context = await newContext.apply(browser, options)
    await context.addInitScript(noteJumps, MARK)
    context.on('console', (message) => {
      if (message.text().startsWith(MARK)) appendFileSync(log, `${message.text().slice(MARK.length)}\n`)
    })
    return context
  }
  return browser
}
