/**
 * Sheets of a workbook (ACT-1, #2135): https://learn.microsoft.com/en-us/graph/api/resources/worksheet
 *
 * Microsoft has no call that copies a sheet, so "make-sheet" reads the one it is like and writes what is in it: values, formulas and formats of
 * numbers. Colours, charts and merged cells stay behind, and the answer says so.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere, NotYet } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { each, textsIn } from '../asking.ts'
import { inAnswer, isText, versionOf } from '../common.ts'
import type { AppFunction } from '../index.ts'
import type { Show, ShownBefore } from '../shown.ts'
import { listed } from './common.ts'
import { blocksOf, put, some } from './excel-cells.ts'
import { below } from './files.ts'
import { type TablePlace, withoutTables } from './table-words.ts'
import {
  addressOf, type Area, areaOfSheet, areaOfTable, type Book, bookIn, bookShown, cellsOf, change, columnsOfTable, contentOf, countOf, heightOf, inSession, isHeld, isShown, MOST_CELLS, nameOfCell, named, placeAt, protectionOf, sameName, type Seen, seenAll, seenAt, type Sheet, sheetNamed, sheetsOf, type Table, widthOf,
} from './workbook.ts'

type Asking = Pick<Book, 'ask' | 'place'>

// ── What is on a sheet ────────────────────────────────────────────────────────────────

/** The part that is in use. Null: nothing is on it. For an empty sheet, Excel says "A1". */
async function usedOf(book: Asking, sheet: string): Promise<Area | null> {
  const used = await areaOfSheet(book, sheet)
  if (countOf(used) > 1 || contentOf((await seenAt(book, used))[0]![0]!).kind !== 'empty') return used
  return null
}
/** As an answer names it: `A1:F20`. */
const cellsShown = (area: Area | null): string => (area === null ? '' : countOf(area) === 1 ? nameOfCell(area.top, area.left) : cellsOf(area))
/** So many cells say whether a sheet is still the same. Nobody could look at more of them. */
const firstOf = (area: Area): Area => ({ ...area, bottom: Math.min(area.bottom, area.top + Math.max(1, Math.floor(MOST_CELLS / widthOf(area))) - 1) })
const stateOf = async (area: Area | null, seen: ReadonlyArray<readonly Seen[]>): Promise<string> => versionOf([cellsShown(area), ...seen.map((row) => row.map((one) => { const { kind, text } = contentOf(one); return kind === 'empty' ? '' : `${kind} ${text}` }))])

/** Our words, and those of Excel: https://learn.microsoft.com/en-us/graph/api/resources/worksheetprotectionoptions */
const ALLOWS: Readonly<Record<string, string>> = {
  format_cells: 'allowFormatCells', format_columns: 'allowFormatColumns', format_rows: 'allowFormatRows', insert_columns: 'allowInsertColumns', insert_rows: 'allowInsertRows', insert_links: 'allowInsertHyperlinks',
  delete_columns: 'allowDeleteColumns', delete_rows: 'allowDeleteRows', sort: 'allowSort', filter: 'allowAutoFilter', pivot_tables: 'allowPivotTables',
}
const allowedIn = (options: JsonObject | null): string[] => Object.entries(ALLOWS).flatMap(([word, name]) => (options?.[name] === true ? [word] : []))

const MOST_DETAILS = 50
const listSheets: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const book = await bookIn(parts)
  const all = (await sheetsOf(book)).map((sheet, index) => ({ ...sheet, position: index + 1 }))
  const wanted = isText(input.sheet) ? all.filter((one) => sameName(one.name, sheetNamed(all, input.sheet).name)) : all
  const sheets = wanted.slice(0, limit + 1)
  if (sheets.length > MOST_DETAILS) note(`Which cells are in use and what is protected stands only at the first ${MOST_DETAILS}. Name one "sheet" to see it for that one.`)
  const details = await each(sheets.slice(0, MOST_DETAILS), async ({ name }) => ({ used: cellsShown(await usedOf(book, name)), options: await protectionOf(book, name) }), 4)
  return { sheets: sheets.map(({ name, position, ...sheet }, index) => ({
    sheet: name, position, hidden: !isShown({ name, ...sheet }),
    ...(details[index] && { used: details[index].used, protected: details[index].options !== null, ...(details[index].options !== null && { allow: allowedIn(details[index].options) }) }),
  })) }
}

// ── Names and comments ────────────────────────────────────────────────────────────────

interface NamedItem { name: string; type?: string; value?: Json; visible?: boolean; comment?: string | null }
/** https://learn.microsoft.com/en-us/graph/api/resources/nameditem */
const listNamedRanges: AppFunction = async (parts) => {
  const { limit, note } = parts
  const book = await bookIn(parts)
  const of = async (path: string, values: JsonObject = {}): Promise<NamedItem[]> => (await listed<NamedItem>(book, below(book.place, `/workbook${path}`), limit + 1, { values: { ...book.place.values, ...values }, page: null })).all
  const sheets = await sheetsOf(book)
  if (sheets.length > MOST_DETAILS) note(`Names that belong to one sheet alone were looked for in the first ${MOST_DETAILS} sheets.`)
  const all = [
    ...(await of('/names')).map((one) => ({ one, sheet: null as string | null })),
    ...(await each(sheets.slice(0, MOST_DETAILS), async ({ name }) => (await of('/worksheets/{sheet}/names', { sheet: inAnswer(name, 'the name of a sheet') })).map((one) => ({ one, sheet: name as string | null })), 4)).flat(),
  ]
  // names of Excel itself, for a filter or for what is printed
  return { names: all.filter(({ one }) => !/^_xl/i.test(one.name)).map(({ one, sheet }) => {
    const value = String(one.value ?? '').replace(/^=/, '')
    const place = placeAt(value)
    return { name: one.name, ...(place !== null ? { range: addressOf({ sheet: place.sheet, ...place.cells }) } : { value }), ...(sheet !== null && { sheet }), hidden: one.visible === false, ...(isText(one.comment ?? undefined) && { about: one.comment! }) }
  }) }
}

interface Comment { id: string; content?: string }
/** https://learn.microsoft.com/en-us/graph/api/resources/workbookcomment has the text, and neither the cell nor who wrote it. */
const listNotes: AppFunction = async (parts) => {
  const { limit, note } = parts
  const book = await bookIn(parts)
  const of = async (path: string, values: JsonObject = {}): Promise<Comment[]> => (await listed<Comment>(book, below(book.place, `/workbook${path}`), limit + 1, { values: { ...book.place.values, ...values }, page: null })).all
  const comments = (await of('/comments')).slice(0, limit + 1)
  if (comments.length > 0) note('Excel does not say over the internet in which cell a comment stands, and not who wrote it.')
  const replies = await each(comments, ({ id }) => of('/comments/{comment}/replies', { comment: inAnswer(id, 'the number of a comment') }), 4)
  return { notes: comments.map(({ content }, index) => ({ text: content ?? '', answers: replies[index]!.map((one) => one.content ?? '') })) }
}

// ── Making ────────────────────────────────────────────────────────────────────────────

/** https://support.microsoft.com/en-us/office/rename-a-worksheet-3f1f7148-ee83-404d-8ef0-9ff99fbad1f9 */
export function nameOfSheet(value: Json | undefined): string {
  const name = String(value).trim()
  const wrong = name === '' ? 'is empty' : name.length > 31 ? `has ${name.length} signs, and Excel takes 31` : /[\\/?*[\]:]/.test(name) ? 'has one of the signs \\ / ? * [ ] :' : /^'|'$/.test(name) ? 'begins or ends with an apostrophe' : /[\u0000-\u001f]/.test(name) ? 'has a line break in it' : sameName(name, 'History') ? 'is a name that Excel keeps for itself' : null
  if (wrong !== null) throw new BadInput(`This is no name for a sheet: it ${wrong}.`)
  return name
}
/** Where the input wants a sheet, from 0. */
function positionIn(value: Json | undefined, count: number): number {
  const position = Number(value)
  if (position < 1 || position > count) throw new BadInput(`There is no place ${position}. This workbook has ${count} sheets, and the first one is at place 1.`)
  return position - 1
}
const movedTo = (book: Book, sheet: string, position: number) => change(book, 'PATCH', '/worksheets/{sheet}', { sheet, values: { sheet }, body: { position }, how: { mayRepeat: true } })

/** What a sheet that is like another one gets: everything of it that can be read. */
async function contentLike(book: Book, sheet: string): Promise<{ from: Area; cells: Array<{ row: number; column: number; held: Seen['held']; format: string | null }>; hasTables: boolean } | null> {
  const from = await usedOf(book, sheet)
  if (from === null) return null
  if (countOf(from) > MOST_CELLS) throw new BadInput(`"${sheet}" has ${countOf(from).toLocaleString('en')} cells, and at most ${MOST_CELLS.toLocaleString('en')} are copied into a new sheet. Copy the whole workbook in place of that.`)
  const seen = (await seenAll(book, from)).flat()
  const tables = (await listed<Table>(book, below(book.place, '/workbook/worksheets/{sheet}/tables'), 100, { values: { ...book.place.values, sheet }, query: { $select: 'name,showHeaders,showTotals' }, page: null })).all
  const places = seen.some(({ formula }) => formula !== null) ? await each(tables, async ({ name, showHeaders, showTotals }): Promise<TablePlace> => ({ ...(await areaOfTable(book, name)), name, showHeaders: showHeaders !== false, showTotals: showTotals === true, columns: await columnsOfTable(book, name) }), 1) : []
  return {
    from, hasTables: tables.length > 0,
    cells: seen.flatMap((one) => {
      const held = contentOf(one)
      const format = one.format === 'General' ? null : one.format
      return held.kind === 'empty' && format === null ? [] : [{ row: one.row, column: one.column, format, held: held.kind === 'formula' ? { ...held, text: withoutTables(held.text, one, places) } : held }]
    }),
  }
}

const makeSheet: AppFunction = async (parts) => {
  const { input, note } = parts
  const name = nameOfSheet(input.name)
  return inSession(parts, async (book) => {
    const sheets = await sheetsOf(book)
    const isThere = sheets.some((one) => sameName(one.name, name))
    if (isThere && book.known === null) throw new BadInput(`This workbook has a sheet "${name}" already. Take another name.`)
    const like = isText(input.like) ? sheetNamed(sheets, input.like).name : null
    const others = sheets.filter((one) => !sameName(one.name, name))
    const position = input.position !== undefined && input.position !== null ? positionIn(input.position, others.length + 1) : like !== null ? others.findIndex((one) => sameName(one.name, like)) + 1 : others.length
    const content = like === null ? null : await contentLike(book, like)
    if (book.known === null) await book.writeDown({ begun: true })
    if (!isThere) await change(book, 'POST', '/worksheets/add', { sheet: null, body: { name } })
    if (position !== others.length) await movedTo(book, name, position)
    if (content !== null) {
      const { from, cells, hasTables } = content
      const area = { ...from, sheet: name }
      const there = new Map((isThere ? await seenAll(book, area) : []).flat().map((one) => [nameOfCell(one.row, one.column), one]))
      const foreign = cells.filter((cell) => { const one = there.get(nameOfCell(cell.row, cell.column)); return one !== undefined && contentOf(one).kind !== 'empty' && !isHeld(cell.held, contentOf(one)) })
      if (foreign.length > 0) throw new NotYet(`Somebody has written into the new sheet in the meantime: ${some(foreign.map((cell) => nameOfCell(cell.row, cell.column)))}.`)
      for (const { cells: part, ...box } of blocksOf(cells)) {
        const isDone = part.every((cell) => { const one = there.get(nameOfCell(cell.row, cell.column)); return one !== undefined && isHeld(cell.held, contentOf(one)) && (cell.format ?? 'General') === one.format })
        if (!isDone) await put(book, { sheet: name, ...box }, part.map((cell) => ({ ...cell, current: there.get(nameOfCell(cell.row, cell.column))?.format ?? 'General' })))
      }
      await change(book, 'POST', "/worksheets/{sheet}/range(address='{cells}')/format/autofitColumns", { sheet: name, values: { sheet: name, cells: cellsOf(area) }, how: { mayRepeat: true } })
      note(`"${name}" has the values, the formulas and the formats of numbers of "${like}". Colours, letters, merged cells and charts are not copied.${hasTables ? ` A table there is a plain list here: "make-table" makes a table of it.` : ''}`)
    }
    const used = await usedOf(book, name)
    return { sheet: name, position: position + 1, used: cellsShown(used), state: await stateOf(used, used === null ? [] : await seenAll(book, firstOf(used))) }
  })
}

// ── Changing ──────────────────────────────────────────────────────────────────────────

/** The sheet of the input, or the new name that the try before this one has given it. */
const placeIn = (sheets: readonly Sheet[], name: string): number => sheets.findIndex((one) => sameName(one.name, name))
const renameSheet: AppFunction = async (parts) => {
  const name = nameOfSheet(parts.input.name)
  return inSession(parts, async (book) => {
    const sheets = await sheetsOf(book)
    if (isText(book.known?.sheet) && placeIn(sheets, book.known.sheet) < 0 && placeIn(sheets, name) >= 0) return { sheet: name, before: book.known.sheet }
    const { name: before } = sheetNamed(sheets, parts.input.sheet)
    if (before === name) throw new BadInput(`This sheet has the name "${name}" already.`)
    if (!sameName(before, name) && placeIn(sheets, name) >= 0) throw new BadInput(`This workbook has a sheet "${name}" already. Take another name.`)
    if (book.known === null) await book.writeDown({ sheet: before })
    await change(book, 'PATCH', '/worksheets/{sheet}', { sheet: before, values: { sheet: before }, body: { name } })
    return { sheet: name, before }
  })
}
const moveSheet: AppFunction = async (parts) => inSession(parts, async (book) => {
  const sheets = await sheetsOf(book)
  const { name: sheet } = sheetNamed(sheets, parts.input.sheet)
  const [position, now] = [positionIn(parts.input.position, sheets.length), placeIn(sheets, sheet)]
  const before = Number(book.known?.before ?? now)
  if (book.known === null) await book.writeDown({ before })
  if (position === now && book.known === null) parts.note(`"${sheet}" was at place ${position + 1} before.`)
  if (position !== now) await movedTo(book, sheet, position)
  return { sheet, position: position + 1, wasAt: before + 1 }
})
/** Takes back a new name or a new place. */
const putSheetBack: AppFunction = async (parts) => {
  const { input } = parts
  const before = isText(input.before) ? nameOfSheet(input.before) : null
  if (before === null && (input.wasAt === undefined || input.wasAt === null)) throw new BadInput('Say what the sheet had before: its name in "before", or its place in "wasAt".')
  return inSession(parts, async (book) => {
    const sheets = await sheetsOf(book)
    const isNamed = before !== null && book.known !== null && placeIn(sheets, String(input.sheet)) < 0 && placeIn(sheets, before) >= 0
    const { name: sheet } = isNamed ? sheets[placeIn(sheets, before)]! : sheetNamed(sheets, input.sheet)
    const now = placeIn(sheets, sheet)
    if (before !== null && !isNamed && !sameName(before, sheet) && placeIn(sheets, before) >= 0) throw new ChangedThere(`Somebody has given another sheet the name "${before}" in the meantime. Nothing was put back.`)
    const position = input.wasAt === undefined || input.wasAt === null ? now : positionIn(input.wasAt, sheets.length)
    if (position !== now && input.position !== undefined && input.position !== null && Number(input.position) !== now + 1) throw new ChangedThere(`Somebody has moved the sheets in the meantime: "${sheet}" is at place ${now + 1} now. Nothing was put back.`)
    if (book.known === null) await book.writeDown({ begun: true })
    if (position !== now) await movedTo(book, sheet, position)
    if (before !== null && before !== sheet) await change(book, 'PATCH', '/worksheets/{sheet}', { sheet, values: { sheet }, body: { name: before } })
    return { sheet: before ?? sheet, position: position + 1 }
  })
}

// ── Deleting ──────────────────────────────────────────────────────────────────────────

const [ROWS_SHOWN, COLUMNS_SHOWN] = [40, 12]
/** The sheet that is to go, and what is on it now. */
async function goingSheet(book: Asking, input: JsonObject): Promise<{ sheet: string; used: Area | null; seen: Seen[][]; state: string }> {
  const sheets = await sheetsOf(book)
  const found = sheetNamed(sheets, input.sheet)
  if (isShown(found) && sheets.filter(isShown).length === 1) throw new BadInput(`"${found.name}" is the only sheet that can be seen, and Excel keeps one. Make another one first.`)
  const used = await usedOf(book, found.name)
  const seen = used === null ? [] : await seenAll(book, firstOf(used))
  const state = await stateOf(used, seen)
  const [there, wanted] = [cellsShown(used), typeof input.used === 'string' ? input.used.replace(/^.*!/, '').replaceAll('$', '').trim().toUpperCase() : null]
  if (wanted === null && there !== '') throw new BadInput(`There is something in ${there} of "${found.name}". Say "used": "${there}", so that nobody deletes a sheet without a look at it.`)
  if (wanted !== null && wanted !== there) throw new ChangedThere(`In "${found.name}", ${there === '' ? 'no cell is' : `the cells ${there} are`} in use now, and not ${wanted === '' ? 'none' : wanted}. Look at it again.`)
  if (isText(input.state) && input.state !== state) throw new ChangedThere(`Somebody has written into "${found.name}" in the meantime, so it stays.`)
  return { sheet: found.name, used, seen, state }
}
const shownSheet: Show = async (parts): Promise<ShownBefore> => {
  const { input, known } = parts
  const book = await bookShown(parts)
  // the try before this one has deleted it
  if (isText(known?.sheet) && placeIn(await sheetsOf(book), known.sheet) < 0) return { parts: [] }
  const { sheet, used, seen, state } = await goingSheet(book, input)
  const rows = seen.slice(0, ROWS_SHOWN).map((row) => row.slice(0, COLUMNS_SHOWN).map((one) => startOf(one.held.text, 200)).join(' | '))
  const rest = used === null ? 0 : heightOf(used) - rows.length
  return {
    parts: [{ title: used === null ? sheet : addressOf(used), text: used === null ? '' : [...rows, ...(rest > 0 ? ['…'] : [])].join('\n'), raw: { state } }],
    records: used === null ? 0 : countOf(used),
    facts: [{ kind: 'stands_in', value: String(input.file) }],
  }
}
const deleteSheet: AppFunction = async (parts) => {
  const { input, agreed } = parts
  return inSession(parts, async (book) => {
    if (isText(book.known?.sheet) && placeIn(await sheetsOf(book), book.known.sheet) < 0) return { sheet: book.known.sheet }
    const { sheet, state } = await goingSheet(book, input)
    if (agreed !== undefined && agreed.parts[0]?.raw?.state !== state) throw new ChangedThere(`Somebody has written into "${sheet}" in the meantime, so it stays.`)
    if (book.known === null) await book.writeDown({ sheet })
    await change(book, 'DELETE', '/worksheets/{sheet}', { sheet, values: { sheet }, takes: [404] })
    return { sheet }
  })
}

// ── Protecting ────────────────────────────────────────────────────────────────────────

const protectSheet: AppFunction = async (parts) => {
  const allow = textsIn(parts.input.allow)
  return inSession(parts, async (book) => {
    const { name: sheet } = sheetNamed(await sheetsOf(book), parts.input.sheet)
    const now = await protectionOf(book, sheet)
    if (now !== null && book.known === null) throw new BadInput(`"${sheet}" is protected already. What may be done there: ${allowedIn(now).join(', ') || 'nothing'}.`)
    if (now !== null && JSON.stringify(allowedIn(now)) !== JSON.stringify(Object.keys(ALLOWS).filter((word) => allow.includes(word)))) throw new NotYet(`Somebody has protected "${sheet}" in another way in the meantime.`)
    if (book.known === null) await book.writeDown({ begun: true })
    // Excel takes no password here: https://learn.microsoft.com/en-us/graph/api/worksheetprotection-protect
    if (now === null) await change(book, 'POST', '/worksheets/{sheet}/protection/protect', { sheet: null, values: { sheet }, body: { options: Object.fromEntries(Object.entries(ALLOWS).map(([word, name]) => [name, allow.includes(word)])) } })
    return { sheet, allow: Object.keys(ALLOWS).filter((word) => allow.includes(word)) }
  })
}
const unprotectSheet: AppFunction = async (parts) => inSession(parts, async (book) => {
  const { name: sheet } = sheetNamed(await sheetsOf(book), parts.input.sheet)
  const now = await protectionOf(book, sheet)
  if (now === null && book.known === null) throw new BadInput(`"${sheet}" is not protected.`)
  const allow = book.known === null ? allowedIn(now) : textsIn(book.known.allow)
  if (book.known === null) await book.writeDown({ allow })
  if (now !== null) {
    const { status } = await change(book, 'POST', '/worksheets/{sheet}/protection/unprotect', { sheet: null, values: { sheet }, how: { mayRepeat: true }, takes: [403] })
    if (status === 403) throw new BadInput(`The protection of "${sheet}" has a password, and only a person who knows it can take it away, in Excel.`)
  }
  return { sheet, allow }
})

export const RUN: Readonly<Record<string, AppFunction>> = {
  'list-sheets': listSheets, 'list-named-ranges': listNamedRanges, 'list-notes-in-workbook': listNotes, 'make-sheet': makeSheet, 'rename-sheet': renameSheet, 'move-sheet': moveSheet, 'put-sheet-back': putSheetBack, 'delete-sheet': deleteSheet, 'protect-sheet': protectSheet, 'unprotect-sheet': unprotectSheet,
}
export const SHOW: Readonly<Record<string, Show>> = { 'sheet-that-goes': shownSheet }
