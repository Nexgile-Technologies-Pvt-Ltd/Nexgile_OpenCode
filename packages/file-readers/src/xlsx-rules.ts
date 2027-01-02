/**
 * The rules of a workbook in words (DRD-6), after the tables of their sheet: its formulas, with the headings of what they
 * work with, and what Excel lets a person enter. The names a person gave to cells follow after the last sheet.
 *
 *     - C2:C41 (Fee) = `IF(D2>1000,D2*FeeRate,15)`, with D (Order value)
 *     - E2:E41 (Status): one of Open, Closed
 *     - FeeRate = `Rates!$B$2`, now 0.02, with Rates!B2 (Standard / Percent)
 */
import { cellKey, columnLetter, formulaPieces, shownNumber, type FormulaReference } from '@nexgile/sheet-cells'
import { lastUpTo, textAt, type Block } from './table-text.ts'
import { areaName, areasOf, MAX_FORMULA_LINES, type EqualFormulas } from './xlsx-formulas.ts'
import type { EntryRule, Row, Sheet, Workbook } from './xlsx-sheets.ts'
import { areaOf, type Area, type NamedRange } from './xlsx-workbook.ts'

/** Places, headings and values that one line lists at most. */
const MAX_LISTED = 12
/** The choices that a rule itself holds stand nowhere else; Excel takes 255 characters of them. */
const MAX_CHOICES = 128
const MAX_NAME_CHARS = 80

const listed = (texts: string[], max = MAX_LISTED): string => {
  const more = texts.length - max
  return `${texts.slice(0, max).join(', ')}${more > 0 ? ` and ${more} more` : ''}`
}
const short = (text: string) => (text.length > MAX_NAME_CHARS ? `${text.slice(0, MAX_NAME_CHARS).replace(/[\ud800-\udbff]$/, '').trimEnd()}…` : text)
const unique = (texts: string[]) => [...new Set(texts.filter((text) => text !== ''))]

export class WorkbookRules {
  readonly #sheets: Map<string, Sheet>

  constructor(
    private readonly workbook: Workbook,
    private readonly blocks: Map<Sheet, Block[]>,
  ) {
    this.#sheets = new Map(workbook.sheets.map((sheet) => [sheet.name.toLowerCase(), sheet]))
  }

  formulasOf = (sheet: Sheet): string[] => sheet.formulas.all.map((equal) => this.#formulaLine(sheet, equal))
  entryRulesOf = (sheet: Sheet): string[] => sheet.entryRules.map((rule) => this.#entryLine(sheet, rule))
  names = (): string[] => this.workbook.names.slice(0, MAX_FORMULA_LINES).map((name) => this.#nameLine(name))

  #formulaLine(sheet: Sheet, { text, row, column, runs, cells, notCalculated, isArray }: EqualFormulas): string {
    const areas = areasOf(runs)
    const oneRow = areas.every((area) => area.fromRow === row && area.toRow === row)
    const columns = areas.flatMap((area) => Array.from({ length: area.toColumn - area.fromColumn + 1 }, (_, i) => ({ row: area.fromRow, column: area.fromColumn + i })))
    const what = !oneRow ? listed(unique(columns.slice(0, MAX_LISTED * 10).map((at) => this.#over(sheet, at.row, at.column, false)))) : columns.length > 1 ? this.#beside(sheet, row, column) : this.#nameOf(sheet, row, column, true)
    const notes = [
      ...(isArray ? ['one formula for all of these cells'] : []),
      ...(notCalculated === 0 ? [] : [notCalculated === cells ? 'not calculated' : `not calculated in ${notCalculated} of ${cells} cells`]),
    ]
    return `${listed(areas.map(areaName))}${what && ` (${what})`} = ${this.#code(text)}${notes.map((note) => ` (${note})`).join('')}${this.#with(text, sheet, oneRow)}`
  }

  #nameLine({ name, formula, sheet, isTable, comment }: NamedRange): string {
    const about = isTable ? ' (a table)' : sheet === null ? '' : ` (on the sheet "${sheet}" only)`
    const at = this.#oneReference(formula)
    const area = at && !isTable ? this.#areaOf(at) : null
    const target = at && this.#sheetOf(at)
    const value = target && area && area.fromRow === area.toRow && area.fromColumn === area.toColumn ? textAt(rowAt(target, area.fromRow), area.fromColumn) : ''
    return `${name}${about} = ${this.#code(formula)}${value && `, now ${short(value)}`}${this.#with(formula, null, true)}${comment && ` (comment: ${comment})`}`
  }

  #entryLine(sheet: Sheet, { cells, type, operator, formulas, isEnforced, messages }: EntryRule): string {
    const areas = cells.split(/\s+/).map((ref) => areaOf(ref.includes(':') ? ref : `${ref}:${ref}`)).filter((area) => area !== null)
    const first = areas[0]
    const what = first ? this.#nameOf(sheet, first.fromRow, first.fromColumn, first.fromRow === first.toRow) : ''
    const allowed = type === 'none' || formulas.length === 0 ? '' : type === 'list' ? this.#listOf(formulas[0]!, sheet) : this.#boundsOf(type, operator, formulas)
    const words = [...(allowed ? [`${allowed}${isEnforced ? '' : ' (Excel does not refuse anything else)'}`] : []), ...messages.map((message) => `Excel says: "${message}"`)]
    return `${areas.length > 0 ? listed(areas.map(areaName)) : cells}${what && ` (${what})`}: ${words.join('. ')}`
  }

  /** The choices of a list: written into the rule, or the cells it points to, also by a name. */
  #listOf(formula: string, sheet: Sheet): string {
    const written = /^"([^]*)"$/.exec(formula)?.[1]
    if (written !== undefined) return `one of ${listed(written.replaceAll('""', '"').split(',').map((choice) => choice.trim()), MAX_CHOICES)}`
    const at = this.#cellsOfList(formula, sheet)
    const [from, area] = at ? [this.#sheetOf(at, sheet), this.#areaOf(at)] : [undefined, null]
    const choices = from && area ? unique(from.rows.filter((row) => area.fromRow <= row.number && row.number <= area.toRow).flatMap((row) => row.cells.filter((cell) => area.fromColumn <= cell.column && cell.column <= area.toColumn).map((cell) => short(cell.text)))) : []
    return `one of ${this.#code(formula)}${choices.length > 0 ? `: ${listed(choices)}` : ''}`
  }

  /** Where they stand, also by a name. */
  #cellsOfList(formula: string, sheet: Sheet): FormulaReference | null {
    const named = this.workbook.names.find((n) => n.name.toLowerCase() === formula.toLowerCase() && (n.sheet === null || n.sheet === sheet.name))
    return this.#oneReference(named?.formula ?? formula)
  }

  /**
   * Of the sheets, those in which every filled cell stands in a column of a list from which a person chooses somewhere else: whoever opens the cell with the list sees
   * them all. A list that hangs on the choice before it, as `INDIRECT` makes one, can be each of the named ranges.
   */
  onlyLists(): Sheet[] {
    const columns = new Map<Sheet, Array<readonly [from: number, to: number]>>()
    const add = (at: FormulaReference | null, own: Sheet | null): void => {
      const sheet = at && this.#sheetOf(at, own)
      const [from, to] = [at?.from.col ?? null, (at?.to ?? at?.from)?.col ?? null]
      if (sheet && from !== null && to !== null) columns.set(sheet, [...(columns.get(sheet) ?? []), [from, to]])
    }
    for (const sheet of this.workbook.sheets) {
      for (const { type, formulas: [formula = ''] } of sheet.entryRules) {
        if (type !== 'list') continue
        add(this.#cellsOfList(formula, sheet), sheet)
        if (/\bINDIRECT\(/i.test(formula)) for (const { formula: named } of this.workbook.names) add(this.#oneReference(named), null)
      }
    }
    return [...columns].filter(([sheet, lists]) => sheet.stopped === null && sheet.rows.every(({ cells }) => cells.every(({ column }) => lists.some(([from, to]) => from <= column && column <= to)))).map(([sheet]) => sheet)
  }

  #boundsOf(type: string, operator: string, formulas: string[]): string {
    if (type === 'custom') return `only when ${this.#code(formulas[0]!)} is true`
    const format = { date: 14, time: 20 }[type]
    const [from, to] = formulas.map((formula) => {
      if (!Number.isFinite(Number(formula))) return this.#code(formula)
      return format === undefined ? formula : shownNumber(Number(formula), { id: format, code: undefined }, this.workbook.since1904).text
    })
    const kind = { whole: 'a whole number', decimal: 'a number', date: 'a date', time: 'a time', textLength: 'a text with a length' }[type] ?? 'a value'
    const bounds: Record<string, string> = {
      between: `from ${from} to ${to}`,
      notBetween: `not from ${from} to ${to}`,
      equal: `equal to ${from}`,
      notEqual: `other than ${from}`,
      greaterThan: `greater than ${from}`,
      lessThan: `less than ${from}`,
      greaterThanOrEqual: `of ${from} or more`,
      lessThanOrEqual: `of ${from} or less`,
    }
    return `${kind} ${bounds[operator] ?? `${operator} ${from}`}`
  }

  /** A formula as Excel shows it: other files by their name, and without the marks of functions that older versions do not know. */
  #code(formula: string): string {
    const shown = formula
      .replace(/"(?:[^"]|"")*"|(?<![\p{L}\p{N}_.])_xl(?:fn|ws|pm|udf)\.|(?<![\p{L}\p{N}_\][])\[(\d+)\](?=[\p{L}_!])/gu, (whole, file: string | undefined) => {
        if (file === undefined) return whole.startsWith('"') ? whole : ''
        return `[${this.workbook.otherFiles[Number(file) - 1] || file}]`
      })
      .replace(/\s*[\r\n]+\s*/g, ' ')
      .trim()
    return shown.includes('`') ? `\`\` ${shown} \`\`` : `\`${shown}\``
  }

  /** `, with D (Order value), Rates!B2 (Standard / Percent)`: the headings of what a formula works with. */
  #with(formula: string, sheet: Sheet | null, oneRow: boolean): string {
    const names = new Map<string, string>()
    for (const piece of formulaPieces(formula)) {
      if (typeof piece === 'string' || piece.from.col === null) continue
      const target = this.#sheetOf(piece, sheet)
      if (!target) continue
      const { from, to } = piece
      const place = (cell: string) => `${piece.sheet && `${piece.sheet}!`}${cell}`
      const row = from.row === null ? null : from.row + 1
      if (!to && row !== null && (oneRow || from.rowFixed)) names.set(place(cellKey(from.row!, from.col!)), this.#nameOf(target, row, from.col!, true))
      else {
        const last = Math.min(to?.col ?? from.col!, from.col! + MAX_LISTED)
        for (let column = from.col!; column <= last; column++) names.set(place(columnLetter(column)), this.#over(target, row, column, to !== null))
      }
    }
    const known = [...names].filter(([, name]) => name !== '').map(([place, name]) => `${place} (${name})`)
    return known.length > 0 ? `, with ${listed(known)}` : ''
  }

  #sheetOf({ sheet }: FormulaReference, own: Sheet | null = null): Sheet | undefined {
    if (sheet === '') return own ?? undefined
    return this.#sheets.get(sheet.replace(/^'([^]*)'$/, '$1').replaceAll("''", "'").toLowerCase())
  }

  /** The reference that is the whole formula. */
  #oneReference(formula: string): FormulaReference | null {
    const [piece, ...others] = formulaPieces(formula)
    return piece !== undefined && typeof piece !== 'string' && others.length === 0 ? piece : null
  }

  #areaOf({ from, to }: FormulaReference): Area | null {
    const last = to ?? from
    if (from.row === null || from.col === null || last.row === null || last.col === null) return null
    return { fromRow: from.row + 1, fromColumn: from.col, toRow: last.row + 1, toColumn: last.col }
  }

  /** The words beside a cell, when they are what tells it from others, and the heading over it. */
  #nameOf = (sheet: Sheet, row: number, column: number, withBeside: boolean): string => unique([withBeside ? this.#beside(sheet, row, column) : '', this.#over(sheet, row, column, false)]).join(' / ')

  /** The first words of the row, left of the cell. */
  #beside(sheet: Sheet, row: number, column: number): string {
    const cell = rowAt(sheet, row)?.cells[0]
    return cell && cell.column < column && cell.kind === 'text' && /\p{L}/u.test(cell.text) ? short(cell.text) : ''
  }

  /** The heading of a column in the table that has the row, or in the first table that has the column. */
  #over(sheet: Sheet, row: number | null, column: number, isRange: boolean): string {
    const blocks = this.blocks.get(sheet) ?? []
    const block = row === null ? blocks.find((b) => b.heading?.columns.includes(column)) : lastUpTo(blocks, row, (b) => b.all[0]!.number)
    if (!block?.heading) return ''
    // a heading is not the heading of itself, but the first cell of a range may be one
    if (row !== null && !isRange && row <= (block.heading.rows.at(-1)?.number ?? 0) && block.all.includes(block.heading.rows[0]!)) return ''
    const text = block.heading.texts[block.heading.columns.indexOf(column)] ?? ''
    // a letter that stands for a missing heading says nothing, nor does a number; a year does
    return text === columnLetter(column) || text === `(column ${columnLetter(column)})` || !/\p{L}|^(19|20)\d\d/u.test(text) ? '' : short(text)
  }
}

const rowAt = (sheet: Sheet, number: number): Row | undefined => {
  const row = lastUpTo(sheet.rows, number, (r) => r.number)
  return row?.number === number ? row : undefined
}
