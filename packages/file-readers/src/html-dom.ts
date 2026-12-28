/**
 * A web page as a tree that can be read and changed (DRD-4), for `html.ts` and `confluence.ts`. The parser is domino,
 * the one turndown reads HTML with: it follows the HTML standard, so a page with unclosed or misplaced tags gives the
 * tree a browser would make of it. It runs no script and fetches nothing.
 */
/// <reference path="./domino.d.ts" />
import { createDocument, type HtmlElement, type HtmlNode } from '@mixmark-io/domino'

export type { HtmlElement, HtmlNode }

const ELEMENT = 1
const TEXT = 3

/** Elements inside each other at most, as in browsers; tags that are never closed would nest without an end. */
const MAX_DEPTH = 512

/** The page's `body`, or everything there is when it has none (a frameset). */
export function parseHtml(html: string): HtmlElement {
  const document = createDocument(html, true)
  const page = document.body ?? document.documentElement
  limitDepth(page)
  return page
}

/** What stands deeper than `MAX_DEPTH` follows the element at that depth instead, in the same order. */
function limitDepth(root: HtmlElement): void {
  const deep: Array<{ node: HtmlNode; above: HtmlNode }> = []
  let depth = 1
  let above: HtmlNode | null = null
  for (let at: HtmlNode | null = root.firstChild; at; ) {
    if (depth === MAX_DEPTH) above = at
    else if (depth > MAX_DEPTH) deep.push({ node: at, above: above! })
    if (at.firstChild) {
      at = at.firstChild
      depth += 1
      continue
    }
    while (at && !at.nextSibling) {
      at = at.parentNode === root ? null : at.parentNode
      depth -= 1
    }
    at = at?.nextSibling ?? null
  }
  // the last first, so that a node has no children any more when it moves
  for (const { node, above } of deep.reverse()) above.parentNode!.insertBefore(node, above.nextSibling)
}

export const isElement = (node: HtmlNode | null): node is HtmlElement => node?.nodeType === ELEMENT
export const isText = (node: HtmlNode | null): boolean => node?.nodeType === TEXT

/** Every element inside `root`, in the order of the page, as it is now: changing the page does not change the list. */
export function elementsOf(root: HtmlElement): HtmlElement[] {
  const found: HtmlElement[] = []
  let at: HtmlNode | null = root.firstChild
  while (at) {
    if (isElement(at)) found.push(at)
    let next: HtmlNode | null = at.firstChild ?? at.nextSibling
    for (let up: HtmlNode | null = at.parentNode; !next && up && up !== root; up = up.parentNode) next = up.nextSibling
    at = next
  }
  return found
}

export function childrenOf(el: HtmlElement): HtmlNode[] {
  const found: HtmlNode[] = []
  for (let at = el.firstChild; at; at = at.nextSibling) found.push(at)
  return found
}

export const childElement = (el: HtmlElement, ...names: string[]): HtmlElement | null => childrenOf(el).find((c): c is HtmlElement => isElement(c) && names.includes(c.localName)) ?? null

export const remove = (node: HtmlNode): void => void node.parentNode?.removeChild(node)

export const textNode = (near: HtmlElement, text: string): HtmlNode => near.ownerDocument.createTextNode(text)

/** A new element of the page, with what it holds. */
export function element(near: HtmlElement, name: string, content: ReadonlyArray<HtmlNode | string> = []): HtmlElement {
  const made = near.ownerDocument.createElement(name)
  for (const c of content) made.appendChild(typeof c === 'string' ? textNode(near, c) : c)
  return made
}

/** Puts `by` where `old` stands. */
export function replace(old: HtmlElement, by: HtmlElement): void {
  old.parentNode?.insertBefore(by, old)
  remove(old)
}

export const hasClass = (el: HtmlElement, name: string): boolean => (el.getAttribute('class') ?? '').split(/\s+/).includes(name)

/** The value of a property in an element's `style` attribute; the last one counts, as in a browser. */
export function inlineStyle(el: HtmlElement, ...properties: string[]): string {
  const style = el.getAttribute('style')
  if (!style) return ''
  let value = ''
  for (const declaration of style.replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
    const colon = declaration.indexOf(':')
    if (colon > 0 && properties.includes(declaration.slice(0, colon).trim().toLowerCase())) value = declaration.slice(colon + 1).trim().toLowerCase()
  }
  return value
}

/** Whether a text says anything: a letter or a digit of any script. */
export const hasWords = (text: string): boolean => /[\p{L}\p{N}]/u.test(text)

/** The elements that begin a line of their own. */
const BLOCKS = new Set(
  'address article aside blockquote body caption center dd details dialog dir div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr legend li main menu nav ol p pre section summary table tbody td tfoot th thead tr ul'.split(' '),
)
export const isBlock = (el: HtmlElement): boolean => BLOCKS.has(el.localName)
