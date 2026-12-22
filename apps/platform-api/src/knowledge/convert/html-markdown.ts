/**
 * HTML to Markdown for the knowledge converters (DRD-2), with the rules of markitdown-js, the converter used before,
 * so that a text without a table stays the text it was: headings as `#`, links only to web addresses, a picture as its
 * description alone.
 *
 * A table becomes a Markdown table:
 * - Its first row is the heading row, whether the file marks it as one or not.
 * - A cell is one line: paragraphs, lines and list items in it are joined with ` / `, and a `|` is escaped.
 * - A merged cell repeats its text in every cell it covers; a short row is filled with empty cells.
 * - A table inside a cell follows its outer table under `Table inside row 3:`.
 * - A table of one cell is a frame around its text, not a table: the text stands as it is.
 */
import TurndownService, { type TurndownNode } from 'turndown'
import { CELL_END, CELL_START, CELL_TEXT, ROW_START, TABLE_END, TABLE_START, withoutComments } from './marks.ts'

/** Columns of a Word table at most; a larger number of merged columns is a damaged file. */
const MAX_COLUMNS = 63

interface Cell {
  text: string
  across: number
  down: number
}

const span = (node: TurndownNode, name: string) => {
  const n = Number(node.getAttribute(name) ?? '1')
  return Number.isInteger(n) && n > 1 ? n : 1
}

const insideCell = (node: TurndownNode): boolean => {
  for (let at = node.parentNode; at; at = at.parentNode) if (at.nodeName === 'TD' || at.nodeName === 'TH') return true
  return false
}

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
  const grid: string[][] = rows.map(() => [])
  rows.forEach((row, r) => {
    let c = 0
    for (const cell of row) {
      while (grid[r]![c] !== undefined) c++
      for (let y = r; y < Math.min(rows.length, r + cell.down); y++) for (let x = c; x < Math.min(MAX_COLUMNS, c + cell.across); x++) grid[y]![x] ??= y === r && x === c ? cell.text : withoutComments(cell.text)
      c += Math.min(MAX_COLUMNS, cell.across)
    }
  })
  const width = Math.max(...grid.map((row) => row.length))
  return grid.map((row) => Array.from({ length: width }, (_, x) => row[x] ?? ''))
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

function service(): TurndownService {
  return new TurndownService({ headingStyle: 'atx', hr: '---', bulletListMarker: '*', codeBlockStyle: 'fenced', emDelimiter: '_' })
    .remove(['script', 'style'])
    .addRule('heading', {
      filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
      replacement: (content, node) => `\n${'#'.repeat(Number(node.nodeName.charAt(1)))} ${content.trim()}\n`,
    })
    .addRule('link', { filter: 'a', replacement: (content, node) => linkMarkdown(content.trim(), node.getAttribute('href'), node.getAttribute('title')) })
    .addRule('image', { filter: 'img', replacement: (_, node) => node.getAttribute('alt') ?? '' })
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

function linkMarkdown(content: string, address: string | null, title: string | null): string {
  if (!content || !address) return content
  let href: string
  try {
    const url = new URL(address)
    if (!['http:', 'https:', 'file:'].includes(url.protocol)) return content
    url.pathname = encodeURI(decodeURI(url.pathname))
    href = url.toString()
  } catch {
    return content
  }
  if (content.replaceAll('\\_', '_') === href && !title) return `<${href}>`
  return `[${content}](${href}${title ? ` "${title.replaceAll('"', '\\"')}"` : ''})`
}

/** The HTML as Markdown; the marks of `marks.ts` for the text are still in it. */
export const htmlToMarkdown = (html: string): string => service().turndown(html).trim()
