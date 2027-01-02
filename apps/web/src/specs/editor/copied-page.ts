/**
 * What another program gets of a part of a document (EDT-5): the page and the plain text of the clipboard, made from what the editor
 * serializes. That is written for the editor itself: a task has its number and its box in attributes, a table has no lines, a link leads to a
 * file of the repository. In Word, Outlook, Excel or a chat it lost them.
 *
 * - **A task** is a line with its box and its number, as it is drawn; what stands under it is indented.
 * - **A list** starts with the number that the first copied item has here: "criterion 3" is not the first one in a mail.
 * - **A table** has its lines and its alignment, and says to a spreadsheet which cell is a number and which a text (`sheet-cell.ts`); marked
 *   text has its colour, a line break is one.
 * - **A link** to a document or to code leads there; one that leads nowhere is its words. A picture of the document, which other programs
 *   cannot fetch without signing in, is a link to it.
 * - **The plain text** has the numbers, bullets and boxes, one line for each item, a tab between the cells of a row, and `~~` around struck
 *   words.
 *
 * The editor itself reads its own page, which `copy-out.ts` puts beside it, so a copy inside the documents loses nothing.
 */

import { SAME_CELL, sheetCell, sheetPage } from './sheet-cell'

export interface CopiedFrom {
  /** The number of the item in which the copied part starts, for each list around it, from the outermost. */
  numbers: readonly number[]
  /** The address for somebody who is not on this page; null when it leads nowhere. */
  addressOf(href: string): string | null
  /** The words of a picture that is only linked. */
  picture(words: string): string
  /** The word for a task that is optional. */
  optional: string
  /** What stands between the thousands in the reader's language: `,` in English, `.` in German. */
  groups: string
}

export interface CopiedPage {
  html: string
  text: string
}

const BOX: Record<string, { page: string; text: string }> = { ' ': { page: '☐', text: '[ ]' }, x: { page: '☑', text: '[x]' } }
/** Queued and in progress: begun, not done. */
const BEGUN = { page: '◐', text: '[-]' }

const LINE = '1px solid #bfbfbf'

/** The steps of two spaces (a tab counts four) with which a line of a plan is indented. */
const depthOf = (line: Element): number => Math.min(9, Math.floor((line.getAttribute('data-indent') ?? '').replace(/\t/g, '    ').length / 2))

/** On a line of a plan: what stands before its words in the plain text. */
const SIGN = 'data-sign'

export function copiedPage(raw: string, from: CopiedFrom): CopiedPage {
  const page = new DOMParser().parseFromString(raw, 'text/html')
  const { body } = page
  const make = (tag: string, style: string, ...content: Array<Node | string>): HTMLElement => {
    const made = page.createElement(tag)
    if (style) made.setAttribute('style', style)
    made.append(...content)
    return made
  }

  // the lists in which the part starts, one in the other
  const numbers = [...from.numbers]
  for (let first = body.firstElementChild; first && numbers.length > 0; first = first.firstElementChild) {
    if (first.tagName !== 'OL' && first.tagName !== 'UL') continue
    const number = numbers.shift()!
    if (first.tagName === 'OL') first.setAttribute('start', String(number))
  }

  for (const list of body.querySelectorAll('ul[data-type="spec-task-list"]')) {
    const lines = Array.from(list.children).map((line) => {
      const depth = depthOf(line)
      const indent = `margin:0 0 0 ${depth * 24}px`
      if (line.tagName !== 'LI') {
        line.setAttribute('style', indent)
        return line
      }
      const type = line.getAttribute('data-type')
      let sign = { page: '•', text: '-' }
      if (type === 'spec-task') {
        const box = BOX[(line.getAttribute('data-state') ?? ' ').toLowerCase()] ?? BEGUN
        const id = line.getAttribute('data-id')
        const number = id ? ` ${id.includes('.') ? id : `${id}.`}` : ''
        sign = { page: box.page + number, text: `- ${box.text}${number}` }
      } else {
        const marker = line.getAttribute('data-marker') ?? '-'
        if (/\d/.test(marker)) sign = { page: marker, text: marker }
      }
      const words = Array.from(line.childNodes)
      const made = make('p', indent, `${sign.page} `, ...(type === 'spec-meta' ? [make('i', '', ...words)] : words))
      if (line.getAttribute('data-optional') === 'true') made.append(` (${from.optional})`)
      made.setAttribute(SIGN, `${'  '.repeat(depth)}${sign.text}`)
      return made
    })
    list.replaceWith(...lines)
  }

  for (const table of body.querySelectorAll('table')) {
    table.setAttribute('border', '1')
    table.setAttribute('cellspacing', '0')
    table.setAttribute('cellpadding', '4')
    table.setAttribute('style', 'border-collapse:collapse')
    for (const cell of table.querySelectorAll('th, td')) {
      const align = cell.getAttribute('data-align')
      const sheet = sheetCell(wordsOf(cell), from.groups)
      for (const [name, value] of Object.entries(sheet.attributes)) cell.setAttribute(name, value)
      cell.setAttribute('style', `border:${LINE};padding:4px 8px;vertical-align:top;text-align:${align ?? 'left'}${cell.tagName === 'TH' ? ';font-weight:bold' : ''}${sheet.style}`)
      if (align) cell.setAttribute('align', align)
    }
  }
  // words of a suggestion, chosen by themselves, are those words (`suggestions/copy-plugin.ts`)
  for (const suggested of body.querySelectorAll('[data-suggestion-id]')) suggested.replaceWith(...Array.from(suggested.childNodes))
  for (const mark of body.querySelectorAll('mark')) mark.replaceWith(make('span', 'background-color:#fff2a8', ...Array.from(mark.childNodes)))
  for (const picture of body.querySelectorAll('img')) {
    const src = picture.getAttribute('src') ?? ''
    if (/^https:/i.test(src)) continue
    const link = make('a', '', from.picture((picture.getAttribute('alt') ?? '').trim()))
    link.setAttribute('href', src)
    picture.replaceWith(link)
  }
  for (const embed of body.querySelectorAll('[data-type="spec-embed"]')) {
    const link = make('a', '', embed.textContent)
    link.setAttribute('href', embed.getAttribute('data-href') ?? '')
    embed.replaceWith(make('p', '', link))
  }
  for (const link of body.querySelectorAll('a')) {
    const address = from.addressOf(link.getAttribute('href') ?? '')
    if (address === null) link.replaceWith(...Array.from(link.childNodes))
    else {
      for (const name of link.getAttributeNames()) link.removeAttribute(name)
      link.setAttribute('href', address)
    }
  }
  // a line that ends in the text is drawn as one, but a page joins it with the next
  const lines = page.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  const broken: Text[] = []
  for (let node = lines.nextNode(); node; node = lines.nextNode()) if (node.nodeValue?.includes('\n') && !node.parentElement?.closest('pre')) broken.push(node as Text)
  for (const text of broken) text.replaceWith(...(text.nodeValue ?? '').split('\n').flatMap((line, i) => (i === 0 ? [line] : [page.createElement('br'), line])))

  for (const end of body.querySelectorAll(':is(td, th) br')) end.setAttribute('style', SAME_CELL)

  const text = textOf(body)
  const languages = Array.from(body.querySelectorAll('pre[data-info] > code')).map((code) => [code, /^[\w+#.-]+/.exec(code.parentElement!.getAttribute('data-info')!)?.[0]] as const)
  for (const element of body.querySelectorAll('*')) for (const name of element.getAttributeNames()) if (name.startsWith('data-') || name === 'class') element.removeAttribute(name)
  // as every page writes the language of a block of code
  for (const [code, language] of languages) if (language) code.setAttribute('class', `language-${language}`)
  return { html: body.querySelector('table') ? sheetPage(body.innerHTML) : body.innerHTML, text }
}

const BLOCK = /^(?:P|H[1-6]|DIV|BLOCKQUOTE|PRE|UL|OL|TABLE|HR)$/

/** The words of a line; a break in it is one. */
function wordsOf(node: Node): string {
  if (node.nodeType === 3) return node.nodeValue ?? ''
  if (node.nodeName === 'BR') return '\n'
  if (node.nodeName === 'IMG') return (node as Element).getAttribute('alt') ?? ''
  const words = Array.from(node.childNodes).map(wordsOf).join('')
  // without its line, a struck word says the opposite
  return node.nodeName === 'S' && words.trim() !== '' ? words.replace(/^(\s*)([\s\S]*?)(\s*)$/, '$1~~$2~~$3') : words
}

interface Piece {
  text: string
  /** A line of a plan: the next one follows without an empty line between them. */
  isLine: boolean
}

function piecesOf(container: Node): Piece[] {
  const pieces: Piece[] = []
  let line = ''
  const end = () => {
    if (line !== '') pieces.push({ text: line, isLine: false })
    line = ''
  }
  for (const child of container.childNodes) {
    if (!BLOCK.test(child.nodeName)) {
      line += wordsOf(child)
      continue
    }
    end()
    const element = child as Element
    const sign = element.getAttribute(SIGN)
    if (sign !== null) {
      // without the box and the number that are drawn before the words
      const words = Array.from(element.childNodes).slice(1).map(wordsOf).join('')
      pieces.push({ text: `${sign} ${words}`, isLine: true })
    } else if (element.tagName === 'UL' || element.tagName === 'OL') pieces.push({ text: listOf(element), isLine: false })
    else if (element.tagName === 'TABLE') pieces.push({ text: Array.from(element.querySelectorAll('tr')).map((row) => Array.from(row.children).map((cell) => piecesOf(cell).map(({ text }) => text).join(' ').replace(/\s+/g, ' ').trim()).join('\t')).join('\n'), isLine: false })
    else if (element.tagName === 'HR') pieces.push({ text: '---', isLine: false })
    else if (element.tagName === 'DIV' || element.tagName === 'BLOCKQUOTE') pieces.push(...piecesOf(element))
    else pieces.push({ text: wordsOf(element), isLine: false })
  }
  end()
  return pieces.filter(({ text }) => text !== '')
}

const joined = (pieces: readonly Piece[]): string => pieces.reduce((text, piece, i) => (i === 0 ? piece.text : `${text}${piece.isLine && pieces[i - 1]!.isLine ? '\n' : '\n\n'}${piece.text}`), '')

function listOf(list: Element): string {
  let number = Number(list.getAttribute('start') ?? 1)
  return Array.from(list.children)
    .map((item) => {
      const sign = list.tagName === 'OL' ? `${number++}. ` : '- '
      const pieces = piecesOf(item)
      const text = pieces.map(({ text }) => text).join('\n')
      return sign + text.replace(/\n(?=.)/g, `\n${' '.repeat(sign.length)}`)
    })
    .join('\n')
}

/** The plain text; the part of one line is its words. */
const textOf = (body: HTMLElement): string => joined(piecesOf(body))
