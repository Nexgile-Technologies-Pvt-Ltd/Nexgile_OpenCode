/**
 * Ask to change a part (ART-49, #282): what the person selected in an artifact, read from the
 * page the renderer drew. Text in a doc or code comes from the window's selection (with the
 * headings above it and which occurrence of the same words it is, so the server finds the same
 * place in the Markdown); a deck, sheet or design names its current slide, range or frame on its
 * root element (`data-current-slide-id`, `data-sheet-range`/`data-sheet-tab`, `data-design-selected`).
 */

import type { ArtifactCommentTarget, ArtifactShownPart } from '@nexgile/core/types'
import { normalizeRange, parseCellKey, rangeKey } from '@nexgile/shared/artifact-types/sheet-refs'
import type { ArtifactSelection, SlideField } from '@nexgile/shared/artifacts/selection'

export interface PickedText {
  selection: Extract<ArtifactSelection, { kind: 'text' }>
  /** The selected range, kept to place the bar beside it while the person types. */
  range: Range
}

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim()

function occurrencesBefore(haystack: string, needle: string, before: number): number {
  if (!needle) return 0
  let count = 0
  for (let at = haystack.indexOf(needle); at !== -1 && at < before; at = haystack.indexOf(needle, at + 1)) count++
  return count
}

/** The headings above `node`, outermost first (an h2 under an h1, …), the heading it is in included. */
export function headingPath(container: HTMLElement, node: Node): string[] {
  const stack: Array<{ level: number; text: string }> = []
  for (const heading of Array.from(container.querySelectorAll('h1, h2, h3, h4, h5, h6'))) {
    const inside = heading.contains(node)
    // Headings in document order up to the node
    if (!inside && !(heading.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) break
    const level = Number(heading.tagName.slice(1))
    while (stack.length && stack[stack.length - 1]!.level >= level) stack.pop()
    stack.push({ level, text: collapse(heading.textContent ?? '') })
    if (inside) break
  }
  return stack.map(h => h.text).filter(Boolean)
}

/** Where a doc's or code's own text is drawn (a doc's title, byline and contents are not its text). */
export function textRoot(container: HTMLElement | null): HTMLElement | null {
  if (!container) return null
  return container.querySelector<HTMLElement>('.artifact-doc-body') ?? container.querySelector<HTMLElement>('.artifact-code-lines') ?? container
}

/** The text the person selected inside `container`, or null when none (or it is elsewhere). */
export function readTextSelection(container: HTMLElement | null): PickedText | null {
  if (!container) return null
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  if (!container.contains(range.commonAncestorContainer)) return null
  const text = selection.toString().replace(/ /g, ' ').trim()
  if (!text) return null
  // Which occurrence of the same words this is, counted in the drawn text before the selection
  const before = document.createRange()
  before.selectNodeContents(container)
  before.setEnd(range.startContainer, range.startOffset)
  const shownBefore = collapse(before.toString())
  const all = collapse(`${before.toString()}${range.toString()}`)
  const occurrence = occurrencesBefore(all, collapse(range.toString()), shownBefore.length + 1)
  const headings = headingPath(container, range.startContainer)
  return {
    selection: { kind: 'text', text: text.slice(0, 4000), ...(headings.length ? { headings } : {}), occurrence: Math.max(0, occurrence - 1) },
    range: range.cloneRange(),
  }
}

/** The current slide, range or frame the renderer shows, or null. */
export function readPartSelection(type: string, container: HTMLElement | null, field?: SlideField): ArtifactSelection | null {
  if (!container) return null
  if (type === 'slides') {
    const slideId = container.querySelector<HTMLElement>('[data-current-slide-id]')?.dataset.currentSlideId
    return slideId ? { kind: 'slide', slideId, ...(field ? { field } : {}) } : null
  }
  if (type === 'sheet') {
    const grid = container.querySelector<HTMLElement>('[data-sheet-range]')
    const range = grid?.dataset.sheetRange
    return range ? { kind: 'cells', range, ...(grid?.dataset.sheetTab ? { sheet: grid.dataset.sheetTab } : {}) } : null
  }
  if (type === 'design') {
    const frameId = container.querySelector<HTMLElement>('[data-design-selected]')?.dataset.designSelected
    return frameId ? { kind: 'frame', frameId } : null
  }
  return null
}

/** The sheet's cell a click fell on ("B10" of its tab), so a comment names the cell and not a `<div>`. */
export function sheetCellAt(element: Element): Extract<ArtifactSelection, { kind: 'cells' }> | null {
  const range = element.closest<HTMLElement>('[data-cell]')?.dataset.cell
  const grid = range ? element.closest<HTMLElement>('[data-sheet-range]') : null
  if (!range || !grid) return null
  return { kind: 'cells', range, ...(grid.dataset.sheetTab ? { sheet: grid.dataset.sheetTab } : {}) }
}

/** The cells a drag went over, from one cell to another of the same tab ("B2:C4"), so a comment names them and not an area. */
export function sheetCellsBetween(from: Element | null, to: Element | null): Extract<ArtifactSelection, { kind: 'cells' }> | null {
  const start = from && sheetCellAt(from)
  const end = to && sheetCellAt(to)
  if (!start || !end || start.sheet !== end.sheet) return null
  const a = parseCellKey(start.range)
  const b = parseCellKey(end.range)
  return a && b ? { ...start, range: rangeKey(normalizeRange(a, b)) } : null
}

/** The slide or the tab that `container` shows now: a deck draws one slide at a time, a sheet one tab. */
export function shownPart(container: HTMLElement): ArtifactShownPart | undefined {
  const slideId = container.querySelector<HTMLElement>('[data-current-slide-id]')?.dataset.currentSlideId
  const sheet = container.querySelector<HTMLElement>('[data-sheet-tab]')?.dataset.sheetTab
  return slideId ? { slideId } : sheet ? { sheet } : undefined
}

/** A box on the screen, as `getBoundingClientRect` gives it. */
export type ScreenBox = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>

/**
 * Where the part of a comment is drawn now: `null` while it is not in view (its cell is scrolled away, another tab or
 * slide is shown), `undefined` where the page does not say, so the place kept with the comment counts. A sheet scrolls
 * in a box of its own and draws only the rows near its scroll position, so a kept place would point at another cell.
 */
export function commentPartNow(container: HTMLElement, target: ArtifactCommentTarget): ScreenBox | null | undefined {
  if (target.kind === 'element' || target.kind === 'region') {
    const now = shownPart(container)
    if (!now || !target.shown) return undefined
    return now.slideId === target.shown.slideId && now.sheet === target.shown.sheet ? undefined : null
  }
  if (target.kind !== 'part' || target.selection.kind !== 'cells') return undefined
  const { range, sheet } = target.selection as Extract<ArtifactSelection, { kind: 'cells' }>
  const grid = container.querySelector<HTMLElement>('[data-sheet-tab]')
  if (!grid) return undefined
  if (sheet && grid.dataset.sheetTab !== sheet) return null
  const [first = '', last = first] = range.split(':')
  const boxes = [first, last].flatMap(key => {
    const cell = grid.querySelector<HTMLElement>(`[data-cell="${CSS.escape(key)}"]`)
    return cell ? [cellInView(grid, cell)].filter(box => box !== null) : []
  })
  if (boxes.length === 0) return null
  const left = Math.min(...boxes.map(box => box.left))
  const top = Math.min(...boxes.map(box => box.top))
  return { left, top, width: Math.max(...boxes.map(box => box.left + box.width)) - left, height: Math.max(...boxes.map(box => box.top + box.height)) - top }
}

/** The visible part of a sheet's cell: below the column letters and the frozen rows, right of the row numbers. */
function cellInView(grid: HTMLElement, cell: HTMLElement): ScreenBox | null {
  const port = cell.closest('[role="grid"]')?.parentElement?.getBoundingClientRect()
  if (!port) return null
  const letters = grid.querySelector('[role="columnheader"]')?.getBoundingClientRect()
  const numbers = cell.parentElement?.querySelector('[role="rowheader"]')?.getBoundingClientRect()
  const frozen = grid.querySelector('[data-sheet-frozen]')
  const above = frozen && !frozen.contains(cell) ? frozen.getBoundingClientRect() : letters
  const box = cell.getBoundingClientRect()
  const left = Math.max(box.left, port.left, numbers?.right ?? 0)
  const top = Math.max(box.top, port.top, above?.bottom ?? 0)
  const right = Math.min(box.right, port.right)
  const bottom = Math.min(box.bottom, port.bottom)
  return right - left > 1 && bottom - top > 1 ? { left, top, width: right - left, height: bottom - top } : null
}

/** The attributes `readPartSelection` reads (to watch for the person moving to another part). */
export const PART_SELECTION_ATTRIBUTES = ['data-current-slide-id', 'data-sheet-range', 'data-sheet-tab', 'data-design-selected']

/** A short label for the bar ("“Introduction”", "slide s2", "B2:C4"). */
export function selectionLabel(selection: ArtifactSelection): string {
  switch (selection.kind) {
    case 'text': {
      const one = collapse(selection.text)
      return `“${one.length > 48 ? `${one.slice(0, 47)}…` : one}”`
    }
    case 'slide': return selection.slideId
    case 'cells': return selection.range
    case 'frame': return selection.frameId
    case 'element': {
      // A page's element: its tag, and its words (the ones selected in it, else its text)
      const one = collapse(selection.words ?? selection.text)
      const words = one ? ` “${one.length > 40 ? `${one.slice(0, 39)}…` : one}”` : ''
      return `<${selection.tag}>${words}`
    }
    case 'error': {
      const one = collapse(selection.message)
      return one.length > 48 ? `${one.slice(0, 47)}…` : one
    }
  }
}

/** The quote "Ask agent" puts in the composer. */
export function selectionQuote(selection: ArtifactSelection, artifactName: string, where: string): string {
  // Text, or a page's element with words: quoted as they read
  const quoted = selection.kind === 'text' ? selection.text : selection.kind === 'element' ? (selection.words ?? selection.text) : ''
  if (quoted.trim()) {
    const lines = quoted.trim().split('\n').slice(0, 12)
    return `${lines.map(line => `> ${line}`).join('\n')}\n\n(from “${artifactName}”) `
  }
  return `About ${where} of “${artifactName}”: `
}

/**
 * The text a version added in place of the earlier one (between their common start and end), for
 * the highlight after a change. Empty when nothing was added.
 */
export function changedText(before: string, after: string): string {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let end = 0
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  return after.slice(start, after.length - end)
}

/**
 * A range over the drawn text matching `wanted` (Markdown marks dropped, whitespace loose), for
 * the CSS highlight of the changed part. Null when it is not on the page.
 */
export function findDrawnText(container: HTMLElement, wanted: string): Range | null {
  const target = collapse(wanted.replace(/^\s*(#{1,6}|[-*+]|\d+[.)]|>)\s+/gm, '').replace(/\]\([^)]*\)/g, '').replace(/[*_`~[\]]/g, ''))
  if (target.length < 1) return null
  const probe = target.slice(0, 120)
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  const nodes: Array<{ node: Text; start: number }> = []
  let text = ''
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    nodes.push({ node, start: text.length })
    text += node.data
  }
  // Positions in the collapsed text map back through this list
  const map: number[] = []
  let collapsed = ''
  let space = false
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i]!)) {
      if (!space && collapsed.length) { collapsed += ' '; map.push(i) }
      space = true
    } else {
      collapsed += text[i]
      map.push(i)
      space = false
    }
  }
  const at = collapsed.indexOf(probe)
  if (at < 0) return null
  const from = map[at]!
  const to = map[at + probe.length - 1]! + 1
  const locate = (offset: number) => {
    let found = nodes[0]!
    for (const entry of nodes) if (entry.start <= offset) found = entry
    return { node: found.node, offset: Math.min(offset - found.start, found.node.data.length) }
  }
  const a = locate(from)
  const b = locate(to - 1)
  const range = document.createRange()
  range.setStart(a.node, a.offset)
  range.setEnd(b.node, b.offset + 1)
  return range
}
