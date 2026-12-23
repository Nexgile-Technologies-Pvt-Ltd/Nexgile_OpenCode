/**
 * Writes texts into cells of an Excel sheet's XML (SCP-1), and changes nothing else in it: every other cell, row, width,
 * rule and format stays as the customer's program wrote it.
 *
 * - A cell keeps its format; a new one gets the format its row or its column has.
 * - A text is stored as a text (`inlineStr`), so none can start a formula, whatever it begins with.
 * - A cell with a formula, a cell that an array formula fills, and a cell hidden under a merged one are left as they are.
 */
import { columnIndex, columnLetter, xmlAttribute } from '@nexgile/shared/artifact-types/sheet'
import { areaOf, type Area } from '../../knowledge/convert/xlsx-workbook.ts'

export interface CellText {
  /** 1 is the first row. */
  row: number
  /** 1 is column A. */
  column: number
  text: string
  /** Whether a text that is a number is written as one, for a file that counts points. */
  isCode?: boolean
}

/** What Excel takes in one cell. */
export const CELL_MAX_CHARS = 32_767

const inXml = (text: string) =>
  Array.from(text.toWellFormed().replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ''))
    .slice(0, CELL_MAX_CHARS)
    .join('')
    // Excel reads `_x000D_` as a character
    .replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')

const NUMBER = /^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,10})?$/

const isIn = (row: number, column: number, a: Area) => a.fromRow <= row && row <= a.toRow && a.fromColumn <= column - 1 && column - 1 <= a.toColumn

/** The cells of one row: written ones in the place of the old, new ones between them. */
function fillRow(p: string, inside: string, row: number, cells: ReadonlyMap<number, CellText>, styleOf: (column: number) => string | undefined, onKept: (cell: CellText) => void): string {
  const cellXml = ({ column, text, isCode }: CellText, style: string | undefined): string => {
    const start = `<${p}c r="${columnLetter(column - 1)}${row}"${style === undefined ? '' : ` s="${style}"`}`
    if (isCode && NUMBER.test(text)) return `${start}><${p}v>${text}</${p}v></${p}c>`
    return `${start} t="inlineStr"><${p}is><${p}t xml:space="preserve">${inXml(text)}</${p}t></${p}is></${p}c>`
  }
  const left = [...cells.values()].sort((a, b) => a.column - b.column)
  let at = 0
  let out = ''
  let read = 0
  for (const m of inside.matchAll(new RegExp(`<${p}c\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${p}c>)`, 'g'))) {
    const tag = `<c${m[1]}>`
    const ref = xmlAttribute(tag, 'r')
    // a cell without an address follows the one before
    at = ref === undefined ? at + 1 : columnIndex(ref.replace(/[^A-Za-z]/g, '')) + 1
    out += inside.slice(read, m.index)
    while (left[0] && left[0].column < at) {
      const cell = left.shift()!
      out += cellXml(cell, styleOf(cell.column))
    }
    if (left[0]?.column === at) {
      const cell = left.shift()!
      if (new RegExp(`<${p}f\\b`).test(m[2] ?? '')) {
        onKept(cell)
        out += m[0]
      } else out += cellXml(cell, xmlAttribute(tag, 's'))
    } else out += m[0]
    read = m.index + m[0].length
  }
  return out + inside.slice(read) + left.map((cell) => cellXml(cell, styleOf(cell.column))).join('')
}

/** `xml` with `cells` written; `kept` are the ones left as they are. Cells of rows the sheet does not have are kept too. */
export function fillSheet(xml: string, cells: readonly CellText[]): { xml: string; kept: CellText[] } {
  const p = /<((?:[\w.-]+:)?)worksheet\b/.exec(xml)?.[1] ?? ''
  const all = (pattern: string) => [...xml.matchAll(new RegExp(pattern, 'g'))].map((m) => m[0])
  const covered = all(`<${p}mergeCell\\b[^>]*>`).flatMap((tag) => areaOf(xmlAttribute(tag, 'ref') ?? '') ?? [])
  const arrays = all(`<${p}f\\b[^>]*\\bref="[^>]*>`).flatMap((tag) => (/\bt="(?:array|dataTable)"/.test(tag) ? (areaOf(xmlAttribute(tag, 'ref') ?? '') ?? []) : []))
  const columns = all(`<${p}col\\b[^>]*>`).map((tag) => ({ from: Number(xmlAttribute(tag, 'min')), to: Number(xmlAttribute(tag, 'max')), style: xmlAttribute(tag, 'style') }))

  const rows = new Map<number, Map<number, CellText>>()
  const kept: CellText[] = []
  for (const cell of cells) {
    const isCovered = covered.some((a) => isIn(cell.row, cell.column, a) && (a.fromRow !== cell.row || a.fromColumn !== cell.column - 1))
    if (isCovered || arrays.some((a) => isIn(cell.row, cell.column, a))) kept.push(cell)
    else rows.set(cell.row, (rows.get(cell.row) ?? new Map<number, CellText>()).set(cell.column, cell))
  }
  let number = 0
  let last = { row: 0, column: 0 }
  let filled = xml.replace(new RegExp(`<${p}row\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${p}row>)`, 'g'), (whole, attributes: string, inside: string | undefined) => {
    const tag = `<row${attributes}>`
    number = Number(xmlAttribute(tag, 'r')) || number + 1
    const own = rows.get(number)
    if (!own) return whole
    rows.delete(number)
    const rowStyle = xmlAttribute(tag, 'customFormat') === '1' ? xmlAttribute(tag, 's') : undefined
    const text = fillRow(p, inside ?? '', number, own, (column) => rowStyle ?? columns.find((c) => c.from <= column && column <= c.to)?.style, (cell) => kept.push(cell))
    last = { row: Math.max(last.row, number), column: Math.max(last.column, ...own.keys()) }
    // `spans` says where the cells of a row are, and may be left out
    return `<${p}row${attributes.replace(/\s+spans="[^"]*"/, '')}>${text}</${p}row>`
  })
  for (const own of rows.values()) kept.push(...own.values())
  filled = filled.replace(new RegExp(`(<${p}dimension\\b[^>]*\\bref=")([A-Z]+\\d+)(?::([A-Z]+)(\\d+))?(")`), (whole, before: string, from: string, toColumn: string | undefined, toRow: string | undefined, after: string) => {
    const [column, row] = [toColumn ?? from.replace(/\d+/, ''), Number(toRow ?? from.replace(/\D+/, ''))]
    const [right, bottom] = [Math.max(columnIndex(column) + 1, last.column), Math.max(row, last.row)]
    return right === columnIndex(column) + 1 && bottom === row ? whole : `${before}${from}:${columnLetter(right - 1)}${bottom}${after}`
  })
  return { xml: filled, kept }
}
