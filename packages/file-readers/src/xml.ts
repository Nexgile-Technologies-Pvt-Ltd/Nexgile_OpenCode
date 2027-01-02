/**
 * The XML parts of an Office file as a tree that can be read and changed (DRD-2), for the converters of
 * `packages/file-readers/`, which run in the converter's child process only (`ingest-worker.ts`).
 *
 * The parser is xmldom, the one mammoth reads the same parts with. It fetches nothing and expands no entity a file
 * declares. Its own type file pulls the whole DOM library into the type check, so it is loaded by the name of its file, and
 * `xmldom.d.ts` names the few members the converters use. A browser loads it too, for the tables of a workbook (FIL-3).
 */
// Every program that reads this file needs it, also one of another package
/// <reference path="./xmldom.d.ts" />
import { DOMParser, XMLSerializer } from '@xmldom/xmldom/lib/index.js'

export interface XmlNode {
  readonly nodeType: number
  readonly localName: string | null
  readonly namespaceURI: string | null
  readonly parentNode: XmlNode | null
  readonly firstChild: XmlNode | null
  readonly nextSibling: XmlNode | null
  textContent: string | null
  insertBefore(node: XmlNode, before: XmlNode | null): XmlNode
  appendChild(node: XmlNode): XmlNode
  removeChild(node: XmlNode): XmlNode
}
export interface XmlElement extends XmlNode {
  readonly tagName: string
  readonly localName: string
  readonly ownerDocument: XmlDocument
  getAttribute(name: string): string
  getAttributeNS(namespace: string | null, name: string): string
  setAttribute(name: string, value: string): void
}
export interface XmlDocument extends XmlNode {
  readonly documentElement: XmlElement | null
  createElementNS(namespace: string | null, name: string): XmlElement
  createTextNode(text: string): XmlNode
}

const ELEMENT = 1

/** So many parts of a text that stand in no tree are no small mistake any more. The parser looks at all before each, which takes minutes for 100,000. */
const LOST_PARTS = 1_000

export function parseXml(text: string): XmlDocument & { documentElement: XmlElement } {
  let lost = 0
  const document = new DOMParser({
    errorHandler: {
      warning: () => undefined,
      error: (message: unknown) => {
        if (String(message).includes('element parse error') && ++lost > LOST_PARTS) throw new Error('the XML is damaged')
      },
      fatalError: () => {
        throw new Error('the XML is damaged')
      },
    },
  }).parseFromString(text, 'text/xml')
  if (!document?.documentElement) throw new Error('the XML has no root element')
  return document as XmlDocument & { documentElement: XmlElement }
}

export const writeXml = (document: XmlDocument): string => new XMLSerializer().serializeToString(document)

export const isElement = (node: XmlNode | null): node is XmlElement => node?.nodeType === ELEMENT

/** The element children of `node`, as a list of their own, so that a change while reading it does no harm. */
export function children(node: XmlNode | null | undefined): XmlElement[] {
  const out: XmlElement[] = []
  for (let n = node?.firstChild ?? null; n; n = n.nextSibling) if (isElement(n)) out.push(n)
  return out
}

/** The first element child with the local name. */
export function child(node: XmlNode | null | undefined, name: string): XmlElement | null {
  for (let n = node?.firstChild ?? null; n; n = n.nextSibling) if (isElement(n) && n.localName === name) return n
  return null
}

/** Every element below `node` in document order; `enter` answers false for one whose inside is left out. */
export function descendants(node: XmlNode, enter: (element: XmlElement) => boolean = () => true): XmlElement[] {
  const out: XmlElement[] = []
  let at: XmlNode | null = node.firstChild
  while (at && at !== node) {
    let into = false
    if (isElement(at)) {
      out.push(at)
      into = enter(at)
    }
    if (into && at.firstChild) {
      at = at.firstChild
      continue
    }
    while (at && at !== node && !at.nextSibling) at = at.parentNode
    if (!at || at === node) break
    at = at.nextSibling
  }
  return out
}

/** An attribute in its element's own namespace (`w:val` of `w:strike`), or without one; '' when it is missing. */
export function attribute(element: XmlElement | null | undefined, name: string): string {
  if (!element) return ''
  return element.getAttributeNS(element.namespaceURI, name) || element.getAttribute(name)
}

/** Gives an element another name in its namespace. Unlike a move of its content, it does not cost the parent's whole length. */
export function rename(element: XmlElement, name: string): void {
  const tagName = element.tagName.replace(/[^:]+$/, name)
  Object.assign(element, { tagName, nodeName: tagName, localName: name })
}

export function remove(node: XmlNode): void {
  node.parentNode?.removeChild(node)
}
