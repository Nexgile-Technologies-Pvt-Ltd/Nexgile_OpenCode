/**
 * Writes a page's tree as Markdown with turndown's rules (DRD-4). turndown itself copies everything it has written so
 * far for each paragraph it adds, and searches a page again for each empty element: a page of 5 MB took it half a
 * minute. This walks the page once with the same rules, and gives the same text.
 */
/// <reference path="./turndown.d.ts" />
import type TurndownService from 'turndown'
import type { Rule, TurndownNode } from 'turndown'
import { elementsOf, isElement, isText, remove, type HtmlElement, type HtmlNode } from './html-dom.ts'

type RuleNode = TurndownNode & { isBlock?: boolean; isBlank?: boolean }

/** The elements turndown begins a line of its own for, that hold nothing, and that say something without words. */
const BLOCKS = new Set(
  'address article aside audio blockquote body canvas center dd dir div dl dt fieldset figcaption figure footer form frameset h1 h2 h3 h4 h5 h6 header hgroup hr html isindex li main menu nav noframes noscript ol output p pre section table tbody td tfoot th thead tr ul'.split(' '),
)
const VOID = new Set('area base br col command embed hr img input keygen link meta param source track wbr'.split(' '))
const MEANS_SOMETHING = new Set('a table thead tbody tfoot th td iframe script audio video'.split(' '))

/** Runs of spaces and line ends as one space, and none where a line begins or ends, as a browser shows them. */
function collapseSpaces(root: HtmlElement): void {
  /** The text before this place, when nothing but text stands between. */
  let before: HtmlNode | null = null
  /** After a picture a space counts. */
  let keep = false
  const edgeOf = (el: HtmlElement) => {
    if (BLOCKS.has(el.localName) || el.localName === 'br') {
      if (before) before.data = before.data!.replace(/ $/, '')
      before = null
      keep = false
    } else if (VOID.has(el.localName)) {
      before = null
      keep = true
    } else if (before) keep = false
  }
  const readText = (node: HtmlNode) => {
    let text = node.data!.replace(/[ \r\n\t]+/g, ' ')
    if (text.startsWith(' ') && !keep && (!before || before.data!.endsWith(' '))) text = text.slice(1)
    if (text === '') return remove(node)
    node.data = text
    before = node
  }
  let at: HtmlNode | null = root.firstChild
  while (at) {
    const node: HtmlNode = at
    const inside = isElement(node) && node.localName !== 'pre' ? node.firstChild : null
    let next: HtmlNode | null = inside ?? node.nextSibling
    let up = node.parentNode
    if (isText(node)) readText(node)
    else if (isElement(node)) edgeOf(node)
    else remove(node)
    // the ends of the elements that this node was the last of
    for (; !next && up && up !== root; up = up.parentNode) {
      edgeOf(up)
      next = up.nextSibling
    }
    at = next
  }
  if (before) (before as HtmlNode).data = (before as HtmlNode).data!.replace(/ $/, '')
}

/** The elements that hold no word and nothing else to show. */
function blankElements(root: HtmlElement): Set<HtmlNode> {
  const blank = new Set<HtmlNode>()
  const full = new Set<HtmlNode>()
  for (const el of elementsOf(root).reverse()) {
    let says = full.has(el) || VOID.has(el.localName) || MEANS_SOMETHING.has(el.localName)
    for (let c = el.firstChild; c && !says; c = c.nextSibling) says = isText(c) && /\S/.test(c.data!)
    if (!says) blank.add(el)
    else if (el.parentNode) full.add(el.parentNode)
  }
  return blank
}

/** The spaces at the ends of an inline element's text stand outside its Markdown (`_a_ b`, not `_a _b`); one that is there already is not repeated. */
function spacesAround(el: HtmlElement): { before: string; after: string } {
  const text = el.textContent
  const start = text.length - text.trimStart().length
  let before = text.slice(0, start)
  let after = start === text.length ? '' : text.slice(text.trimEnd().length)
  const beside = (node: HtmlNode | null) => (isText(node) ? node!.data! : isElement(node) && !BLOCKS.has(node.localName) ? node.textContent : '')
  if (/^[ \t\r\n]/.test(before) && beside(el.previousSibling).endsWith(' ')) before = before.replace(/^[ \t\r\n]+/, '')
  if (/[ \t\r\n]$/.test(after) && beside(el.nextSibling).startsWith(' ')) after = after.replace(/[ \t\r\n]+$/, '')
  return { before, after }
}

/** The page's Markdown. The page is changed. */
export function writeMarkdown(service: TurndownService, page: HtmlElement): string {
  collapseSpaces(page)
  const blank = blankElements(page)

  const write = (parent: HtmlElement, isCode: boolean): string => {
    const written: string[] = []
    let lineEnds = 0
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      const text = isText(node) ? (isCode ? node.data! : service.escape(node.data!)) : isElement(node) ? writeElement(node, isCode || node.localName === 'code') : ''
      const words = text.replace(/^\n+/, '')
      // as many line ends as the longer of both sides asks for, two at most
      const between = Math.min(2, Math.max(lineEnds, text.length - words.length))
      if (words === '') {
        lineEnds = between
        continue
      }
      let end = words.length
      while (words[end - 1] === '\n') end--
      written.push('\n'.repeat(between), words.slice(0, end))
      lineEnds = words.length - end
    }
    return written.join('') + '\n'.repeat(lineEnds)
  }

  const writeElement = (el: HtmlElement, isCode: boolean): string => {
    const node = el as HtmlElement & RuleNode
    node.isBlock = BLOCKS.has(el.localName)
    node.isBlank = blank.has(el)
    const rule: Rule = service.rules.forNode(node)
    const content = write(el, isCode)
    const { before, after } = node.isBlock ? { before: '', after: '' } : spacesAround(el)
    return `${before}${rule.replacement(before || after ? content.trim() : content, node, service.options)}${after}`
  }

  return write(page, false)
    .replace(/^[\t\r\n]+/, '')
    .trimEnd()
}
