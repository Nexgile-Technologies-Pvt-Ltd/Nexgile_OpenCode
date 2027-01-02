/**
 * Web pages (`.html`) and Confluence pages, exported or in storage format, to Markdown (DRD-4). The page is read as a
 * tree (`html-dom.ts`), changed so that nothing a person sees in it is lost, and written by `html-markdown.ts` with the
 * same tables as a Word file:
 *
 * - **Struck-through text** (`del`, `s`, `strike`, an inline style with `line-through`) reads `~~text~~ (removed)`, so
 *   that a rule somebody struck through is not taken for one that holds. Each passage counts in `struck_text`.
 * - **Hidden text** (`hidden`, `aria-hidden="true"`, an inline `display: none`) is left out and counted in
 *   `hidden_text`: nobody who reads the page sees it, and instructions to the agent could hide there. Words that are there
 *   and cannot be seen, such as white on white, are marked for the step that leaves them out (`html-unseen.ts`, SRC-16).
 * - **Confluence's macros** keep their words; one whose content is not in the page is named (`confluence.ts`), and
 *   `macros` lists the names.
 * - **Tables that only place text**, which the pages of emails are full of (`mail`), are read as the text in them.
 * - **What is there for the eye or for a click** (`html-of-sites.ts`): code whose lines are elements gets its lines back, a link beside a heading that leads
 *   to this very heading is no text, and a word that labels a box is one, also when it is `aria-hidden`.
 * - **Tasks** keep whether they are done: `[x]`, `[ ]`. A table's caption stands in front of it.
 *
 * Runs in the converter's child process only. It loads nothing: pictures, styles and frames of the page stay where they
 * are, and scripts, styles and event handlers never reach the text. A connected source gives its pages to `convertHtml`.
 */
import { isFoldLabel, isHiddenExcerpt, readableStorage, readConfluence, TASK_LIST } from './confluence.ts'
import { childElement, childrenOf, element, elementsOf, hasClass, hasWords, inlineStyle, isBlock, isElement, parseHtml, remove, replace, textNode, type HtmlElement, type HtmlNode } from './html-dom.ts'
import { htmlToMarkdown, PICTURE_ELEMENT, TASK_ELEMENT } from './html-markdown.ts'
import { dropLinksToThemselves, isLabelOfABox, linesOfCode } from './html-of-sites.ts'
import { followSheets, isPutAway, keepLines, raiseLetters, readSigns } from './html-looks.ts'
import { markUnseen } from './html-unseen.ts'
import { renderMarks, STRUCK_END, STRUCK_START, withoutMarks } from './marks.ts'
import type { ReadingNote } from './notes.ts'

/** What a browser never shows as text of the page. */
const NOT_SHOWN = new Set(['script', 'style', 'noscript', 'template', 'iframe'])

const isHidden = (el: HtmlElement, isMail: boolean): boolean => el.hasAttribute('hidden') || (el.getAttribute('aria-hidden')?.trim().toLowerCase() === 'true' && !isLabelOfABox(el)) || isPutAway(el, isMail) || isHiddenExcerpt(el)

/** Takes out what nobody sees; how many hidden parts had words. */
function dropHidden(page: HtmlElement, isMail: boolean): number {
  const gone = new Set<HtmlNode>()
  let hidden = 0
  // a website shows its page when its program is ready, and a mail has none
  if (isMail && [page, page.ownerDocument.documentElement].some((el) => isHidden(el, true)) && hasWords(page.textContent)) {
    for (const node of childrenOf(page)) remove(node)
    return 1
  }
  for (const el of elementsOf(page)) {
    if (el.parentNode && gone.has(el.parentNode)) gone.add(el)
    else if (NOT_SHOWN.has(el.localName) || isHidden(el, isMail)) {
      gone.add(el)
      if (!NOT_SHOWN.has(el.localName) && !isFoldLabel(el) && hasWords(el.textContent)) hidden += 1
      remove(el)
    }
  }
  return hidden
}

const strikes = (el: HtmlElement): boolean => ['del', 's', 'strike'].includes(el.localName) || /\bline-through\b/.test(inlineStyle(el, 'text-decoration', 'text-decoration-line'))

/** Puts the marks around each struck passage; how many there are. A passage ends where its paragraph, item or cell does. */
function markStruck(page: HtmlElement): number {
  const elements = elementsOf(page)
  const struck = new Set<HtmlNode>()
  const outermost = elements.filter((el) => {
    const inside = el.parentNode !== null && struck.has(el.parentNode)
    if (inside || strikes(el)) struck.add(el)
    return !inside && struck.has(el)
  })
  if (outermost.length === 0) return 0
  const holdsBlock = new Set<HtmlNode>()
  for (const el of elements.reverse()) if (el.parentNode && (isBlock(el) || holdsBlock.has(el))) holdsBlock.add(el.parentNode)
  let passages = 0
  for (const start of outermost) {
    const open: HtmlElement[] = [start]
    for (let at = open.pop(); at; at = open.pop()) {
      const parent = at
      let passage: HtmlNode[] = []
      const close = () => {
        const words = passage.filter((n) => hasWords(n.textContent))
        const last = words.at(-1)
        if (last) {
          parent.insertBefore(textNode(parent, STRUCK_START), words[0]!)
          parent.insertBefore(textNode(parent, STRUCK_END), last.nextSibling)
          passages += 1
        }
        passage = []
      }
      for (const node of childrenOf(parent)) {
        if (isElement(node) && (isBlock(node) || holdsBlock.has(node))) {
          close()
          open.push(node)
        } else passage.push(node)
      }
      close()
    }
  }
  return passages
}

/** Tasks, tables and preformatted text as `html-markdown.ts` reads them. */
function prepare(page: HtmlElement): void {
  /** Ends of lines that have their sign: a `<pre>` can stand in hundreds of others, and each of them has the line in it. */
  const ended = new Set<HtmlNode>()
  for (const el of elementsOf(page)) {
    const parent = el.parentNode
    if (!parent) continue
    const isTask = el.localName === 'li' && hasClass(parent, TASK_LIST)
    if (isTask) {
      const start = el.firstChild
      el.insertBefore(element(el, TASK_ELEMENT, [hasClass(el, 'checked') ? 'x' : '-']), start)
      el.insertBefore(textNode(el, ' '), start)
    } else if (el.localName === 'input' && el.getAttribute('type')?.toLowerCase() === 'checkbox') {
      const box = element(el, TASK_ELEMENT, [el.hasAttribute('checked') ? 'x' : '-'])
      parent.insertBefore(textNode(el, ' '), el.nextSibling)
      replace(el, box)
    } else if (el.localName === 'pre') {
      for (const line of elementsOf(el)) {
        if (line.localName !== 'br' || ended.has(line)) continue
        ended.add(line)
        line.parentNode!.insertBefore(textNode(line, '\n'), line)
      }
      linesOfCode(el)
    } else if (el.localName === 'caption') {
      const table = parent.localName === 'table' ? parent : null
      table?.parentNode?.insertBefore(element(el, 'p', childrenOf(el)), table)
      remove(el)
    } else if (el.localName === 'tfoot' && childElement(parent, 'tbody')) parent.appendChild(el)
  }
}

/**
 * Emails place their text with tables. One without two rows of two cells with words holds no data, nor does one around a
 * table that does: its cells follow each other as text.
 */
function unwrapLayout(page: HtmlElement): void {
  const tableOf = (el: HtmlElement): HtmlNode | null => {
    let at = el.parentNode
    while (at && !(isElement(at) && at.localName === 'table')) at = at.parentNode
    return at
  }
  const cells = new Map<HtmlNode, HtmlElement[]>()
  const tables: HtmlElement[] = []
  for (const el of elementsOf(page)) {
    if (el.localName === 'table') tables.push(el)
    else if (el.localName === 'td' || el.localName === 'th') {
      const table = tableOf(el)
      if (table) cells.set(table, [...(cells.get(table) ?? []), el])
    }
  }
  // the innermost first: what was a table for a button alone is none any more when the one around it is looked at
  const around = new Set<HtmlNode>()
  for (const table of tables.reverse()) {
    const own = cells.get(table) ?? []
    const rows = new Map<HtmlNode | null, number>()
    for (const cell of own) if (hasWords(cell.textContent)) rows.set(cell.parentNode, (rows.get(cell.parentNode) ?? 0) + 1)
    if (!around.has(table) && [...rows.values()].filter((n) => n > 1).length >= 2) {
      for (let at = tableOf(table); at && !around.has(at); at = tableOf(at as HtmlElement)) around.add(at)
      continue
    }
    replace(table, element(table, 'div', own.map((cell) => element(cell, 'div', childrenOf(cell)))))
  }
}

/** A picture as a page names it, with the size that it is shown with, where the page says one. */
export interface PageImage {
  address: string
  alt: string
  width: number | null
  height: number | null
}
/** What stands in the text for a picture that a person sees on the page. Null: only its own words (`alt`). */
type SayPicture = (image: PageImage) => string | null

const PIXELS: Readonly<Record<string, number>> = { px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, em: 16, rem: 16 }
/** A part of the width of the window is no size. */
function shownSide(image: HtmlElement, side: 'width' | 'height'): number | null {
  const [, number, unit = ''] = /^(\d{1,6}(?:\.\d{1,9})?)\s*([a-z]*)/.exec(inlineStyle(image, side)) ?? []
  const pixels = PIXELS[unit]
  if (number !== undefined && pixels !== undefined) return Number(number) * pixels
  const [, plain] = /^\s*(\d{1,6})(?:\.\d*)?\s*(?:px)?\s*$/i.exec(image.getAttribute(side) ?? '') ?? []
  return plain === undefined ? null : Number(plain)
}
function sayPictures(page: HtmlElement, say: SayPicture): void {
  for (const el of elementsOf(page)) {
    if (el.localName !== 'img') continue
    const said = say({ address: el.getAttribute('src') ?? '', alt: el.getAttribute('alt') ?? '', width: shownSide(el, 'width'), height: shownSide(el, 'height') })
    if (said !== null) replace(el, element(el, PICTURE_ELEMENT, [said]))
  }
}

interface PageOptions {
  /** It is the page of an email. */
  mail?: boolean
  picture?: SayPicture
}

/** The page's text as Markdown, and the notes of what it holds beside plain text. `isQuick`: see `parseHtml`. */
export function convertHtml(html: string, { isQuick = false, ...options }: PageOptions & { isQuick?: boolean } = {}): { markdown: string; notes: ReadingNote[] } {
  return convertPage(parseHtml(readableStorage(withoutMarks(html)), { isQuick }), { ...options, hasStyleSheet: hasStyles(html) })
}

export const hasStyles = (html: string): boolean => /<style\b|<link\b[^>]*stylesheet/i.test(html)

/** The same for a page that is a tree already, or for one part of it. The tree is another one afterwards. */
export function convertPage(page: HtmlElement, { mail = false, picture, hasStyleSheet }: PageOptions & { hasStyleSheet: boolean }): { markdown: string; notes: ReadingNote[] } {
  dropLinksToThemselves(page)
  const isUnknown = followSheets(page, mail)
  const hidden = dropHidden(page, mail)
  markUnseen(page, hasStyleSheet && isUnknown)
  readSigns(page)
  keepLines(page)
  const macros = readConfluence(page)
  const struck = markStruck(page)
  raiseLetters(page)
  // after the words that nobody sees: a picture often stands where letters have no size
  if (picture) sayPictures(page, picture)
  if (mail) unwrapLayout(page)
  prepare(page)
  const markdown = renderMarks(htmlToMarkdown(page))
  const notes: ReadingNote[] = []
  if (struck > 0) notes.push({ code: 'struck_text', count: struck, places: [] })
  if (hidden > 0) notes.push({ code: 'hidden_text', count: hidden, places: [] })
  if (macros.length > 0) {
    const names = [...new Set(macros)].map((name) => ({ name, times: macros.filter((m) => m === name).length }))
    notes.push({ code: 'macros', count: names.length, places: names.map(({ name, times }) => (times > 1 ? `${name} (${times} times)` : name)) })
  }
  return { markdown, notes }
}
