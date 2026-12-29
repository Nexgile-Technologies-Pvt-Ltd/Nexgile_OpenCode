/**
 * The page that another program puts on the clipboard, put right before the editor reads it (EDT-5). `pasted-html.ts` does what can be done on
 * the string; this works on the page itself, because it needs its structure:
 *
 * - **What nobody saw does not come along.** Hidden text of Word, its comments, the words that somebody deleted with "Track changes" on,
 *   and the hidden rows and columns of a spreadsheet are all in the HTML. They would stand in the document as its own text, for everybody.
 * - **A form that only the style sheet knows** is written on the words. Excel says "bold" and "hidden" with a class, and the sheet stands in
 *   the head of the page. The bold of a whole heading or of a table's first row says nothing there: both are drawn so.
 * - **An address leads where it says.** Outlook, Teams, Google and Slack wrap a link in one of their own, and Outlook writes the reader's
 *   email address into it. The address inside is taken (`straightAddress`).
 * - **A value stays in its column.** Markdown has no joined cells: without the empty ones beside a joined cell, the next value of a row
 *   moved to the left, below another heading.
 * - **One cell is its text**, and one column is a paragraph for each row (in a list, an item for each), not a table.
 * - **Headings and lists of Word on the web**, which are paragraphs with a role and a list of its own for each item, and the lists of
 *   Slack, which are one after the other with a depth.
 * - **Confluence and Jira**: a date and the title of an expand are no text there but attributes, and tasks have a state.
 * - **A space is a space.** A browser writes the space beside a bold word or a link as one that does not break, in an element of its own.
 *   ProseMirror takes back what the same browser wrote, not what came from another one (Safari, Mail and Notes on a Mac, read by Chrome).
 * - A formula of a web page is there twice (KaTeX); its source is taken once. Quotation marks that a browser draws (`<q>`), the caption of a
 *   table, the terms of a list of definitions and the text somebody marked keep what they say.
 */

import { straightAddress } from '@nexgile/ui/straight-address'

export interface TidyPage {
  html: string
  /** Text was left out that the program hides: comments, hidden text, deleted words, hidden rows or columns. */
  leftOut: boolean
}

/** The kind of list the caret is in, or null. */
export type ListAround = 'ul' | 'ol' | null

const isBlank = (text: string | null): boolean => !text || /^[\s\u00a0\u200b]*$/.test(text)
const styleOf = (element: Element): string => (element.getAttribute('style') ?? '').toLowerCase()
const HIDDEN = /(?:^|[;\s])display\s*:\s*none|mso-hide\s*:\s*all/
const isHidden = (element: Element): boolean => element.hasAttribute('hidden') || HIDDEN.test(styleOf(element))

/** What a style sheet can say that is kept, or that hides the words. */
const SAYS = [['display'], ['font-weight'], ['font-style'], ['text-decoration', 'text-decoration-line'], ['vertical-align'], ['text-align'], ['white-space']] as const

/** The page's own style sheets, written on the elements they are for. The sheet of a page that is not shown has to be read here. */
function writeSheets(page: Document): void {
  const sheets = Array.from(page.querySelectorAll('style'))
  if (sheets.length === 0) return
  const said = new Map<Element, string>()
  for (const sheet of sheets) {
    const rules = new CSSStyleSheet()
    rules.replaceSync(sheet.textContent)
    sheet.remove()
    for (const rule of rules.cssRules) {
      if (!(rule instanceof CSSStyleRule)) continue
      const says = SAYS.map(([name, read = name]) => [name, rule.style.getPropertyValue(read)]).filter(([, value]) => value).map(([name, value]) => `${name}:${value};`).join('')
      if (says === '') continue
      for (const element of page.body.querySelectorAll(rule.selectorText)) said.set(element, (said.get(element) ?? '') + says)
    }
  }
  // what an element says itself counts more, so it stands last
  for (const [element, says] of said) element.setAttribute('style', says + (element.getAttribute('style') ?? ''))
}

function withoutBold(element: Element): void {
  for (const bold of element.querySelectorAll('b, strong')) unwrap(bold)
  for (const styled of [element, ...element.querySelectorAll('[style]')]) {
    const style = styled.getAttribute('style')
    if (style && /font-weight/i.test(style)) styled.setAttribute('style', style.replace(/(?<=^|;)\s*font-weight\s*:[^;]*;?/gi, ''))
  }
}

function rename(element: Element, name: string): HTMLElement {
  const made = element.ownerDocument.createElement(name)
  for (const kept of ['data-pm-slice', 'start', 'dir']) if (element.hasAttribute(kept)) made.setAttribute(kept, element.getAttribute(kept)!)
  made.append(...Array.from(element.childNodes))
  element.replaceWith(made)
  return made
}

function unwrap(element: Element): void {
  element.replaceWith(...Array.from(element.childNodes))
}

/** The rows of this table, not of one inside a cell. */
const rowsOf = (table: Element): Element[] => Array.from(table.querySelectorAll('tr')).filter(row => row.closest('table') === table)
const cellsOf = (row: Element): Element[] => Array.from(row.children).filter(cell => /^t[dh]$/i.test(cell.tagName))

/** More places than this are no table that a person copied; such a one is read as it is. */
const MAX_PLACES = 60_000

const spanOf = (cell: Element, name: 'colspan' | 'rowspan'): number => Math.max(1, Math.min(1_000, Number(cell.getAttribute(name)) || 1))

/** One cell for each place of the table that is shown; true when hidden text was left out. */
function evenTable(table: Element): boolean {
  const caption = Array.from(table.children).find(child => child.tagName === 'CAPTION')
  if (caption) {
    if (!isBlank(caption.textContent)) table.before(rename(caption, 'p'))
    else caption.remove()
  }
  const hiddenColumns: boolean[] = []
  for (const col of table.querySelectorAll('col')) {
    if (col.closest('table') !== table) continue
    for (let i = Math.max(1, Math.min(1_000, Number(col.getAttribute('span')) || 1)); i > 0; i -= 1) hiddenColumns.push(isHidden(col))
  }
  const anyColumnHidden = hiddenColumns.includes(true)
  const rows = rowsOf(table)
  let leftOut = false
  const leave = (element: Element) => {
    leftOut ||= !isBlank(element.textContent)
  }
  if (!anyColumnHidden) {
    // a cell that takes no place, as a browser draws it; where columns are hidden, their cells are, and keep the count of the others
    for (const cell of rows.flatMap(cellsOf)) {
      if (!isHidden(cell)) continue
      leave(cell)
      cell.remove()
    }
  }
  const spans = rows.some(row => cellsOf(row).some(cell => spanOf(cell, 'colspan') > 1 || spanOf(cell, 'rowspan') > 1))
  const hiddenRows = rows.map(row => isHidden(row) || (row.parentElement !== null && row.parentElement !== table && isHidden(row.parentElement)))
  if (!anyColumnHidden && !spans && !hiddenRows.includes(true)) return leftOut

  const places: Array<Array<Element | undefined>> = rows.map(() => [])
  let count = 0
  let width = 0
  for (const [r, row] of rows.entries()) {
    let c = 0
    for (const cell of cellsOf(row)) {
      while (places[r]![c]) c += 1
      const down = Math.min(spanOf(cell, 'rowspan'), rows.length - r)
      const right = spanOf(cell, 'colspan')
      count += down * right
      if (count > MAX_PLACES) return leftOut
      for (let i = 0; i < down; i += 1) for (let j = 0; j < right; j += 1) places[r + i]![c + j] ??= cell
      c += right
      width = Math.max(width, c)
    }
  }
  const placed = new Set<Element>()
  const columns: number[] = []
  for (let c = 0; c < width; c += 1) {
    const before = columns.at(-1)
    // the end of a wide joined cell with nothing of its own below or above it is no column
    if (!hiddenColumns[c] && rows.some((_, r) => places[r]![c] !== undefined && (before === undefined || places[r]![c] !== places[r]![before]))) columns.push(c)
  }
  for (const [r, row] of rows.entries()) {
    if (hiddenRows[r]) continue
    const cells = columns.map(c => {
      const cell = places[r]![c]
      if (cell && !placed.has(cell) && !(anyColumnHidden && isHidden(cell))) {
        placed.add(cell)
        cell.removeAttribute('colspan')
        cell.removeAttribute('rowspan')
        return cell
      }
      return row.ownerDocument.createElement(cell?.tagName ?? 'td')
    })
    row.replaceChildren(...cells)
  }
  for (const cell of new Set(places.flat())) if (cell && !placed.has(cell)) leave(cell)
  for (const [r, row] of rows.entries()) if (hiddenRows[r]) row.remove()
  return leftOut
}

/** A table of one column that is all there is: its text, a paragraph or an item of the list for each row. */
function columnAsText(body: HTMLElement, into: ListAround): void {
  const table = body.querySelector('table')
  if (!table || body.querySelectorAll('table').length !== 1 || body.querySelector('[data-pm-slice]')) return
  const rows = rowsOf(table).filter(row => !isBlank(row.textContent) || row.querySelector('img'))
  if (rows.length === 0 || rows.some(row => cellsOf(row).length !== 1)) return
  const around = body.cloneNode(true) as HTMLElement
  for (const element of around.querySelectorAll('table, style')) element.remove()
  if (!isBlank(around.textContent) || around.querySelector('img')) return
  const document = body.ownerDocument
  const blocks = rows.map(row => {
    const cell = cellsOf(row)[0]!
    if (cell.querySelector('p, div, ul, ol, h1, h2, h3, h4, h5, h6, pre')) return Array.from(cell.childNodes)
    const paragraph = document.createElement('p')
    // the formats of a cell are the sheet's, but bold and the like say something
    paragraph.setAttribute('style', cell.getAttribute('style') ?? '')
    paragraph.className = cell.className
    paragraph.append(...Array.from(cell.childNodes))
    return [paragraph]
  })
  if (into && rows.length > 1) {
    const list = document.createElement(into)
    for (const block of blocks) {
      const item = document.createElement('li')
      item.append(...block)
      list.append(item)
    }
    table.replaceWith(list)
  } else table.replaceWith(...blocks.flat())
}

/** The depth of a list's item that stands in a list of its own: Word on the web writes it on the item, Slack on the list. */
function depthOf(item: Element): number | null {
  const own = item.getAttribute('data-aria-level')
  if (own) return Number(own) || 1
  const list = item.parentElement?.getAttribute('data-indent')
  return list === null || list === undefined ? null : Number(list) + 1
}

/** Lists that follow each other, each with its depth, as one list with the deeper ones in it. */
function nestLists(body: HTMLElement): void {
  const boxOf = (list: Element): Element => {
    const parent = list.parentElement
    return parent && parent !== body && parent.tagName === 'DIV' && parent.childElementCount === 1 ? parent : list
  }
  const after = (box: Element): Element | null => {
    let next = box.nextSibling
    while (next && next.nodeType !== 1 && isBlank(next.textContent)) next = next.nextSibling
    return next?.nodeType === 1 ? (next as Element) : null
  }
  const listIn = (box: Element | null): Element | null => {
    const list = box && (/^[UO]L$/.test(box.tagName) ? box : box.childElementCount === 1 && /^[UO]L$/.test(box.firstElementChild!.tagName) ? box.firstElementChild : null)
    const first = list?.querySelector(':scope > li')
    return first && depthOf(first) !== null ? list! : null
  }
  const done = new Set<Element>()
  for (const list of Array.from(body.querySelectorAll('ul, ol'))) {
    if (done.has(list) || !body.contains(list) || !listIn(list)) continue
    const run: Element[] = [list]
    for (let next = listIn(after(boxOf(list))); next; next = listIn(after(boxOf(next)))) run.push(next)
    for (const one of run) done.add(one)
    const items = run.flatMap(one => Array.from(one.children).filter(child => child.tagName === 'LI'))
    if (run.length === 1 && items.every(item => depthOf(item) === depthOf(items[0]!))) continue
    const open: Array<{ depth: number; list: HTMLElement }> = []
    const roots: HTMLElement[] = []
    for (const item of items) {
      const depth = depthOf(item) ?? 1
      const tag = item.parentElement!.tagName
      const start = item.parentElement!.getAttribute('start')
      while (open.length > 1 && open.at(-1)!.depth > depth) open.pop()
      let top = open.at(-1)
      if (!top || (top.depth === depth && top.list.tagName !== tag) || (top.depth > depth && open.length === 1)) {
        if (top) open.pop()
        const made = body.ownerDocument.createElement(tag)
        if (tag === 'OL' && start && start !== '1') made.setAttribute('start', start)
        const parent = open.at(-1)
        if (parent) (parent.list.lastElementChild ?? parent.list).append(made)
        else roots.push(made)
        top = { depth, list: made }
        open.push(top)
      } else if (top.depth < depth) {
        const made = body.ownerDocument.createElement(tag)
        ;(top.list.lastElementChild ?? top.list).append(made)
        top = { depth, list: made }
        open.push(top)
      }
      top.list.append(item)
    }
    const boxes = run.map(boxOf)
    boxes[0]!.before(...roots)
    for (const box of boxes) box.remove()
  }
}

/** A box in front of a line, as Word, a mail or the documents of ours in another program have it; `◐` is begun and not done. */
const BOX_SIGN = /^\s*([☐☑☒🗹◐])[\s\u00a0\u200b\ufe0e\ufe0f]*/u
const LINE_SIGN = /^\s*(?:•|(\d{1,9})[.)])[\s\u00a0]+/

/** Lines that start with a box as tasks, with the points and the tasks that stand deeper below them. */
function boxLines(body: HTMLElement): void {
  const firstText = (line: Element): Text | null => {
    const walker = body.ownerDocument.createTreeWalker(line, NodeFilter.SHOW_TEXT)
    let text = walker.nextNode() as Text | null
    while (text && isBlank(text.nodeValue)) text = walker.nextNode() as Text | null
    return text
  }
  const depthOfLine = (line: Element): number => Math.round(Number(/(?:^|;)\s*margin(?:-left\s*:|\s*:(?:\s*[\d.a-z]+){3})\s*([\d.]+)px/.exec(styleOf(line))?.[1] ?? 0) / 24)
  // the box of a line, as Markdown writes it; the bullet that our own copy has in its place goes
  const readSign = (line: Element) => {
    const text = firstText(line)
    if (!text) return
    const written = text.nodeValue ?? ''
    const box = BOX_SIGN.exec(written)
    text.nodeValue = box ? (/[☑☒🗹]/u.test(box[1]!) ? '[x] ' : '[ ] ') + written.slice(box[0].length) : written.replace(/^\s*•[\s\u00a0]+/, '')
  }
  for (const item of body.querySelectorAll('li')) if (BOX_SIGN.test(firstText(item)?.nodeValue ?? '')) readSign(item)
  for (const start of Array.from(body.querySelectorAll('p'))) {
    if (!body.contains(start) || start.closest('td, th, li') || !BOX_SIGN.test(firstText(start)?.nodeValue ?? '')) continue
    const run: Element[] = [start]
    for (let next = start.nextElementSibling; next?.tagName === 'P'; next = next.nextElementSibling) {
      const text = firstText(next)?.nodeValue ?? ''
      if (!BOX_SIGN.test(text) && !(LINE_SIGN.test(text) && depthOfLine(next) > depthOfLine(start))) break
      run.push(next)
    }
    const root = body.ownerDocument.createElement('ul')
    start.before(root)
    const open = [{ depth: depthOfLine(start), list: root }]
    for (const line of run) {
      const depth = depthOfLine(line)
      while (open.length > 1 && open.at(-1)!.depth > depth) open.pop()
      if (open.at(-1)!.depth < depth && open.at(-1)!.list.lastElementChild) {
        const list = body.ownerDocument.createElement('ul')
        open.at(-1)!.list.lastElementChild!.append(list)
        open.push({ depth, list })
      }
      readSign(line)
      const item = body.ownerDocument.createElement('li')
      const paragraph = body.ownerDocument.createElement('p')
      paragraph.append(...Array.from(line.childNodes))
      item.append(paragraph)
      line.remove()
      open.at(-1)!.list.append(item)
    }
  }
}

const TEX = 'annotation[encoding="application/x-tex"]'

/** The source of a formula, once: as text while it reads as text, else as code. */
function formula(element: Element, tex: string): void {
  const source = tex.trim().replace(/^\{\\displaystyle\s*([\s\S]*)\}$/, '$1').trim()
  const document = element.ownerDocument
  if (!/[\\{}]/.test(source)) return element.replaceWith(document.createTextNode(source))
  const code = document.createElement('code')
  code.textContent = source
  element.replaceWith(code)
}

/** Slack's picture of an emoji: its character is in the name of the file, `1f389.png`. */
function emojiOf(image: Element): string {
  const points = /\/([0-9a-f]{4,6}(?:-[0-9a-f]{4,6})*)(?:@2x)?\.png/i.exec(image.getAttribute('src') ?? '')?.[1]
  const named = image.getAttribute('data-stringify-emoji') ?? ''
  if (!points) return named
  try {
    return String.fromCodePoint(...points.split('-').map(point => Number.parseInt(point, 16)))
  } catch {
    return named
  }
}

/** What Word, Excel, Google Docs and Word on the web leave as a line without words between two others. */
function emptyLines(body: HTMLElement): void {
  const isWord = body.querySelector('[class*="Mso"], .EOP') !== null
  const isDocs = body.querySelector('[id^="docs-internal-guid"]')
  if (isWord) for (const paragraph of body.querySelectorAll('p')) if (isBlank(paragraph.textContent) && !paragraph.querySelector('img, br') && !paragraph.closest('td, th, li')) paragraph.remove()
  if (isDocs) for (const line of isDocs.querySelectorAll(':scope > br')) line.remove()
}

/** First tags that only stand in a table: the editor's reader puts them in one, a page of their own would lose them. */
const PART_OF_TABLE = /^(?:\s*<(?:meta\b[^>]*|!--[\s\S]*?--)>)*\s*<(?:t[dhr]|tbody|thead|tfoot|caption|col|colgroup)\b/i

/**
 * The page of a paste, put right; see the file's comment. `into`: the kind of list the caret is in, or `table`, whose cells take the
 * cells of a sheet.
 */
export function tidyPage(html: string, into: ListAround | 'table' = null): TidyPage {
  if (!html.includes('<') || typeof DOMParser === 'undefined' || PART_OF_TABLE.test(html)) return { html, leftOut: false }
  // a page of its own that runs nothing and fetches nothing, as ProseMirror reads one
  const page = new DOMParser().parseFromString(html, 'text/html')
  const { body } = page
  writeSheets(page)
  let leftOut = false
  const leave = (elements: Iterable<Element>) => {
    for (const element of elements) {
      // a field code of Word and the marks of its table of contents are nobody's words
      if (!isBlank(element.textContent) && !/mso-hide\s*:\s*screen/.test(styleOf(element)) && element.closest('[class*="MsoToc"]') === null) leftOut = true
      element.remove()
    }
  }

  for (const table of body.querySelectorAll('table')) if (evenTable(table)) leftOut = true
  leave(Array.from(body.querySelectorAll('*')).filter(element => !['COL', 'STYLE', 'IMG'].includes(element.tagName) && isHidden(element)))
  leave(body.querySelectorAll('[style*="mso-element:comment-list"], .msoDel, del[datetime], del[cite]'))
  for (const mark of body.querySelectorAll('.MsoCommentReference, .msocomanchor')) mark.remove()

  for (const footnotes of body.querySelectorAll('[style*="mso-element:footnote-list"], [style*="mso-element:endnote-list"]')) for (const line of footnotes.querySelectorAll(':scope > hr, :scope > br')) line.remove()
  for (const link of body.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href')!
    // a place in the file that it was copied from
    if (/^#(?:_|ftnt|sdfootnote|sdendnote|cmnt)/i.test(href)) unwrap(link)
    else {
      const original = link.getAttribute('originalsrc') ?? ''
      const straight = /^https?:/i.test(original) ? original : straightAddress(href)
      if (straight === href) continue
      if (link.textContent.trim() === href) link.textContent = straight
      link.setAttribute('href', straight)
    }
  }

  // Safari and the programs of a Mac name it, for one space or several; Chrome's has no name and is always one
  for (const space of body.querySelectorAll('span.Apple-converted-space')) if (isBlank(space.textContent)) space.replaceWith(space.textContent.replace(/\u00a0/g, ' '))
  for (const space of body.querySelectorAll('span')) if (space.attributes.length === 0 && space.childElementCount === 0 && space.textContent === '\u00a0') space.replaceWith(' ')
  // the words before and after such a space are one text again: the sign of a line is read with it below
  body.normalize()
  for (const end of body.querySelectorAll('.EOP')) if (isBlank(end.textContent)) end.remove()
  for (const heading of body.querySelectorAll('p[role="heading"][aria-level]')) rename(heading, `h${Math.max(1, Math.min(6, Number(heading.getAttribute('aria-level')) || 1))}`)
  nestLists(body)
  emptyLines(body)
  boxLines(body)

  for (const image of body.querySelectorAll('img[data-stringify-emoji]')) image.replaceWith(body.ownerDocument.createTextNode(emojiOf(image)))
  for (const icon of body.querySelectorAll('.ak-editor-panel__icon')) icon.remove()
  for (const date of body.querySelectorAll('[data-node-type="date"]')) {
    const at = new Date(Number(date.getAttribute('data-timestamp') ?? date.getAttribute('timestamp') ?? Number.NaN))
    if (!Number.isNaN(at.getTime()) && /^\s*\d*\s*$/.test(date.textContent)) date.textContent = at.toISOString().slice(0, 10)
  }
  for (const emoji of body.querySelectorAll('[data-emoji-short-name]')) if (isBlank(emoji.textContent)) emoji.textContent = emoji.getAttribute('data-emoji-text') || emoji.getAttribute('data-emoji-short-name')
  for (const expand of body.querySelectorAll('[data-node-type="expand"][data-title], [data-node-type="nestedExpand"][data-title]')) {
    if (isBlank(expand.getAttribute('data-title'))) continue
    const title = body.ownerDocument.createElement('p')
    title.append(Object.assign(body.ownerDocument.createElement('strong'), { textContent: expand.getAttribute('data-title') }))
    expand.prepend(title)
  }
  for (const tasks of body.querySelectorAll('[data-node-type="actionList"]')) rename(tasks, 'ul')
  for (const task of body.querySelectorAll('[data-task-state]')) {
    const item = rename(task, 'li')
    const text = item.querySelector('p') ?? item
    text.prepend(task.getAttribute('data-task-state') === 'DONE' ? '[x] ' : '[ ] ')
  }
  for (const decisions of body.querySelectorAll('ol[data-node-type="decisionList"]')) rename(decisions, 'ul')

  for (const katex of body.querySelectorAll('.katex')) {
    const tex = katex.querySelector(TEX)?.textContent
    if (tex) formula(katex, tex)
  }
  for (const math of body.querySelectorAll('math')) {
    const tex = math.getAttribute('alttext') ?? math.querySelector(TEX)?.textContent
    if (tex) formula(math, tex)
  }
  // the bar above a block of code in the chat of an AI: its language, and "Copy code"
  for (const block of body.querySelectorAll('pre')) {
    const codes = block.querySelectorAll('code')
    if (codes.length === 1 && block.querySelector('button')) block.replaceChildren(codes[0]!)
  }
  for (const quote of body.querySelectorAll('q')) if (!/^\s*["“„«‚']/.test(quote.textContent)) quote.replaceWith('“', ...Array.from(quote.childNodes), '”')
  for (const term of body.querySelectorAll('dt')) {
    const strong = body.ownerDocument.createElement('strong')
    strong.append(...Array.from(term.childNodes))
    const line = rename(term, 'p')
    if (!isBlank(strong.textContent)) line.append(strong)
  }
  // what somebody marked with a colour in Word or Google Docs
  const isDocs = body.querySelector('[id^="docs-internal-guid"]') !== null
  for (const span of body.querySelectorAll('span[style]')) {
    const style = styleOf(span)
    const marked = /mso-highlight\s*:\s*(?!none)/.test(style) || (isDocs && /background-color\s*:\s*(?!transparent|#fff(?:fff)?\b|white|inherit|initial)/.test(style))
    if (!marked || isBlank(span.textContent) || span.closest('mark')) continue
    const mark = body.ownerDocument.createElement('mark')
    span.replaceWith(mark)
    mark.append(span)
  }
  // several points in one cell, which is one line of the table
  for (const item of body.querySelectorAll('td li, th li')) if ((item.parentElement?.childElementCount ?? 0) > 1) (item.querySelector('p') ?? item).prepend('• ')
  if (into !== 'table') {
    columnAsText(body, into)
    // a document of ours comes back as it was
    if (!body.querySelector('[data-pm-slice]')) for (const head of [...body.querySelectorAll('h1, h2, h3, h4, h5, h6'), ...Array.from(body.querySelectorAll('table')).flatMap(table => rowsOf(table).slice(0, 1))]) withoutBold(head)
  }
  return { html: body.innerHTML, leftOut }
}
