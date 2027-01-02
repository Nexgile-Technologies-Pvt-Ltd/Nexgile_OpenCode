/**
 * What another program gets of a part of a page that somebody marks and copies, or that a Copy button gives.
 *
 * A browser copies the looks along: the colour of the letters and of the page behind them, in every line. So an answer that was marked in the dark
 * theme arrived in a mail as black bars, its table as black letters on black, and its diagram as black boxes. And its plain text has no number of a
 * step and no box of a task.
 *
 * Here another program gets what a text is made of and none of our looks: headings, lists with their numbers, tables with lines, code, links that lead
 * somewhere. It gives them the looks of the place where they arrive. What nobody can mark (the word over a block of code, a button) does not come along.
 * The plain text is the browser's own, or, where there are lists, one with their numbers, points and boxes.
 *
 * Fields and editors copy by themselves, as ever.
 */
import { outOfItsPlace } from './from-right'
import { SIGN, tableElsewhere, textOf } from './page-elsewhere'
import { SAME_CELL, sheetPage } from './sheet-cell'
import { isTypedIn } from './typed-in'

/** On a part of the page that is drawn from a text, such as a diagram: that text, which is what others can read. */
export const DRAWN_FROM = 'data-drawn-from'

/** More than this is left to the browser: to look at each part of it would hold the page. */
const MOST_PARTS = 60_000

const INLINE = new Set(['A', 'B', 'CODE', 'DEL', 'EM', 'I', 'KBD', 'MARK', 'S', 'STRONG', 'SUB', 'SUP', 'U'])
const BLOCKS = new Set(['BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'PRE', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR'])
const LEFT_OUT = new Set(['AUDIO', 'CANVAS', 'IFRAME', 'NOSCRIPT', 'OBJECT', 'SCRIPT', 'SELECT', 'STYLE', 'SVG', 'TEMPLATE', 'TEXTAREA', 'VIDEO'])
const CELLS = new Set(['TD', 'TH'])
/** Where words go on in their line: a block in there would end it. */
const ONE_LINE = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'PRE', ...INLINE])

interface Around {
  /** Nobody can mark this: it is left out. */
  isOff: boolean
  isCode: boolean
  isLine: boolean
}

interface Marked {
  page: Document
  range: Range
  /** The table of which only a part is marked, over more than one row: a cell before the part keeps its place, empty. */
  hasRows: boolean
  /** A diagram or a formula was among it: the page has other words for it than the ones that it was written with. */
  hasDrawn: boolean
}

const startsWithPre = (style: CSSStyleDeclaration): boolean => /^(?:pre|break-spaces)/.test(style.whiteSpace)

/** The words of `node` that are marked. */
function wordsIn(node: Text, range: Range): string {
  const from = node === range.startContainer ? range.startOffset : 0
  const to = node === range.endContainer ? range.endOffset : node.length
  return outOfItsPlace(node.data.slice(from, to))
}

/** Words whose breaks and spaces are seen, outside of a block of code: a page would make one space of them. */
function asDrawn(page: Document, words: string): Node[] {
  const spaced = words.replace(/\t/g, '    ').replace(/^ | {2,}|(?<=\n) /g, (spaces) => '\u00a0'.repeat(spaces.length))
  return spaced.split('\n').flatMap((line, i) => [...(i === 0 ? [] : [page.createElement('br')]), ...(line === '' ? [] : [page.createTextNode(line)])])
}

/** The address of a link for somebody who is not on this page; null when it leads nowhere there, as that of a file of the workspace (`Markdown`). */
function addressOf(link: Element): string | null {
  const href = link.getAttribute('href')
  if (!href || href.startsWith('#') || link.hasAttribute('data-opens-file')) return null
  try {
    const url = new URL(href, link.ownerDocument.location.href)
    return /^(?:https?|mailto|tel):$/.test(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

/** Where the words of a cell stand, in the words that every program knows. */
function sideOf({ textAlign, direction }: CSSStyleDeclaration): string {
  if (/^(?:right|center)$/.test(textAlign)) return textAlign
  return (textAlign === 'end') === (direction === 'rtl') || textAlign === 'left' ? 'left' : 'right'
}

/** A block of code as every page writes it, which is how other programs know one. */
function codeOf(page: Document, words: ReadonlyArray<Node | string>): Element {
  const block = page.createElement('pre')
  const code = page.createElement('code')
  code.append(...words)
  block.append(code)
  return block
}

const isEmpty = (made: Element): boolean => made.textContent!.trim() === '' && !made.querySelector('br, hr, img')

function childrenOf(node: Node, marked: Marked, around: Around): Node[] {
  return Array.from(node.childNodes).flatMap((child) => partOf(child, marked, around))
}

/** A list with its points or numbers, or, where it has none on the page, its lines. */
function listOf(list: Element, marked: Marked, around: Around): Node[] {
  const { page, range } = marked
  const items = Array.from(list.children)
  const first = Math.max(0, items.findIndex((item) => range.intersectsNode(item)))
  const made = page.createElement(list.tagName)
  if (list.tagName === 'OL') {
    const start = (Number(list.getAttribute('start')) || 1) + first
    if (start !== 1) made.setAttribute('start', String(start))
  }
  const lines: Node[] = []
  let hasSigns = false
  for (const item of items.slice(first)) {
    if (!range.intersectsNode(item)) continue
    const box = item.querySelector<HTMLInputElement>(':scope > input[type="checkbox"], :scope > p:first-child > input[type="checkbox"]')
    const isPlain = box !== null || getComputedStyle(item).listStyleType === 'none'
    const content = childrenOf(item, marked, around)
    const line = page.createElement(isPlain ? 'p' : 'li')
    line.append(...content)
    if (isEmpty(line)) continue
    if (isPlain) {
      hasSigns = true
      if (box) {
        line.setAttribute(SIGN, box.checked ? '- [x]' : '- [ ]')
        line.prepend(box.checked ? '☑ ' : '☐ ')
        line.setAttribute('style', 'margin:0')
      }
    }
    lines.push(...(isPlain && !box ? content : [line]))
  }
  if (hasSigns) return lines
  if (lines.length === 0) return []
  made.append(...lines)
  return [made]
}

function partOf(node: Node, marked: Marked, around: Around): Node[] {
  const { page, range } = marked
  if (!range.intersectsNode(node)) return []
  if (node.nodeType === Node.TEXT_NODE) {
    if (around.isOff) return []
    const words = wordsIn(node as Text, range)
    if (words === '') return []
    if (around.isCode) return [page.createTextNode(words)]
    const parent = node.parentElement
    return parent && /[\n\t]| {2}|^ /.test(words) && startsWithPre(getComputedStyle(parent)) ? asDrawn(page, words) : [page.createTextNode(words)]
  }
  if (!(node instanceof Element)) return []
  const tag = node.tagName.toUpperCase()
  const source = node.getAttribute(DRAWN_FROM)
  if (source !== null) {
    marked.hasDrawn = true
    return [codeOf(page, [source])]
  }
  if (LEFT_OUT.has(tag) || node.classList.contains('sr-only')) return []
  // a formula is there twice, once for the eyes and once for a screen reader: what was written is the one that others can read
  const formula = node.classList.contains('katex') ? node.querySelector('annotation[encoding="application/x-tex"]')?.textContent : undefined
  if (formula) {
    marked.hasDrawn = true
    return around.isOff ? [] : [page.createTextNode(`$$${formula}$$`)]
  }
  if (tag === 'BR' || tag === 'HR') return around.isOff ? [] : [page.createElement(tag)]
  const style = getComputedStyle(node)
  if (style.display === 'none') return []
  const select = style.userSelect || style.webkitUserSelect
  const isOff = select === 'none' || (select === 'auto' && around.isOff)
  if (tag === 'IMG') {
    const from = node.getAttribute('src') ?? ''
    const words = node.getAttribute('alt')?.trim() ?? ''
    if (isOff) return []
    if (!/^https:/i.test(from) || new URL(from).origin === node.ownerDocument.location.origin) return words ? [page.createTextNode(words)] : []
    const picture = page.createElement('img')
    picture.setAttribute('src', from)
    if (words) picture.setAttribute('alt', words)
    return [picture]
  }
  if (tag === 'UL' || tag === 'OL') return listOf(node, marked, { ...around, isOff })
  const isInline = INLINE.has(tag)
  const isCode = around.isCode || tag === 'PRE'
  const content = childrenOf(node, marked, { isOff, isCode, isLine: around.isLine || ONE_LINE.has(tag) })
  if (isInline || BLOCKS.has(tag)) {
    // the parts of a block of code have colours and nothing else to say
    if (around.isCode) return content
    const made = tag === 'PRE' ? codeOf(page, content) : page.createElement(tag)
    if (tag !== 'PRE') made.append(...content)
    if (node.getAttribute('dir') === 'rtl') made.setAttribute('dir', 'rtl')
    if (tag === 'A') {
      const address = addressOf(node)
      if (address === null) return content
      made.setAttribute('href', address)
    }
    if (CELLS.has(tag)) {
      for (const name of ['colspan', 'rowspan']) if (node.hasAttribute(name)) made.setAttribute(name, node.getAttribute(name)!)
      const side = sideOf(style)
      if (side !== 'left') made.setAttribute('data-align', side)
      return [made]
    }
    if (tag === 'TR') {
      const before = Array.from(node.children).findIndex((cell) => range.intersectsNode(cell))
      if (marked.hasRows && before > 0) made.prepend(...Array.from({ length: before }, () => page.createElement('td')))
    }
    return isEmpty(made) && tag !== 'TR' ? [] : [made]
  }
  if (content.length === 0 || around.isLine || /^(?:inline|contents|none)/.test(style.display)) return content
  // the boxes around a text are ours; a line of its own stays one
  if (content.every((one) => one instanceof Element && !INLINE.has(one.tagName) && one.tagName !== 'BR' && one.tagName !== 'IMG')) return content
  const made = page.createElement('div')
  made.append(...content)
  return isEmpty(made) ? [] : [made]
}

/**
 * Spaces and breaks as a page shows them: one within a line, and none at its beginning and its end. The plain text would have empty lines of them. Words
 * of one line keep the space at their edge, which the page where they arrive would leave out.
 */
function withoutGaps(body: HTMLElement): void {
  const isOneLine = Array.from(body.children).every((child) => INLINE.has(child.nodeName) || child.nodeName === 'IMG')
  const texts: Text[] = []
  let isStart = !isOneLine
  const endLine = () => {
    const last = texts.at(-1)
    if (last) last.data = last.data.replace(/ $/, '')
    texts.length = 0
    isStart = true
  }
  const walk = (node: Node): void => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        const words = (child as Text).data.replace(/[ \t\r\n]+/g, ' ')
        const text = isStart && words.startsWith(' ') ? words.slice(1) : words
        ;(child as Text).data = text
        if (text === '') continue
        isStart = text.endsWith(' ')
        texts.push(child as Text)
      } else if (child.nodeName === 'IMG') isStart = false
      else if (child.nodeName === 'PRE') endLine()
      else if (INLINE.has(child.nodeName)) walk(child)
      else {
        endLine()
        walk(child)
        endLine()
      }
    }
  }
  walk(body)
  if (!isOneLine) endLine()
  else if (texts.length > 0) {
    const first = texts[0]!
    const last = texts.at(-1)!
    if (first.data.startsWith(' ')) first.data = `\u00a0${first.data.slice(1)}`
    if (last.data.endsWith(' ')) last.data = `${last.data.slice(0, -1)}\u00a0`
  }
}

/** The sign between the thousands in the language of the page. */
export function groupsOf(page: Document): string {
  try {
    return new Intl.NumberFormat(page.documentElement.lang || undefined).format(12_345).charAt(2)
  } catch {
    return ','
  }
}

export interface CopiedPart {
  html: string
  /** The plain text, where the browser's own would lose something of it: the numbers of a list, the boxes of tasks. */
  text: string | null
}

/** The marked part as another program gets it; null where nothing is marked that has words. */
export function copiedPart(range: Range): CopiedPart | null {
  const shared = range.commonAncestorContainer
  let from = shared instanceof Element ? shared : shared.parentElement
  if (!from) return null
  const here = from.ownerDocument
  const page = here.implementation.createHTMLDocument('')
  const { body } = page
  // a row is nothing without its table, and lines of code are a block of code
  const whole = /^(?:THEAD|TBODY|TFOOT|TR)$/.test(from.tagName) ? from.closest('table') : /^(?:TABLE|UL|OL|PRE)$/.test(from.tagName) ? from : from.closest('pre') && range.toString().includes('\n') ? from.closest('pre') : null
  const marked: Marked = { page, range, hasRows: from.tagName !== 'TR', hasDrawn: false }
  const styleOf = getComputedStyle(from)
  const around: Around = { isOff: (styleOf.userSelect || styleOf.webkitUserSelect) === 'none', isCode: whole === null && from.closest('pre') !== null, isLine: false }
  if (whole) body.append(...partOf(whole, marked, around))
  else {
    // a few words keep what they are: bold, a link
    let content = from === here.body || !INLINE.has(from.tagName) ? childrenOf(from, marked, around) : partOf(from, marked, around)
    for (from = INLINE.has(from.tagName) ? from.parentElement : from; from && INLINE.has(from.tagName); from = from.parentElement) {
      const made = page.createElement(from.tagName)
      const address = from.tagName === 'A' ? addressOf(from) : null
      if (from.tagName === 'A' && address === null) continue
      if (address) made.setAttribute('href', address)
      made.append(...content)
      content = [made]
    }
    body.append(...content)
  }
  if (isEmpty(body)) return null
  withoutGaps(body)

  const text = marked.hasDrawn || body.querySelector(`ol, ul, [${SIGN}]`) ? textOf(body) : null
  for (const table of body.querySelectorAll('table')) tableElsewhere(table, groupsOf(here))
  for (const end of body.querySelectorAll(':is(td, th) br')) end.setAttribute('style', SAME_CELL)
  for (const element of body.querySelectorAll(`[${SIGN}], [data-align]`)) for (const name of [SIGN, 'data-align']) element.removeAttribute(name)
  return { html: body.querySelector('table') ? sheetPage(body.innerHTML) : body.innerHTML, text }
}

/** All of `element`, as if somebody had marked it. */
export function copiedWhole(element: Element): CopiedPart | null {
  const range = element.ownerDocument.createRange()
  range.selectNodeContents(element)
  return copiedPart(range)
}

const escaped = (text: string): string => text.replace(/[&<>]/g, (sign) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[sign]!)

/** A field copies what is marked in itself, which the page does not see. That it has the focus says nothing: a line above the message box can be marked. */
const isField = (element: EventTarget | undefined): boolean => element instanceof Element && isTypedIn(element) && !(element as HTMLElement).isContentEditable

/** Every copy of a marked part of the page goes out this way. Gives back what ends it. */
export function installCopiedPart(where: Document = document): () => void {
  const copy = (event: ClipboardEvent): void => {
    const pressed = event.composedPath()[0]
    const marked = where.getSelection()
    if (event.defaultPrevented || !event.clipboardData || !marked || isField(pressed)) return
    const give = (text: string, html: string) => {
      event.preventDefault()
      event.clipboardData!.setData('text/plain', text)
      event.clipboardData!.setData('text/html', html)
    }
    // a view of changed lines keeps them in a tree of its own, of which the page sees only the words
    const tree = pressed instanceof Node ? pressed.getRootNode() : where
    if (tree instanceof ShadowRoot) {
      if (pressed instanceof HTMLElement && pressed.isContentEditable) return
      const text = outOfItsPlace(((tree as ShadowRoot & { getSelection?(): Selection | null }).getSelection?.() ?? marked).toString())
      if (text !== '') give(text, `<pre><code>${escaped(text)}</code></pre>`)
      return
    }
    if (marked.isCollapsed || marked.rangeCount !== 1) return
    const range = marked.getRangeAt(0)
    const shared = range.commonAncestorContainer
    const inside = shared instanceof Element ? shared : shared.parentElement
    if (!inside || (inside as HTMLElement).isContentEditable || inside.getElementsByTagName('*').length > MOST_PARTS) return
    const part = copiedPart(range)
    if (part) give(part.text ?? outOfItsPlace(marked.toString()).replace(/\u00a0/g, ' '), part.html)
  }
  where.addEventListener('copy', copy)
  return () => where.removeEventListener('copy', copy)
}
