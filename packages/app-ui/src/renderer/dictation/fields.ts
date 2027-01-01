/** Which fields one can dictate into, and where their microphone and their bar stand (EVR-3). Both only look; nothing of a page changes. */

export type LongField = HTMLTextAreaElement | HTMLElement

/** Code, commands, keys, and a name that is typed to confirm something: a word that was misheard does harm there. */
const NOT_FOR_WORDS = '.monaco-editor, .cm-editor, .xterm, [data-is-secret], [data-is-confirming], [data-no-dictation]'
/** A box with a microphone of its own. */
const HAS_ITS_OWN = '[data-own-dictation]'

/** The field with several lines that this element is, or is a part of; null when nobody writes sentences there. */
export function longFieldOf(target: EventTarget | null): LongField | null {
  if (!(target instanceof HTMLElement)) return null
  if (target instanceof HTMLTextAreaElement) {
    if (target.disabled || target.readOnly || target.wrap === 'off') return null
  } else if (!target.isContentEditable) return null
  const field = target instanceof HTMLTextAreaElement ? target : outermostEditable(target)
  if (field.matches(NOT_FOR_WORDS) || field.closest(`${NOT_FOR_WORDS}, ${HAS_ITS_OWN}`)) return null
  // A field without spell checking holds no sentences: JSON, a pattern, a command
  if (field.getAttribute('spellcheck') === 'false' || field.classList.contains('font-mono')) return null
  return field
}

function outermostEditable(element: HTMLElement): HTMLElement {
  let field = element
  for (let parent = element.parentElement; parent?.isContentEditable; parent = parent.parentElement) field = parent
  return field
}

export interface Box { left: number; top: number; right: number; bottom: number }

/** What one sees of the field: a long text goes on under the edge of what scrolls it. */
export function visibleBox(field: Element, window: Box): Box {
  const own = field.getBoundingClientRect()
  const box = { left: Math.max(own.left, window.left), top: Math.max(own.top, window.top), right: Math.min(own.right, window.right), bottom: Math.min(own.bottom, window.bottom) }
  for (let parent = field.parentElement; parent; parent = parent.parentElement) {
    if (!/auto|scroll|hidden|clip/.test(getComputedStyle(parent).overflowY)) continue
    const edge = parent.getBoundingClientRect()
    box.top = Math.max(box.top, edge.top)
    box.bottom = Math.min(box.bottom, edge.bottom)
    box.left = Math.max(box.left, edge.left)
    box.right = Math.min(box.right, edge.right)
  }
  return box
}

const GAP = 8
/** A field from this height on is a document. */
const TALL = 240

/**
 * Where the microphone stands: on the lower edge of the field at its right end, where the text seldom is; else on the upper edge, inside, or beside it.
 * `isFree` says whether something that can be pressed is already there. Null: nothing of the field is to be seen.
 */
export function micPlace(field: Box, visible: Box, size: number, window: Box, isFree: (box: Box) => boolean, line: Pick<Box, 'top' | 'bottom'> | null = null): { left: number; top: number } | null {
  if (visible.right - visible.left < size || visible.bottom - visible.top < 8) return null
  const left = visible.right - size - GAP
  // A document: beside the line that is written, not at an end that nobody looks at
  if (line && visible.bottom - visible.top > TALL) return { left, top: Math.max(visible.top, Math.min((line.top + line.bottom - size) / 2, visible.bottom - size - GAP / 2)) }
  const hasBottom = field.bottom <= visible.bottom + 1
  const hasTop = field.top >= visible.top - 1
  const isLow = visible.bottom - visible.top < size * 1.75
  const places = [
    // A field of one line: at its end
    ...(isLow ? [{ left, top: (visible.top + visible.bottom - size) / 2 }] : []),
    ...(hasBottom && !isLow ? [{ left, top: field.bottom - size / 2 }] : []),
    ...(hasTop && !isLow ? [{ left, top: field.top - size / 2 }] : []),
    { left, top: visible.bottom - size - GAP / 2 },
    { left: visible.right + GAP / 2, top: visible.bottom - size },
    { left, top: field.top - size - GAP / 2 },
  ]
  const isInside = (place: { left: number; top: number }) => place.left >= window.left && place.top >= window.top && place.left + size <= window.right && place.top + size <= window.bottom
  const boxOf = (place: { left: number; top: number }): Box => ({ ...place, right: place.left + size, bottom: place.top + size })
  return places.find((place) => isInside(place) && isFree(boxOf(place))) ?? { left, top: visible.bottom - size - GAP / 2 }
}

export interface BarPlace { left: number; top: number; side: 'under' | 'over' | 'edge' }

/**
 * Where the bar stands: under the field or over it, rather where it covers no button; at the lower edge of the window when neither has room. It stays on
 * the side where it was (`before`) while it can.
 */
export function barPlace(visible: Box, size: { width: number; height: number }, window: Box, isFree: (box: Box) => boolean, before: BarPlace['side'] | null = null): BarPlace {
  const left = Math.max(window.left + GAP, Math.min(visible.left, window.right - size.width - GAP))
  const under = visible.bottom + GAP
  const over = visible.top - GAP - size.height
  const places: BarPlace[] = [
    ...(under + size.height + GAP <= window.bottom ? [{ left, top: under, side: 'under' as const }] : []),
    ...(over >= window.top + GAP ? [{ left, top: over, side: 'over' as const }] : []),
  ]
  return places.find(({ side }) => side === before)
    ?? places.find(({ top }) => isFree({ left, top, right: left + size.width, bottom: top + size.height }))
    ?? places[0]
    ?? { left, top: window.bottom - size.height - GAP, side: 'edge' }
}

/** The line of an editor in which the caret stands. */
export function caretLine(field: LongField): Pick<Box, 'top' | 'bottom'> | null {
  const selection = field instanceof HTMLTextAreaElement ? null : field.ownerDocument.getSelection()
  if (!selection?.rangeCount || !field.contains(selection.focusNode)) return null
  const range = selection.getRangeAt(0)
  const line = [...range.getClientRects()].at(-1)
  if (line && line.height > 0) return line
  // An empty line has no letters to measure
  const at = range.startContainer.nodeType === Node.ELEMENT_NODE ? (range.startContainer as Element) : range.startContainer.parentElement
  return at && at !== field ? at.getBoundingClientRect() : null
}

const CAN_BE_PRESSED = 'button, a[href], input, select, textarea, summary, [role="button"], [role="tab"], [role="checkbox"], [role="combobox"]'

/** Whether a press on this place would be meant for something else. */
export function isPlaceFree(field: Element, box: Box): boolean {
  // Close enough together that no button fits between them
  const between = (from: number, to: number) => {
    const steps = Math.max(2, Math.ceil((to - from) / 24))
    return Array.from({ length: steps + 1 }, (_, i) => from + 2 + ((to - from - 4) * i) / steps)
  }
  const xs = between(box.left, box.right)
  const ys = between(box.top, box.bottom)
  return xs.every((x) => ys.every((y) => {
    const there = field.ownerDocument.elementsFromPoint(x, y).find((element) => !element.closest('[data-dictation-field]'))
    const pressed = there?.closest(CAN_BE_PRESSED)
    return !pressed || pressed === field || pressed.contains(field)
  }))
}
