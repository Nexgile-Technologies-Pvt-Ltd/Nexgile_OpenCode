/** Reads a Word file for the tests: its parts, its words, and what is changed or commented where. */
import { unzipSync } from 'fflate'
import { relationships } from '../../knowledge/convert/office-package.ts'
import { attribute, children, descendants, parseXml, type XmlElement } from '../../knowledge/convert/xml.ts'

export interface WordFileComment {
  author: string
  text: string
  /** The index of the comment it answers. */
  parent: number | null
  /** The words it is about. */
  on: string
}

const named = (el: XmlElement, name: string): XmlElement[] => descendants(el).filter((d) => d.localName === name)
const words = (el: XmlElement, name = 't'): string => named(el, name).map((t) => t.textContent ?? '').join('')
const paragraphs = (el: XmlElement): string[] => named(el, 'p').filter((p) => p.tagName === 'w:p').map((p) => words(p))

export function wordFile(bytes: Uint8Array) {
  const parts = unzipSync(bytes)
  const xml = (name: string): string => new TextDecoder().decode(parts[name]!)
  const root = (name: string): XmlElement => parseXml(xml(name)).documentElement
  const document = root('word/document.xml')
  return {
    names: Object.keys(parts),
    xml,
    paragraphs: paragraphs(document),
    text: paragraphs(document).join('\n'),
    /** The addresses its links lead to, outside the file. */
    links: relationships(parts, 'word/document.xml')
      .filter((r) => r.kind === 'hyperlink')
      .map((r) => r.target),
    inserted: named(document, 'ins').map((el) => words(el)).filter(Boolean),
    deleted: named(document, 'del').map((el) => words(el, 'delText')).filter(Boolean),
    get comments(): WordFileComment[] {
      const list = parts['word/comments.xml'] ? children(root('word/comments.xml')) : []
      const threads = parts['word/commentsExtended.xml'] ? children(root('word/commentsExtended.xml')) : []
      const ids = list.map((el) => named(el, 'p').at(-1)!.getAttribute('w14:paraId'))
      return list.map((el, i) => {
        const answers = threads.find((t) => attribute(t, 'paraId') === ids[i])
        const of = attribute(answers, 'paraIdParent')
        return { author: attribute(el, 'author'), text: paragraphs(el).join('\n'), parent: of ? ids.indexOf(of) : null, on: commented(document, attribute(el, 'id')) }
      })
    },
  }
}

/** The words between a comment's marks, without deleted ones. */
function commented(document: XmlElement, id: string): string {
  let inside = false
  let out = ''
  for (const el of descendants(document)) {
    if (el.localName === 'commentRangeStart' && attribute(el, 'id') === id) inside = true
    else if (el.localName === 'commentRangeEnd' && attribute(el, 'id') === id) inside = false
    else if (inside && el.tagName === 'w:t') out += el.textContent ?? ''
  }
  return out
}
