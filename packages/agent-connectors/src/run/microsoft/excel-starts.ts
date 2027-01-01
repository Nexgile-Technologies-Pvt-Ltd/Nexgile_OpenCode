/**
 * What happens in Excel and starts work: a workbook was changed, and a row was added to a table.
 *
 * Microsoft says of a file when it was changed last, and by whom, and nothing of what is in it. So a start waits until nobody has changed the workbook
 * for some minutes: Excel saves again and again while somebody types, and a run at each letter helps nobody.
 *
 * A row has no number and no time (https://learn.microsoft.com/en-us/graph/api/resources/tablerow has its place alone). So a look keeps a mark of every
 * row, and the next one tells the rows whose mark was not there. No contents are kept.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { instant, timeIn } from '../asking.ts'
import { MINUTE, zoneIn } from '../clock.ts'
import { isText, versionOf } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { marksAdded, rowsAdded } from '../rows-added.ts'
import { listed } from './common.ts'
import { lineOf, rowShown, tableIn } from './excel-tables.ts'
import { below, type DriveItem, folderIn, isOurs, itemIn, LISTED, placeIn, shown } from './files.ts'
import { bookIn, contentOf, countOf, fieldsOf, heightOf, MOST_CELLS, type Seen, seenAll } from './workbook.ts'

const isBook = (name: string): boolean => /\.(xlsx|xlsm|xlsb|xls)\s*$/i.test(name)
const MOST_FILES = 1_000
const MOST_VERSIONS = 50
const USUAL_QUIET = 2

const quietIn = ({ quiet }: JsonObject): number => Number(quiet ?? USUAL_QUIET) * MINUTE
/** To the second, as every other time of a file. */
const changedAt = ({ lastModifiedDateTime }: Pick<DriveItem, 'lastModifiedDateTime'>): number => {
  const at = Date.parse(lastModifiedDateTime ?? '')
  if (Number.isNaN(at)) throw new TypeError('This file has no time.')
  return at
}

// ── A workbook was changed ────────────────────────────────────────────────────────────

/** The workbooks that this start is about: one, or all that lie in a folder. */
async function booksIn(parts: FunctionParts): Promise<DriveItem[]> {
  const { input } = parts
  if (isText(input.file) === isText(input.folder)) throw new BadInput('Name one workbook in "file", or a folder in "folder", and not both.')
  if (isText(input.file)) {
    const item = await itemIn(parts, input, input.file)
    if (!isBook(item.name)) throw new BadInput(`"${startOf(item.name, 200)}" is no workbook of Excel.`)
    return [item]
  }
  const folder = await folderIn(parts, input)
  const place = placeIn(input, folder.id)
  const { all } = await listed<DriveItem>(parts, below(place, '/children'), MOST_FILES + 1, { values: place.values, query: { $select: LISTED }, page: 200 })
  if (all.length > MOST_FILES) throw new BadInput(`"${folder.name}" has more than ${MOST_FILES.toLocaleString('en-US')} files, and nobody looks through them every minute. Name one workbook, or a folder with fewer files.`)
  return all.filter((one) => one.file !== undefined && isBook(one.name))
}

interface Version { lastModifiedBy?: DriveItem['lastModifiedBy']; lastModifiedDateTime?: string }

/** The last change of somebody else, when the account of the connection has changed the workbook after it. Null: there is none in this time. */
export async function byOthers(parts: FunctionParts, item: DriveItem, since: number, until: number): Promise<DriveItem | null> {
  const place = placeIn(parts.input, item.id)
  const { all } = await listed<Version>(parts, below(place, '/versions'), MOST_VERSIONS, { values: place.values, query: { $select: 'id,lastModifiedBy,lastModifiedDateTime' }, page: MOST_VERSIONS })
  for (const { lastModifiedBy, lastModifiedDateTime } of all) {
    const at = changedAt({ lastModifiedDateTime })
    if (at < since) break
    if (at < until && !(await isOurs(parts, lastModifiedBy))) return { ...item, lastModifiedBy, lastModifiedDateTime }
  }
  return null
}

const workbookChanged: AppFunction = async (parts) => {
  const { input, run, now, limit } = parts
  const since = timeIn(run.since, 'since')
  const until = Math.min(timeIn(run.until, 'until'), now().getTime() - quietIn(input) + 1)
  const all: DriveItem[] = []
  for (const item of await booksIn(parts)) {
    const at = changedAt(item)
    // somebody is still at work in it
    if (at < since || at >= until) continue
    const one = input.own === true || !(await isOurs(parts, item.lastModifiedBy)) ? item : await byOthers(parts, item, since, until)
    if (one !== null) all.push(one)
    if (all.length > limit) break
  }
  return { workbooks: all.map((one) => shown(one, input)) }
}

// ── A row was added ───────────────────────────────────────────────────────────────────

const MOST_ROWS = 20_000
const MOST_READ = 20 * MOST_CELLS
/** What Excel says of a workbook can be behind the file for a while, so it is read again until this time after the change. */
const BEHIND = 5 * MINUTE

/** What a look keeps. `rows`: a mark of each row, one after the other. `begun` and `look` make the names of the rows that are told: the same row in the same look has the same name, also when a program stops in between. */
interface Memory { changed: number; read: number; begun: string; look: number; rows: string; rest?: true }
const SIGNS = 12
const marksIn = ({ rows }: Memory): string[] => rows.match(new RegExp(`.{${SIGNS}}`, 'g')) ?? []

/** Null: nobody has filled it in yet. A table brings its formulas into each new row by itself, so they fill nothing in. */
function markOf(row: readonly Seen[], key: number | null): Json | null {
  if (key !== null) return contentOf({ held: row[key]!.held, formula: null }).kind === 'empty' ? null : lineOf([{ ...row[key]!, formula: null }])
  const line = lineOf(row) as string[]
  return line.every((one) => one === '' || one === '=') ? null : line
}

const rowAdded: AppFunction = async (parts) => {
  const { input, run, now, limit } = parts
  const before = (parts.remembered ?? null) as unknown as Memory | null
  const item = await itemIn(parts, input, input.file)
  const [changed, at] = [changedAt(item), now().getTime()]
  const told = (rows: JsonObject[], next: Memory, more = false) => ({ rows, remember: next as unknown as JsonObject, ...(more && { more }) })
  if (before !== null && !before.rest) {
    if (changed === before.changed && before.read >= changed + BEHIND) return told([], before)
    if (at - changed < quietIn(input)) return told([], before)
  }

  const book = await bookIn(parts)
  const found = await tableIn(book, input.table)
  const { body, name } = found
  if (heightOf(body) > MOST_ROWS || countOf(body) > MOST_READ) throw new BadInput(`The table "${name}" has ${heightOf(body).toLocaleString('en-US')} rows with ${countOf(body).toLocaleString('en-US')} cells. This start reads at most ${MOST_ROWS.toLocaleString('en-US')} rows and ${MOST_READ.toLocaleString('en-US')} cells. Move rows that are done to another table.`)
  const key = isText(input.column) ? found.columnOf(input.column) : null
  const seen = await seenAll(book, body)
  // more than one question: somebody can have moved the rows between two of them
  if (countOf(body) > MOST_CELLS && changedAt(await itemIn(parts, input, input.file)) !== changed) {
    if (before === null) throw new BadInput(`Somebody is changing this workbook right now. The start "${name}" begins when it stays the same for a moment.`)
    return told([], before)
  }
  const filled = seen.flatMap((row) => { const mark = markOf(row, key); return mark === null ? [] : [{ row, mark }] })
  const marks = await Promise.all(filled.map(async ({ mark }) => (await versionOf(mark)).slice(0, SIGNS)))
  const next = { changed, read: at, begun: before?.begun ?? at.toString(36), look: (before?.look ?? 0) + 1 }
  if (before === null) return told([], { ...next, rows: marks.join('') })

  const all = (key === null ? rowsAdded : marksAdded)(marksIn(before), marks)
  const later = new Set(all.slice(limit))
  const zone = zoneIn(input.zone) ?? 'UTC'
  const same = new Map<string, number>()
  const rows = all.slice(0, limit).map((place): JsonObject => {
    const [mark, { row }] = [marks[place]!, filled[place]!]
    const count = (same.get(mark) ?? 0) + 1
    same.set(mark, count)
    return { ...rowShown(found, row, zone), ...(key !== null && { value: Object.values(fieldsOf(row[key]!.held, zone)).join('') }), entry: `${next.begun}.${before.look}.${mark}.${count}`, at: instant(Math.max(changed, timeIn(run.since, 'since'))), file: item.id, name: item.name, link: item.webUrl ?? null }
  })
  return told(rows, { ...next, rows: marks.filter((_, place) => !later.has(place)).join(''), ...(later.size > 0 && { rest: true as const }) }, later.size > 0)
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'workbook-changed': workbookChanged, 'row-added': rowAdded }
