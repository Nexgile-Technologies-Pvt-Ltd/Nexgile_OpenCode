/**
 * HTML to Markdown for the knowledge converters (DRD-2, DRD-4), with the rules of markitdown-js, the converter used
 * before, so that a text without a table stays the text it was: headings as `#`, links only to web addresses, a picture
 * as its description alone. Preformatted text is a code block. A raised number after a letter or a digit reads `^2`, so
 * that `500` with a footnote 1 is not 5001.
 *
 * A table becomes a Markdown table:
 * - Its first row is the heading row, whether the file marks it as one or not.
 * - A cell is one line: paragraphs, lines and list items in it are joined with ` / `, and a `|` is escaped.
 * - A merged cell repeats its text in every cell it covers; a short row is filled with empty cells. A column in which
 *   no cell begins is no column (`colspan="100"` for "the whole width").
 * - A table inside a cell follows its outer table under `Table inside row 3:`.
 * - A table of one cell is a frame around its text, not a table: the text stands as it is.
 */
/// <reference path="./turndown.d.ts" />
import TurndownService, { type TurndownNode } from 'turndown'
import { letters, roman } from './docx-numbers.ts'
import { parseHtml, type HtmlElement } from './html-dom.ts'
import { writeMarkdown } from './markdown-writer.ts'
import { CELL_END, CELL_START, CELL_TEXT, ROW_START, TABLE_END, TABLE_START, withoutComments } from './marks.ts'

/** Columns a cell covers at most, as in the HTML standard; Word stops at 63. */
const MAX_ACROSS = 1000
/** Three elements that `html.ts` and `confluence.ts` put into a page: the box of a task, with `x` as its text when the task is done, */
export const TASK_ELEMENT = 'nx-task'
/** and the place of a Confluence macro whose content is not in the page, with the macro's name as its text. */
export const MACRO_ELEMENT = 'nx-macro'
/** What the reader of an email says of a picture, in the place of it (`message-pictures.ts`). */
export const PICTURE_ELEMENT = 'nx-picture'

interface Cell {
  text: string
  across: number
  down: number
}

const span = (node: TurndownNode, name: string) => {
  const n = Number(node.getAttribute(name) ?? '1')
  // `rowspan="0"` reaches down to the last row
  if (n === 0 && name === 'rowspan' && node.getAttribute(name)?.trim() === '0') return Number.MAX_SAFE_INTEGER
  return Number.isInteger(n) && n > 1 ? n : 1
}

const wholeNumber = (text: string | null): number | null => (text !== null && /^\s*-?\d{1,9}\s*$/.test(text) ? Number(text) : null)

const isInside = (node: TurndownNode, ...names: string[]): boolean => {
  for (let at = node.parentNode; at; at = at.parentNode) if (names.includes(at.nodeName)) return true
  return false
}
const insideCell = (node: TurndownNode): boolean => isInside(node, 'TD', 'TH')

/** A cell's Markdown as one line. */
function cellLine(text: string): string {
  return text
    .split('\n')
    .map((line) =>
      line
        .trim()
        .replace(/^#{1,6} +/, '')
        .replace(/^\* +/, '• ')
        .replace(/ {2,}/g, ' '),
    )
    .filter((line) => line !== '')
    .join(' / ')
    .replaceAll('|', '\\|')
}

/** The rows with each merged cell's text in every place it covers, all of one length. */
function gridOf(rows: Cell[][]): string[][] {
  const grid: Array<Array<{ cell: Cell; first: boolean }>> = rows.map(() => [])
  const columns = new Set<number>()
  rows.forEach((row, r) => {
    let c = 0
    for (const cell of row) {
      while (grid[r]![c] !== undefined) c++
      columns.add(c)
      const across = Math.min(MAX_ACROSS, cell.across)
      for (let y = r; y < Math.min(rows.length, r + cell.down); y++) for (let x = c; x < c + across; x++) grid[y]![x] ??= { cell, first: y === r && x === c }
      c += across
    }
  })
  const shown = [...columns].sort((a, b) => a - b)
  return grid.map((row) => shown.map((x) => (row[x] ? (row[x].first ? row[x].cell.text : withoutComments(row[x].cell.text)) : '')))
}

const rowLine = (cells: string[]) => `| ${cells.join(' | ')} |`

/** The Markdown of a table from its rows as marked text (`ROW_START`, `CELL_START` across,down `CELL_TEXT` … `CELL_END`). */
function tableMarkdown(content: string): string {
  const after: string[] = []
  const rows = content
    .split(ROW_START)
    .slice(1)
    .map((row, r) =>
      row
        .split(CELL_START)
        .slice(1)
        .map((cell): Cell & { block: string } => {
          const [spans, rest] = cell.split(CELL_TEXT) as [string, string]
          const [across, down] = spans.split(',').map(Number) as [number, number]
          const block = rest.slice(0, rest.indexOf(CELL_END))
          const text = block.replace(new RegExp(`${TABLE_START}([^${TABLE_END}]*)${TABLE_END}`, 'g'), (_, inner: string) => {
            after.push(`Table inside row ${r + 1}:\n\n${inner}`)
            return ''
          })
          return { text: cellLine(text), across, down, block }
        }),
    )
    .filter((row) => row.length > 0)
  if (rows.length === 0) return ''
  if (rows.length === 1 && rows[0]!.length === 1) return rows[0]![0]!.block.replaceAll(TABLE_START, '').replaceAll(TABLE_END, '').trim()
  const [heading, ...body] = gridOf(rows)
  return [[rowLine(heading!), rowLine(heading!.map(() => '---')), ...body.map(rowLine)].join('\n'), ...after].join('\n\n')
}

/** A picture of one point says to a server that somebody has opened an email. */
const isDot = (node: TurndownNode): boolean => ['width', 'height'].every((name) => /^\s*[01](?:px)?\s*$/.test(node.getAttribute(name) ?? ''))

/** "1st", "M^me", "Nexgile TM", "see [5]": nobody takes them for a number with a power. */
const IS_WORD = /^(?:\p{L}{2,}|[oaer®©™℠*†‡§]|\[.*\])$/u
const bare = (content: string): string => content.trim().replace(/\\([-+])/g, '$1')
/** 10^6 is not 106, and 10^-3 not 10-3. */
function raised(content: string, node: TurndownNode): string {
  const own = node.textContent.trim()
  if (own === '' || own.length > 40 || IS_WORD.test(own) || !/[\p{L}\p{N})\]]$/u.test(node.previousSibling?.textContent ?? '')) return content
  if (/^[-−–+]?\d[\p{L}\p{N}.,]*$/u.test(own) || /^\p{L}$/u.test(own)) return `^${bare(content)}`
  return /[\p{L}\p{N}]/u.test(own) && /[-+−–·*/]/.test(own) ? `^(${bare(content)})` : content
}
/** H2O is read as it is meant, and log28 is not. */
function lowered(content: string, node: TurndownNode): string {
  const own = node.textContent.trim()
  const isBeside = /\d$/.test(node.previousSibling?.textContent ?? '') || /^\d/.test(node.nextSibling?.textContent ?? '')
  return own !== '' && own.length <= 40 && isBeside ? `_(${bare(content)})` : content
}

/** "point b": the letters and the Roman numbers of a list stand in no text, and Markdown has none. Null: it has plain numbers. */
function letterOf(list: TurndownNode, place: number): string | null {
  const kind = list.getAttribute('type')?.trim() ?? ''
  const style = /list-style(?:-type)?\s*:[^;]*\b(lower|upper)-(alpha|latin|roman)\b/i.exec(list.getAttribute('style') ?? '')
  const isRoman = style ? /roman/i.test(style[2]!) : /^i$/i.test(kind)
  if (place < 1 || (!style && !/^[ai]$/i.test(kind))) return null
  const said = isRoman ? roman(place) : letters(place)
  return (style ? /upper/i.test(style[1]!) : kind === kind.toUpperCase()) ? said.toUpperCase() : said
}

function service(): TurndownService {
  const numbers = new Map<TurndownNode, number>()
  return new TurndownService({ headingStyle: 'atx', hr: '---', bulletListMarker: '*', codeBlockStyle: 'fenced', emDelimiter: '_' })
    .remove(['script', 'style'])
    .addRule('heading', {
      filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
      replacement: (content, node) => `\n${'#'.repeat(Number(node.nodeName.charAt(1)))} ${content.trim()}\n`,
    })
    // turndown goes through the whole list for each item, and counts what stands between the items too
    .addRule('numbered item', {
      filter: (node) => node.nodeName === 'LI' && node.parentNode?.nodeName === 'OL',
      replacement: (content, node) => {
        let empty = 0
        let before = node.previousElementSibling
        for (; before && !numbers.has(before); before = before.previousElementSibling) if (before.nodeName === 'LI') empty += 1
        const place = wholeNumber(node.getAttribute('value')) ?? empty + (before ? numbers.get(before)! + 1 : (wholeNumber(node.parentNode!.getAttribute('start')) ?? 1))
        numbers.set(node, place)
        const letter = letterOf(node.parentNode!, place)
        if (letter !== null) return `\n\n${letter}. ${content.trim()}\n\n`
        const number = `${place}.  `
        const text = content.replace(/^\n+/, '').replace(/\n+$/, (ends) => (ends ? '\n' : ''))
        return `${number}${text.replaceAll('\n', `\n${' '.repeat(number.length)}`)}${node.nextSibling ? '\n' : ''}`
      },
    })
    .addRule('link', { filter: 'a', replacement: (content, node) => linkMarkdown(content.trim(), node.getAttribute('href'), node.getAttribute('title')) })
    .addRule('code', {
      // a page that never closes its `<pre>` has everything after it inside
      filter: (node) => node.nodeName === 'PRE' && !node.querySelector('p, div, h1, h2, h3, h4, h5, h6, ul, ol, table'),
      replacement: (_, node) => codeMarkdown(node),
    })
    // one that is never closed has the next one inside: each would get longer signs around it than all of those
    .addRule('code in code', { filter: (node) => node.nodeName === 'CODE' && isInside(node, 'CODE'), replacement: (content) => content })
    .addRule('raised', { filter: 'sup', replacement: (content, node) => raised(content, node) })
    .addRule('lowered', { filter: 'sub', replacement: (content, node) => lowered(content, node) })
    .addRule('own line', { filter: ['details', 'summary', 'legend', 'dialog', 'option'], replacement: (content) => `\n\n${content.trim()}\n\n` })
    .addRule('macro', { filter: MACRO_ELEMENT, replacement: (_, node) => `[Confluence macro: ${node.textContent}, not included]` })
    .addRule('picture', { filter: PICTURE_ELEMENT, replacement: (_, node) => node.textContent })
    .addRule('task', { filter: TASK_ELEMENT, replacement: (_, node) => (node.textContent === 'x' ? '[x]' : '[ ]') })
    // those of a form in Word; one of a web page is a task already
    .addRule('tick', { filter: (node) => node.nodeName === 'INPUT' && node.getAttribute('type') === 'checkbox', replacement: (_, node) => (node.getAttribute('checked') === null ? '☐' : '☒') })
    .addRule('image', { filter: 'img', replacement: (_, node) => (isDot(node) ? '' : (node.getAttribute('alt') ?? '')) })
    .addRule('cell', { filter: ['td', 'th'], replacement: (content, node) => `${CELL_START}${span(node, 'colspan')},${span(node, 'rowspan')}${CELL_TEXT}${content}${CELL_END}` })
    .addRule('row', { filter: 'tr', replacement: (content) => `${ROW_START}${content}` })
    .addRule('rows', { filter: ['thead', 'tbody', 'tfoot'], replacement: (content) => content })
    .addRule('table', {
      filter: 'table',
      replacement: (content, node) => {
        const table = tableMarkdown(content)
        if (!table) return ''
        return insideCell(node) ? `\n\n${TABLE_START}${table}${TABLE_END}\n\n` : `\n\n${table}\n\n`
      },
    })
}

/** The language a code block names: `class="language-sql"`, or the settings of Confluence's code block. */
function codeLanguage(node: TurndownNode): string {
  const named = [node, node.querySelector('code')].map((n) => /(?:^|\s)lang(?:uage)?-([\w#+.-]+)/.exec(n?.getAttribute('class') ?? '')?.[1])
  return named.find((n) => n !== undefined) ?? /^[\w#+.-]+$/.exec(node.getAttribute('data-language') ?? '')?.[0] ?? /(?:^|;)\s*brush:\s*([\w#+.-]+)/.exec(node.getAttribute('data-syntaxhighlighter-params') ?? '')?.[1] ?? ''
}

/** Preformatted text as a code block, and as plain lines in a table's cell. */
function codeMarkdown(node: TurndownNode): string {
  const text = node.textContent.replace(/^\n+/, '').trimEnd()
  if (insideCell(node)) return `\n\n${text}\n\n`
  let fence = '```'
  for (const [run] of text.matchAll(/`{3,}/g)) if (run.length >= fence.length) fence = `${run}\``
  return `\n\n${fence}${codeLanguage(node)}\n${text}\n${fence}\n\n`
}

function linkMarkdown(content: string, address: string | null, title: string | null): string {
  if (!content || !address) return content
  let href: string
  try {
    const url = new URL(address)
    if (!['http:', 'https:'].includes(url.protocol)) return content
    // readable, but an escaped `&`, `/` or `?` of a name stays escaped once
    url.pathname = url.pathname.split(/(%(?:2[346BCF]|3[ABDF]|40))/i).map((part, i) => (i % 2 ? part : encodeURI(decodeURI(part)))).join('')
    href = url.toString()
  } catch {
    return content
  }
  if (content.replaceAll('\\_', '_') === href && !title) return `<${href}>`
  return `[${content}](${href}${title ? ` "${title.replaceAll('"', '\\"')}"` : ''})`
}

/** The HTML as Markdown; the marks of `marks.ts` for the text are still in it. */
export const htmlToMarkdown = (html: string | HtmlElement): string => writeMarkdown(service(), typeof html === 'string' ? parseHtml(html) : html).trim()
