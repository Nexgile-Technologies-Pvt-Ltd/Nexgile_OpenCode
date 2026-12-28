/**
 * The page headers, footers and watermarks of a Word file (DRD-2.2), which mammoth does not read and which may say
 * what the text does not: "DRAFT, superseded by policy 12". Each different text is there once; a header that Word does
 * not show (one for even pages or the first page that is switched off) is left out, and so are page numbers.
 */
import { child, attribute, children, descendants, type XmlDocument, type XmlElement } from './xml.ts'
import { relationshipId } from './office-package.ts'
import { allOf, isWord, onOff, runText } from './word-xml.ts'

const KINDS = ['header', 'footer'] as const
type Kind = (typeof KINDS)[number]

/** The relationship ids of the headers and footers that pages of the file show, in order. */
export function shownPages(document: XmlDocument, settings: XmlDocument | null): Array<{ kind: Kind; id: string }> {
  const evenAndOdd = onOff(child(settings?.documentElement, 'evenAndOddHeaders')) ?? false
  // a section without a header of its own has the one of the section before
  const current = new Map<string, string>()
  const shown = new Map<string, { kind: Kind; id: string }>()
  for (const section of allOf(document, 'sectPr').filter((el) => (el.parentNode as XmlElement).localName !== 'sectPrChange')) {
    for (const el of children(section)) for (const kind of KINDS) if (isWord(el, `${kind}Reference`)) current.set(`${kind} ${attribute(el, 'type') || 'default'}`, relationshipId(el))
    const types = ['default', ...(onOff(child(section, 'titlePg')) ? ['first'] : []), ...(evenAndOdd ? ['even'] : [])]
    for (const kind of KINDS) {
      for (const type of types) {
        const id = current.get(`${kind} ${type}`)
        if (id) shown.set(id, { kind, id })
      }
    }
  }
  return [...shown.values()]
}

/** Where a page number stood, until the words around it are taken away too. */
const NUMBER = '\u0000'
const NUMBER_WORDS = new RegExp(`(?:\\b(?:page|seite|página|pagina|pág\\.|pag\\.|p\\.|s\\.)\\s*)?${NUMBER}(?:\\s*(?:of|von|de|di|sur|van|/|-|–|\\|)?\\s*${NUMBER})*`, 'giu')
const NUMBER_FIELD = /^\s*(?:PAGE|NUMPAGES|SECTIONPAGES|SECTION)\b/i

/** The paragraphs of a header or footer as one line, without page numbers. */
export function pageText(page: XmlDocument): string {
  return allOf(page, 'p')
    .map((p) =>
      paragraphText(p)
        .replace(NUMBER_WORDS, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[\s|·•,;/–—-]+|[\s|·•,;/–—-]+$/g, ''),
    )
    .filter((text) => text !== '')
    .join(' / ')
}

function paragraphText(paragraph: XmlElement): string {
  let text = ''
  /** The fields around the place that is read, innermost last. */
  const fields: Array<{ code: string; result: boolean }> = []
  const inNumber = () => fields.some((f) => NUMBER_FIELD.test(f.code))
  for (const el of descendants(paragraph, (e) => !isWord(e, 'p') && !isWord(e, 'tbl') && !(isWord(e, 'fldSimple') && NUMBER_FIELD.test(attribute(e, 'instr'))))) {
    if (isWord(el, 'fldSimple') && NUMBER_FIELD.test(attribute(el, 'instr'))) text += NUMBER
    if (!isWord(el, 'r')) continue
    for (const part of children(el)) {
      if (isWord(part, 'fldChar')) {
        const type = attribute(part, 'fldCharType')
        if (type === 'begin') fields.push({ code: '', result: false })
        else if (type === 'separate' && fields.length > 0) fields.at(-1)!.result = true
        else if (type === 'end') {
          const field = fields.pop()
          if (field && NUMBER_FIELD.test(field.code) && !inNumber()) text += NUMBER
        }
      } else if (isWord(part, 'instrText') && fields.length > 0) fields.at(-1)!.code += part.textContent ?? ''
    }
    // a code is no text, and a number's result is left out
    if (fields.every((f) => f.result) && !inNumber()) text += runText(el)
  }
  return text
}

/** The words of the watermarks behind the page. */
export const watermarks = (page: XmlDocument): string[] =>
  descendants(page)
    .filter((el) => el.localName === 'textpath')
    .map((el) => el.getAttribute('string').replace(/\s+/g, ' ').trim())
    .filter((text) => text !== '')
