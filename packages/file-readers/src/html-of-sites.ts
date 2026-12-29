/**
 * What makers of websites and of documentation put around a text for the eye or for a click, and what a reader without their style sheets and
 * scripts would take for text, or lose. Each of these was found on a real site (KBS-6, #1999).
 */
import { childrenOf, element, elementsOf, hasWords, isBlock, isElement, isText, remove, replace, textNode, type HtmlElement, type HtmlNode } from './html-dom.ts'

const line = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase()
const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/**
 * "Caution" above a box: everybody sees it, and it is `aria-hidden` only because the box around it says the same word as its `aria-label` to whoever has the
 * page read aloud. Without it a warning would be a text like any other.
 */
export function isLabelOfABox(el: HtmlElement): boolean {
  const own = line(el.textContent)
  let around = el.parentNode
  for (let up = 0; own !== '' && up < 3 && isElement(around); up++, around = around.parentNode) if (line(around.getAttribute('aria-label') ?? '') === own) return true
  return false
}

/** So many words a link has beside those of its heading: "Section titled …", "Direct link to …". One that says more is a text. */
const MOST_OF_A_SIGN = 5

/**
 * Takes out the link beside or in a heading that leads to this very heading. It is there so that somebody can copy the address ("#", "¶", "Section titled …"),
 * and would stand in every part of the text. A heading whose words are the link itself stays as it is.
 */
export function dropLinksToThemselves(page: HtmlElement): void {
  for (const heading of elementsOf(page)) {
    if (!/^h[1-6]$/.test(heading.localName)) continue
    const inside = elementsOf(heading)
    const names = new Set([heading.parentNode, heading, ...inside].flatMap((el) => (isElement(el) ? nameOf(el) : [])))
    const isSign = (node: HtmlNode | null): node is HtmlElement => isElement(node) && node.localName === 'a' && names.has(placeIn(node.getAttribute('href') ?? ''))
    const links = [...inside, nextTo(heading, 'previousSibling'), nextTo(heading, 'nextSibling')].filter(isSign)
    if (links.length === 0) continue
    const own = new Set(wordsOf(textWithout(heading, new Set(links))))
    if (own.size === 0) continue
    for (const link of links) {
      if (wordsOf(link.textContent).filter((word) => !own.has(word)).length > MOST_OF_A_SIGN) continue
      // on some sites the link is what has the name of the heading
      const [name] = nameOf(link)
      if (name !== undefined && nameOf(heading).length === 0) heading.setAttribute('id', name)
      remove(link)
    }
  }
}
const nameOf = (el: HtmlElement): string[] => [el.getAttribute('id'), el.localName === 'a' ? el.getAttribute('name') : null].filter((name) => name !== null && name !== '') as string[]
function placeIn(href: string): string {
  const [, place = ''] = /^\s*#(.+?)\s*$/.exec(href) ?? []
  try {
    return decodeURIComponent(place)
  } catch {
    return place
  }
}
function nextTo(el: HtmlElement, way: 'previousSibling' | 'nextSibling'): HtmlNode | null {
  let at = el[way]
  while (at && isText(at) && !hasWords(at.textContent)) at = at[way]
  return at
}
const textWithout = (el: HtmlElement, left: ReadonlySet<HtmlNode>): string => childrenOf(el).map((node) => (left.has(node) ? '' : isElement(node) ? textWithout(node, left) : node.textContent)).join('')

/**
 * Gives a block of code its lines back, where each of them is an element of its own (`<pre><code><div>…</div><div>…</div>`, or a list with a number for each): a
 * browser shows them below each other, and the text alone has nothing between them. A page that never closes its `<pre>` has everything after it inside, and
 * that is no code.
 */
export function linesOfCode(pre: HtmlElement): void {
  const inside = elementsOf(pre)
  const blocks = inside.filter(isBlock)
  const [around] = inside.filter(({ localName }) => localName === 'ol' || localName === 'code')
  if (!around || blocks.length === 0 || blocks.some(({ localName }) => !['div', 'ol', 'li'].includes(localName))) return
  const isIn = new Set<HtmlNode>([around, ...elementsOf(around)])
  if (!blocks.every((el) => isIn.has(el))) return
  const lines: string[] = []
  let open: string | null = null
  const go = (el: HtmlElement): void => {
    for (const node of childrenOf(el)) {
      if (isElement(node) && ['div', 'li'].includes(node.localName)) {
        if (open !== null && open.trim() !== '') lines.push(open)
        open = null
        lines.push(node.textContent.replace(/\r?\n$/, ''))
      } else if (isElement(node) && node.localName === 'ol') go(node)
      else open = (open ?? '') + node.textContent
    }
  }
  go(around)
  if (open !== null && (open as string).trim() !== '') lines.push(open)
  replace(around, element(around, 'code', [lines.join('\n')]))
}

/** What stands in a line with others. A raised or lowered number belongs to the word before it. */
const IN_A_LINE = new Set(['a', 'span', 'strong', 'b', 'em', 'i', 'small', 'time', 'label'])

/**
 * Two parts that only the style sheet sets apart: `<span>Getting Started</span><span>4 min read</span>` would read "Getting Started4 min read", and nobody who
 * looks for "started" would find it. A word whose letters are in two elements stays one word: there no capital letter and no number begins the second part.
 */
export function setApart(el: HtmlElement): void {
  if (el.localName === 'pre' || el.localName === 'code') return
  for (const node of childrenOf(el)) {
    if (!isElement(node)) continue
    setApart(node)
    if (!IN_A_LINE.has(node.localName) || !hasWords(node.textContent)) continue
    let next = node.nextSibling
    let hasSign = false
    // "Products / Shoes": the stroke is only for the eye
    while (isElement(next) && !hasWords(next.textContent)) {
      hasSign ||= next.textContent.trim() !== ''
      next = next.nextSibling
    }
    if (!isElement(next) || !IN_A_LINE.has(next.localName)) continue
    const [before, after] = [node.textContent, next.textContent]
    const areLinks = node.localName === 'a' && next.localName === 'a' && !/\s$/.test(before) && !/^\s/.test(after)
    const isSetApart = /(?:\p{Ll}|\p{L}[.!?)])$/u.test(before) && /^[\p{Lu}\p{N}]/u.test(after) && (wordsOf(before).length > 1 || wordsOf(after).length > 1)
    if (areLinks || isSetApart || (hasSign && /[\p{L}\p{N}]$/u.test(before) && /^[\p{L}\p{N}]/u.test(after))) el.insertBefore(textNode(el, ' '), next)
  }
}
