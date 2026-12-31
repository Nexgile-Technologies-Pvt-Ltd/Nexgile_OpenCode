/**
 * Browser feedback into the chat (BRW-07): an element the user picked in the Browser panel, or a
 * picture of the page they annotated, put into the chat composer under "Browser Feedback" for them
 * to finish and send (never sent by itself).
 *
 * Selector, element text and address were written by the page's author: every field is flattened
 * to one line and stripped of backticks before it becomes message text, so a page cannot close a
 * code span and write headings or instructions into the user's composer. Notes are the user's own
 * words, flattened the same way. Renderer-safe (no Node imports).
 */

/** The element the user picked, or the one under an annotation mark. */
export interface BrowserPickedElement {
  /** A CSS selector that finds it in the page (unique when the page allows). */
  selector: string
  /** Lower-case tag name ("button"). */
  tagName: string
  /** Its visible text (or label for a field; never a field's value), clamped. */
  text?: string
  /** Its box in the page's viewport, in CSS pixels, when it is on screen. */
  rect?: { x: number; y: number; width: number; height: number }
}

/** What Select an element returns: the element, its page, and a picture cropped to it. */
export interface BrowserPickResult {
  element: BrowserPickedElement
  url: string
  /** The element cropped from the page, PNG, base64 without a data: prefix (none when off screen). */
  imageBase64?: string
  /** SHW-5: what can be changed by hand of it, when that was asked for and the host has it. */
  look?: import('./page-edits').PageEditLook
}

/** A picture of the page to annotate (BRW-07). */
export interface BrowserAnnotateCapture {
  /** PNG, base64 without a data: prefix. */
  imageBase64: string
  width: number
  height: number
  url: string
}

/** A mark on the picture: a box, a point, or a note about the whole page; positions are 0..1 fractions. */
export interface BrowserAnnotation {
  kind: 'box' | 'point' | 'page'
  x: number
  y: number
  width: number
  height: number
  note: string
  /** The element under the mark, looked up on the live page while it still shows the picture. */
  element?: BrowserPickedElement
}

/** The most marks (page notes included) one picture carries, as in the Coding Agent. */
export const BROWSER_ANNOTATIONS_MAX = 12
/** Longest note per mark. */
export const BROWSER_ANNOTATION_NOTE_CHARS = 500
export const BROWSER_FEEDBACK_SELECTOR_CHARS = 300
export const BROWSER_FEEDBACK_TEXT_CHARS = 300
export const BROWSER_FEEDBACK_URL_CHARS = 2_000
/** A drag shorter than this (a fraction of the picture, both ways) is a point, not a box. */
export const BROWSER_ANNOTATION_POINT_FRACTION = 0.012

/** Page-authored text made safe for one line of the composer: no line breaks, no backticks, no signs that turn the reading direction, clamped. */
export function safeFeedbackField(value: unknown, maxChars: number): string {
  // eslint-disable-next-line no-control-regex
  const flat = String(value ?? '').replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/`/g, "'")
  return flat.length > maxChars ? `${flat.slice(0, maxChars - 1)}…` : flat
}

/** The `## Browser Feedback` block for a picked element. `heading` is the translated heading. */
export function formatBrowserFeedback(heading: string, picked: { element: BrowserPickedElement; url?: string; hasImage?: boolean }): string {
  const { element } = picked
  const lines = [`## ${safeFeedbackField(heading, 80)}`, '']
  lines.push(`- Selector: \`${safeFeedbackField(element.selector, BROWSER_FEEDBACK_SELECTOR_CHARS)}\``)
  if (element.tagName) lines.push(`- Element: \`<${safeFeedbackField(element.tagName, 64)}>\``)
  const text = element.text ? safeFeedbackField(element.text, BROWSER_FEEDBACK_TEXT_CHARS) : ''
  if (text) lines.push(`- Text: ${text}`)
  if (picked.url) lines.push(`- Page: ${safeFeedbackField(picked.url, BROWSER_FEEDBACK_URL_CHARS)}`)
  if (picked.hasImage) lines.push('- Picture: attached, cropped to the element')
  return lines.join('\n')
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))
const percent = (value: number) => `${Math.round(value * 100)}%`

/** The mark a drag from `start` to `end` makes: a box, or a point when it barely moved. */
export function markFromDrag(start: { x: number; y: number }, end: { x: number; y: number }): Omit<BrowserAnnotation, 'note'> {
  const x1 = clamp01(Math.min(start.x, end.x))
  const y1 = clamp01(Math.min(start.y, end.y))
  const x2 = clamp01(Math.max(start.x, end.x))
  const y2 = clamp01(Math.max(start.y, end.y))
  if (x2 - x1 < BROWSER_ANNOTATION_POINT_FRACTION && y2 - y1 < BROWSER_ANNOTATION_POINT_FRACTION) {
    return { kind: 'point', x: clamp01(end.x), y: clamp01(end.y), width: 0, height: 0 }
  }
  return { kind: 'box', x: x1, y: y1, width: x2 - x1, height: y2 - y1 }
}

/** The numbers the marks carry in the picture: page notes have none, marks count 1, 2, 3 in order. */
export function annotationNumbers<T extends { kind: BrowserAnnotation['kind'] }>(items: T[]): Map<T, number> {
  const numbers = new Map<T, number>()
  let next = 1
  for (const item of items) if (item.kind !== 'page') numbers.set(item, next++)
  return numbers
}

/** Whether the list holds as many marks as one picture carries. */
export function annotationsFull(items: unknown[]): boolean {
  return items.length >= BROWSER_ANNOTATIONS_MAX
}

/** Where on the page a mark's element is looked up: a box's centre, or the point. */
export function annotationProbePoint(mark: BrowserAnnotation): { x: number; y: number } {
  return mark.kind === 'box' ? { x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 } : { x: mark.x, y: mark.y }
}

function placeOf(mark: BrowserAnnotation): string {
  if (mark.kind === 'box') {
    return `box from ${percent(mark.x)} across, ${percent(mark.y)} down, ${percent(mark.width)} wide, ${percent(mark.height)} tall`
  }
  return `point ${percent(mark.x)} across, ${percent(mark.y)} down`
}

/**
 * The text that goes into the composer with the annotated picture: the page, then each mark by its
 * number in the picture (its note and the element under it), then the notes about the whole page.
 */
export function formatBrowserAnnotations(heading: string, annotations: BrowserAnnotation[], url?: string): string {
  const lines = [`## ${safeFeedbackField(heading, 80)}`, '']
  const note = (value: string) => safeFeedbackField(value, BROWSER_ANNOTATION_NOTE_CHARS) || '(no note)'
  if (url) lines.push(`- Page: ${safeFeedbackField(url, BROWSER_FEEDBACK_URL_CHARS)}`)
  const marks = annotations.filter(mark => mark.kind !== 'page')
  const pageNotes = annotations.filter(mark => mark.kind === 'page')
  if (marks.length > 0) {
    lines.push('- Picture: attached, with each mark drawn in red and numbered as below', '')
    marks.forEach((mark, index) => {
      lines.push(`${index + 1}. ${note(mark.note)} (${placeOf(mark)})`)
      const element = mark.element
      if (element?.selector) {
        const tag = element.tagName ? `\`<${safeFeedbackField(element.tagName, 64)}>\` ` : ''
        lines.push(`   - Element: ${tag}\`${safeFeedbackField(element.selector, BROWSER_FEEDBACK_SELECTOR_CHARS)}\``)
        const text = element.text ? safeFeedbackField(element.text, BROWSER_FEEDBACK_TEXT_CHARS) : ''
        if (text) lines.push(`   - Text: ${text}`)
      }
    })
  } else {
    lines.push('- Picture: attached')
  }
  if (pageNotes.length > 0) {
    lines.push('', 'About the whole page:')
    for (const mark of pageNotes) lines.push(`- ${note(mark.note)}`)
  }
  return lines.join('\n')
}
