/**
 * What a page says with its styles, as far as the words need it. The rules of a style sheet in the page are written into the elements that they are for,
 * so that everything behind it has one place to look: the `style` of the element.
 *
 * In an email every rule counts. A page of a website can hide words until somebody clicks, and nobody reads here what a click does. So of its rules only
 * those are followed that hide nothing: what is struck, what stands above or below the line, where a line ends, and the letters of a list.
 */
import { ownOf, Sheet, signsIn, type Style, styleOf, type Tag } from '@nexgile/agent-spec/page-looks'
import { childrenOf, element, elementsOf, hasWords, isBlock, isElement, isText, remove, replace, textNode, type HtmlElement, type HtmlNode } from './html-dom.ts'

const HIDES_NOTHING = new Set(['text-decoration', 'text-decoration-line', 'white-space', 'vertical-align', 'list-style', 'list-style-type', 'font-family'])
const written = (style: Style): string => [...style].map(([name, { value, isImportant }]) => `${name}: ${value}${isImportant ? ' !important' : ''}`).join('; ')

/** The answer: whether a sheet can give colours that nobody knows here. */
export function followSheets(page: HtmlElement, isMail: boolean): boolean {
  const sheet = new Sheet()
  // most of them stand in the head, and that is no part of the page
  const whole = elementsOf(page.ownerDocument.documentElement)
  for (const el of whole) if (el.localName === 'style') sheet.read(el.textContent)
  // one that lies somewhere else is not loaded
  const isUnknown = !isMail || sheet.hasOthers || whole.some((el) => el.localName === 'link' && /stylesheet/i.test(el.getAttribute('rel') ?? ''))
  if (!sheet.hasRules) return isUnknown
  const tags = new Map<HtmlNode, Standing>()
  for (const el of [page.ownerDocument.documentElement, ...whole]) {
    const tag = standingOf(el, tags.get(el.parentNode!) ?? null)
    tags.set(el, tag)
    const own = styleOf(el.getAttribute('style') ?? '')
    const found = sheet.styleFor(tag, own)
    if (found === own) continue
    const counts = isMail ? found : new Map([...found].filter(([name]) => own.has(name) || HIDES_NOTHING.has(name)))
    el.setAttribute('style', written(counts))
  }
  return isUnknown || sheet.hasOthers
}
const MOST_CLASSES = 30
interface Standing extends Tag { last: Standing | null }
function standingOf(el: HtmlElement, around: Standing | null): Standing {
  const [before, style] = [around?.last ?? null, el.getAttribute('style')]
  const tag: Standing = {
    name: el.localName, classes: (el.getAttribute('class') ?? '').split(/\s+/).filter((name) => name !== '').slice(0, MOST_CLASSES), id: el.getAttribute('id') ?? undefined,
    // its own style, and not what the rules have added to it
    attribute: (name) => (name === 'style' ? style : el.getAttribute(name)) ?? undefined, around, before, place: (before?.place ?? 0) + 1, last: null,
  }
  if (around) around.last = tag
  return tag
}

/**
 * Moved out of the page, or cut away. `html-unseen.ts` looks at words that are there and have no colour or no size of their own. What is cut to no height is
 * a part of a page that opens with a click, and in an email it is none.
 */
export function isPutAway(el: HtmlElement, isMail: boolean): boolean {
  const said = el.getAttribute('style')
  if (!said) return false
  const style = styleOf(said)
  style.delete('opacity')
  if (!isMail) for (const name of ['overflow', 'overflow-x', 'overflow-y']) style.delete(name)
  return ownOf(style).isGone === true
}

/** A smiley of Outlook is the letter J in a font that has signs in place of letters. */
export function readSigns(page: HtmlElement): void {
  const fonts = new Map<HtmlNode, string>()
  for (const el of elementsOf(page)) {
    const [said, face] = [el.getAttribute('style') ?? '', el.localName === 'font' ? el.getAttribute('face') : null]
    const own = said.includes('font') ? ownOf(styleOf(said)).signs : undefined
    const font = own ?? (own === undefined && face ? ownOf(styleOf(`font-family:${face}`)).signs : own === undefined && el.parentNode ? fonts.get(el.parentNode) : null)
    if (!font) continue
    fonts.set(el, font)
    for (const node of childrenOf(el)) {
      if (!isText(node)) continue
      const signs = signsIn(font, node.textContent)
      if (signs === node.textContent) continue
      el.insertBefore(textNode(el, signs), node)
      remove(node)
    }
  }
}

/** "vertical-align: super" is how some programs write `<sup>`. */
export function raiseLetters(page: HtmlElement): void {
  for (const el of elementsOf(page)) {
    if (!el.getAttribute('style')?.includes('vertical-align') || isBlock(el) || /^(?:sup|sub|img|td|th|tr)$/.test(el.localName)) continue
    const way = ownOf(styleOf(el.getAttribute('style')!)).raised
    if (way) replace(el, element(el, way === 'up' ? 'sup' : 'sub', childrenOf(el)))
  }
}

/** "white-space: pre-wrap": an end of a line in the text is one that people see. A `<pre>` has its own way. */
export function keepLines(page: HtmlElement): void {
  const kept = new Set<HtmlNode>()
  for (const el of [page, ...elementsOf(page)]) {
    if (/^(?:pre|textarea)$/.test(el.localName)) continue
    const said = el.getAttribute('style') ?? ''
    const own = said.includes('white-space') ? ownOf(styleOf(said)).isPre : undefined
    if (!(own ?? (el.parentNode !== null && kept.has(el.parentNode)))) continue
    kept.add(el)
    const all = childrenOf(el)
    const isOfBlocks = all.some((one) => isElement(one) && isBlock(one))
    for (const node of all) {
      if (!isText(node) || !node.textContent.includes('\n') || (isOfBlocks && !hasWords(node.textContent))) continue
      const lines = node.textContent.split('\n')
      // the last end of a line in a block opens no new one
      if (lines.at(-1)!.trim() === '' && !node.nextSibling) lines.pop()
      lines.forEach((line, at) => {
        if (at > 0) el.insertBefore(element(el, 'br'), node)
        el.insertBefore(textNode(el, line), node)
      })
      remove(node)
    }
  }
}
