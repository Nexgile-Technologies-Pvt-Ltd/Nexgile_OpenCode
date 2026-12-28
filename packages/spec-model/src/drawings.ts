/**
 * What is read from the page of a clickable design or of slides (KNW-5, docs/specs/clickable-designs.md): the criteria that its parts
 * carry (`data-criterion="1.2"`, several with a space between them) and its slides (`<section data-slide>`). Pure and safe in a
 * browser; the page is only text here, and every function goes over it once.
 */

export const DRAWING_LIMITS = {
  htmlBytes: 2 * 1024 * 1024,
  slides: 20,
  /** Criteria that one page carries. */
  marks: 200,
} as const

const MARK = /\bdata-criterion\s*=\s*(?:"([^"<>]{0,400})"|'([^'<>]{0,400})'|([^\s"'<>=]{1,40}))/gi
const CRITERION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/
const SLIDE = /<section\b[^<>]{0,2000}?\sdata-slide(?=[\s=>/])/gi

/** The ids in one `data-criterion`. */
export const idsOfMark = (value: string): string[] => value.split(/[\s,]+/).filter((id) => CRITERION_ID.test(id))

/** The criteria that the parts of the page carry, in the order in which they first come. */
export function marksOfDrawing(html: string): string[] {
  const out = new Set<string>()
  for (const m of html.matchAll(MARK)) {
    for (const id of idsOfMark(m[1] ?? m[2] ?? m[3] ?? '')) {
      if (out.size >= DRAWING_LIMITS.marks) return [...out]
      out.add(id)
    }
  }
  return [...out]
}

export function slidesOfDrawing(html: string): number {
  let count = 0
  for (const _ of html.matchAll(SLIDE)) count++
  return count
}

/** Whether the text is a page at all: something of HTML that shows. */
export const isHtmlPage = (html: string): boolean => /<(?:!doctype|html|body|div|main|section|article|form|button|h[1-6]|p|svg|table|ul)\b/i.test(html)
