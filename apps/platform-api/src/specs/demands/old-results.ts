/**
 * A workbook keeps what each formula came to when it was last saved. After answers were written into its cells (SCP-1), some of that is out of date:
 * "Answered: 0 of 120". Excel works everything out again when it opens the file (`calculated` in `workbook.ts`); LibreOffice, a preview and the page
 * of a mail show what is stored. So the results that come from a written cell, over any number of steps, are taken out, and every other one stays: a
 * program that can calculate works out what is missing, and one that cannot shows nothing instead of a wrong number.
 */
import { columnIndex, formulaPieces, shiftFormula, unescapeXml, xmlAttribute, type FormulaReference } from '@nexgile/shared/artifact-types/sheet'
import { areaOf, type Area, type NamedRange } from '@nexgile/file-readers/xlsx-workbook'

export interface SheetToCheck {
  name: string
  /** Its XML, with the answers. */
  read(): string
  /** `column` 1 is A, as in `CellText`. */
  written: ReadonlyArray<{ row: number; column: number }>
}

/** With more formulas than this nobody follows them: every result goes. */
export const MOST_FORMULAS = 50_000
/** A result that goes can make one before it go too. So many times all formulas are looked at, then the rest goes as well. */
const MOST_ROUNDS = 40
/** What these answer with depends on more than the cells they name. */
const ANYWHERE = /(?<![\p{L}\p{N}_.])(?:INDIRECT|OFFSET|CELL|INFO|GETPIVOTDATA|EVALUATE)\s*\(/iu

interface Place extends Area {
  sheet: string
}
interface Formula extends Place {
  needs: Place[] | 'anything'
}

/** Which rows of each column of a sheet were changed, in order. */
class Changed {
  readonly #columns = new Map<number, number[]>()

  add({ fromRow, toRow, fromColumn, toColumn }: Area): void {
    for (let column = fromColumn; column <= toColumn; column++) {
      const rows = this.#columns.get(column) ?? []
      this.#columns.set(column, rows)
      for (let row = fromRow; row <= toRow; row++) {
        const at = firstFrom(rows, row)
        if (rows[at] !== row) rows.splice(at, 0, row)
      }
    }
  }

  has({ fromRow, toRow, fromColumn, toColumn }: Area): boolean {
    for (const [column, rows] of this.#columns) if (fromColumn <= column && column <= toColumn && (rows[firstFrom(rows, fromRow)] ?? Infinity) <= toRow) return true
    return false
  }
}

/** The place of the first number that is not below `least`. */
function firstFrom(numbers: readonly number[], least: number): number {
  let [low, high] = [0, numbers.length]
  while (low < high) {
    const middle = (low + high) >> 1
    if (numbers[middle]! < least) low = middle + 1
    else high = middle
  }
  return low
}

const prefixOf = (xml: string) => /<((?:[\w.-]+:)?)worksheet\b/.exec(xml)?.[1] ?? ''
const cellsOf = (p: string) => new RegExp(`<${p}c\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${p}c>)`, 'g')

/** Calls `onCell` with each cell of the sheet and its place; what it answers takes the cell's place. */
function eachCell(xml: string, p: string, onCell: (row: number, column: number, cell: string, inside: string) => string): string {
  const cells = cellsOf(p)
  let row = 0
  return xml.replace(new RegExp(`<${p}row\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${p}row>)`, 'g'), (whole, attributes: string, inside: string | undefined) => {
    row = Number(xmlAttribute(`<row${attributes}>`, 'r')) || row + 1
    if (inside === undefined) return whole
    let column = -1
    const start = whole.length - inside.length - `</${p}row>`.length
    const now = inside.replace(cells, (cell: string, about: string, content: string | undefined) => {
      const ref = xmlAttribute(`<c${about}>`, 'r')
      column = ref === undefined ? column + 1 : columnIndex(ref.replace(/[^A-Za-z]/g, ''))
      return onCell(row, column, cell, content ?? '')
    })
    return `${whole.slice(0, start)}${now}</${p}row>`
  })
}

/** What a formula names, also by a name or a table of the workbook. */
class Needs {
  readonly #names = new Map<string, NamedRange[]>()
  readonly #sheets: Map<string, string>

  constructor(sheets: ReadonlyArray<{ name: string }>, names: readonly NamedRange[]) {
    this.#sheets = new Map(sheets.map(({ name }) => [name.toLowerCase(), name]))
    for (const name of names) this.#names.set(name.name.toLowerCase(), [...(this.#names.get(name.name.toLowerCase()) ?? []), name])
  }

  of(formula: string, sheet: string, within: ReadonlySet<NamedRange> = new Set()): Formula['needs'] {
    const places: Place[] = []
    for (const piece of formulaPieces(formula)) {
      if (typeof piece !== 'string') {
        // over several sheets at once (`First:Last!A1`)
        if (piece.sheet.includes(':') && !piece.sheet.includes('[')) return 'anything'
        const on = piece.sheet === '' ? sheet : this.#sheets.get(piece.sheet.replace(/^'([^]*)'$/, '$1').replaceAll("''", "'").toLowerCase())
        // a cell of another file does not change
        if (on !== undefined) places.push({ sheet: on, ...areaNamed(piece) })
        continue
      }
      const words = piece.replace(/"(?:[^"]|"")*"?/g, ' ').replace(/\[(?:[^[\]]|\[[^[\]]*\])*\]/g, '')
      if (ANYWHERE.test(words)) return 'anything'
      for (const [word] of words.matchAll(/[\p{L}_\\][\p{L}\p{N}_.\\]*(?!\s*\(|[\p{L}\p{N}_.\\])/gu)) {
        for (const name of this.#names.get(word.toLowerCase()) ?? []) {
          if (within.has(name) || (name.sheet !== null && name.sheet !== sheet)) continue
          const more = this.of(name.formula, name.sheet ?? sheet, new Set([...within, name]))
          if (more === 'anything') return more
          places.push(...more)
        }
      }
    }
    return places
  }
}

function areaNamed({ from, to }: FormulaReference): Area {
  const last = to ?? from
  const [rows, columns] = [[from.row ?? 0, last.row ?? Infinity], [from.col ?? 0, last.col ?? Infinity]] as const
  return { fromRow: Math.min(...rows) + 1, toRow: Math.max(...rows) + 1, fromColumn: Math.min(...columns), toColumn: Math.max(...columns) }
}

function formulasOf({ name, read }: SheetToCheck, needs: Needs, room: number): Formula[] | null {
  const xml = read()
  const p = prefixOf(xml)
  const found: Formula[] = []
  /** A formula that was filled down stands once; its copies have its number. */
  const shared = new Map<string, { text: string; row: number; column: number }>()
  let isTooMany = false
  const formula = new RegExp(`<${p}f\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${p}f>)`)
  eachCell(xml, p, (row, column, cell, inside) => {
    const m = isTooMany ? null : formula.exec(inside)
    if (!m) return cell
    if (found.length >= room) {
      isTooMany = true
      return cell
    }
    const tag = `<f${m[1]}>`
    const [kind, group] = [xmlAttribute(tag, 't'), xmlAttribute(tag, 'si') ?? '']
    let text = m[2] ? unescapeXml(m[2]) : ''
    if (kind === 'shared') {
      const first = shared.get(group)
      if (text !== '') shared.set(group, { text, row, column })
      else if (first) text = shiftFormula(first.text, row - first.row, column - first.column)
    }
    const own = { fromRow: row, toRow: row, fromColumn: column, toColumn: column }
    const area = (kind === 'array' && areaOf(xmlAttribute(tag, 'ref') ?? '')) || own
    // what a table of trials (`dataTable`) works with stands in its attributes
    found.push({ sheet: name, ...area, needs: kind === 'dataTable' ? 'anything' : needs.of(text, name) })
    return cell
  })
  return isTooMany ? null : found
}

/** The cells whose results may be out of date, for each sheet; null for all of them. */
function outOfDate(sheets: readonly SheetToCheck[], names: readonly NamedRange[]): Map<string, Changed> | null {
  const needs = new Needs(sheets, names)
  let waiting: Formula[] = []
  for (const sheet of sheets) {
    const own = formulasOf(sheet, needs, MOST_FORMULAS - waiting.length)
    if (own === null) return null
    waiting.push(...own)
  }
  const changed = new Map(sheets.map(({ name, written }) => {
    const cells = new Changed()
    for (const { row, column } of written) cells.add({ fromRow: row, toRow: row, fromColumn: column - 1, toColumn: column - 1 })
    return [name, cells]
  }))
  const old = new Map(sheets.map(({ name }) => [name, new Changed()]))
  const take = (formula: Formula) => {
    changed.get(formula.sheet)!.add(formula)
    old.get(formula.sheet)!.add(formula)
  }
  for (let round = 0; ; round++) {
    const left = waiting.filter((formula) => {
      if (round < MOST_ROUNDS && formula.needs !== 'anything' && !formula.needs.some((place) => changed.get(place.sheet)?.has(place))) return true
      take(formula)
      return false
    })
    if (left.length === waiting.length) return old
    waiting = left
  }
}

/** The sheets that had a result out of date, without it, by their name. */
export function withoutOldResults(sheets: readonly SheetToCheck[], names: readonly NamedRange[]): Map<string, string> {
  const old = outOfDate(sheets, names)
  const out = new Map<string, string>()
  for (const { name, read } of sheets) {
    const xml = read()
    const p = prefixOf(xml)
    const [isFormula, result] = [new RegExp(`<${p}f\\b`), new RegExp(`<${p}v\\b[^>]*?(?:/>|>[\\s\\S]*?</${p}v>)`)]
    const now = eachCell(xml, p, (row, column, cell, inside) => {
      const isOld = old === null ? isFormula.test(inside) : old.get(name)!.has({ fromRow: row, toRow: row, fromColumn: column, toColumn: column })
      // the type says what the result is
      return isOld && result.test(inside) ? cell.replace(result, '').replace(/^<[^>]*?>/, (tag) => tag.replace(/\st="[^"]*"/, '')) : cell
    })
    if (now !== xml) out.set(name, now)
  }
  return out
}
