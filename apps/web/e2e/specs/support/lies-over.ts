/**
 * What lies over something else on a page of a computer: text on top of other text, and a control that answers with something else.
 *
 * A row that has too little room beside an open list and an open panel runs out of its box and under the column beside it. The page is not wider
 * for it, so `sideways` says nothing, and axe does not either.
 *
 * - Text over text: two lines of different elements share more than a third of their height and more than 3 pixels of their width. What scrolls
 *   or is cut off counts only as far as it is seen. A bar or a window that stays in its place while the page scrolls is compared with itself alone.
 *   What is `inert` is behind something that fills its place, such as the text under the panel of a narrow page.
 * - A control is pressed in its middle where it stands in the middle of what scrolls, or else at the upper end of it.
 * - What a person opened and closes again lies over the page on purpose (`ON_TOP`, and the agent where it has no room beside the page). A message
 *   under the bar may lie over the words of the page, but over no button.
 */
import type { Page } from '@playwright/test'

const ON_TOP = [
  '.side-sheet:not([data-sheet-room] *)', // what is open beside a list; a page that makes room for it does not lie under it (`side-sheet.css`)
  '[data-selection-menu]', // what can be done with the words that are selected
  '.map-notes', // a tip over the map, which is moved under it
].join(', ')

/** `inside`: only what stands in this part, such as a window that lies over the page. */
export const liesOver = (page: Page, inside = 'body'): Promise<string[]> =>
  page.evaluate(([inside, onTop]) => {
    const part = document.querySelector(inside) ?? document.body
    interface Box { left: number; top: number; right: number; bottom: number }
    const named = (one: Element) => {
      const text = (one.getAttribute('aria-label') ?? one.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
      return `${one.tagName.toLowerCase()} "${text}" (.${(one.getAttribute('class') ?? '').split(' ').slice(0, 3).join('.')})`
    }
    const isSeen = (one: Element) => one.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    const over: string[] = []
    // the messages in the corner go by themselves, and lie over the page meanwhile
    const messages = [...document.querySelectorAll<HTMLElement>('[data-sonner-toaster]')]
    for (const one of messages) one.style.visibility = 'hidden'

    const isOverThePage = (one: Element | null | undefined) => one?.matches(onTop) || (one?.matches('[data-agent-drawer]') && /absolute|fixed/.test(getComputedStyle(one).position))
    /** The bar or the window that one belongs to, which stays in its place. */
    const placeOf = (one: Element): Element => {
      for (let up: Element | null = one; up; up = up.parentElement) if (/fixed|sticky/.test(getComputedStyle(up).position) || up.matches('[role="dialog"], .frame-said') || isOverThePage(up)) return up
      return document.body
    }
    const seenOf = (line: DOMRect, one: Element): Box | null => {
      const box: Box = { left: line.left, top: line.top, right: line.right, bottom: line.bottom }
      for (let up: Element | null = one; up && up !== document.documentElement; up = up.parentElement) {
        const { overflowX, overflowY, clipPath, position } = getComputedStyle(up)
        const edge = up.getBoundingClientRect()
        if (overflowX !== 'visible' || clipPath !== 'none') [box.left, box.right] = [Math.max(box.left, edge.left), Math.min(box.right, edge.right)]
        if (overflowY !== 'visible' || clipPath !== 'none') [box.top, box.bottom] = [Math.max(box.top, edge.top), Math.min(box.bottom, edge.bottom)]
        if (position === 'fixed') break
      }
      return box.right - box.left > 2 && box.bottom - box.top > 2 ? box : null
    }
    const lines: { of: Element; box: Box; place: Element }[] = []
    const texts = document.createTreeWalker(part, NodeFilter.SHOW_TEXT)
    for (let text = texts.nextNode(); text; text = texts.nextNode()) {
      const of = text.parentElement!
      if (!text.textContent!.trim() || of.closest('script, style, option, textarea, svg, [inert]') || !isSeen(of)) continue
      const range = document.createRange()
      range.selectNodeContents(text)
      for (const line of range.getClientRects()) {
        const box = line.width > 2 ? seenOf(line, of) : null
        if (box) lines.push({ of, box, place: placeOf(of) })
      }
    }
    lines.sort((a, b) => a.box.top - b.box.top)
    for (const [at, a] of lines.entries()) {
      for (let next = at + 1; next < lines.length && lines[next]!.box.top < a.box.bottom; next++) {
        const b = lines[next]!
        // one line of text with a link, a mark or a number in it is one text
        if (a.place !== b.place || a.of.contains(b.of) || b.of.contains(a.of)) continue
        const width = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left)
        const height = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top)
        if (width > 3 && height > Math.min(a.box.bottom - a.box.top, b.box.bottom - b.box.top) / 3) over.push(`${named(a.of)} and ${named(b.of)} share ${Math.round(width)} x ${Math.round(height)} pixels`)
      }
    }

    const controls = [...part.querySelectorAll<HTMLElement>('a[href], button, select, input:not([type="file"], [type="hidden"]), textarea, summary, [role="button"], [role="tab"], [role="switch"]')]
    const before = new Map<Element, [number, number]>()
    for (const one of controls) for (let up: Element | null = one; up && !before.has(up); up = up.parentElement) before.set(up, [up.scrollLeft, up.scrollTop])
    for (const one of controls) {
      if (!isSeen(one) || one.closest('[inert], [data-roadmap-bar], .sr-only') !== null || one.getBoundingClientRect().width <= 1) continue
      const label = one instanceof HTMLInputElement ? [...(one.labels ?? [])] : []
      const pressed = (block: 'center' | 'start'): Element | 'control' | null => {
        one.scrollIntoView({ block, inline: 'nearest', behavior: 'instant' })
        // a link over two lines: the middle of its first line
        const line = [...one.getClientRects()].find((rect) => rect.width > 1) ?? one.getBoundingClientRect()
        const hit = document.elementFromPoint(line.left + line.width / 2, line.top + line.height / 2)
        return hit !== null && (one.contains(hit) || label.some((of) => of.contains(hit))) ? 'control' : hit
      }
      const hit = pressed('center')
      if (hit === 'control' || pressed('start') === 'control') continue
      if (isOverThePage(hit?.closest(`${onTop}, [data-agent-drawer]`))) continue
      over.push(`${named(one)} cannot be pressed: ${hit === null ? 'it is not in the window' : `${named(hit)} is there`}`)
    }
    for (const one of messages) one.style.visibility = ''
    for (const [up, [left, top]] of before) up.scrollTo({ left, top, behavior: 'instant' })
    return [...new Set(over)]
  }, [inside, ON_TOP] as const)
