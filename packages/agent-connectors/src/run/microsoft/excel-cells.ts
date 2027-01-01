/**
 * Cells of a workbook (ACT-1, #2135): https://learn.microsoft.com/en-us/graph/api/resources/range
 *
 * What stood in the cells is read right before a change and stays in its answer, so "put-cells-back" can bring it back while nobody has changed
 * these cells again. It is written down too, for the next try: when the answer of Excel is lost, nobody else knows what was there.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere, NotYet } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { jsonIn, sent } from '../asking.ts'
import { columnFinder, numberOf } from '../cells.ts'
import { zoneIn } from '../clock.ts'
import { isText, versionOf } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import {
  addressOf, type Area, areaIn, areaOfSheet, type Book, bookIn, cellsAt, cellsIn, type CellKind, cellsOf, change, contentOf, countOf, fieldsOf, formatFor, type Grid, heightOf, type Held, heldFrom, inSession, inUse, isHeld, isWhole, MOST_BYTES, MOST_CELLS, MOST_CHANGED, MOST_KEPT, nameOfCell, placeAt, sameName, type Seen, seenAll,
  seenAt, seenIn, shared, onlySheet, typed, type Value, widthOf,
} from './workbook.ts'
import { below } from './files.ts'

export const objects = (value: Json | undefined): JsonObject[] => (Array.isArray(value) ? (value as JsonObject[]) : [])
const RANGE = "/worksheets/{sheet}/range(address='{cells}')"
const at = (area: Area): JsonObject => ({ sheet: area.sheet, cells: cellsOf(area) })
export const some = (cells: readonly string[]): string => `${cells.slice(0, 10).join(', ')}${cells.length > 10 ? ` and ${cells.length - 10} more` : ''}`

// ── Reading ───────────────────────────────────────────────────────────────────────────

const MOST_LOOKS = 10
const ALSO: Readonly<Record<string, string>> = { formulas: ',formulas', shown: ',text' }
const readCells: AppFunction = async (parts) => {
  const { input, limit } = parts
  const zone = zoneIn(input.zone) ?? 'UTC'
  const book = await bookIn(parts)
  const area = await areaIn(book, input.range)
  const most = Math.max(1, Math.floor(MOST_CELLS / widthOf(area)))
  const rows: JsonObject[] = []
  let next = area.top
  for (let look = 0, size = limit + 1; next <= area.bottom && rows.length <= limit && look < MOST_LOOKS; look++, size *= 2) {
    const part = { ...area, top: next, bottom: Math.min(area.bottom, next + Math.min(size, most) - 1) }
    for (const row of seenIn(part, await cellsIn(book, part, `values,numberFormat,valueTypes${ALSO[String(input.show)] ?? ''}`))) {
      const cells = row.flatMap(({ row, column, held, formula, shown }) => (held.kind === 'empty' && formula === null ? [] : [{ cell: nameOfCell(row, column), ...fieldsOf(held, zone), ...(formula !== null && { formula }), ...(shown !== null && { shown }) }]))
      if (cells.length > 0) rows.push({ sheet: area.sheet, row: row[0]!.row + 1, cells })
    }
    next = part.bottom + 1
  }
  if (next <= area.bottom && rows.length <= limit) parts.note(`Up to row ${next} this was looked through. Read on with "range": "${addressOf({ ...area, top: next })}".`)
  return { rows }
}

/** Our word, the one of Excel, and what it calls its range: https://learn.microsoft.com/en-us/graph/api/resources/excel#functions */
const WORKS: Readonly<Record<string, readonly [name: string, range: 'values' | 'range' | 'array', number?: 'k' | 'rate']>> = {
  sum: ['sum', 'values'], average: ['average', 'values'], median: ['median', 'values'], smallest: ['min', 'values'], largest: ['max', 'values'], product: ['product', 'values'], spread: ['stDev_S', 'values'],
  count_numbers: ['count', 'values'], count_filled: ['countA', 'values'], count_empty: ['countBlank', 'range'], count_if: ['countIf', 'range'], sum_if: ['sumIf', 'range'], average_if: ['averageIf', 'range'],
  nth_smallest: ['small', 'array', 'k'], nth_largest: ['large', 'array', 'k'], percentile: ['percentile_Inc', 'array', 'k'], net_present_value: ['npv', 'values', 'rate'], rate_of_return: ['irr', 'values'],
}
const OTHER: Readonly<Record<string, string>> = { sum_if: 'sumRange', average_if: 'averageRange' }
const calculate: AppFunction = async (parts) => {
  const { input } = parts
  const work = String(input.function)
  const [name, as, number] = WORKS[work]!
  const isIf = name.endsWith('If')
  if (isIf !== isText(input.condition)) throw new BadInput(isIf ? `"${work}" needs a "condition", such as ">100" or "Open".` : `"${work}" takes no "condition". "sum_if", "average_if" and "count_if" do.`)
  if ((number !== undefined) !== isText(input.number)) throw new BadInput(number === undefined ? `"${work}" takes no "number".` : `"${work}" needs a "number": ${number === 'rate' ? 'the interest for one period, such as "0.05"' : work === 'percentile' ? 'from "0" to "1", such as "0.9"' : 'which one, such as "3" for the third'}.`)
  if (isText(input.valuesIn) && OTHER[work] === undefined) throw new BadInput(`"${work}" takes no "valuesIn". "sum_if" and "average_if" do.`)
  const book = await bookIn(parts)
  const area = await areaIn(book, input.range, { whole: true })
  const other = isText(input.valuesIn) ? await areaIn(book, input.valuesIn, { whole: true }) : null
  const range = (one: Area): JsonObject => ({ Address: addressOf(one) })
  // it calculates over there and writes nothing, so it can be asked twice
  const { value } = await sent(parts, 'POST', below(book.place, '/workbook/functions/{name}'), {
    values: { ...book.place.values, name },
    body: { [as]: as === 'values' ? [range(area)] : range(area), ...(isIf && { criteria: input.condition! }), ...(number !== undefined && { [number]: Number(input.number) }), ...(other !== null && { [OTHER[work]!]: range(other) }) },
    how: { prepares: true, mayRepeat: true },
  })
  const { value: result, error } = (value ?? {}) as { value?: Value | null; error?: string | null }
  const place = addressOf(area)
  if (isText(error ?? undefined)) return { range: place, error: error! } as JsonObject
  if (typeof result !== 'number') throw new TypeError('Excel gave no number.')
  return { range: place, number: numberOf(result) }
}

// ── What stood there ──────────────────────────────────────────────────────────────────

/** A cell before a change, as it is written down: its name, what it held, and how it showed that. */
type Before = [cell: string, kind: CellKind, text: string, format: string]
const beforeOf = (one: Seen): Before => [nameOfCell(one.row, one.column), contentOf(one).kind, contentOf(one).text, one.format]
const heldBefore = ([, kind, text]: Before): Held => ({ kind, text })
/** `null`: this is the first try. */
const beforeIn = (known: JsonObject | null): Before[] | null => (Array.isArray(known?.cells) ? (known.cells as unknown as Before[]) : null)
type Now = Pick<Seen, 'held' | 'formula' | 'format'>
/** As the answer says it, and as "put-cells-back" takes it. */
function changedOf(before: Before, now: Now): JsonObject {
  const [cell, beforeKind, text, format] = before
  const content = contentOf(now)
  return {
    cell, before: text, beforeKind, now: content.text, nowKind: content.kind,
    // the format is only there when the change has given the cell another one
    ...(format !== now.format && { format }), ...(now.formula !== null && now.held.kind !== 'empty' && { result: now.held.text }),
  }
}
const keyOf = ({ row, column }: Pick<Seen, 'row' | 'column'>): string => nameOfCell(row, column)
const byCell = (all: ReadonlyArray<readonly Seen[]>): Map<string, Seen> => new Map(all.flat().map((one) => [keyOf(one), one]))

export interface Wish { row: number; column: number; held: Held; format?: string | null }
export interface Block extends Omit<Area, 'sheet'> { cells: Wish[] }
const boxOf = (cells: readonly Wish[]): Omit<Area, 'sheet'> => cells.reduce((box, { row, column }) => ({ top: Math.min(box.top, row), left: Math.min(box.left, column), bottom: Math.max(box.bottom, row), right: Math.max(box.right, column) }), { top: Infinity, left: Infinity, bottom: 0, right: 0 })
/** Cells that lie far from each other go in several requests, because one names each cell between them. */
export function blocksOf(cells: Wish[]): Block[] {
  const box = boxOf(cells)
  if (countOf(box) <= Math.min(MOST_CELLS, 400 + 8 * cells.length)) return [{ ...box, cells }]
  let best = { size: 0, by: 'row' as 'row' | 'column', from: 0 }
  for (const by of ['row', 'column'] as const) {
    const places = [...new Set(cells.map((cell) => cell[by]))].sort((one, other) => one - other)
    const across = by === 'row' ? widthOf(box) : heightOf(box)
    for (let index = 1; index < places.length; index++) {
      const size = (places[index]! - places[index - 1]! - 1) * across
      if (size > best.size) best = { size, by, from: places[index]! }
    }
    if (best.size === 0 && by === 'column') best = { size: 1, by: 'row', from: Math.ceil((box.top + box.bottom + 1) / 2) }
  }
  const [first, last] = [cells.filter((cell) => cell[best.by] < best.from), cells.filter((cell) => cell[best.by] >= best.from)]
  return [...blocksOf(first), ...blocksOf(last)]
}

/** Writes into one part of a sheet, and says what is there then. Null in a grid leaves a cell as it is. */
export async function put(book: Book, area: Area, cells: ReadonlyArray<Wish & { current: string }>): Promise<Map<string, Seen>> {
  const there = new Map(cells.map((cell) => [keyOf(cell), cell]))
  const grid = (one: (cell: Wish & { current: string }) => Json): Json[][] => Array.from({ length: heightOf(area) }, (_, y) => Array.from({ length: widthOf(area) }, (_, x) => { const cell = there.get(nameOfCell(area.top + y, area.left + x)); return cell === undefined ? null : one(cell) }))
  // a cell for texts makes a text of all that comes into it, so its format has to go first, or come after
  const isBefore = ({ current, format }: { current: string; format?: string | null }): boolean => current === '@' && isText(format ?? undefined) && format !== '@'
  const isAfter = ({ held, format }: Wish): boolean => format === '@' && !['text', 'empty'].includes(held.kind)
  const formats = (which: (cell: Wish & { current: string }) => boolean): Json[][] | null => (cells.some((cell) => isText(cell.format ?? undefined) && which(cell)) ? grid((cell) => (which(cell) ? (cell.format ?? null) : null)) : null)
  const [first, along, last] = [formats(isBefore), formats((cell) => !isBefore(cell) && !isAfter(cell)), formats(isAfter)]
  const values = grid(({ held }) => typed(held))
  if (new TextEncoder().encode(JSON.stringify(values)).length > MOST_BYTES - 100_000) throw new BadInput('These cells have more than 5 MB, and Excel takes no more at once. Write fewer of them.')
  const patch = async (body: JsonObject): Promise<Map<string, Seen>> => byCell(seenIn(area, jsonIn(await change(book, 'PATCH', RANGE, { sheet: area.sheet, values: at(area), body, how: { mayRepeat: true, asFile: 4 * MOST_BYTES } })) as unknown as Grid))
  if (first !== null) await patch({ numberFormat: first })
  const now = await patch({ values, ...(along !== null && { numberFormat: along }) })
  return last === null ? now : patch({ numberFormat: last })
}

const CHANGED = 'Somebody has changed these cells in the meantime'
/**
 * Writes cells, once, also when it is begun again: a part whose cells hold what is wished is done, and one that somebody else has changed is left
 * alone. `before`: what the first try has seen there.
 */
async function written(book: Book, sheet: string, blocks: readonly Block[], before: ReadonlyMap<string, Before>, seen: Map<string, Seen>, isAgain: boolean): Promise<void> {
  let isBegun = false
  for (const { cells, ...box } of blocks) {
    const now = (cell: Wish): Held => contentOf(seen.get(keyOf(cell))!)
    const was = (cell: Wish): Held => heldBefore(before.get(keyOf(cell))!)
    if (cells.every((cell) => isHeld(cell.held, now(cell)) && (cell.format ?? null) === null)) continue
    if (isAgain && cells.some((cell) => !isHeld(cell.held, was(cell)) && !isHeld(was(cell), now(cell)) && isHeld(cell.held, now(cell)))) {
      isBegun = true
      continue
    }
    const others = isAgain ? cells.filter((cell) => !isHeld(was(cell), now(cell))) : []
    if (others.length > 0) throw new (isBegun ? NotYet : ChangedThere)(`${CHANGED}: ${some(others.map(keyOf))}.${isBegun ? ' A part of them was written before that.' : ' Nothing was written.'}`)
    for (const [key, one] of await put(book, { sheet, ...box }, cells.map((cell) => ({ ...cell, current: seen.get(keyOf(cell))!.format })))) seen.set(key, one)
    isBegun = true
  }
}

// ── Changing ──────────────────────────────────────────────────────────────────────────

/** One cell of the input, which can name its sheet too. */
function cellIn(value: Json | undefined, index: number): { sheet: string | null; row: number; column: number } {
  const text = String(value).trim()
  const found = placeAt(text) ?? { sheet: null, cells: cellsAt(text) }
  if (found.cells === null || countOf(found.cells) !== 1) throw new BadInput(`"${startOf(text, 50)}" at place ${index + 1} is no cell. Write one such as "C5".`)
  return { sheet: found.sheet, row: found.cells.top, column: found.cells.left }
}
/** All cells of the input, each once and all in one sheet. */
function cellsOfInput(input: JsonObject): { sheet: string | null; cells: Array<{ given: JsonObject; row: number; column: number }> } {
  let sheet = isText(input.sheet) ? input.sheet.trim() : null
  const seen = new Set<string>()
  const cells = objects(input.cells).map((given, index) => {
    const { sheet: own, row, column } = cellIn(given.cell, index)
    if (own !== null && sheet !== null && !sameName(own, sheet)) throw new BadInput(`These cells are in more than one sheet: "${sheet}" and "${own}". Write into one sheet at a time.`)
    sheet ??= own
    const key = nameOfCell(row, column)
    if (seen.has(key)) throw new BadInput(`${key} is there twice.`)
    seen.add(key)
    return { given, row, column }
  })
  return { sheet, cells }
}
/** What somebody has read before, in the words of "read-cells", or as Excel shows a formula and what it comes to. */
function isAsRead(was: Json | undefined, { held, formula }: Seen): boolean {
  const text = String(was ?? '').trim()
  if (text === '' || held.kind === 'empty') return text === '' && held.kind === 'empty' && formula === null
  if (formula !== null && isHeld({ kind: 'formula', text }, { kind: 'formula', text: formula })) return true
  return text === held.text || (held.kind === 'yesNo' && text.toLowerCase() === held.text) || (/^-?\d+(\.\d+)?$/.test(text) && ['number', 'percent'].includes(held.kind) && Number(text) === Number(held.text)) || (held.kind === 'date' && text.slice(0, 10) === held.text)
}

const changeCells: AppFunction = async (parts) => {
  const { input } = parts
  const zone = zoneIn(input.zone) ?? 'UTC'
  const { sheet: own, cells } = cellsOfInput(input)
  const wanted = cells.map(({ given, row, column }) => ({ given, row, column, held: heldFrom(given, nameOfCell(row, column), zone, input.formulas === true) }))
  return inSession(parts, async (book) => {
    const sheet = own ?? (await onlySheet(book))
    return { sheet, cells: await writtenOver(parts, book, sheet, wanted) }
  })
}
/** Cells of the input, each with what somebody has read there before in `was`. `also`: what the next try has to know beside it. */
export type Given = Wish & { given: JsonObject }
/** Writes them once, and says for each one what stood there before and what stands there now, as "put-cells-back" takes it. */
export async function writtenOver(parts: Pick<FunctionParts, 'note'>, book: Book, sheet: string, wanted: Given[], also: JsonObject = {}): Promise<JsonObject[]> {
  const blocks = blocksOf(wanted) as Array<Block & { cells: Given[] }>
  const seen = new Map<string, Seen>()
  for (const { cells: _, ...box } of blocks) for (const one of byCell(await seenAt(book, { sheet, ...box })).values()) seen.set(keyOf(one), one)
  const known = beforeIn(book.known)
  const before = new Map((known ?? wanted.map((cell) => beforeOf(seen.get(keyOf(cell))!))).map((one) => [one[0], one]))
  if (known === null) {
    const others = wanted.filter((cell) => cell.given.was !== undefined && cell.given.was !== null && !isAsRead(cell.given.was, seen.get(keyOf(cell))!))
    if (others.length > 0) throw new ChangedThere(`${CHANGED}: ${some(others.map(keyOf))} ${others.length === 1 ? 'does' : 'do'} not hold what "was" says. Nothing was written. Read them again.`)
    await book.writeDown({ ...also, cells: [...before.values()] as unknown as Json }, 'before')
  }
  await written(book, sheet, blocks.map((block) => ({ ...block, cells: block.cells.map((cell) => ({ ...cell, format: formatFor(cell.held, before.get(keyOf(cell))![3]) })) })), before, seen, known !== null)
  told(parts, wanted.map((cell) => ({ cell, now: seen.get(keyOf(cell))! })))
  return wanted.map((cell) => changedOf(before.get(keyOf(cell))!, seen.get(keyOf(cell))!))
}
/** What whoever wrote the cells would not see in them. */
function told({ note }: Pick<FunctionParts, 'note'>, all: ReadonlyArray<{ cell: Wish; now: Seen }>): void {
  const lost = all.filter(({ cell, now }) => cell.held.kind !== 'empty' && now.held.kind === 'empty' && now.formula === null)
  if (lost.length > 0) note(`${some(lost.map(({ cell }) => keyOf(cell)))} took nothing: they lie in merged cells, and only the first cell of those holds a value.`)
  const wrong = all.filter(({ now }) => now.formula !== null && now.held.kind === 'error')
  if (wrong.length > 0) note(`The formula in ${some(wrong.map(({ cell, now }) => `${keyOf(cell)} (${now.held.text})`))} comes to an error.`)
}

const KINDS: readonly CellKind[] = ['empty', 'text', 'number', 'date', 'moment', 'time', 'percent', 'yesNo', 'error', 'formula']
const kindIn = (value: Json | undefined): CellKind => KINDS.find((kind) => kind === value) ?? 'text'
const putCellsBack: AppFunction = async (parts) => {
  const { sheet: own, cells } = cellsOfInput(parts.input)
  const all = cells.map(({ given, row, column }) => ({ row, column, held: { kind: kindIn(given.beforeKind), text: String(given.before ?? '') } as Held, format: isText(given.format) ? given.format : null, now: { kind: kindIn(given.nowKind), text: String(given.now ?? '') } as Held }))
  const wanted = all.filter(({ held, now, format }) => format !== null || !isHeld(held, now))
  return inSession(parts, async (book) => {
    const sheet = own ?? (await onlySheet(book))
    if (wanted.length === 0) return { sheet, cells: [] }
    const blocks = blocksOf(wanted) as Array<Block & { cells: typeof wanted }>
    const seen = new Map<string, Seen>()
    for (const { cells: _, ...box } of blocks) for (const one of byCell(await seenAt(book, { sheet, ...box })).values()) seen.set(keyOf(one), one)
    const others = wanted.filter((cell) => { const there = contentOf(seen.get(keyOf(cell))!); return !isHeld(cell.now, there) && !(book.known !== null && isHeld(cell.held, there)) })
    if (others.length > 0) throw new (book.known === null ? ChangedThere : NotYet)(`${CHANGED}: ${some(others.map(keyOf))}.${book.known === null ? ' Nothing was put back.' : ''}`)
    if (book.known === null) await book.writeDown({ begun: true })
    for (const { cells: ones, ...box } of blocks) {
      if (ones.every((cell) => isHeld(cell.held, contentOf(seen.get(keyOf(cell))!)) && (cell.format === null || cell.format === seen.get(keyOf(cell))!.format))) continue
      for (const [key, one] of await put(book, { sheet, ...box }, ones.map((cell) => ({ ...cell, current: seen.get(keyOf(cell))!.format })))) seen.set(key, one)
    }
    return { sheet, cells: wanted.map((cell) => ({ cell: keyOf(cell), now: contentOf(seen.get(keyOf(cell))!).text })) }
  })
}

/** The place of the input, small enough that what is there can be kept. */
async function keptArea(book: Book, input: JsonObject): Promise<Area> {
  const area = await areaIn(book, input.range, { isWritten: true })
  if (countOf(area) > MOST_KEPT) throw new BadInput(`${addressOf(area)} has ${countOf(area).toLocaleString('en')} cells. Take at most ${MOST_KEPT.toLocaleString('en')} at once, so that they can be put back.`)
  return area
}

const clearCells: AppFunction = async (parts) => inSession(parts, async (book) => {
  const area = await keptArea(book, parts.input)
  const seen = byCell(await seenAll(book, area))
  const known = beforeIn(book.known)
  const before = known ?? [...seen.values()].filter((one) => contentOf(one).kind !== 'empty').map(beforeOf)
  const range = addressOf(area)
  if (before.length === 0) {
    parts.note('These cells were empty before.')
    return { sheet: area.sheet, range, cells: [] }
  }
  const [empty, same] = [before.filter(([cell]) => { const one = seen.get(cell); return one === undefined || contentOf(one).kind === 'empty' }), before.filter((one) => { const now = seen.get(one[0]); return now !== undefined && isHeld(heldBefore(one), contentOf(now)) })]
  if (known === null) await book.writeDown({ cells: before as unknown as Json }, 'before')
  else if (empty.length < before.length && same.length < before.length) throw new NotYet(`${CHANGED}, so nobody can say whether they were cleared.`)
  if (empty.length < before.length) await change(book, 'POST', `${RANGE}/clear`, { sheet: area.sheet, values: at(area), body: { applyTo: 'Contents' }, how: { mayRepeat: true } })
  return { sheet: area.sheet, range, cells: before.map(([cell, beforeKind, text]) => ({ cell, before: text, beforeKind, now: '', nowKind: 'empty' })) }
})

const sortCells: AppFunction = async (parts) => {
  const { input, note } = parts
  return inSession(parts, async (book) => {
    const area = await keptArea(book, input)
    const seen = byCell(await seenAll(book, area))
    const hasHead = input.hasHead !== false
    if (heightOf(area) < (hasHead ? 3 : 2)) throw new BadInput(`${addressOf(area)} has not enough rows to sort.`)
    const heads = Array.from({ length: widthOf(area) }, (_, column) => (hasHead ? (seen.get(nameOfCell(area.top, area.left + column))?.held.text ?? '') : ''))
    const columnOf = columnFinder(heads, { width: widthOf(area), from: area.left, what: addressOf(area), where: 'Its first row' })
    const fields = objects(input.by).map(({ column, down }) => ({ key: columnOf(String(column)), ascending: down !== true }))
    // what is in its order stays in it, so a second time changes nothing
    const cells = await changedBy(book, area, () => change(book, 'POST', `${RANGE}/sort/apply`, { sheet: area.sheet, values: at(area), body: { fields, matchCase: false, hasHeaders: hasHead, orientation: 'Rows' }, how: { mayRepeat: true } }), seen)
    if (cells.length === 0) note('The rows were in this order before.')
    return { sheet: area.sheet, range: addressOf(area), cells }
  })
}
/** Which cells hold something else after `work`, that Excel does on its own. It is written down what they held. */
export async function changedBy(book: Book, area: Area, work: () => Promise<unknown>, there?: ReadonlyMap<string, Seen>): Promise<JsonObject[]> {
  const before = beforeIn(book.known) ?? [...(there ?? byCell(await seenAll(book, area))).values()].map(beforeOf)
  if (book.known === null) await book.writeDown({ cells: before as unknown as Json }, 'before')
  await work()
  const now = byCell(await seenAll(book, area))
  return before.flatMap((one) => { const cell = now.get(one[0]); return cell === undefined || (isHeld(heldBefore(one), contentOf(cell)) && one[3] === cell.format) ? [] : [changedOf(one, cell)] })
}

// ── Moving ────────────────────────────────────────────────────────────────────────────

/** What a row or a column of a part of the sheet holds. A formula counts as one: the places in it move with the cells. */
type Lines = string[]
const linesOf = (seen: ReadonlyArray<readonly Seen[]>, isDown: boolean): Lines => {
  const text = ({ held, formula }: Seen): string => (formula !== null ? '=' : held.kind === 'empty' ? '' : `${held.kind} ${held.text}`)
  const lines = isDown ? seen.map((row) => row.map(text)) : (seen[0] ?? []).map((_, column) => seen.map((row) => text(row[column]!)))
  return lines.map((line) => (line.every((one) => one === '') ? '' : JSON.stringify(line)))
}
const isBlank = (lines: Lines): boolean => lines.every((line) => line === '')
/** From a place on, so many rows or columns in the direction in which cells move, as far as something is there. */
async function linesFrom(book: Book, area: Area, isDown: boolean, used: Area, count: number): Promise<Lines> {
  const wide = isDown ? shared(area, { top: 0, bottom: Number.POSITIVE_INFINITY, left: used.left, right: used.right }) : shared(area, { left: 0, right: Number.POSITIVE_INFINITY, top: used.top, bottom: used.bottom })
  if (wide === null) return Array.from({ length: count }, () => '')
  const part = isDown ? { ...wide, top: area.top, bottom: area.top + count - 1 } : { ...wide, left: area.left, right: area.left + count - 1 }
  const there = isDown ? { ...part, bottom: Math.min(part.bottom, Math.max(used.bottom, part.top)) } : { ...part, right: Math.min(part.right, Math.max(used.right, part.left)) }
  const lines = linesOf(await seenAll(book, there), isDown)
  return [...lines, ...Array.from({ length: Math.max(0, count - lines.length) }, () => '')]
}
const LINES_BEFORE = 50
/** What stands right before the place. When somebody makes room or deletes there, everything behind it looks as if this change had been done. */
async function stateBefore(book: Book, area: Area, isDown: boolean, used: Area): Promise<string> {
  const first = isDown ? area.top : area.left
  const from = Math.max(0, first - LINES_BEFORE)
  const place = isDown ? { ...area, top: from, bottom: first - 1 } : { ...area, left: from, right: first - 1 }
  return versionOf(first === from ? [] : await linesFrom(book, place, isDown, used, first - from))
}
/** How many rows or columns behind the place are compared: all that hold something and as many empty ones, unless that would be too much to read. */
function reachOf(area: Area, isDown: boolean, used: Area): number {
  const size = isDown ? heightOf(area) : widthOf(area)
  const across = Math.max(1, isDown ? Math.min(widthOf(area), widthOf(used)) : Math.min(heightOf(area), heightOf(used)))
  const rest = Math.max(0, isDown ? used.bottom - area.top + 1 : used.right - area.left + 1)
  return Math.max(1, Math.min(rest + size, Math.floor(MOST_CELLS / across) - size))
}

/** Whole rows and columns, or so many cells that Excel can say what they hold. */
async function placeOfChange(book: Book, input: JsonObject): Promise<Area> {
  const area = await areaIn(book, input.range, { isWritten: true, whole: true })
  if (!isWhole(area) && countOf(area) > MOST_CHANGED) throw new BadInput(`${addressOf(area)} has ${countOf(area).toLocaleString('en')} cells, and at most ${MOST_CHANGED.toLocaleString('en')} go at once. Whole columns such as "April!B:C" and whole rows such as "April!3:9" go too.`)
  return area
}

const insertCells: AppFunction = async (parts) => {
  const { input } = parts
  const isDown = input.move !== 'right'
  return inSession(parts, async (book) => {
    const area = await placeOfChange(book, input)
    const size = isDown ? heightOf(area) : widthOf(area)
    const answer = { range: addressOf(area), close: isDown ? 'up' : 'left' }
    const used = await areaOfSheet(book, area.sheet)
    const before = await stateBefore(book, area, isDown, used)
    if (book.known === null) {
      const lines = await linesFrom(book, area, isDown, used, reachOf(area, isDown, used))
      await book.writeDown({ lines: lines.length, before, is: await versionOf(lines), blank: isBlank(lines) })
    } else {
      const count = Number(book.known.lines)
      const lines = await linesFrom(book, area, isDown, used, count + size)
      // empty cells among empty ones: nobody sees whether they are there, and more of them change nothing
      if (book.known.blank === true && isBlank(lines)) return answer
      const [isMoved, isAsBefore] = [isBlank(lines.slice(0, size)) && (await versionOf(lines.slice(size))) === book.known.is, (await versionOf(lines.slice(0, count))) === book.known.is]
      if (isMoved && before === book.known.before) return answer
      if (!isAsBefore) throw new NotYet(`${CHANGED}, so nobody can say whether there is room already.`)
    }
    await change(book, 'POST', `${RANGE}/insert`, { sheet: area.sheet, values: at(area), body: { shift: isDown ? 'Down' : 'Right' } })
    return answer
  })
}

const deleteCells: AppFunction = async (parts) => {
  const { input } = parts
  const isDown = input.close !== 'left'
  return inSession(parts, async (book) => {
    const area = await placeOfChange(book, input)
    const size = isDown ? heightOf(area) : widthOf(area)
    const answer = { range: addressOf(area), close: isDown ? 'up' : 'left' }
    const used = await areaOfSheet(book, area.sheet)
    const before = await stateBefore(book, area, isDown, used)
    const count = book.known === null ? reachOf(area, isDown, used) : Number(book.known.lines)
    const lines = await linesFrom(book, area, isDown, used, count + size)
    const [gone, rest] = [lines.slice(0, size), lines.slice(size)]
    if (book.known === null) {
      if (!isBlank(gone) && input.mayHaveValues !== true) throw new BadInput(`There is something in ${addressOf(area)}, and nothing brings it back when it is deleted. Say "mayHaveValues": true when it can go.`)
      await book.writeDown({ lines: count, before, is: await versionOf(rest), gone: await versionOf(gone), blank: isBlank(lines) })
    } else {
      if (book.known.blank === true && isBlank(lines)) return answer
      if (before === book.known.before && (await versionOf(lines.slice(0, count))) === book.known.is) return answer
      if ((await versionOf(gone)) !== book.known.gone || (await versionOf(rest)) !== book.known.is) throw new NotYet(`${CHANGED}, so nobody can say whether the cells are deleted already.`)
    }
    await change(book, 'POST', `${RANGE}/delete`, { sheet: area.sheet, values: at(area), body: { shift: isDown ? 'Up' : 'Left' } })
    return answer
  })
}

// ── Looks ─────────────────────────────────────────────────────────────────────────────

const mergeCells: AppFunction = async (parts) => {
  const across = parts.input.eachRow === true
  return inSession(parts, async (book) => {
    const area = await areaIn(book, parts.input.range, { isWritten: true, whole: true })
    if (countOf(area) > MOST_KEPT) throw new BadInput(`${addressOf(area)} is too large for one cell.`)
    if (countOf(area) === 1 || (across && widthOf(area) === 1)) throw new BadInput('One cell alone cannot be merged. Name several of them, such as "April!A1:D1".')
    // Excel keeps the first one and throws the others away without a word
    const lost = (await seenAt(book, area)).flat().filter((one) => contentOf(one).kind !== 'empty' && !(one.column === area.left && (across || one.row === area.top)))
    if (lost.length > 0) throw new BadInput(`Merged cells keep only what is in the first one, and ${some(lost.map(keyOf))} would be lost. Empty them first.`)
    await change(book, 'POST', `${RANGE}/merge`, { sheet: area.sheet, values: at(area), body: { across }, how: { mayRepeat: true } })
    return { range: addressOf(area) }
  })
}
const splitCells: AppFunction = async (parts) => inSession(parts, async (book) => {
  const area = await areaIn(book, parts.input.range, { isWritten: true, whole: true })
  await change(book, 'POST', `${RANGE}/unmerge`, { sheet: area.sheet, values: at(area), how: { mayRepeat: true } })
  return { range: addressOf(area) }
})

const colorIn = (value: Json | undefined, name: string): string => {
  const [, sign] = /^#?([0-9a-f]{6})$/i.exec(String(value).trim()) ?? []
  if (sign === undefined) throw new BadInput(`"${name}" is a colour such as "#1F4E79".`)
  return `#${sign.toUpperCase()}`
}
const ALIGNS: Readonly<Record<string, string>> = { left: 'Left', center: 'Center', right: 'Right' }
const given = (value: JsonObject): JsonObject | null => { const there = Object.entries(value).filter(([, one]) => one !== undefined && one !== null); return there.length === 0 ? null : Object.fromEntries(there) }
const formatCells: AppFunction = async (parts) => {
  const { input } = parts
  const font = given({ bold: input.bold!, italic: input.italic!, ...(typeof input.underline === 'boolean' && { underline: input.underline ? 'Single' : 'None' }), size: isText(input.size) ? Number(input.size) : null, ...(isText(input.color) && { color: colorIn(input.color, 'color') }) })
  const layout = given({ horizontalAlignment: isText(input.align) ? ALIGNS[input.align]! : null, wrapText: input.wrap!, columnWidth: isText(input.width) ? Number(input.width) : null, rowHeight: isText(input.height) ? Number(input.height) : null })
  const isPlain = String(input.fill).trim().toLowerCase() === 'none'
  const fill = isText(input.fill) && !isPlain ? { color: colorIn(input.fill, 'fill') } : null
  const format = isText(input.format) ? input.format.trim() : null
  const fits = input.fitWidth === true
  if (fits && isText(input.width)) throw new BadInput('Say a "width", or that the columns fit to what is in them, not both.')
  if (font === null && layout === null && fill === null && format === null && !fits && !isPlain) throw new BadInput('Say how the cells are to look, such as "bold": true or "format": "#,##0.00".')
  return inSession(parts, async (book) => {
    const area = await placeOfChange(book, input)
    const once = (method: 'PATCH' | 'POST', rest: string, body?: JsonObject) => change(book, method, `${RANGE}${rest}`, { sheet: area.sheet, values: at(area), ...(body && { body }), how: { mayRepeat: true } })
    // one value alone is for all cells of the place
    if (format !== null) {
      const used = isWhole(area) ? await inUse(book, area) : area
      await change(book, 'PATCH', RANGE, { sheet: area.sheet, values: at(used), body: { numberFormat: format }, how: { mayRepeat: true, asFile: 4 * MOST_BYTES } })
    }
    if (font !== null) await once('PATCH', '/format/font', font)
    if (fill !== null) await once('PATCH', '/format/fill', fill)
    if (isPlain) await once('POST', '/format/fill/clear')
    if (layout !== null) await once('PATCH', '/format', layout)
    if (fits) await once('POST', '/format/autofitColumns')
    return { range: addressOf(area) }
  })
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'read-cells': readCells, calculate, 'change-cells': changeCells, 'put-cells-back': putCellsBack, 'clear-cells': clearCells, 'insert-cells': insertCells, 'delete-cells': deleteCells, 'merge-cells': mergeCells, 'split-cells': splitCells, 'sort-cells': sortCells, 'format-cells': formatCells,
}
