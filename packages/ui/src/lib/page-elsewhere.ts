/**
 * What a copied part of a page is in another program: the lines of its tables, and its plain text. For the documents of Specs
 * (`apps/web/src/specs/editor/copied-page.ts`) and for everything else that somebody marks (`copied-part.ts`).
 */
import { sheetCell } from './sheet-cell'

const LINE = '1px solid #bfbfbf'

/** On a line with a sign of its own (a task with its box, a step with its number): what stands before its words in the plain text. */
export const SIGN = 'data-sign'

/** A table with lines and alignment (`data-align` of its cells), which says to a spreadsheet which cell is a number and which a text. `groups`: see `sheetCell`. */
export function tableElsewhere(table: Element, groups: string): void {
  table.setAttribute('border', '1')
  table.setAttribute('cellspacing', '0')
  table.setAttribute('cellpadding', '4')
  table.setAttribute('style', 'border-collapse:collapse')
  for (const cell of table.querySelectorAll('th, td')) {
    const align = cell.getAttribute('data-align')
    const sheet = sheetCell(wordsOf(cell), groups)
    for (const [name, value] of Object.entries(sheet.attributes)) cell.setAttribute(name, value)
    cell.setAttribute('style', `border:${LINE};padding:4px 8px;vertical-align:top;text-align:${align ?? 'left'}${cell.tagName === 'TH' ? ';font-weight:bold' : ''}${sheet.style}`)
    if (align) cell.setAttribute('align', align)
  }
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
  /** A line with a sign of its own, such as one of a plan: the next one follows without an empty line between them. */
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
export const textOf = (body: HTMLElement): string => joined(piecesOf(body))
