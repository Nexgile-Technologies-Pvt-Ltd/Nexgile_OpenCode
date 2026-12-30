/** A table as a person looks at it: sorted by a column, and only the lines that fit. The page and the Runtime work with the same code, so the agent hears of the lines that are on the screen. */
import type { z } from 'zod'
import { add, compare, parseExact, writeExact } from '../expr/number.ts'
import { type Cell, isAmountColumn, linesOf, type SheetColumn, type SheetData } from './contents.ts'
import { compareCells, isOfTime } from './data.ts'
import { amountsOf } from './numbers.ts'
import type { SheetViewSchema } from './schema.ts'

export type SheetView = z.infer<typeof SheetViewSchema>
export const isFiltered = ({ search, where }: SheetView): boolean => (search ?? '').trim() !== '' || (where ?? []).length > 0

const plain = (text: string): string => text.normalize('NFKC').toLowerCase()
/** What a person types into a filter, `1.200,50` or `1200.5`, as a decimal. Null: it is no number, and says nothing. */
export function typedAmount(text: string): string | null {
  const read = amountsOf([text.trim()])
  return read.kind === 'amounts' ? (read.cells[0] ?? null) : read.kind === 'unclear' ? text.trim().replace(',', '') : null
}

const MONTHS = ['january januar', 'february februar', 'march märz mrz', 'april', 'may mai', 'june juni', 'july juli', 'august', 'september', 'october oktober okt', 'november', 'december dezember dez']
/** `2026-03-15` with the names that people read on the page and look for: the month in the languages of the pages, and the day as Germans write it. */
function spokenTime(cell: string): string {
  const [, year, month, day] = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(cell) ?? []
  const name = MONTHS[Number(month) - 1]
  return name === undefined ? cell : `${cell} ${name.split(' ').map((one) => `${one} ${year}`).join(' ')} ${name.split(' ').map((one) => `${one.slice(0, 3)} ${year}`).join(' ')}${day === undefined ? ` ${month}/${year}` : ` ${day}.${month}.${year}`}`
}
/** What stands in a cell, for whoever looks for letters in it: `42100.00` is found by "42,100" and by "42.100,00". */
function findable(cell: string, column: SheetColumn, looked: string): string {
  if (isOfTime(column)) return plain(spokenTime(cell))
  if (!isAmountColumn(column) || !/[.,]/.test(looked)) return plain(cell)
  const [whole = '', rest] = cell.split('.')
  const inThrees = (sign: string): string => whole.replace(/\B(?=(?:\d{3})+$)/g, sign)
  return `${cell} ${inThrees(',')}${rest === undefined ? '' : `.${rest}`} ${inThrees('.')}${rest === undefined ? '' : `,${rest}`}`
}
/** A day or a month as somebody types it: `15.3.2026` is `2026-03-15`, and `3/2026` is `2026-03`. */
function typedTime(text: string): string {
  const [, day, month, year] = /^(?:(\d{1,2})\.\s?)?(\d{1,2})[./]\s?(\d{4})$/.exec(text.trim()) ?? []
  return year === undefined ? text.trim() : [year, month!, ...(day === undefined ? [] : [day])].map((one) => one.padStart(2, '0')).join('-')
}

/** The numbers of the lines that fit, in the order of the view. */
export function viewOf(data: SheetData, view: SheetView): number[] {
  const { rows } = linesOf(data)
  const columnAt = (title: string): number => data.columns.findIndex((column) => column.title === title)
  const search = plain(view.search?.trim() ?? '')
  const tests = (view.where ?? []).flatMap(({ column, has, from, to, is }) => {
    const at = columnAt(column)
    if (at < 0) return []
    const about = data.columns[at]!
    const letters = has === undefined ? '' : plain(has.trim())
    const [least, most] = [from, to].map((edge) => (edge === undefined || edge.trim() === '' ? null : isAmountColumn(about) ? typedAmount(edge) : isOfTime(about) ? typedTime(edge) : edge.trim()))
    const wanted = is && new Set(is)
    const edge = (cell: Cell, against: string): number => (isAmountColumn(about) ? compareCells(cell, against, about) : cell === null ? 1 : cell.slice(0, against.length) < against ? -1 : cell.slice(0, against.length) > against ? 1 : 0)
    return [(row: readonly Cell[]): boolean => {
      const cell = row[at]!
      if (wanted && !wanted.has(cell ?? '')) return false
      if (letters !== '' && !(cell !== null && findable(cell, about, letters).includes(letters))) return false
      return (least == null || (cell !== null && edge(cell, least) >= 0)) && (most == null || (cell !== null && edge(cell, most) <= 0))
    }]
  })
  const lines = rows.flatMap((row, line) => (tests.every((test) => test(row)) && (search === '' || row.some((cell, one) => cell !== null && findable(cell, data.columns[one]!, search).includes(search))) ? [line] : []))
  const by = view.sort ? columnAt(view.sort.column) : -1
  return by < 0 ? lines : lines.toSorted((a, b) => compareCells(rows[a]![by]!, rows[b]![by]!, data.columns[by]!, view.sort?.down === true) || a - b)
}

export interface ColumnSummary { title: string; unit?: string | undefined; count: number; sum: string; least: string; most: string }
/** What a program can say about the numbers of these lines, so that no model has to add them up. */
export function summaryOf(data: SheetData, lines: readonly number[]): ColumnSummary[] {
  const { rows } = linesOf(data)
  return data.columns.flatMap((column, at) => {
    if (!isAmountColumn(column)) return []
    const exact = lines.flatMap((line) => { const cell = rows[line]?.[at] ?? null; const one = cell === null ? null : parseExact(cell); return one ? [one] : [] })
    if (exact.length === 0) return []
    try {
      const texts = [exact.reduce(add), exact.reduce((a, b) => (compare(b, a) < 0 ? b : a)), exact.reduce((a, b) => (compare(b, a) > 0 ? b : a))].map(writeExact)
      const [sum, least, most] = texts.map((one) => ('text' in one ? one.text : null))
      return sum && least && most ? [{ title: column.title, ...(column.unit !== undefined && { unit: column.unit }), count: exact.length, sum, least, most }] : []
    } catch {
      return []
    }
  })
}
