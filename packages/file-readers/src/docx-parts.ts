/**
 * Cuts the body of a long Word file into parts that are converted one after the other (DRD-12), at its top headings where
 * there are any. The XML is only looked through, not read into a tree, which would take far more memory than the text.
 */

export interface CutBody {
  /** The document once for each part: everything around the body, and the part's paragraphs and tables in it. */
  parts: string[]
  /** The document with nothing but its sections, which name the page headers and footers. */
  sections: string
}

/** A tag, a comment, a processing instruction or a CDATA section; an attribute's value may hold `>`. */
const TAG = /<(?:!--[\s\S]*?--|\?[\s\S]*?\?|!\[CDATA\[[\s\S]*?\]\]|(\/?)([^\s/>!?]+)(?![^\s/>!?"'])([^"'>]*(?:"[^"]*"[^"'>]*|'[^']*'[^"'>]*)*))>/g
const localName = (name: string) => name.slice(name.indexOf(':') + 1)
/** The style of a paragraph, which stands at its start. */
const STYLE = /^<[^>]*>\s*<(?:\w+:)?pPr\b[^>]*>\s*<(?:\w+:)?pStyle\b[^>]*?\bval=["']([^"']*)["']/

/**
 * `size`: the characters of XML that a part should have; one that has no heading to cut at has up to half as many more.
 * Null for a document that cannot be cut: it has one part, or is no document that Word writes.
 */
export function cutBody(xml: string, isTopHeading: (style: string) => boolean, size: number): CutBody | null {
  const open: string[] = []
  /** The paragraphs and tables of each part, as places in `xml`. */
  const parts: Array<Array<[number, number]>> = [[]]
  const sections: string[] = []
  let [bodyStart, bodyEnd, length] = [-1, -1, 0]
  /** Where the paragraph or table, and the section, that is gone through starts, and how deep it stands. */
  let block: { at: number; depth: number } | null = null
  let section: { at: number; depth: number } | null = null

  const add = (at: number, end: number) => {
    const isHeading = isTopHeading(STYLE.exec(xml.slice(at, Math.min(end, at + 2000)))?.[1] ?? '')
    if (length > 0 && ((isHeading && length >= size / 2) || length + end - at > size * 1.5)) {
      parts.push([])
      length = 0
    }
    const last = parts.at(-1)!.at(-1)
    if (last?.[1] === at) last[1] = end
    else parts.at(-1)!.push([at, end])
    length += end - at
  }

  for (const tag of xml.matchAll(TAG)) {
    const [text, slash, name, rest] = tag
    if (name === undefined) continue
    const [at, end, local] = [tag.index, tag.index + text.length, localName(name)]
    if (slash) {
      if (open.pop() !== name) return null
      if (section?.depth === open.length) {
        sections.push(xml.slice(section.at, end))
        section = null
      }
      if (block?.depth === open.length) {
        add(block.at, end)
        block = null
      } else if (local === 'body' && open.length === 1) bodyEnd = at
      continue
    }
    const isEmpty = rest!.endsWith('/')
    const depth = open.length
    if (local === 'body' && depth === 1 && !isEmpty) bodyStart = end
    else if (bodyStart >= 0 && bodyEnd < 0) {
      if (local === 'sectPr' && !section) {
        if (isEmpty) sections.push(text)
        else section = { at, depth }
      }
      // a content control is no more than a frame around paragraphs
      if (!block && holdsBlocks(open) && local !== 'sdt') {
        if (isEmpty) add(at, end)
        else block = { at, depth }
      }
    }
    if (!isEmpty) open.push(name)
  }
  if (open.length > 0 || bodyEnd < 0 || parts.length < 2) return null
  const around = (body: string) => `${xml.slice(0, bodyStart)}${body}${xml.slice(bodyEnd)}`
  return { parts: parts.map((places) => around(places.map(([at, end]) => xml.slice(at, end)).join(''))), sections: around(sections.join('')) }
}

/** Whether the innermost open element holds paragraphs and tables of the body: the body, or content controls around them. */
function holdsBlocks(open: readonly string[]): boolean {
  if (localName(open.at(-1) ?? '') !== (open.length === 2 ? 'body' : 'sdtContent')) return false
  return open.slice(2).every((name) => ['sdt', 'sdtContent'].includes(localName(name)))
}
