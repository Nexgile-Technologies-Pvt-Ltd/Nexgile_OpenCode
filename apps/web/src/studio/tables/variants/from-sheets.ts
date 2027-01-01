/**
 * Variants out of a workbook (STP-2), without React: ten countries are ten sheets with the same columns, or ten columns of one sheet. What such a
 * sheet says is laid over the basis, and only what is different becomes the variant. Nothing is lost without a word: a row, a column or a cell that
 * the table has no place for is named.
 */
import type { ObjectData } from '@nexgile/agent-spec/schema'
import {
  choiceOf, columnsNamed, countOf, fromView, goesByPlace, isOfNumbers, meaningOf, newRowIds, newVariant, numbersIn, paste, sameChoice, tidied,
  type DraftRow, type TableColumn, type TableDraft, type VariantsDraft,
} from '@nexgile/agent-spec/tables'
import { eachRowOfText, rowsOfWorkbook, TooManyTexts, type SheetCell, type SheetRow } from '@nexgile/file-readers/table-rows'
import { openWorkbook } from '@nexgile/file-readers/xlsx-workbook'
import { variantIn } from './edits'
import { MOST_SHEETS, THE_FILE, type FoundInFile, type FoundVariant, type HowMeant, type Left, type SheetsAnswer, type SheetsQuestion, type TableAsked, type Unread } from './take-in'
import { choicesOf } from './words'

/** A sheet as texts, each cell as a person would type it into the table: numbers with a point, days as 2027-03-31. */
export interface SheetText {
  name: string
  rows: { number: number; cells: string[] }[]
}
export interface ReadFile {
  sheets: SheetText[]
  /** Sheets behind the last one that is read. */
  more: number
}

const textOfCell = (cell: SheetCell): string => {
  switch (cell.kind) {
    case 'text': return cell.text
    case 'number': return cell.day ? `${cell.day}${cell.time !== undefined ? `T${cell.time}` : ''}` : cell.exact
    case 'boolean': return cell.is ? 'yes' : 'no'
    // nobody can read these as a value, and the cell is named
    case 'error': return cell.name
    default: return '#CALC!'
  }
}
const lineOf = ({ number, cells }: SheetRow) => ({ number, cells: Array.from({ length: Math.max(-1, ...cells.keys()) + 1 }, (_, column) => (cells.has(column) ? textOfCell(cells.get(column)!) : '')) })

export function readSheets(bytes: Uint8Array, name: string, most: number): ReadFile {
  const rowsOf = (read: (onRow: (row: SheetRow) => void) => void) => { const rows: SheetText['rows'] = []; read((row) => rows.push(lineOf(row))); return rows }
  if (!/\.xls[xm]$/i.test(name)) return { sheets: [{ name: name.replace(/\.[^.]*$/, ''), rows: rowsOf((onRow) => void eachRowOfText(bytes, onRow)) }], more: 0 }
  const shown = openWorkbook(bytes).sheets.filter(({ hidden }) => !hidden)
  const read = rowsOfWorkbook(bytes)
  return { sheets: shown.slice(0, most).map((sheet, at) => ({ name: sheet.name.trim(), rows: rowsOf((onRow) => read(at + 1, onRow)) })), more: Math.max(0, shown.length - most) }
}

const OTHERWISE = new Set(['otherwise', 'in all other cases', 'all other cases', 'else'])
const BASES = new Set(['basis', 'base', 'default', 'standard', 'general', 'all'])
const plain = (text: string): string => text.normalize('NFC').trim().toLowerCase().replaceAll(/[\s_-]+/g, ' ')
/** Titles can stand above the table. */
const LOOKED_FOR_HEAD = 20

interface Head { at: number; places: (number | 'id' | 'note' | null)[] }
function headIn(columns: readonly TableColumn[], { rows }: SheetText, least: number): Head | null {
  for (const [at, { cells }] of rows.slice(0, LOOKED_FOR_HEAD).entries()) {
    const places = columnsNamed(columns, cells)
    if (places.filter((place) => typeof place === 'number').length >= least) return { at, places }
  }
  return null
}
/** Of a sheet with one column for each variant. Its head may know no column of the table: then it is the first line with more than a title in it. */
function wideHeadIn(columns: readonly TableColumn[], { rows }: SheetText): Head | null {
  const lines = rows.slice(0, LOOKED_FOR_HEAD).map(({ cells }, at) => ({ at, places: columnsNamed(columns, cells), filled: cells.filter((cell) => cell.trim() !== '').length }))
  const head = lines.find(({ places }) => places.some((place) => place !== null && place !== 'note')) ?? lines.find(({ filled }) => filled >= 2) ?? lines[0]
  return head ? { at: head.at, places: head.places } : null
}
const whole = (columns: readonly TableColumn[]): number => Math.min(2, columns.length)
const namesIn = ({ rows }: SheetText, { at, places }: Head): string[] => rows[at]!.cells.flatMap((name, index) => (places[index] === null && name.trim() !== '' ? [name.trim()] : []))

/** What the file most likely is. Somebody sees it and can say something else. */
export function guessHow({ columns, draft }: Pick<TableAsked, 'columns' | 'draft'>, sheets: readonly SheetText[]): HowMeant {
  const tables = sheets.filter((sheet) => headIn(columns, sheet, whole(columns)))
  // one sheet with columns that the table does not have, beside those by which its rows are known
  const wide = sheets.find((sheet) => { const head = wideHeadIn(columns, sheet); return head !== null && namesIn(sheet, head).length >= 2 })
  const by = tables.length >= 2 || !wide ? 'sheets' as const : 'columns' as const
  const basis = tables.find(({ name }) => BASES.has(plain(name)))?.name ?? null
  return { by, basis: draft.rows.length === 0 ? (basis ?? tables[0]?.name ?? null) : basis, sheet: (wide ?? sheets[0])?.name ?? '', column: columnFor(columns, wide) }
}

/** The column of the table that can read the most of what stands in the columns of the variants, and of two such the one that takes less. */
function columnFor(columns: readonly TableColumn[], sheet: SheetText | undefined): number {
  const head = sheet && wideHeadIn(columns, sheet)
  if (!head) return Math.max(0, columns.findIndex(({ schema }) => schema.type !== 'object'))
  const under = head.places.flatMap((place, index) => {
    if (place !== null || (sheet.rows[head.at]!.cells[index] ?? '').trim() === '') return []
    const said = sheet.rows.slice(head.at + 1).map(({ cells }) => (cells[index] ?? '').trim()).filter((text) => text !== '')
    return said.length > 0 ? [said] : []
  })
  // a column of words beside the amounts explains the row, and says nothing against them
  const withDigits = under.filter((said) => said.some((text) => /\d/.test(text)))
  const scores = columns.map((column, index) => {
    const { schema } = column
    const readOf = (texts: readonly string[]) => texts.filter((text) => meaningOf(column, text) !== null).length / Math.max(1, texts.length)
    const read = readOf(under.flat())
    // a free text takes everything, and a column that stands in the sheet already is the basis of itself
    const isStrict = isOfNumbers(schema) || schema.type === 'boolean' || (schema.type === 'string' && (schema.enum !== undefined || schema.format !== undefined))
    // a single "on request" between amounts is a mistake to name, and many of them say that another column is meant
    return schema.type === 'object' || schema.type === 'array' ? -1 : read + (isStrict && readOf((withDigits.length > 0 ? withDigits : under).flat()) >= 0.75 ? 0.5 : 0) + (head.places.includes(index) ? 0 : 0.25)
  })
  return scores.indexOf(Math.max(...scores))
}

export function findVariants(asked: TableAsked, sheets: readonly SheetText[], how: HowMeant): FoundInFile {
  const found = how.by === 'sheets' ? bySheets(asked, sheets, how) : byColumns(asked, sheets.find(({ name }) => name === how.sheet), how.column)
  // two columns can have one name, and somebody has to be able to say which one is meant
  const times = new Map<string, number>()
  return { ...found, variants: found.variants.map((one) => {
    const time = (times.get(one.name) ?? 0) + 1
    times.set(one.name, time)
    return time === 1 ? one : { ...one, name: `${one.name} (${time})` }
  }) }
}

// --- One sheet for each variant -----------------------------------------------------------------------------------------------------------

function bySheets({ columns, draft, input, by }: TableAsked, sheets: readonly SheetText[], { basis: basisName }: HowMeant): FoundInFile {
  const left: Left[] = []
  const read = sheets.flatMap((sheet) => {
    const head = headIn(columns, sheet, whole(columns))
    if (!head) {
      if (sheet.rows.length > 0) left.push({ sheet: sheet.name, why: 'no_head', names: [] })
      return []
    }
    const unknown = namesIn(sheet, head)
    if (unknown.length > 0) left.push({ sheet: sheet.name, why: 'columns', names: unknown })
    return [{ sheet, table: tableIn(columns, draft, sheet, head) }]
  })
  const first = read.find(({ sheet }) => sheet.name === basisName)
  const basis = first ? laidOver(columns, draft, first.table) : null
  const under: TableDraft = basis ? { ...draft, ...basis } : draft
  const byColumn = columns.findIndex(({ kind, name }) => kind === 'input' && name === by)
  return {
    basis, left,
    variants: read.filter((one) => one !== first).map(({ sheet, table }) => {
      // a sheet can say in each row for which country it is
      const said = byColumn < 0 ? [] : [...new Set(table.rows.flatMap(({ cells }) => (cells[byColumn] ? [cells[byColumn]] : [])))]
      const isSaid = said.length === 1 && plain(said[0]!) !== 'any' && under.rows.every(({ cells }) => meaningOf(columns[byColumn]!, cells[byColumn]!) === 'null')
      const own = isSaid ? { ...table, rows: table.rows.map((row) => ({ ...row, cells: row.cells.with(byColumn, null) })) } : table
      return foundVariant({ columns, draft: under, input, by }, sheet.name, laidOver(columns, under, own), isSaid ? said[0]! : sheet.name)
    }),
  }
}

interface SheetTable {
  /** Null in a column that the sheet does not have. */
  rows: { id: string | null; cells: (string | null)[]; note: string }[]
  otherwise: (string | null)[] | null
}
function tableIn(columns: readonly TableColumn[], { fits }: TableDraft, { rows }: SheetText, { at, places }: Head): SheetTable {
  const idAt = places.indexOf('id')
  const lines = rows.slice(at + 1).map(({ cells }) => cells).filter((cells) => cells.some((text, index) => places[index] !== null && places[index] !== undefined && text.trim() !== ''))
  // the first column that says something can say it of all other cases, also in a table without names for its rows
  const isRest = (cells: readonly string[]) => OTHERWISE.has(plain(cells[idAt < 0 ? cells.findIndex((text) => text.trim() !== '') : idAt] ?? ''))
  // only what the table has a place for, and not the names of the rows: two lines with one name are two rows, and `paste` would make one of them
  const kept = places.flatMap((place, index) => (typeof place === 'number' || place === 'note' ? [{ index, name: place === 'note' ? 'note' : columns[place]!.name }] : []))
  const read = (some: readonly (readonly string[])[]) =>
    paste(columns, { fits, rows: [], otherwise: null }, { row: 0, column: 0 }, [kept.map(({ name }) => name), ...some.map((cells) => kept.map(({ index }) => cells[index] ?? ''))])
  const isThere = columns.map((_, index) => places.includes(index))
  const cellsOf = (texts: readonly string[]) => texts.map((text, index) => (isThere[index] ? text : null))
  const plainLines = lines.filter((cells) => !isRest(cells))
  const [last] = lines.filter(isRest).map((cells) => cells.map((text, index) => { const place = places[index]; return typeof place === 'number' && columns[place]!.kind === 'output' ? text : '' }))
  return {
    rows: read(plainLines).draft.rows.map(({ cells, note }, index) => ({ id: (idAt >= 0 && plainLines[index]![idAt]?.trim()) || null, cells: cellsOf(cells), note })),
    otherwise: last ? cellsOf(read([last]).draft.rows[0]?.cells ?? columns.map(() => '')).map((text, index) => (columns[index]!.kind === 'input' ? '' : text)) : null,
  }
}

/** The table of a sheet as a table that begins with this basis: a row that the basis has keeps its name, and what the sheet does not say is as there. */
function laidOver(columns: readonly TableColumn[], basis: TableDraft, { rows, otherwise }: SheetTable): Pick<TableDraft, 'rows' | 'otherwise'> {
  const ids = new Set(basis.rows.map(({ id }) => id))
  const isNamed = rows.some(({ id }) => id !== null && ids.has(id))
  const same = isNamed ? rows.map(({ id }) => (id === null ? -1 : basis.rows.findIndex((row) => row.id === id))) : aligned(columns, basis.rows.map(({ cells }) => cells), rows.map(({ cells }) => cells), goesByPlace(basis))
  const named = rows.map(({ id }) => (id !== null && !ids.has(id) && /^[a-z][a-z0-9-]{0,63}$/.test(id) ? id : null))
  const taken = new Set<string>()
  const fresh = newRowIds([...ids, ...named.flatMap((id) => id ?? [])], rows.length)
  return {
    rows: rows.map(({ cells, note }, index): DraftRow => {
      const row = basis.rows[same[index]!]
      const isFirst = row !== undefined && !taken.has(row.id)
      const id = isFirst ? row.id : named[index] !== null && !taken.has(named[index]!) ? named[index]! : fresh.shift()!
      taken.add(id)
      return { id, cells: columns.map((column, at) => inPlace(column, cells[at] ?? null, isFirst ? row.cells[at]! : null)), note: note === '' && isFirst ? row.note : note }
    }),
    otherwise: otherwise ? columns.map(({ kind }, at) => (kind === 'input' ? '' : (otherwise[at] ?? basis.otherwise?.[at] ?? ''))) : basis.otherwise,
  }
}

/** A cell of the sheet in the table: what is not said is as in the basis, and a number alone takes the place of the one number there, so `300` over `<= 500.00` is `<= 300`. */
function inPlace(column: TableColumn, text: string | null, basis: string | null): string {
  if (text === null) return basis ?? (column.kind === 'input' ? 'any' : '')
  // whoever leaves a condition empty in a sheet means that it does not matter, where the basis says so too
  if (text.trim() === '' && column.kind === 'input' && (basis === null || meaningOf(column, basis) === 'null')) return 'any'
  // `500` over `500.00` is no change
  const said = basis === null ? null : meaningOf(column, text)
  if (said !== null && said === meaningOf(column, basis!)) return basis!
  if (basis === null || column.kind !== 'input' || !isOfNumbers(column.schema) || !/^[-+]?\d+(?:\.\d+)?$/.test(text.trim())) return text
  const numbers = numbersIn(basis)
  return numbers.length === 1 && basis.trim() !== numbers[0] ? tidied(column, basis.replace(numbers[0]!, text.trim())) : text
}

/** Which row of the basis each line is, or -1. A line that says the same in every cell comes first, and then the most alike, in one order. */
export function aligned(columns: readonly TableColumn[], basis: readonly (readonly string[])[], lines: readonly (readonly (string | null)[])[], isByPlace: boolean): number[] {
  const mean = (cells: readonly (string | null)[], under?: readonly string[]) => cells.map((text, index) => (text === null ? null : (meaningOf(columns[index]!, under ? inPlace(columns[index]!, text, under[index]!) : text) ?? `text ${text}`)))
  const there = basis.map((cells) => mean(cells) as string[])
  const mine = lines.map((cells) => mean(cells))
  const found = lines.map(() => -1)
  const isSame = (line: number, row: number) => mine[line]!.every((said, index) => said === null || said === there[row]![index])
  let [openLines, openRows] = [lines.map((_, index) => index), basis.map((_, index) => index)]
  if (isByPlace) {
    while (openLines.length > 0 && openRows.length > 0 && isSame(openLines[0]!, openRows[0]!)) found[openLines.shift()!] = openRows.shift()!
    while (openLines.length > 0 && openRows.length > 0 && isSame(openLines.at(-1)!, openRows.at(-1)!)) found[openLines.pop()!] = openRows.pop()!
  } else {
    const free = new Set(openRows)
    openLines = openLines.filter((line) => {
      for (const row of free) if (isSame(line, row)) { found[line] = row; free.delete(row); return false }
      return true
    })
    openRows = [...free]
  }
  // the usual way of finding what two lists have in common, with "how much is different" in place of "the same"
  const cost = openLines.map((line) => openRows.map((row) => {
    const said = mean(lines[line]!, basis[row]!)
    const asked = said.flatMap((one, index) => (one === null || (one === 'null' && there[row]![index] === 'null') ? [] : [one === there[row]![index]]))
    return asked.length === 0 ? 0 : asked.filter((is) => !is).length / asked.length
  }))
  const best = Array.from({ length: openLines.length + 1 }, () => new Float64Array(openRows.length + 1))
  for (let line = openLines.length; line >= 0; line--) {
    for (let row = openRows.length; row >= 0; row--) {
      if (line === openLines.length && row === openRows.length) continue
      best[line]![row] = Math.min(
        line < openLines.length ? best[line + 1]![row]! + ALONE : Infinity,
        row < openRows.length ? best[line]![row + 1]! + ALONE : Infinity,
        line < openLines.length && row < openRows.length ? best[line + 1]![row + 1]! + cost[line]![row]! : Infinity,
      )
    }
  }
  for (let [line, row] = [0, 0]; line < openLines.length && row < openRows.length;) {
    if (best[line]![row] === best[line + 1]![row + 1]! + cost[line]![row]!) found[openLines[line++]!] = openRows[row++]!
    else if (best[line]![row] === best[line + 1]![row]! + ALONE) line++
    else row++
  }
  return found
}
/** Two rows of which more than two thirds are different are two rows, and not one that somebody changed. */
const ALONE = 1 / 3

// --- One column for each variant ----------------------------------------------------------------------------------------------------------

function byColumns(asked: TableAsked, sheet: SheetText | undefined, column: number): FoundInFile {
  const { columns, draft } = asked
  const head = sheet && wideHeadIn(columns, sheet)
  if (!sheet || !head) return { variants: [], basis: null, left: sheet && sheet.rows.length > 0 ? [{ sheet: sheet.name, why: 'no_head', names: [] }] : [] }
  const { places } = head
  const names = sheet.rows[head.at]!.cells
  const lines = sheet.rows.slice(head.at + 1).filter(({ cells }) => cells.some((text) => text.trim() !== ''))
  const isByOrder = places.every((place) => place === null)
  const rows = isByOrder ? byOrder(draft, lines.map(({ number }) => number - sheet.rows[head.at]!.number - 1)) : rowsFor(columns, draft, places, lines.map(({ cells }) => cells))
  const left: Left[] = isByOrder && rows.some((row) => row !== null) ? [{ sheet: sheet.name, why: 'order', names: [] }] : []
  const lost = lines.filter((_, index) => rows[index] === null).map(({ number }) => String(number))
  if (lost.length > 0) left.push({ sheet: sheet.name, why: 'rows', names: lost })
  const twice = lines.filter((_, index) => rows[index] !== null && rows.indexOf(rows[index]!) < index).map(({ number }) => String(number))
  if (twice.length > 0) left.push({ sheet: sheet.name, why: 'twice', names: twice })
  const variants = names.flatMap((name, place) => {
    if (places[place] !== null || name.trim() === '') return []
    const said = lines.map(({ cells }) => cells[place] ?? '')
    // as a paste of this one column: the texts of a file say together how it writes its numbers and days
    const texts = paste([columns[column]!], { fits: draft.fits, rows: [], otherwise: null }, { row: 0, column: 0 }, [[''], ...said.map((text) => [text])]).draft.rows.slice(1).map(({ cells }) => cells[0]!)
    const own = new Map(texts.flatMap((text, index) => { const row = rows[index]; return row === null || row === undefined || rows.indexOf(row) < index || text.trim() === '' ? [] : [[row, text] as const] }))
    const view = {
      rows: draft.rows.map((row) => (own.has(row.id) ? { ...row, cells: row.cells.with(column, inPlace(columns[column]!, own.get(row.id)!, row.cells[column]!)) } : row)),
      otherwise: own.has('otherwise') && columns[column]!.kind === 'output' ? (draft.otherwise ?? columns.map(() => '')).with(column, own.get('otherwise')!) : draft.otherwise,
    }
    return [foundVariant(asked, name.trim(), view, name.trim())]
  })
  return { variants, basis: null, left }
}

/** No column says which row a line is about, so the first line is the first row. A line can be empty. */
function byOrder({ rows, otherwise }: TableDraft, places: readonly number[]): (string | null)[] {
  const ids = [...rows.map(({ id }) => id), ...(otherwise ? ['otherwise'] : [])]
  return places.some((place) => place >= ids.length) ? places.map(() => null) : places.map((place) => ids[place]!)
}

/** Which row of the basis each line is about: by its name, by its number, or by the other columns of the sheet. */
function rowsFor(columns: readonly TableColumn[], draft: TableDraft, places: Head['places'], lines: readonly (readonly string[])[]): (string | null)[] {
  const ids = draft.rows.map(({ id }) => id)
  const idAt = places.indexOf('id')
  if (idAt >= 0) {
    const said = lines.map((cells) => (cells[idAt] ?? '').trim())
    const isNumbered = !said.some((id) => ids.includes(id))
    return said.map((id) => (OTHERWISE.has(plain(id)) ? 'otherwise' : ids.includes(id) ? id : isNumbered && /^\d+$/.test(id) ? (ids[Number(id) - 1] ?? null) : null))
  }
  const cells = lines.map((line) => columns.map((column, index) => { const place = places.indexOf(index); return place < 0 ? null : inPlace(column, tidied(column, line[place] ?? ''), null) }))
  return aligned(columns, draft.rows.map((row) => row.cells), cells, goesByPlace(draft)).map((row) => (row < 0 ? null : ids[row]!))
}

// --- What becomes of it ------------------------------------------------------------------------------------------------------------------

/** One of the table that is not saved: it stands there while it is compared. */
const NEW = 'taken-in'

function foundVariant({ columns, draft, input, by }: TableAsked, name: string, view: Pick<TableDraft, 'rows' | 'otherwise'>, value: string): FoundVariant {
  const known = draft.variants?.of.find(({ id, title, values }) => plain(title) === plain(name) || id === plain(name).replaceAll(' ', '-') || values.some((one) => sameChoice(one) === sameChoice(value)))
  const old = known ?? newVariant(NEW, name, valuesFor(input, by, value))
  const variants: VariantsDraft = { by, whenNone: 'basis', ...draft.variants, of: known ? draft.variants!.of : [...(draft.variants?.of ?? []), old] }
  const variant = variantIn(fromView({ ...draft, variants }, old.id, view, columns), old.id)!
  const at = (row: string, cells: readonly (string | null)[]) => cells.flatMap((text, column): Unread[] => {
    const { kind } = columns[column]!
    if (text === null || (row === 'otherwise' && kind === 'input') || (text.trim() === '' && kind === 'output')) return []
    return meaningOf(columns[column]!, text) === null ? [{ row, column, text }] : []
  })
  const { changed, rows, otherwise } = variant
  return {
    name, takes: known?.id ?? null, values: old.values as string[], variant, count: countOf(variant),
    unread: [...Object.entries(changed).flatMap(([row, { cells }]) => at(row, cells)), ...rows.flatMap(({ id, cells }) => at(id, cells)), ...(otherwise && otherwise !== 'none' ? at('otherwise', otherwise.cells) : [])],
  }
}

/** The value that a name stands for: of a field with a list the one in it, and otherwise the name itself. Empty: somebody has to say it. */
function valuesFor(input: ObjectData, by: string, name: string): string[] {
  const schema = by === '' ? undefined : choiceOf({ input }, by)
  const choices = choicesOf(schema)
  const wanted = plain(name)
  if (schema?.type === 'boolean') return ['yes', 'true'].includes(wanted) ? ['true'] : ['no', 'false'].includes(wanted) ? ['false'] : []
  if (choices.length > 0) return choices.filter((one) => sameChoice(one) === sameChoice(name)).slice(0, 1)
  if (schema?.type === 'integer') return /^-?\d{1,15}$/.test(wanted) ? [wanted] : []
  return [name]
}

// --- Beside the page ---------------------------------------------------------------------------------------------------------------------

/** The file is read once, whatever somebody says about it then. */
const known = new WeakMap<Uint8Array, ReadFile>()
/** With a password, a workbook stands in a file of another kind. */
const isLocked = (bytes: Uint8Array): boolean => bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0

export function answerSheets(files: ReadonlyMap<string, Uint8Array>, { name, asked, how }: SheetsQuestion): SheetsAnswer {
  const bytes = files.get(THE_FILE)
  if (!bytes) return { ok: false, why: 'damaged' }
  if (isLocked(bytes)) return { ok: false, why: 'password' }
  let read = known.get(bytes)
  try {
    read ??= readSheets(bytes, name, MOST_SHEETS)
  } catch (error) {
    return { ok: false, why: error instanceof TooManyTexts ? 'too_much' : 'damaged' }
  }
  known.set(bytes, read)
  const { sheets, more } = read
  if (sheets.every(({ rows }) => rows.length === 0)) return { ok: false, why: 'nothing' }
  const meant = how ?? guessHow(asked, sheets)
  return { ok: true, how: meant, more, sheets: sheets.map(({ name: one, rows }) => ({ name: one, rows: rows.length })), found: findVariants(asked, sheets, meant) }
}
