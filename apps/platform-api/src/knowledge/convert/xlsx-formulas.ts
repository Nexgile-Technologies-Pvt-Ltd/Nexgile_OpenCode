/**
 * The formulas of a sheet, equal ones once (DRD-6): `C2:C41` for a formula that somebody filled down. Two formulas are
 * equal when one is what Excel makes of the other when it is copied, however the file stores them: typed into each cell,
 * or as one shared formula. `xlsx-rules.ts` writes them.
 */
import { columnLetter, formulaPieces, referenceText, shiftFormula, type StoredCell } from '@nexgile/shared/artifact-types/sheet'
import type { Area } from './xlsx-workbook.ts'

/** Lines of formulas and of rules for what may be entered that a workbook has at most. */
export const MAX_FORMULA_LINES = 2_000
/** Excel takes no longer one. */
const MAX_FORMULA_CHARS = 8_192

export interface EqualFormulas {
  /** As it is in the first cell, without the `=`. */
  text: string
  row: number
  column: number
  /** Cells below each other, a column each. */
  runs: Array<{ column: number; from: number; to: number }>
  cells: number
  /** How many of them have no stored result: the program that wrote the file did not work them out. */
  notCalculated: number
  /** Set for one array formula that fills several cells together. */
  isArray: boolean
}

/** The same text for a formula and its copies: each relative reference as its distance from the cell. */
const copyKey = (formula: string, row: number, column: number): string =>
  formulaPieces(formula)
    .map((piece) =>
      typeof piece === 'string'
        ? piece
        : referenceText(piece, (c) => `{${c.row === null ? '' : c.rowFixed ? c.row : `+${c.row - row}`},${c.col === null ? '' : c.colFixed ? c.col : `+${c.col - column}`}}`),
    )
    .join('')

export class SheetFormulas {
  /** Whether formulas were left out because the workbook has too many. */
  leftOut = false
  readonly #equal = new Map<string, EqualFormulas>()
  /** The shared formulas by their number, with the cell that has the text. */
  readonly #shared = new Map<string, { key: string; text: string; row: number; column: number }>()

  /** `room` is how many lines the workbook has left; each new formula takes one. */
  constructor(private readonly room: { lines: number }) {}

  get all(): EqualFormulas[] {
    return [...this.#equal.values()].sort((a, b) => a.row - b.row || a.column - b.column)
  }

  add(row: number, column: number, formula: NonNullable<StoredCell['formula']>, isCalculated: boolean, area: Area | null): void {
    const master = formula.text === undefined ? this.#shared.get(formula.group ?? '') : undefined
    if (!master && formula.text === undefined) return
    if (!master && formula.text!.length > MAX_FORMULA_CHARS) {
      this.leftOut = true
      return
    }
    const isArray = area !== null && (area.fromRow !== area.toRow || area.fromColumn !== area.toColumn)
    const key = master?.key ?? `${isArray ? `${row} ${column} ` : ''}${copyKey(formula.text!, row - 1, column)}`
    if (!master && formula.group !== undefined) this.#shared.set(formula.group, { key, text: formula.text!, row, column })

    let equal = this.#equal.get(key)
    if (!equal) {
      if (this.room.lines <= 0) {
        this.leftOut = true
        return
      }
      this.room.lines -= 1
      const text = master ? shiftFormula(master.text, row - master.row, column - master.column) : formula.text!
      equal = { text, row, column, runs: [], cells: 0, notCalculated: 0, isArray }
      this.#equal.set(key, equal)
    }
    equal.cells += 1
    if (!isCalculated) equal.notCalculated += 1
    if (isArray) equal.runs = Array.from({ length: area.toColumn - area.fromColumn + 1 }, (_, i) => ({ column: area.fromColumn + i, from: area.fromRow, to: area.toRow }))
    else {
      // rows come in order: the last run of a column is among the last ones, one for each column
      const above = equal.runs.findLast((run) => run.column === column)
      if (above?.to === row - 1) above.to = row
      else equal.runs.push({ column, from: row, to: row })
    }
  }
}

/** The cells as areas, the first one first: runs beside each other with the same rows are one. */
export function areasOf(runs: EqualFormulas['runs']): Area[] {
  const areas: Area[] = []
  for (const run of [...runs].sort((a, b) => a.from - b.from || a.to - b.to || a.column - b.column)) {
    const last = areas.at(-1)
    if (last && last.fromRow === run.from && last.toRow === run.to && last.toColumn === run.column - 1) last.toColumn = run.column
    else areas.push({ fromRow: run.from, toRow: run.to, fromColumn: run.column, toColumn: run.column })
  }
  return areas.sort((a, b) => a.fromRow - b.fromRow || a.fromColumn - b.fromColumn)
}

/** `C2:C41`, or `C2` for one cell. */
export const areaName = ({ fromRow, toRow, fromColumn, toColumn }: Area): string => {
  const [first, last] = [`${columnLetter(fromColumn)}${fromRow}`, `${columnLetter(toColumn)}${toRow}`]
  return first === last ? first : `${first}:${last}`
}
