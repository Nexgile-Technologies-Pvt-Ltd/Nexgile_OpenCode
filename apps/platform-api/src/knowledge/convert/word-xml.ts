/**
 * Reading and changing WordprocessingML (DRD-2), shared by the parts of the Word converter (`docx.ts`).
 */
import { attribute, child, children, descendants, type XmlElement, type XmlNode } from './xml.ts'

/** The two spellings of WordprocessingML's namespace (transitional and strict files). */
const WORD = new Set(['http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'http://purl.oclc.org/ooxml/wordprocessingml/main'])
const RELATIONSHIPS = ['http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'http://purl.oclc.org/ooxml/officeDocument/relationships']

export const isWord = (el: XmlElement, name: string) => el.localName === name && WORD.has(el.namespaceURI ?? '')
export const allOf = (node: XmlNode, name: string): XmlElement[] => descendants(node).filter((el) => isWord(el, name))

/** `r:id`, which names a relationship of the part. */
export const relationshipId = (el: XmlElement): string => RELATIONSHIPS.map((ns) => el.getAttributeNS(ns, 'id')).find((id) => id) ?? ''

/** `w:strike` and its like: there without a value, or with one that is not "off"; null when it is not there. */
export function onOff(el: XmlElement | null): boolean | null {
  if (!el) return null
  return !['0', 'false', 'off'].includes(attribute(el, 'val'))
}

/** A new element of the same namespace and prefix as `like`. */
export function wordElement(like: XmlElement, name: string): XmlElement {
  const prefix = like.tagName.includes(':') ? `${like.tagName.split(':')[0]}:` : ''
  return like.ownerDocument.createElementNS(like.namespaceURI, `${prefix}${name}`)
}

/** A run that holds `text` alone, without any formatting. */
export function textRun(like: XmlElement, text: string): XmlElement {
  const run = wordElement(like, 'r')
  const holder = wordElement(like, 't')
  holder.appendChild(like.ownerDocument.createTextNode(text))
  run.appendChild(holder)
  return run
}

/** A tick box, whose first text mammoth replaces by the box. */
const isTickBox = (el: XmlElement) => isWord(el, 'sdt') && child(child(el, 'sdtPr'), 'checkbox') !== null

/** The runs below `node` in order, those inside links and content controls too; not the ones of a text box or a table in it. */
export const runsOf = (node: XmlElement): XmlElement[] =>
  descendants(node, (el) => !isWord(el, 'r') && !isWord(el, 'p') && !isWord(el, 'tbl') && !isTickBox(el)).filter((el) => isWord(el, 'r'))

/** A run's own text; that of a tracked deletion (`w:delText`) too. */
export const runText = (run: XmlElement): string =>
  children(run)
    .map((el) => (isWord(el, 't') || isWord(el, 'delText') ? (el.textContent ?? '') : isWord(el, 'tab') || isWord(el, 'br') || isWord(el, 'cr') ? ' ' : isWord(el, 'noBreakHyphen') ? '-' : ''))
    .join('')

/** Whether text says something: a space or a sign alone does not. */
export const hasWords = (text: string): boolean => /[\p{L}\p{N}]/u.test(text)
