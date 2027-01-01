/**
 * Tables of a workbook (ACT-1, #2135): https://learn.microsoft.com/en-us/graph/api/resources/table
 *
 * A row is known by its number in the sheet, as "read-rows" and "find-row" give it, or by what stands in one of its columns. A number can be the one
 * of another row a minute later, so what is written down for the next try says what the row held and what came after it.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere, NotYet } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { each } from '../asking.ts'
import { columnFinder, FIRST_DAY, givenIn } from '../cells.ts'
import { dayOf, zoneIn } from '../clock.ts'
import { isText, versionOf } from '../common.ts'
import type { AppFunction } from '../index.ts'
import type { Show, ShownBefore } from '../shown.ts'
import { changedBy, type Given, objects, some, writtenOver } from './excel-cells.ts'
import {
  addressOf, type Area, areaIn, areaOfTable, askedFor, type Book, bookIn, bookShown, cellsAt, cellsIn, cellsOf, change, columnsOfTable, contentOf, countOf, fieldsOf, formulaIn, heightOf, type Held, heldFrom, inSession, isHeld, MOST_CELLS, MOST_CHANGED, MOST_KEPT, nameOfCell, named, sameName, type Seen, seenAll, seenAt, seenIn,
  type Table, tableNamed, tablesOf, typed, widthOf,
} from './workbook.ts'

type Asking = Pick<Book, 'ask' | 'place'>

// ── Where a table is ──────────────────────────────────────────────────────────────────

/** `body`: its rows, without the names of the columns and without the totals. */
export interface Found { table: Table; name: string; sheet: string; area: Area; body: Area; columns: string[]; columnOf: (name: string) => number }

/** The table of the input. Without a name, the only one: with several, nobody guesses which one is to be changed. */
export async function tableIn(book: Asking, name: Json | undefined): Promise<Found> {
  const all = await tablesOf(book)
  if (!isText(name) && all.length > 1) throw new BadInput(`This workbook has several tables, so say which one is meant: ${named(all.map((one) => one.name))}.`)
  return placeOf(book, tableNamed(all, name))
}
async function placeOf(book: Asking, table: Table): Promise<Found> {
  // Excel takes one request after the other for a workbook, so nothing is won by asking at once
  const area = await areaOfTable(book, table.name)
  const columns = await columnsOfTable(book, table.name)
  const body = { ...area, top: area.top + (table.showHeaders === false ? 0 : 1), bottom: area.bottom - (table.showTotals === true ? 1 : 0) }
  return { table, name: table.name, sheet: area.sheet, area, body, columns, columnOf: columnFinder(columns, { width: widthOf(area), from: area.left, what: `The table "${table.name}"`, where: 'It' }) }
}
const inColumn = (area: Area, column: number): Area => ({ ...area, left: area.left + column, right: area.left + column })
const inRow = (area: Area, row: number): Area => ({ ...area, top: row, bottom: row })
const isEmpty = (row: readonly Seen[]): boolean => row.every((one) => contentOf(one).kind === 'empty')

// ── Finding a row ─────────────────────────────────────────────────────────────────────

const LOOKED = 'values,numberFormat,valueTypes,text'
const plain = (text: string): string => text.trim().toLowerCase()
/** `same` compares a number as a number, so "1200" finds what Excel shows as "1.200,00 €". */
function fits({ held, shown }: Seen, value: string, how: string): boolean {
  const [wanted, texts] = [plain(value), [held.text, shown ?? ''].map(plain)]
  if (how === 'contains') return texts.some((text) => text.includes(wanted))
  if (how === 'begins') return texts.some((text) => text.startsWith(wanted))
  return wanted === '' ? held.kind === 'empty' : texts.includes(wanted) || (/^-?\d+(\.\d+)?$/.test(wanted) && ['number', 'percent'].includes(held.kind) && Number(wanted) === Number(held.text)) || (held.kind === 'date' && wanted.slice(0, 10) === held.text)
}
const MOST_LOOKS = 10
/** Which rows have it in this column, by their number in the sheet from 0. `upTo`: up to which row was looked. */
async function rowsWith(book: Asking, body: Area, column: number, value: string, how: string, most: number): Promise<{ rows: number[]; cells: Seen[]; upTo: number }> {
  const rows: number[] = []
  const cells: Seen[] = []
  let next = body.top
  for (let look = 0; look < MOST_LOOKS && next <= body.bottom && rows.length < most; look++) {
    const part = { ...inColumn(body, column), top: next, bottom: Math.min(body.bottom, next + MOST_CELLS - 1) }
    for (const [one] of seenIn(part, await cellsIn(book, part, LOOKED))) {
      cells.push(one!)
      if (fits(one!, value, how)) rows.push(one!.row)
    }
    next = part.bottom + 1
  }
  return { rows: rows.slice(0, most), cells, upTo: next - 1 }
}

const findRow: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const zone = zoneIn(input.zone) ?? 'UTC'
  const book = await bookIn(parts)
  const { name, sheet, body, columns, columnOf } = await tableIn(book, input.table)
  const { rows, upTo } = await rowsWith(book, body, columnOf(String(input.column)), String(input.value), String(input.how ?? 'same'), limit + 1)
  if (upTo < body.bottom && rows.length <= limit) note(`Only the rows up to ${upTo + 1} were looked through. The table goes on to row ${body.bottom + 1}.`)
  // rows that lie near each other come together
  const groups: Array<{ top: number; bottom: number }> = []
  for (const row of rows) {
    const last = groups.at(-1)
    if (last && row - last.bottom <= 50 && (row - last.top + 1) * widthOf(body) <= MOST_CELLS) last.bottom = row
    else groups.push({ top: row, bottom: row })
  }
  const seen = (await each(groups, (group) => seenAt(book, { ...body, ...group }), 4)).flat(1)
  return { rows: seen.filter((row) => rows.includes(row[0]!.row) && !isEmpty(row)).map((row) => rowShown({ name, sheet, columns }, row, zone)) }
}
export const rowShown = ({ name, sheet, columns }: Pick<Found, 'name' | 'sheet' | 'columns'>, row: readonly Seen[], zone: string): JsonObject => ({
  table: name, sheet, row: row[0]!.row + 1,
  cells: row.flatMap((one, at) => (contentOf(one).kind === 'empty' ? [] : [{ column: columns[at] ?? '', cell: nameOfCell(one.row, one.column), ...fieldsOf(one.held, zone), ...(one.formula !== null && { formula: one.formula }) }])),
})

const numberIn = ({ row }: JsonObject): number | null => (row === undefined || row === null ? null : Number(row) - 1)
const isWithValue = ({ column, value }: JsonObject): boolean => isText(column) && typeof value === 'string'
/** Named by what stands in it alone. It stays the same row when others above it come and go. */
const isByValue = (input: JsonObject): boolean => numberIn(input) === null && isWithValue(input)
/** The one row that the input means, from 0. With a number and a value, the value says whether it is still the same row. */
async function rowIn(book: Asking, { name, body, columns, columnOf }: Found, input: JsonObject): Promise<number> {
  const [row, isKeyed] = [numberIn(input), isWithValue(input)]
  if (row === null && !isKeyed) throw new BadInput('Say which row is meant: its number in "row", or what stands in one of its columns, with "column" and "value".')
  if (row !== null && (row < body.top || row > body.bottom)) throw new BadInput(`Row ${row + 1} is not in the table "${name}". Its rows are ${body.top + 1} to ${body.bottom + 1}.`)
  if (!isKeyed) return row!
  const column = columnOf(String(input.column))
  const { rows, upTo } = await rowsWith(book, row === null ? body : inRow(body, row), column, String(input.value), 'same', 21)
  const what = `"${startOf(String(input.value), 100)}" in "${columns[column] ?? ''}"`
  if (row !== null) {
    if (rows.length === 0) throw new ChangedThere(`Row ${row + 1} does not have ${what} now. Nothing was changed. "find-row" says where it is.`)
    return row
  }
  if (rows.length === 0) throw new BadInput(`No row ${upTo < body.bottom ? `up to ${upTo + 1} ` : ''}has ${what}.`)
  if (rows.length > 1) throw new BadInput(`${rows.length > 20 ? 'More than 20' : rows.length} rows have ${what}: ${some(rows.map((one) => String(one + 1)))}. Say which one with "row".`)
  return rows[0]!
}

// ── Rows ──────────────────────────────────────────────────────────────────────────────

/** What the try before has written down, with the row at the place where it is now: others may have deleted rows above it since. */
async function movedWith(book: Book, { body, columnOf }: Found, input: JsonObject): Promise<JsonObject> {
  const known = book.known!
  if (!isByValue(input) || !Array.isArray(known.cells)) return known
  const { rows } = await rowsWith(book, body, columnOf(String(input.column)), String(input.value), 'same', 2)
  const [by, isSure] = [(rows[0] ?? 0) - Number(known.row), rows.length === 1]
  if (!isSure || by === 0) return known
  const moved = (cell: string) => cell.replace(/\d+$/, (row) => String(Number(row) + by))
  return { ...known, row: rows[0]!, cells: known.cells.map((one) => { const [cell, ...rest] = one as Json[]; return [moved(String(cell)), ...rest] }) }
}

const changeRow: AppFunction = async (parts) => {
  const { input } = parts
  const zone = zoneIn(input.zone) ?? 'UTC'
  return inSession(parts, async (now) => {
    const found = await tableIn(now, input.table)
    const { name, sheet, body, columnOf } = found
    const isAgain = typeof now.known?.row === 'number'
    const book = isAgain ? { ...now, known: await movedWith(now, found, input) } : now
    const row = isAgain ? Number(book.known!.row) : await rowIn(book, found, input)
    const taken = new Set<number>()
    const wanted = objects(input.cells).map((given): Given => {
      const [column, where] = [columnOf(String(given.column)), `Column "${String(given.column)}"`]
      if (taken.has(column)) throw new BadInput(`${where} is there twice.`)
      taken.add(column)
      return { given, row, column: body.left + column, held: heldFrom(given, where, zone, input.formulas === true) }
    })
    if (!isAgain) {
      const [there] = await seenAt(book, inRow(body, row))
      const calculates = wanted.findIndex(({ column, held }) => held.kind !== 'formula' && there![column - body.left]!.formula !== null)
      if (calculates >= 0) throw new BadInput(`Column "${String(wanted[calculates]!.given.column)}" calculates its value there. Leave it out, or write over the formula with "change-cells".`)
    }
    return { table: name, sheet, row: row + 1, cells: await writtenOver(parts, book, sheet, wanted, { row }) }
  })
}

export const lineOf = (row: readonly Seen[]): Json => row.map((one) => { const { kind, text } = contentOf(one); return kind === 'empty' ? '' : kind === 'formula' ? '=' : `${kind} ${text}` })
/** So many rows before and after a row say whether it is gone. Without those before it, one that goes above it would look the same. */
const nearOf = (body: Area): number => Math.max(1, Math.min(50, Math.floor(MOST_CELLS / widthOf(body) / 2)))
interface Going extends Found { row: number; seen: Seen[]; state: string; above: string; next: string; count: number }
async function goingRow(book: Asking, input: JsonObject): Promise<Going> {
  const found = await tableIn(book, input.table)
  const row = await rowIn(book, found, input)
  const [near, { body }] = [nearOf(found.body), found]
  const top = Math.max(body.top, row - near)
  const all = await seenAt(book, { ...body, top, bottom: Math.min(body.bottom, row + near) })
  const [above, seen, after] = [all.slice(0, row - top), all[row - top]!, all.slice(row - top + 1)]
  if (heightOf(found.body) === 1 && isEmpty(seen)) throw new BadInput(`The table "${found.name}" has no rows.`)
  return { ...found, row, seen, state: await versionOf(lineOf(seen)), above: await versionOf(above.map(lineOf)), next: await versionOf(after.map(lineOf)), count: heightOf(found.body) }
}
/** Whether the try before this one has deleted the row. Null: nobody can say it. */
async function isRowGone(book: Asking, input: JsonObject, known: JsonObject): Promise<boolean | null> {
  const { body, columnOf } = await tableIn(book, isText(known.table) ? known.table : input.table)
  const [row, count] = [Number(known.row), Number(known.count)]
  // Excel keeps an empty row in a table that has lost its last one
  if (count === 1) return heightOf(body) !== 1 ? null : isEmpty((await seenAt(book, body))[0]!) ? true : (await versionOf(lineOf((await seenAt(book, body))[0]!))) === known.state ? false : null
  const near = nearOf(body)
  const top = Math.max(body.top, row - near)
  const rows = top > body.bottom ? [] : await seenAt(book, { ...body, top, bottom: Math.min(body.bottom, row + near) })
  const [above, there] = [rows.slice(0, row - top), rows.slice(row - top)]
  const isAsBefore = async (from: number) => (await versionOf(there.slice(from, from + near).map(lineOf))) === known.next
  if ((await versionOf(above.map(lineOf))) === known.above) {
    if (heightOf(body) === count - 1 && (await isAsBefore(0))) return true
    if (heightOf(body) === count && there.length > 0 && (await versionOf(lineOf(there[0]!))) === known.state && (await isAsBefore(1))) return false
  }
  if (!isByValue(input)) return null
  // others work in the table too, so its places say nothing. The value does
  const { rows: now } = await rowsWith(book, body, columnOf(String(input.column)), String(input.value), 'same', 2)
  // as many rows as before: somebody may have written another value into it
  if (now.length === 0) return heightOf(body) < count ? true : null
  // a row that somebody has added since would be the last one
  const isNew = now[0] === body.bottom && known.isLast !== true
  return now.length === 1 && !isNew && (await versionOf(lineOf((await seenAt(book, inRow(body, now[0]!)))[0]!))) === known.state ? false : null
}
const shownRow: Show = async (parts): Promise<ShownBefore> => {
  const { input, known } = parts
  const book = await bookShown(parts)
  if (known !== null && (await isRowGone(book, input, known)) !== false) return { parts: [] }
  const { name, row, seen, state, columns } = await goingRow(book, input)
  // the number of a row that is named by its value is no part of what somebody agrees to: it changes when a row above goes
  const isNamed = isByValue(input)
  return {
    parts: [{ title: isNamed ? name : `${name}, ${row + 1}`, text: seen.map((one, at) => `${columns[at] ?? ''}: ${startOf(one.held.text, 200)}`).join('\n'), raw: { state, ...(!isNamed && { row }) } }],
    records: 1,
    facts: [{ kind: 'stands_in', value: String(input.file) }],
  }
}
const GONE = 'Somebody has changed this table in the meantime'
const deleteRow: AppFunction = async (parts) => {
  const { input, agreed } = parts
  return inSession(parts, async (book) => {
    const isGone = book.known === null ? false : await isRowGone(book, input, book.known)
    if (isGone === null) throw new NotYet(`${GONE}, so nobody can say whether the row is deleted already.`)
    if (isGone) return { table: book.known!.table!, sheet: book.known!.sheet!, row: Number(book.known!.row) + 1 }
    const { name, sheet, body, row, state, above, next, count } = await goingRow(book, input)
    const seen = agreed?.parts[0]?.raw
    if (seen !== undefined && (seen.state !== state || (seen.row !== undefined && seen.row !== row))) throw new ChangedThere(`${GONE}, so the row stays.`)
    if (book.known === null || book.known.row !== row || book.known.count !== count) await book.writeDown({ table: name, sheet, row, state, above, next, count, isLast: row === body.bottom })
    await change(book, 'DELETE', '/tables/{table}/rows/{row}', { sheet, values: { table: name, row: String(row - body.top) } })
    return { table: name, sheet, row: row + 1 }
  })
}

/** What a step has added, as its answer says it. The number is the one of then: others may have sorted the table since, or deleted a row above. */
interface Added { row: number; state: string }
const addedIn = (value: Json | undefined): Added[] => objects(value).map(({ row, state }) => ({ row: Number(row) - 1, state: String(state) }))
/** Where the rows stand now, one place for each. Null: no row is as this one was added. Two rows with the same in them are the same for everybody who reads the table. */
async function placesNow(book: Asking, body: Area, added: readonly Added[]): Promise<Array<number | null>> {
  const [top, bottom] = [Math.max(body.top, Math.min(...added.map(({ row }) => row))), Math.min(body.bottom, Math.max(...added.map(({ row }) => row)))]
  const places = new Map<string, number[]>()
  const look = async (part: Area): Promise<void> => {
    const states = await Promise.all((await seenAll(book, part)).map((row) => versionOf(lineOf(row))))
    for (const [at, state] of states.entries()) places.set(state, [...(places.get(state) ?? []), part.top + at])
  }
  const isNear = top <= bottom && heightOf(body) * widthOf(body) > MOST_CELLS
  if (isNear) await look({ ...body, top, bottom })
  const take = (): Array<number | null> => {
    const free = new Map([...places].map(([state, rows]) => [state, [...rows]]))
    // whoever still stands where it was is that one, and the others are looked for among the rest
    const found = added.map(({ row, state }) => { const rows = free.get(state); const at = rows?.indexOf(row) ?? -1; return at < 0 ? null : rows!.splice(at, 1)[0]! })
    return found.map((row, at) => row ?? free.get(added[at]!.state)?.shift() ?? null)
  }
  const near = isNear ? take() : added.map(() => null)
  if (!near.includes(null)) return near
  places.clear()
  await look(body)
  return take()
}
/** Rows that lie one below the other go together: the last ones first, so that the others keep their numbers. */
function blocksOf(rows: readonly number[]): Array<{ top: number; bottom: number }> {
  const blocks: Array<{ top: number; bottom: number }> = []
  for (const row of rows.toSorted((a, b) => b - a)) {
    const last = blocks.at(-1)
    if (last?.top === row + 1) last.top = row
    else blocks.push({ top: row, bottom: row })
  }
  return blocks
}
const listed = (rows: readonly number[]): string => `${rows.length === 1 ? 'row' : 'rows'} ${some(rows.map((row) => String(row + 1)))}`

/** `left`: "1" for each row that still had to go before the try, `going`: those that it took out, `count`: how many rows the table had then. */
interface Known { left: string; going: string; count: number }
const marked = (all: string, rows: readonly number[], as: '0' | '1'): string => [...all].map((one, at) => (rows.includes(at) ? as : one)).join('')
const withMark = (all: string, mark: '0' | '1'): number[] => [...all].flatMap((one, at) => (one === mark ? [at] : []))
/** Which rows still have to go after a try whose answer nobody has heard. Null: nobody can say it. */
function leftAfter({ left, going, count }: Known, isThere: (at: number) => boolean, now: { count: number; isBare: boolean }): string | null {
  const [gone, tried] = [withMark(left, '0'), withMark(going, '1')]
  const there = tried.filter(isThere)
  // Excel can forget what was done in a session that has ended by itself. Then the table is as long as it was before
  if (there.length === tried.length) return gone.length > 0 && gone.every(isThere) && now.count >= count + gone.length ? marked(left, gone, '1') : left
  // they go together or not at all. Excel keeps an empty row in a table that has lost its last one
  return there.length === 0 && (now.count < count || (count === 1 && now.isBare)) ? marked(left, tried, '0') : null
}
const takeRowsAway: AppFunction = async (parts) => {
  const { input } = parts
  const all = addedIn(input.added)
  return inSession(parts, async (book) => {
    let known = book.known as unknown as Known | null
    for (let left = '1'.repeat(all.length); ; known = null) {
      const { name, sheet, body } = await tableIn(book, input.table)
      const count = heightOf(body)
      const isBare = count === 1 && isEmpty((await seenAt(book, body))[0]!)
      // those that have to go come first, when a colleague has added a row with the same in it
      const inOrder = [...withMark(known?.left ?? left, '1'), ...withMark(known?.left ?? left, '0')]
      const places = isBare ? [] : await placesNow(book, body, inOrder.map((at) => all[at]!))
      const placeOf = new Map(inOrder.map((at, index) => [at, places[index] ?? null]))
      if (known !== null) {
        const after = leftAfter(known, (at) => placeOf.get(at) !== null, { count, isBare })
        if (after === null) throw new NotYet(`${GONE}, so nobody can say whether the rows are taken out already.`)
        left = after
      }
      const waiting = withMark(left, '1')
      if (waiting.length === 0) return { table: name, sheet, rows: all.length }
      const missing = waiting.filter((at) => placeOf.get(at) === null)
      if (missing.length > 0) {
        const which = `${missing.length === 1 ? 'one of these rows' : `${missing.length} of these rows`} since, or has taken ${missing.length === 1 ? 'it' : 'them'} out: ${listed(missing.map((at) => all[at]!.row))}`
        // before the first one goes, all of them were there as they were added
        if (left.includes('0')) throw new NotYet(`Some of the rows are taken out. Somebody has changed ${which}.`)
        throw new ChangedThere(`Somebody has changed ${which}. So all of them stay.`)
      }
      const { top, bottom } = blocksOf(waiting.map((at) => placeOf.get(at)!))[0]!
      // the first row of a table that loses all of them goes by itself: a table keeps one place for a row
      const from = top === body.top && bottom === body.bottom && bottom > top ? top + 1 : top
      const going = waiting.filter((at) => placeOf.get(at)! >= from && placeOf.get(at)! <= bottom)
      await book.writeDown({ left, going: marked('0'.repeat(all.length), going, '1'), count })
      if (from === bottom) await change(book, 'DELETE', '/tables/{table}/rows/{row}', { sheet, values: { table: name, row: String(from - body.top) } })
      else await change(book, 'POST', "/worksheets/{sheet}/range(address='{cells}')/delete", { sheet, values: { sheet, cells: cellsOf({ ...body, top: from, bottom }) }, body: { shift: 'Up' } })
      left = marked(left, going, '0')
      if (!left.includes('1')) return { table: name, sheet, rows: all.length }
    }
  })
}

// ── Columns ───────────────────────────────────────────────────────────────────────────

/** The name of a column stands in a cell, and Excel takes no two of the same in one table. */
function headIn(value: Json | undefined): string {
  const name = String(value).trim()
  if (name === '' || name.length > 255) throw new BadInput(name === '' ? 'The column needs a name.' : `This name has ${name.length} signs, and Excel takes 255 for a column.`)
  return name
}
const stateOfColumn = (rows: ReadonlyArray<readonly Seen[]>): Promise<string> => versionOf(rows.map(([one]) => lineOf([one!])))
const firstRows = (body: Area): Area => ({ ...body, bottom: Math.min(body.bottom, body.top + MOST_CELLS - 1) })

const addColumn: AppFunction = async (parts) => {
  const { input } = parts
  const zone = zoneIn(input.zone) ?? 'UTC'
  const head = headIn(input.name)
  const given = objects(input.cells)
  if (isText(input.formula) && given.length > 0) throw new BadInput('Give a "formula" for all rows, or "cells" with a value for each row, not both.')
  if (isText(input.formula) && input.formulas !== true) throw new BadInput('This call may write no formula. Say "formulas": true when a formula is meant.')
  const formula = isText(input.formula) ? formulaIn(input.formula, 'The column') : null
  const values = given.map((one, at): Held => (Object.keys(one).length === 0 ? { kind: 'empty', text: '' } : heldFrom(one, `Row ${at + 1}`, zone, input.formulas === true)))
  return inSession(parts, async (book) => {
    let found = await tableIn(book, input.table)
    const { name, sheet, columns } = found
    const isThere = columns.some((one) => sameName(one, head))
    if (isThere && book.known === null) throw new BadInput(`The table "${name}" has a column "${head}" already.`)
    if (found.table.showHeaders === false) throw new BadInput(`The table "${name}" shows no names of its columns, so nobody could name a new one. Show them first, in Excel.`)
    const position = input.position === undefined || input.position === null ? columns.length + (isThere ? 0 : 1) : Number(input.position)
    if (position > columns.length + (isThere ? 0 : 1)) throw new BadInput(`There is no place ${position}. The table has ${columns.length} columns.`)
    const rows = heightOf(found.body)
    if (values.length > rows) throw new BadInput(`There are ${values.length} values, and the table "${name}" has ${rows === 1 ? '1 row' : `${rows} rows`}.`)
    if (formula !== null && rows > MOST_CHANGED) throw new BadInput(`The table "${name}" has ${rows.toLocaleString('en')} rows, and at most ${MOST_CHANGED.toLocaleString('en')} get a formula at once. Add the column without it, and write it with "change-cells".`)
    if (book.known === null) await book.writeDown({ begun: true })
    if (!isThere) {
      await change(book, 'POST', '/tables/{table}/columns', { sheet, values: { table: name }, body: { index: position - 1, name: head } })
      found = await placeOf(book, found.table)
    }
    const cells = inColumn(found.body, found.columnOf(head))
    const seen = formula !== null || values.length > 0 || isThere ? await seenAll(book, cells) : []
    const foreign = seen.flat().filter((one, at) => { const there = contentOf(one); return there.kind !== 'empty' && (formula !== null ? there.kind !== 'formula' : !isHeld(values[at] ?? { kind: 'empty', text: '' }, there)) })
    if (foreign.length > 0) throw new NotYet(`Somebody has written into the new column in the meantime: ${some(foreign.map((one) => nameOfCell(one.row, one.column)))}.`)
    if (formula !== null && seen.some(([one]) => one!.formula === null)) {
      // one formula for a range goes into each cell as if it were filled down: https://learn.microsoft.com/en-us/graph/api/resources/excel#single-input-copy
      await change(book, 'PATCH', "/worksheets/{sheet}/range(address='{cells}')", { sheet, values: { sheet, cells: cellsOf(cells) }, body: { formulas: formula }, how: { mayRepeat: true, asFile: 20 * 1024 * 1024 } })
    } else if (values.length > 0) {
      const wanted = values.flatMap((held, at): Given[] => (held.kind === 'empty' ? [] : [{ given: {}, row: cells.top + at, column: cells.left, held }]))
      if (wanted.length > 0) await writtenOver(parts, { ...book, known: null, writeDown: () => Promise.resolve() }, sheet, wanted)
    }
    const now = await seenAll(book, firstRows(cells))
    const wrong = formula === null ? [] : now.flat().filter(({ held }) => held.kind === 'error')
    if (wrong.length > 0) parts.note(`The formula comes to an error in ${some(wrong.map((one) => `${nameOfCell(one.row, one.column)} (${one.held.text})`))}.`)
    return { table: name, sheet, column: head, range: addressOf(cells), state: await stateOfColumn(now) }
  })
}

const SHOWN = 40
interface GoingColumn extends Found { column: number; seen: Seen[][]; state: string }
async function goingColumn(book: Asking, input: JsonObject): Promise<GoingColumn> {
  const found = await tableIn(book, input.table)
  const column = found.columnOf(String(input.column))
  if (found.columns.length === 1) throw new BadInput(`"${found.columns[0]}" is the only column of the table "${found.name}", and a table keeps one.`)
  const seen = await seenAll(book, firstRows(inColumn(found.body, column)))
  const state = await stateOfColumn(seen)
  if (isText(input.state) && input.state !== state) throw new ChangedThere(`Somebody has written into the column "${found.columns[column]}" in the meantime, so it stays.`)
  return { ...found, column, seen, state }
}
const isColumnGone = (columns: readonly string[], known: JsonObject): boolean => !columns.some((one) => sameName(one, String(known.column)))
const shownColumn: Show = async (parts): Promise<ShownBefore> => {
  const { input, known } = parts
  const book = await bookShown(parts)
  if (isText(known?.table) && isColumnGone(await columnsOfTable(book, known.table), known)) return { parts: [] }
  const { columns, column, seen, state, body } = await goingColumn(book, input)
  const rows = seen.slice(0, SHOWN).map(([one]) => startOf(contentOf(one!).kind === 'formula' ? `${one!.held.text}  ${one!.formula}` : one!.held.text, 200))
  return {
    parts: [{ title: columns[column]!, text: [...rows, ...(heightOf(body) > rows.length ? ['…'] : [])].join('\n'), raw: { state } }],
    records: seen.filter((row) => !isEmpty(row)).length,
    facts: [{ kind: 'stands_in', value: String(input.file) }],
  }
}
const deleteColumn: AppFunction = async (parts) => {
  const { input, agreed } = parts
  return inSession(parts, async (book) => {
    if (isText(book.known?.table) && isColumnGone(await columnsOfTable(book, book.known.table), book.known)) return { table: book.known.table, column: book.known.column! }
    const { name, sheet, columns, column, state } = await goingColumn(book, input)
    if (agreed !== undefined && agreed.parts[0]?.raw?.state !== state) throw new ChangedThere(`Somebody has written into the column "${columns[column]}" in the meantime, so it stays.`)
    if (book.known === null) await book.writeDown({ table: name, column: columns[column]! })
    await change(book, 'DELETE', '/tables/{table}/columns/{column}', { sheet, values: { table: name, column: columns[column]! }, takes: [404] })
    return { table: name, column: columns[column]! }
  })
}

// ── Sorting and filtering ─────────────────────────────────────────────────────────────

const sortTable: AppFunction = async (parts) => {
  const { input, note } = parts
  return inSession(parts, async (book) => {
    const { name, sheet, body, columnOf } = await tableIn(book, input.table)
    if (countOf(body) > MOST_KEPT) throw new BadInput(`The table "${name}" has ${countOf(body).toLocaleString('en')} cells, and at most ${MOST_KEPT.toLocaleString('en')} are sorted from here, so that they can be put back.`)
    const fields = objects(input.by).map(({ column, down }) => ({ key: columnOf(String(column)), ascending: down !== true }))
    const cells = await changedBy(book, body, () => change(book, 'POST', '/tables/{table}/sort/apply', { sheet, values: { table: name }, body: { fields, matchCase: false }, how: { mayRepeat: true } }))
    if (cells.length === 0) note('The rows were in this order before.')
    return { sheet, range: addressOf(body), cells }
  })
}

/** ">=1000", "<2027-03-01", "<>Open" or "*rent*", as Excel takes it in a filter: a day is a number there. */
function conditionIn(value: Json, at: number): string {
  const [, sign = '=', operand = ''] = /^\s*(<=|>=|<>|<|>|=)?\s*(.*)$/s.exec(String(value)) ?? []
  const text = operand.trim()
  if (text === '' && sign !== '=' && sign !== '<>') throw new BadInput(`Condition ${at + 1} compares with nothing. Write one such as ">1000".`)
  if (/^\d{4}-\d\d-\d\d$/.test(text)) {
    givenIn({ date: text }, `Condition ${at + 1}`, 'UTC', 10)
    return `${sign}${dayOf(text) + FIRST_DAY}`
  }
  return `${sign}${text}`
}
const FILTER = '/tables/{table}/columns/{column}/filter'
/** How many rows can be seen. The names of the columns always can. */
async function shownIn(book: Asking, { table, sheet, area, body }: Found): Promise<number> {
  const view = await askedFor<{ rowCount?: number }>(book, "/worksheets/{sheet}/range(address='{cells}')/visibleView", { sheet, cells: cellsOf({ ...area, bottom: body.bottom }) }, 'rowCount')
  if (typeof view?.rowCount !== 'number') throw new TypeError('Excel did not say how many rows it shows.')
  return view.rowCount - (table.showHeaders === false ? 0 : 1)
}
const filterTable: AppFunction = async (parts) => {
  const { input, note } = parts
  const [values, conditions] = [Array.isArray(input.values) ? input.values.map(String) : [], Array.isArray(input.conditions) ? input.conditions : []]
  if ((values.length > 0) === (conditions.length > 0)) throw new BadInput('Say which rows to show: "values" lists what may stand in the column, or "conditions" compares it, such as ">1000".')
  const [criterion1, criterion2] = conditions.map(conditionIn)
  return inSession(parts, async (book) => {
    const found = await tableIn(book, input.table)
    const { name, sheet, body, columns } = found
    const column = found.columnOf(String(input.column))
    let criteria: JsonObject = { filterOn: 'Custom', criterion1: criterion1!, ...(criterion2 !== undefined && { criterion2, operator: input.either === true ? 'Or' : 'And' }) }
    if (values.length > 0) {
      // Excel compares with what a person sees in the cells, and not with what they hold
      const { cells, upTo } = await rowsWith(book, body, column, '', 'none', Number.POSITIVE_INFINITY)
      const shown = values.map((value) => [...new Set(cells.filter((one) => fits(one, value, 'same')).map((one) => one.shown ?? one.held.text))])
      const missing = values.filter((_, at) => shown[at]!.length === 0)
      if (missing.length > 0) throw new BadInput(`No row ${upTo < body.bottom ? `up to ${upTo + 1} ` : ''}has ${some(missing.map((one) => `"${startOf(one, 100)}"`))} in "${columns[column]}". It has ${some([...new Set(cells.map((one) => one.held.text))].map((one) => `"${startOf(one, 50)}"`))}.`)
      criteria = { filterOn: 'Values', values: [...new Set(shown.flat())] }
    }
    const values_ = { table: name, column: columns[column]! }
    if (book.known === null) {
      const { criteria: before } = (await askedFor<{ criteria?: Json }>(book, FILTER, values_)) ?? {}
      if (before !== null && before !== undefined) note(`This column had another filter before, and this one is in its place. When it is taken back, the column shows all its rows.`)
      await book.writeDown({ begun: true })
    }
    await change(book, 'POST', `${FILTER}/apply`, { sheet, values: values_, body: { criteria }, how: { mayRepeat: true } })
    return { table: name, sheet, column: columns[column]!, shown: await shownIn(book, found), rows: heightOf(body) }
  })
}
const clearFilter: AppFunction = async (parts) => inSession(parts, async (book) => {
  const found = await tableIn(book, parts.input.table)
  const { name, sheet, body, columns } = found
  const column = isText(parts.input.column) ? columns[found.columnOf(parts.input.column)]! : null
  if (book.known === null) await book.writeDown({ begun: true })
  await (column === null ? change(book, 'POST', '/tables/{table}/clearFilters', { sheet, values: { table: name }, how: { mayRepeat: true } }) : change(book, 'POST', `${FILTER}/clear`, { sheet, values: { table: name, column }, how: { mayRepeat: true } }))
  return { table: name, sheet, shown: await shownIn(book, found), rows: heightOf(body) }
})

// ── The table itself ──────────────────────────────────────────────────────────────────

/** https://support.microsoft.com/en-us/office/rename-an-excel-table-fbf49a4f-82a3-43eb-8ba2-44d21233b114 */
function nameOfTable(value: Json | undefined): string {
  const name = String(value).trim()
  const wrong = !/^[\p{L}_\\][\p{L}\p{N}_.\\]*$/u.test(name) ? 'begins with a letter or _, and has only letters, digits, points and _ after it' : name.length > 255 ? 'has at most 255 signs' : cellsAt(name) !== null || /^[rc](\d+c?\d*)?$/i.test(name) ? 'is not the name of a cell' : null
  if (wrong !== null) throw new BadInput(`"${startOf(name, 100)}" is no name for a table. One ${wrong}.`)
  return name
}
async function isFree(book: Asking, name: string, all: readonly Table[]): Promise<void> {
  if (all.some((one) => sameName(one.name, name)) || (await askedFor<JsonObject>(book, '/names/{name}', { name }, 'name')) !== null) throw new BadInput(`This workbook has a table or a name "${name}" already. Take another one.`)
}
/** Our word, `medium 2`, and the one of Excel. */
const styleOf = (value: Json | undefined): string | null => { const [, kind, number] = /^(light|medium|dark) (\d+)$/.exec(String(value ?? '')) ?? []; return kind === undefined ? null : `TableStyle${kind[0]!.toUpperCase()}${kind.slice(1)}${number}` }
const styleShown = (style: Json | undefined): string | null => { const [, kind, number] = /^TableStyle(Light|Medium|Dark)(\d+)$/.exec(String(style ?? '')) ?? []; return kind === undefined ? null : `${kind.toLowerCase()} ${number}` }
const MOST: Readonly<Record<string, number>> = { light: 21, medium: 28, dark: 11 }
function lookIn(input: JsonObject): JsonObject {
  const [kind, number] = String(input.style ?? '').split(' ')
  if (input.style !== undefined && input.style !== null && !(styleOf(input.style) !== null && Number(number) >= 1 && Number(number) <= MOST[kind!]!)) throw new BadInput(`Excel has no look "${String(input.style)}". It has light 1 to 21, medium 1 to 28 and dark 1 to 11.`)
  return { ...(styleOf(input.style) !== null && { style: styleOf(input.style)! }), ...(typeof input.stripes === 'boolean' && { showBandedRows: input.stripes }) }
}
const meets = (one: Area, other: Area): boolean => one.sheet === other.sheet && one.top <= other.bottom && other.top <= one.bottom && one.left <= other.right && other.left <= one.right

/** Excel finds a table by its name. With another name it goes once in one try: the second one would hear that there is no such table. The next try finds the new name. */
const changeOf = (book: Book, sheet: string, table: string, body: JsonObject) => change(book, 'PATCH', '/tables/{table}', { sheet, values: { table }, body, ...(!('name' in body) && { how: { mayRepeat: true as const } }) })

const makeTable: AppFunction = async (parts) => {
  const { input } = parts
  const wantedName = isText(input.name) ? nameOfTable(input.name) : null
  const look = lookIn(input)
  return inSession(parts, async (book) => {
    const area = await areaIn(book, input.range, { isWritten: true })
    const all = await tablesOf(book)
    const areas = await each(all, ({ name }) => areaOfTable(book, name), 4)
    const known = Array.isArray(book.known?.tables) ? book.known.tables.map(String) : null
    const ours = known === null ? -1 : all.findIndex(({ name }, at) => !known.some((one) => sameName(one, name)) && meets(areas[at]!, area))
    let name = all[ours]?.name
    if (name === undefined) {
      const other = areas.findIndex((one) => meets(one, area))
      if (other >= 0) throw new BadInput(`${addressOf(area)} is partly in the table "${all[other]!.name}" already, which goes over ${addressOf(areas[other]!)}.`)
      const heads = (await seenAt(book, inRow(area, area.top)))[0]!
      const [empty, texts] = [heads.filter((one) => contentOf(one).kind === 'empty'), heads.map((one) => plain(one.held.text))]
      if (empty.length > 0) throw new BadInput(`The first row of a table has the names of its columns, and there is nothing in ${some(empty.map((one) => nameOfCell(one.row, one.column)))}. Write them first, or name another range.`)
      const twice = heads.find((_, at) => texts.indexOf(texts[at]!) !== at)
      if (twice !== undefined) throw new BadInput(`Two columns have the name "${startOf(twice.held.text, 100)}", and a table has each name once.`)
      if (wantedName !== null) await isFree(book, wantedName, all)
      if (known === null) await book.writeDown({ tables: all.map((one) => one.name) })
      const { value } = await change(book, 'POST', '/tables/add', { sheet: area.sheet, body: { address: addressOf(area), hasHeaders: true } })
      const { name: given } = (value ?? {}) as { name?: string }
      if (!isText(given)) throw new TypeError('Excel gave the new table no name.')
      name = given
    }
    const body = { ...(wantedName !== null && !sameName(name, wantedName) && { name: wantedName }), ...look }
    if (Object.keys(body).length > 0) await changeOf(book, area.sheet, name, body)
    const { area: place, columns } = await placeOf(book, { name: wantedName ?? name })
    return { table: wantedName ?? name, sheet: area.sheet, range: addressOf(place), columns }
  })
}

const SUMS: Readonly<Record<string, number>> = { sum: 109, average: 101, count: 103, largest: 104, smallest: 105 }
/** https://support.microsoft.com/en-us/office/using-structured-references-with-excel-tables-f5ed2452-2337-4f71-bed3-c8ae6d2b276e: some signs need an apostrophe */
const sumOf = (as: string, column: string): string => `=SUBTOTAL(${SUMS[as]},[${column.replace(/['#@[\]]/g, (sign) => `'${sign}`)}])`

interface Looks extends Table { style?: string; showBandedRows?: boolean }
/** What a table looked like before a change, as "put-table-back" takes it. */
async function beforeIn(book: Asking, { name, table, area, columns }: Found): Promise<JsonObject> {
  const { style, showBandedRows } = (await askedFor<Looks>(book, '/tables/{table}', { table: name }, 'name,style,showBandedRows')) ?? {}
  const totals = table.showTotals === true ? (await seenAt(book, inRow(area, area.bottom)))[0]! : null
  return {
    name, totals: totals !== null, ...(styleShown(style) !== null && { style: styleShown(style)! }), ...(typeof showBandedRows === 'boolean' && { stripes: showBandedRows }),
    ...(totals !== null && { row: totals.flatMap((one, at) => { const { kind, text } = contentOf(one); return kind === 'empty' ? [] : [{ column: columns[at]!, kind, text }] }) }),
  }
}
/** The row of totals with exactly this. Null leaves a cell as it is. */
async function writeTotals(book: Book, table: string, cells: (column: string, at: number, last: number) => Json): Promise<void> {
  const { area, sheet, columns } = await placeOf(book, tableNamed(await tablesOf(book), table))
  await change(book, 'PATCH', "/worksheets/{sheet}/range(address='{cells}')", { sheet, values: { sheet, cells: cellsOf(inRow(area, area.bottom)) }, body: { values: [columns.map((column, at) => cells(column, at, columns.length - 1))] }, how: { mayRepeat: true } })
}
/** The table of the input, or under the name that the try before this one has given it. */
async function namedNow(book: Book, name: Json | undefined, renamed: string | null): Promise<Found> {
  const all = await tablesOf(book)
  const isRenamed = renamed !== null && isText(book.known?.name) && !all.some((one) => sameName(one.name, String(book.known!.name)))
  return isRenamed ? placeOf(book, tableNamed(all, renamed)) : tableIn(book, name)
}

const changeTable: AppFunction = async (parts) => {
  const { input } = parts
  const wantedName = isText(input.name) ? nameOfTable(input.name) : null
  const sums = objects(input.sums)
  const look = lookIn(input)
  const wantsTotals = typeof input.totals === 'boolean' ? input.totals : sums.length > 0 ? true : null
  if (sums.length > 0 && input.totals === false) throw new BadInput('"sums" says what stands in the row of totals, and "totals" is false. Take one of them out.')
  if (wantedName === null && wantsTotals === null && Object.keys(look).length === 0) throw new BadInput('Say what is to change: "name", "totals", "sums", "style" or "stripes".')
  return inSession(parts, async (book) => {
    const found = await namedNow(book, input.table, wantedName)
    const { name, sheet, table, columnOf, columns } = found
    const wanted = new Map<number, string>()
    for (const { column, as } of sums) {
      const at = columnOf(String(column))
      if (wanted.has(at)) throw new BadInput(`Column "${columns[at]}" is there twice in "sums".`)
      wanted.set(at, sumOf(String(as), columns[at]!))
    }
    const before = (book.known?.before as JsonObject | undefined) ?? (await beforeIn(book, found))
    if (book.known === null) {
      if (wantedName !== null && !sameName(name, wantedName)) await isFree(book, wantedName, await tablesOf(book))
      await book.writeDown({ name, before })
    }
    const body = { ...(wantedName !== null && wantedName !== name && { name: wantedName }), ...(wantsTotals !== null && wantsTotals !== (table.showTotals === true) && { showTotals: wantsTotals }), ...look }
    if (Object.keys(body).length > 0) await changeOf(book, sheet, name, body)
    const now = wantedName ?? name
    // Excel puts a total under the last column on its own
    if (wanted.size > 0) await writeTotals(book, now, (_, at, last) => wanted.get(at) ?? (at === last && at > 0 && before.totals === false ? '' : null))
    const { area } = await placeOf(book, tableNamed(await tablesOf(book), now))
    return { table: now, sheet, range: addressOf(area), before }
  })
}
const putTableBack: AppFunction = async (parts) => {
  const { input } = parts
  const before = (input.before ?? {}) as JsonObject
  const [name, look] = [nameOfTable(before.name), lookIn(before)]
  return inSession(parts, async (book) => {
    const { name: now, sheet, table } = await namedNow(book, input.table, name)
    if (!sameName(now, name) && book.known === null) {
      if ((await tablesOf(book)).some((one) => sameName(one.name, name))) throw new ChangedThere(`Somebody has given another table the name "${name}" in the meantime. Nothing was put back.`)
    }
    if (book.known === null) await book.writeDown({ name: now })
    const body = { ...(now !== name && { name }), ...(typeof before.totals === 'boolean' && before.totals !== (table.showTotals === true) && { showTotals: before.totals }), ...look }
    if (Object.keys(body).length > 0) await changeOf(book, sheet, now, body)
    if (before.totals === true) {
      const row = new Map(objects(before.row).map(({ column, kind, text }) => [plain(String(column)), typed({ kind: kind as Held['kind'], text: String(text) })]))
      await writeTotals(book, name, (column) => row.get(plain(column)) ?? '')
    }
    return { table: name, sheet }
  })
}

const deleteTableKeepCells: AppFunction = async (parts) => inSession(parts, async (book) => {
  const { known } = book
  if (isText(known?.name) && !(await tablesOf(book)).some((one) => sameName(one.name, String(known.name)))) return known.answer as JsonObject
  const { name, sheet, area, body, table } = await tableIn(book, parts.input.table)
  const { style } = await beforeIn(book, { name, table: { name }, area, columns: [] } as unknown as Found)
  // a row of totals stays as a plain row, and is no row of a table that is made again
  const answer: JsonObject = { name, sheet, range: addressOf({ ...area, bottom: body.bottom }), ...(isText(style) && { style }) }
  if (table.showTotals === true) parts.note(`Row ${area.bottom + 1} with the totals stays below, as plain cells.`)
  if (known === null) await book.writeDown({ name, answer })
  await change(book, 'POST', '/tables/{table}/convertToRange', { sheet, values: { table: name } })
  return answer
})

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-row': findRow, 'change-row': changeRow, 'delete-row': deleteRow, 'take-rows-away': takeRowsAway, 'add-column': addColumn, 'delete-column': deleteColumn, 'sort-table': sortTable, 'filter-table': filterTable, 'clear-table-filter': clearFilter,
  'make-table': makeTable, 'change-table': changeTable, 'put-table-back': putTableBack, 'delete-table-keep-cells': deleteTableKeepCells,
}
export const SHOW: Readonly<Record<string, Show>> = { 'row-that-goes': shownRow, 'column-that-goes': shownColumn }
