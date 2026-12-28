/**
 * The XML parts of an Office file as a tree that can be read and changed (DRD-2), for the converters of
 * `packages/file-readers/`, which run in the converter's child process only (`ingest-worker.ts`).
 *
 * The parser is xmldom, the one mammoth reads the same parts with. It fetches nothing and expands no entity a file
 * declares. Its own type file pulls the whole DOM library into the type check, so it is loaded with `require` and
 * typed here with the few members the converters use.
 */
import { createRequire } from 'node:module'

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

interface XmlDom {
  DOMParser: new (options: { errorHandler: { warning: () => void; error: () => void; fatalError: (message: string) => never } }) => { parseFromString(text: string, type: string): XmlDocument | undefined }
  XMLSerializer: new () => { serializeToString(node: XmlNode): string }
}
const { DOMParser, XMLSerializer } = createRequire(import.meta.url)('@xmldom/xmldom') as XmlDom

const ELEMENT = 1

export function parseXml(text: string): XmlDocument & { documentElement: XmlElement } {
  const document = new DOMParser({
    errorHandler: {
      warning: () => undefined,
      error: () => undefined,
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
