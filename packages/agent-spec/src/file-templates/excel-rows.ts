/**
 * Where the rows of a sheet stand after its lists were written. One row of the template can be 14 rows of the file, so everything that names a row,
 * a formula above all, has to name another one: `=SUM(D5)` below a list becomes `=SUM(D5:D18)`, and `=B5*C5` in a row of the list means the
 * same row in each of its copies.
 */
export const MOST_ROWS = 1_048_576

/** Rows of the template that are there more than once, or not at all. */
export interface RowBlock<Part> {
  from: number
  to: number
  part: Part
  blocks: Array<RowBlock<Part>>
}

/** Rows that stand in the file as in the template, or the copies of a block. `out`: the first and the last row in the file. */
type Segment = { from: number; to: number; out: number } & ({ copies: null } | { copies: RowCopy[] })

/** One copy of a block, or the whole sheet. */
export class RowCopy {
  readonly segments: Segment[] = []
  readonly parent: RowCopy | null
  constructor(parent: RowCopy | null) {
    this.parent = parent
  }

  /** The first and the last row of the file in which this row of the template stands. Null: nowhere. */
  private find(row: number): [number, number] | null {
    const segment = this.segments.find(({ from, to }) => row >= from && row <= to)
    if (!segment) return null
    if (!segment.copies) return [segment.out + row - segment.from, segment.out + row - segment.from]
    const [first, last] = [segment.copies[0]?.find(row), segment.copies.at(-1)?.find(row)]
    return first && last ? [first[0], last[1]] : null
  }
  private holds(row: number): boolean {
    return this.segments.length > 0 && row >= this.segments[0]!.from && row <= this.segments.at(-1)!.to
  }
  /** As a formula in this copy means it: a row of the same copy, or all copies of another block. */
  rowsOf(row: number): [number, number] | null {
    let copy: RowCopy = this
    while (copy.parent && !copy.holds(row)) copy = copy.parent
    return copy.find(row)
  }
  /** From the first of these rows that is there to the last one. A line that only held `{{#lines}}` is gone, and the rows around it are not. */
  range(first: number, last: number): [number, number] | null {
    let [from, to] = [null as number | null, null as number | null]
    for (let row = first; row <= last && from === null; row++) from = this.rowsOf(row)?.[0] ?? null
    for (let row = last; row >= first && to === null; row--) to = this.rowsOf(row)?.[1] ?? null
    return from !== null && to !== null ? [from, to] : null
  }
  /** For something that has to stay somewhere, such as a picture: when its row is gone, the next one that is there. */
  nearest(row: number): number {
    for (let one = row; one <= row + 1_000 && one <= MOST_ROWS; one++) {
      const found = this.rowsOf(one)
      if (found) return found[0]
    }
    return row
  }

  /** The copies in which all of these rows stand together: one for what stands in no block. */
  copiesOf(from: number, to: number): RowCopy[] {
    const segment = this.segments.find((one) => one.copies !== null && from >= one.from && to <= one.to)
    return segment?.copies ? segment.copies.flatMap((copy) => copy.copiesOf(from, to)) : [this]
  }
}

const COLUMN = String.raw`\$?[A-Za-z]{1,3}`
const NAME = String.raw`[A-Za-z_\\\u00a1-\uffff][\w.\\\u00a1-\uffff]*`
/** A text, a sheet in quotes, a sheet, a cell or a range, a range of rows, a name, a number. */
const TOKEN = new RegExp(String.raw`"(?:[^"]|"")*"|('(?:[^']|'')+')!|(${NAME}(?::${NAME})?)!|(${COLUMN})(\$?)(\d{1,7})(?::(${COLUMN})(\$?)(\d{1,7}))?(?![\w.(!\u00a1-\uffff])|(\$?)(\d{1,7}):(\$?)(\d{1,7})(?![\w.])|${NAME}|\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?|[^]`, 'y')

/** Thrown when a formula counts rows that a condition left out. */
export class RowsAreGone extends Error {}

/** `copyIn`: how the rows of this sheet are to be read, or null for one of another file. `sheet` is null for the one in which the formula stands. */
export function moveFormula(formula: string, copyIn: (sheet: string | null) => RowCopy | null): string {
  let [moved, sheet, at] = ['', null as string | null, 0]
  let isOutside = false
  while (at < formula.length) {
    if (formula[at] === '[') {
      const end = endOfBracket(formula, at)
      // `[2]Prices!A1` is a sheet of another file, and `Orders[Total]` a column of a table that moves with its table
      isOutside = /^\[\d+\]/.test(formula.slice(at))
      moved += formula.slice(at, end)
      at = end
      continue
    }
    TOKEN.lastIndex = at
    const found = TOKEN.exec(formula)!
    at = TOKEN.lastIndex
    const [all, quoted, plain, column, rowSign, row, otherColumn, otherSign, otherRow, firstSign, firstRow, lastSign, lastRow] = found
    const named = quoted?.slice(1, -1).replaceAll("''", "'") ?? plain
    if (named !== undefined) {
      moved += all
      isOutside ||= named.includes('[') || named.includes(':')
      sheet = named
      continue
    }
    const copy = isOutside ? null : copyIn(sheet)
    if (copy && row !== undefined && Number(row) >= 1 && Number(row) <= MOST_ROWS) {
      const range = copy.range(Number(row), Number(otherRow ?? row))
      if (!range) throw new RowsAreGone(all)
      moved += `${column}${rowSign}${range[0]}${otherRow !== undefined || range[1] !== range[0] ? `:${otherColumn ?? column}${otherSign ?? rowSign}${range[1]}` : ''}`
    } else if (copy && firstRow !== undefined) {
      const range = copy.range(Number(firstRow), Number(lastRow))
      if (!range) throw new RowsAreGone(all)
      moved += `${firstSign}${range[0]}:${lastSign}${range[1]}`
    } else moved += all
    if (!/^[\s]$/.test(all)) [sheet, isOutside] = [null, false]
  }
  return moved
}

function endOfBracket(formula: string, from: number): number {
  let depth = 0
  for (let at = from; at < formula.length; at++) {
    // in the name of a column, a single quote stands before a bracket that belongs to it
    if (formula[at] === "'") at++
    else if (formula[at] === '[') depth++
    else if (formula[at] === ']' && --depth === 0) return at + 1
  }
  return formula.length
}

const RANGE = /^(\$?[A-Z]{1,3}\$?)(\d+)(?::(\$?[A-Z]{1,3}\$?)(\d+))?$/

/** `A5:D5 F5`, as a rule for formats or a table says where it holds. What is gone is left out. */
export function moveRanges(ranges: string, copy: RowCopy): string {
  return ranges.trim().split(/\s+/).flatMap((range) => {
    const found = RANGE.exec(range)
    if (!found) return [range]
    const [, column, row, otherColumn = column, otherRow = row] = found
    const all = copy.range(Number(row), Number(otherRow))
    if (!all) return []
    return [column === otherColumn && all[0] === all[1] ? `${column}${all[0]}` : `${column}${all[0]}:${otherColumn}${all[1]}`]
  }).join(' ')
}

/** The formula of a cell that shares it with others, for the cell that stands so many rows and columns further. */
export function shareFormula(formula: string, rows: number, columns: number): string {
  let [moved, at] = ['', 0]
  const move = (column: string, sign: string, row: string) => {
    const [fixed, letters] = [column.startsWith('$'), column.replace('$', '').toUpperCase()]
    return `${fixed ? column : lettersOf(numberOf(letters) + columns)}${sign}${sign === '$' ? row : Number(row) + rows}`
  }
  while (at < formula.length) {
    if (formula[at] === '[') {
      const end = endOfBracket(formula, at)
      moved += formula.slice(at, end)
      at = end
      continue
    }
    TOKEN.lastIndex = at
    const [all, , , column, sign, row, otherColumn, otherSign, otherRow, firstSign, firstRow, lastSign, lastRow] = TOKEN.exec(formula)!
    at = TOKEN.lastIndex
    if (row !== undefined) moved += move(column!, sign!, row) + (otherRow === undefined ? '' : `:${move(otherColumn!, otherSign!, otherRow)}`)
    else if (firstRow !== undefined) moved += `${firstSign}${firstSign === '$' ? firstRow : Number(firstRow) + rows}:${lastSign}${lastSign === '$' ? lastRow : Number(lastRow) + rows}`
    else moved += all
  }
  return moved
}

/** `AB` is 28. */
export const numberOf = (letters: string): number => [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0)
export function lettersOf(number: number): string {
  let letters = ''
  for (let rest = number; rest > 0; rest = Math.floor((rest - 1) / 26)) letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters
  return letters
}
