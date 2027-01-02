/**
 * Reads a file that was saved from a test set (EVA-6), also after a person has changed it in a spreadsheet. A row that cannot be used is named with its reason, and the others go on. A change that a file cannot make is
 * named too: nothing is passed over in silence.
 */
import { canonical, equal } from '../../changes/values.ts'
import { startOf } from '../../cut/index.ts'
import { sha256 } from '../../release/index.ts'
import type { DataSchema } from '../../schema/data.ts'
import type { AgentPackage } from '../../schema/package.ts'
import type { Json } from '../../schema/values.ts'
import { type CellValue, readCell, type Writing } from '../past/read-cell.ts'
import { type CharacterSet, MOST_PAST_ROWS, readCsv, type Separator, textOfFile } from '../past/read-file.ts'
import { schemaAt, testedOf } from '../past/reading.ts'
import type { EndOfRun } from '../runs/right.ts'
import type { JsonFields } from '../types.ts'
import { endOfPlaces, markOf, partOfEnd, placesDecided, placesOf, type SavedCase, SavedCaseSchema, whoSaid, withPlaces } from './case.ts'
import { cellOf, isSameCell, isTooLong, typedIn, writingOf } from './cells.ts'
import { DATA_COLUMN, dataOfCells } from './packed.ts'
import { cellsOf } from './write.ts'

export interface CaseOfFile {
  /** The line of a table, or the number of the entry. */
  place: number
  one: SavedCase
  /** The columns that a person has changed since the file was saved. Null: only the case itself can tell, because a file of JSON has no second copy. */
  changed: string[] | null
}
export interface ProblemOfFile {
  place: number
  column: string | null
  message: string
}
export interface SavedFile {
  kind: 'csv' | 'lines'
  characters: CharacterSet
  separator: Separator | null
  cases: CaseOfFile[]
  /** Rows that are not used. */
  problems: ProblemOfFile[]
  /** Changes in columns that only show something: they count for nothing. */
  onlyShown: Array<{ place: number; column: string }>
  /** Cells that a spreadsheet wrote in another way, and that say the same. */
  otherwise: number
  /** Rows that say the same as one before them. */
  doubles: number
}
export type ReadSaved = { ok: true; file: SavedFile } | { ok: false; message: string }

export interface ReadSavedOptions {
  pkg: Pick<AgentPackage, 'workflows' | 'actions' | 'rules' | 'agents'>
  characters?: CharacterSet
  separator?: Separator
  largest?: number
}

export async function readSaved(bytes: Uint8Array, { pkg, ...options }: ReadSavedOptions): Promise<ReadSaved> {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return { ok: false, message: 'This is a file of a spreadsheet program or an archive. Save the table as CSV, best with UTF-8.' }
  const read = textOfFile(bytes, options)
  if ('message' in read) return { ok: false, message: read.message }
  const { text, characters } = read
  return /^\s*[[{]/.test(text) ? fromLines(text, characters) : fromTable(text, characters, options.separator, pkg as AgentPackage)
}

const tooMany: ReadSaved = { ok: false, message: `The file has more than ${MOST_PAST_ROWS} cases. Take a part of them.` }
const readCase = (value: unknown): { one: SavedCase } | { message: string } => {
  const read = SavedCaseSchema.safeParse(value)
  if (read.success) return { one: read.data }
  const { path, message } = read.error.issues[0]!
  return { message: `${path.length > 0 ? `"${path.join('.')}": ` : ''}${message}` }
}

// ── one JSON object in each line ─────────────────────────────────────────────

async function fromLines(text: string, characters: CharacterSet): Promise<ReadSaved> {
  const [cases, problems]: [CaseOfFile[], ProblemOfFile[]] = [[], []]
  const take = (place: number, value: unknown) => {
    const read = readCase(value)
    if ('one' in read) cases.push({ place, one: read.one, changed: null })
    else problems.push({ place, column: null, message: read.message })
  }
  let list: unknown = null
  if (text.trimStart().startsWith('[')) {
    try {
      list = JSON.parse(text)
    } catch {
      return { ok: false, message: 'This looks like JSON, and it cannot be read. It has to be a list of cases, or one case in each line.' }
    }
  }
  const entries = Array.isArray(list) ? list.map((value, at) => ({ place: at + 1, value })) : text.split('\n').flatMap((line, at) => (line.trim() === '' ? [] : [{ place: at + 1, line }]))
  if (entries.length > MOST_PAST_ROWS) return tooMany
  for (const entry of entries) {
    if ('value' in entry) take(entry.place, entry.value)
    else {
      let value: unknown
      try {
        value = JSON.parse(entry.line)
      } catch {
        problems.push({ place: entry.place, column: null, message: 'This line is no JSON.' })
        continue
      }
      take(entry.place, value)
    }
  }
  return { ok: true, file: { kind: 'lines', characters, separator: null, ...(await once(cases, problems)), onlyShown: [], otherwise: 0 } }
}

// ── a table ──────────────────────────────────────────────────────────────────

interface Row {
  place: number
  one: SavedCase
  /** What stands in the visible cells now, and what stood there. A column that somebody deleted says nothing. */
  cells: Array<{ column: string; was: string; now: string }>
}

async function fromTable(text: string, characters: CharacterSet, wanted: Separator | undefined, pkg: AgentPackage): Promise<ReadSaved> {
  const read = readCsv(text, characters, wanted)
  if (!read.file) return { ok: false, message: read.message }
  const { columns, rows, unusable, separator } = read.file
  const data = columns.flatMap((name, at) => (name.startsWith(DATA_COLUMN) ? [{ at, number: Number(name.slice(DATA_COLUMN.length)) }] : [])).toSorted((a, b) => a.number - b.number)
  if (data.length === 0) return { ok: false, message: 'This file was not saved from a test set, or its last columns are gone.' }
  const shown = columns.flatMap((column, at) => (column.startsWith(DATA_COLUMN) ? [] : [{ column, at }]))
  const problems: ProblemOfFile[] = unusable.map(({ place, column, message }) => ({ place, column: column ?? null, message }))
  const found: Row[] = []
  for (const { place, cells } of rows) {
    const value = await dataOfCells(data.map(({ at }) => String(cells[at] ?? '')))
    if (value === null) {
      const isNew = data.every(({ at }) => String(cells[at] ?? '').trim() === '')
      problems.push({ place, column: `${DATA_COLUMN}1`, message: isNew ? 'This row has nothing in its last columns. To add a case, copy a whole row and change it.' : 'The last columns of this row were changed. They hold the case itself: take them from the file as it was saved.' })
      continue
    }
    const one = readCase(value)
    if ('message' in one) {
      problems.push({ place, column: `${DATA_COLUMN}1`, message: one.message })
      continue
    }
    const before = cellsOf(one.one)
    found.push({ place, one: one.one, cells: shown.map(({ column, at }) => ({ column, was: before.get(column) ?? '', now: String(cells[at] ?? '') })) })
  }
  const writing = writingOf(found.flatMap(({ cells }) => cells.map(({ was, now }) => [was, now] as const)), separator ?? ',')
  const onlyShown: SavedFile['onlyShown'] = []
  let otherwise = 0
  const cases: CaseOfFile[] = []
  for (const { place, one, cells } of found) {
    const changed = cells.filter(({ was, now }) => {
      if (was === now) return false
      if (!isSameCell(was, now)) return true
      otherwise++
      return false
    })
    const next = changedCase(one, changed, writing, pkg)
    if ('message' in next) problems.push({ place, ...next })
    else {
      cases.push({ place, one: next.one, changed: changed.map(({ column }) => column).filter((column) => !next.onlyShown.includes(column)) })
      onlyShown.push(...next.onlyShown.map((column) => ({ place, column })))
    }
  }
  return { ok: true, file: { kind: 'csv', characters, separator, ...(await once(cases, problems)), onlyShown, otherwise } }
}

const MARKS: Readonly<Record<string, ReturnType<typeof markOf>>> = {
  right: 'right', yes: 'right', y: 'right', x: 'right', ja: 'right', j: 'right', richtig: 'right', true: 'right', wahr: 'right',
  wrong: 'wrong', no: 'wrong', n: 'wrong', nein: 'wrong', falsch: 'wrong', false: 'wrong', open: 'open', offen: 'open', '': 'open', 'left out': 'left out', left_out: 'left out', 'leave out': 'left out',
}
const LOCKED: Readonly<Record<string, boolean>> = { yes: true, ja: true, true: true, wahr: true, x: true, no: false, nein: false, false: false, falsch: false, '': false }

type Changed = { one: SavedCase; onlyShown: string[] } | { column: string; message: string }
type Cell = { column: string; now: string }

/** The case as the cells say it now. What a person did not touch stays exactly as it was. */
function changedCase(was: SavedCase, changed: readonly Cell[], writing: Writing, pkg: AgentPackage): Changed {
  if (changed.length === 0) return { one: was, onlyShown: [] }
  const onlyShown: string[] = []
  const one: SavedCase = { ...was }
  const of = (part: string) => changed.filter(({ column }) => column.startsWith(part)).map(({ column, now }) => ({ column, place: column.slice(part.length), now }))
  const typed = (cell: string, before: Json | undefined, shape: DataSchema | null): CellValue => {
    const read = readCell(typedIn(cell), shape ?? shapeOf(before), writing)
    return typeof before === 'number' && 'value' in read && typeof read.value === 'string' ? { value: Number(read.value) } : read
  }

  const inputs = new Map<string, Json | undefined>()
  const before = new Map(placesOf(was.input))
  const input = was.tests.kind === 'runs' ? testedOf(pkg, { kind: 'workflow', id: String(was.run!.test.workflow) }) : testedOf(pkg, { kind: was.tests.kind, id: was.tests.id })
  for (const { column, place, now } of of('input.')) {
    if (isTooLong(before.get(place))) return { column, message: 'This text is too long for a cell, and only its beginning stands here. It cannot be changed in a table.' }
    const read = typed(now, before.get(place), input && schemaAt(input.input, place.split('.')))
    if ('message' in read) return { column, message: read.message }
    inputs.set(place, read.value)
  }
  if (inputs.size > 0) one.input = withPlaces(was.input, inputs)

  const rights = of('right.')
  const mark = changed.find(({ column }) => column === 'is_it_right')
  const marked = mark ? MARKS[mark.now.trim().toLowerCase()] : markOf(was)
  if (marked === undefined) return { column: 'is_it_right', message: `"${startOf(mark!.now.trim(), 40)}" is none of: right, wrong, open, left out.` }
  if (mark || rights.length > 0) {
    // what a person leaves empty in a case that nobody has decided stays as it came out
    const places = new Map(placesDecided(was, was.right ?? was.said[0]!.decision))
    for (const { column, place, now } of rights) {
      if (isTooLong(places.get(place))) return { column, message: 'This text is too long for a cell, and only its beginning stands here. It cannot be changed in a table.' }
      const read = typed(now, places.get(place), was.tests.kind === 'runs' ? shapeOfEnd(pkg, place) : input && schemaAt(input.decision, place.split('.')))
      if ('message' in read) return { column, message: read.message }
      if (was.tests.kind === 'runs' && !partOfEnd(place)) return { column, message: 'No run has such a place.' }
      if (read.value === undefined) places.delete(place)
      else places.set(place, read.value)
    }
    const next = decided(was, marked, mark !== undefined, rights.length > 0, places)
    if ('message' in next) return next
    Object.assign(one, next)
  }
  const note = changed.find(({ column }) => column === 'note')
  if (note) {
    one.note = typedIn(note.now).trim()
    if (one.note.length > 1_000) return { column: 'note', message: 'A note has at most 1,000 characters.' }
  }
  const locked = changed.find(({ column }) => column === 'locked')
  if (locked) {
    const read = LOCKED[locked.now.trim().toLowerCase()]
    if (read === undefined) return { column: 'locked', message: `"${startOf(locked.now.trim(), 40)}" is neither yes nor no.` }
    one.locked = read
  }
  if (one.locked && one.state !== 'ready') {
    if (locked) return { column: 'locked', message: 'Only a case that is ready can be locked.' }
    one.locked = false
  }
  // an empty id is that of a copy: `once` gives it another one
  const id = changed.find(({ column }) => column === 'id')
  if (id && id.now.trim() !== '') onlyShown.push('id')
  for (const { column } of changed) if (/^(?:was\.|decided_by$|decided_at$|day$)/.test(column) || !/^(?:id|input\..+|right\..+|is_it_right|note|locked)$/.test(column)) onlyShown.push(column)
  return { one, onlyShown }
}

/** What the mark and the cells beside it say together. */
function decided(was: SavedCase, mark: ReturnType<typeof markOf>, isMarked: boolean, isTyped: boolean, places: Map<string, Json>): Pick<SavedCase, 'state' | 'because' | 'right' | 'who'> | { column: string; message: string } {
  const isRun = was.tests.kind === 'runs'
  const open = (because: NonNullable<SavedCase['because']>) => ({ state: 'open' as const, because, right: null, who: null })
  if (isMarked && mark === 'left out') return { state: 'left_out', because: null, right: null, who: null }
  if (isMarked && mark === 'open') return isRun ? open('to_look_at') : was.state === 'open' ? { state: 'open', because: was.because, right: null, who: null } : { column: 'is_it_right', message: 'A settled case that somebody has decided does not become open again. Say what is right, or leave it out.' }
  const came = was.said[0]!.decision
  const right = isMarked && mark === 'right' && !isTyped ? came : ((isRun ? endOfPlaces(places) : withPlaces({}, places)) as JsonFields)
  const isNothing = Object.keys(right).length === 0
  // the mark alone changed, and nothing says yet what would have been right
  if (isMarked && mark === 'wrong' && !isTyped && (isNothing || whoSaid(was, right) === 0)) return isRun ? open('was_wrong') : { column: 'is_it_right', message: 'Say in the columns that begin with "right." what is right.' }
  if (isNothing) return isRun ? open(isMarked ? 'was_wrong' : 'to_look_at') : { column: 'is_it_right', message: 'Say in the columns that begin with "right." what is right, or leave the case out.' }
  return { state: 'ready', because: null, right, who: whoSaid(was, right) >= 0 ? 'person' : 'other' }
}

/** Without a package that knows better, a value stays what it was: a number a number, yes or no. */
function shapeOf(value: Json | undefined): DataSchema {
  if (typeof value === 'boolean') return { type: 'boolean' }
  if (typeof value === 'number') return { type: 'string', format: 'decimal' }
  if (typeof value === 'object' && value !== null) return Array.isArray(value) ? { type: 'array', items: { type: 'string' } } : { type: 'object', properties: {} }
  return { type: 'string' }
}
function shapeOfEnd(pkg: AgentPackage, place: string): DataSchema | null {
  const part = partOfEnd(place)
  if (!part || !('action' in part)) return null
  if (part.field === null) return { type: 'integer' }
  return Object.hasOwn(pkg.actions, part.action) ? schemaAt(pkg.actions[part.action]!.input, part.field.split('.')) : null
}

// ── a case that stands there twice ───────────────────────────────────────────

/** Whoever copies a row and changes what went in makes another case: it gets an id of its own, the same one each time the file is read. */
async function once(cases: readonly CaseOfFile[], before: readonly ProblemOfFile[]): Promise<Pick<SavedFile, 'cases' | 'problems' | 'doubles'>> {
  const problems = [...before]
  const kept: CaseOfFile[] = []
  const first = new Map<string, CaseOfFile>()
  let doubles = 0
  for (const same of Map.groupBy(cases, ({ one }) => one.id).values()) {
    const hasOther = ({ changed }: CaseOfFile) => changed?.some((column) => column.startsWith('input.')) ?? false
    // the one whose input nobody has touched is the case itself, and of several others that alone are there the first one
    const [own, ...others] = same.toSorted((a, b) => Number(hasOther(a)) - Number(hasOther(b))) as [CaseOfFile, ...CaseOfFile[]]
    for (const one of [own, ...others]) {
      const isCopy = hasOther(one) && (one !== own || one.changed!.includes('id'))
      const id = isCopy ? (await sha256(new TextEncoder().encode(`${one.one.id}\n${canonical(one.one.input)}`))).slice(0, 16) : one.one.id
      const next: CaseOfFile = id === one.one.id ? one : { ...one, one: { ...one.one, id } }
      const there = first.get(id)
      if (!there) {
        first.set(id, next)
        kept.push(next)
      } else if (saysTheSame(there.one, next.one)) doubles++
      else problems.push({ place: next.place, column: null, message: `This case stands in line ${there.place} too, and says something else there. Leave one of them out.` })
    }
  }
  return { cases: kept.toSorted((a, b) => a.place - b.place), problems: problems.toSorted((a, b) => a.place - b.place), doubles }
}

/** Two copies of a case that say the same. Who decided and when is only for people to read. */
export const saysTheSame = (a: SavedCase, b: SavedCase): boolean => {
  const bare = ({ decided_by: _, decided_at: __, ...one }: SavedCase) => one as unknown as Json
  return equal(bare(a), bare(b))
}
export type { EndOfRun }
