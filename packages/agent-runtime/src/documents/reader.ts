/**
 * Reads the text of files, each in a process of its own (`child.ts`). A file comes from people, and some of them are made to do harm: such a
 * process has no secret in its environment, and it is ended when it takes too much time or memory. The program itself goes on.
 */
import { fileURLToPath } from 'node:url'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { allOf, behind, type GivenBytes, isFromAway, type OwnProcess, ownProcess, type OwnProcessAnswer, type WorksOnBytes } from '../own-process/index.ts'
import type { RowsRead } from '@nexgile/agent-spec/data-step'
import { type Cutting, noteOfScans, type ReadFile, unreadable, WHY_UNREADABLE } from '@nexgile/agent-spec/documents'
import { isMessageType, isOldOfficeType } from '@nexgile/file-readers/file-types'
import type { Form } from './convert.ts'
import type { UnlockOrder, UnlockSaid } from './unlock.ts'
import type { WholeType } from './whole/kinds.ts'
import type { Paper } from './whole/papers.ts'
import { filesInside, papersIn, readInside } from './whole/read-inside.ts'
import type { WholeFile } from './whole/read-whole.ts'
import { notRead, type RowsAsked, type RowsOrder } from './whole/table.ts'
import type { LinesOfFile, LinesOrder } from './whole/lines.ts'
import type { StartTableOrder, StartTableRead } from './whole/start-table.ts'
import type { TableBegin, TableBeginOrder } from './whole/table-begin.ts'
import type { TablesOfFile, TablesOrder } from './whole/tables.ts'

/** So many files are read at the same time by one program. The others wait. */
const AT_ONCE = 3
/** Of files that are larger than what an area takes for a field that says nothing, so many: each takes up to 280 MB, and one place is always there for the others. */
const LARGE = { from: 25 * 1024 * 1024, atOnce: 2 }
/** A PDF stops by itself before that and gives what it has. */
const MOST_MS = 15_000
const MOST_MEMORY = 768 * 1024 * 1024
/** Whoever looks at one page of a larger PDF that stays in another system does not wait until all its pages came over the line. */
const MOST_TO_FETCH = 20 * 1024 * 1024
const CHILD = fileURLToPath(new URL('./child.ts', import.meta.url))
/** Of the readers for every kind (FIL-3): a workbook with a hundred thousand cells, or an old file for which another program is started. */
const WHOLE = { mostMs: 60_000, mostMemory: 1024 * 1024 * 1024 }

/** Who does what needs LibreOffice: `RemoteOffice`, or a process of its own. */
export type OpensOldFiles = WorksOnBytes

export interface DocumentReaderOptions {
  mostMs?: number
  mostMemory?: number
  /** For a test: another process in place of the reader. */
  child?: string
  /** The service of the installation. Without it, a process here, which can only say so where there is no LibreOffice. */
  office?: OpensOldFiles | null
}

export interface DocumentReader {
  /** The text of a file, in parts: of the usual length, or as `cutting` says. Pages that are pictures are named in its notes. Rejects only when the signal ends it. */
  read(form: Form, bytes: GivenBytes, signal?: AbortSignal, cutting?: Cutting): Promise<ReadFile>
  /**
   * The text of any kind of file (`readerTypeOf`), with what is in it and what was not read. Pages that are pictures are in `scans` only, and those
   * of an archive, or of an email or a PDF with files, in `papers`.
   */
  readWhole(type: WholeType, bytes: GivenBytes, signal?: AbortSignal, cutting?: Cutting): Promise<WholeFile>
  /** What stands around the text of the file: the head and the foot of a page, its properties, the head of an email. Null: nobody can read it. */
  edges(type: string, bytes: GivenBytes, signal?: AbortSignal): Promise<string[] | null>
  /** The files in an archive, or on an email or a PDF, of which somebody can see the pages, and the PDF itself before them. None: nothing of it may be opened. */
  papers(type: string, bytes: GivenBytes, signal?: AbortSignal): Promise<Paper[]>
  /** The rows of a table as data, or which cell is not what its column says. `type` is one with tables (`isTable`). */
  rows(type: string, bytes: GivenBytes, order: RowsOrder, signal?: AbortSignal): Promise<RowsRead>
  /** All tables of a file, with what their columns are found to hold. `type` is one with tables (`isTable`). */
  tables(type: string, bytes: GivenBytes, order: TablesOrder, signal?: AbortSignal): Promise<TablesOfFile>
  /** The first rows of a table, as they are shown to a person who opens the file. `type` is one with tables (`isTable`). */
  begin(type: string, bytes: GivenBytes, order: TableBeginOrder, signal?: AbortSignal): Promise<TableBegin>
  /** The sheets of a file for a person who wants a run for each of its lines. `type` is one with tables (`isTable`). */
  starts(type: string, bytes: GivenBytes, order: StartTableOrder, signal?: AbortSignal): Promise<StartTableRead>
  /** The lines of a file as a person reads them. Not of an archive, an email or a file of an old Office program: those have a text for an agent only. */
  lines(type: WholeType, bytes: GivenBytes, order: LinesOrder, signal?: AbortSignal): Promise<LinesOfFile>
  /** The file without its lock, when one of the passwords opens it. They are tried in their order, after a look whether it needs one at all. */
  unlock(type: string, bytes: GivenBytes, passwords: readonly string[], signal?: AbortSignal): Promise<UnlockRead>
}
/** `open`: no password is needed. `rights` and `other_way`: no password of ours opens it. `damaged` and `too_much`: nobody can say. */
export type UnlockRead = { is: Exclude<UnlockSaid['is'], 'opened'> | 'too_much' } | { is: 'opened'; /** The first is 0. */ with: number; bytes: Uint8Array }

const wholeOf = (answer: OwnProcessAnswer): WholeFile => (answer.ok ? (JSON.parse(answer.said) as WholeFile) : { ...unreadable(answer.why === 'broken' ? 'damaged' : 'too_much'), about: { holds: {}, noticed: [] } })
const lengthsOf = (cutting: Cutting | undefined): string[] => (cutting ? [String(cutting.length), String(cutting.shared)] : [])

/** Reads what needs LibreOffice beside everything else: for the service whose image has it, and for a machine of a developer. */
export const officeProcess = (atOnce: number, { mostMs, mostMemory, child = CHILD }: Omit<DocumentReaderOptions, 'office'> = {}): OwnProcess =>
  ownProcess({ child, atOnce, mostMs: mostMs ?? WHOLE.mostMs, mostMemory: mostMemory ?? WHOLE.mostMemory })

export function createDocumentReader({ mostMs, mostMemory, child = CHILD, office = null }: DocumentReaderOptions = {}): DocumentReader {
  const readers = ownProcess({ child, atOnce: AT_ONCE, largeOnes: LARGE, mostMs: mostMs ?? MOST_MS, mostMemory: mostMemory ?? MOST_MEMORY })
  const here = ownProcess({ child, atOnce: AT_ONCE, largeOnes: LARGE, mostMs: mostMs ?? WHOLE.mostMs, mostMemory: mostMemory ?? WHOLE.mostMemory })
  /** Everything but the simple kinds. Another program is started only for what an old Office program has written. */
  const ofAll: OwnProcess = { run: async (bytes, options) => (options?.startsOthers && office ? office.run(await allOf(bytes), options) : here.run(bytes, options)) }
  return {
    async read(form, bytes, signal, cutting) {
      const answer = await readers.run(bytes, { args: [form, ...lengthsOf(cutting)], ...(signal && { signal }) })
      // it says itself when a file is damaged; when it ends in another way, the file has brought it down
      if (!answer.ok) return unreadable(answer.why === 'broken' ? 'damaged' : 'too_much')
      const { scans, ...read } = JSON.parse(answer.said) as ReadFile
      return scans && read.kind === 'text' ? { ...read, notes: [noteOfScans(scans), ...read.notes] } : read
    },
    async readWhole(type, bytes, signal, cutting) {
      if (type === TYPES.zip) return readInside(ofAll, type, bytes, null, signal, cutting)
      const read = wholeOf(await ofAll.run(bytes, { args: ['whole', type, ...lengthsOf(cutting)], ...(signal && { signal }), startsOthers: isOldOfficeType(type) }))
      return (isMessageType(type) || type === TYPES.pdf) && (read.about.holds.files ?? 0) > 0 ? readInside(ofAll, type, bytes, read, signal, cutting) : read
    },
    async edges(type, bytes, signal) {
      const answer = await readers.run(bytes, { args: ['edges', type], ...(signal && { signal }) })
      return answer.ok ? (JSON.parse(answer.said) as string[]) : null
    },
    async papers(type, bytes, signal) {
      const mostMs = isFromAway(bytes) && bytes.size > MOST_TO_FETCH ? 0 : undefined
      const inside = await filesInside(ofAll, type, bytes, signal, mostMs)
      return inside === null || 'refused' in inside ? [] : papersIn(type, inside.files, undefined, { pages: inside.pages ?? 0, scans: [] })
    },
    async rows(type, bytes, { only, ...order }, signal) {
      const head = only && new TextEncoder().encode(JSON.stringify(only))
      const asked: RowsAsked = { ...order, ...(head && { before: head.length }) }
      const answer = await ofAll.run(head ? behind(head, bytes) : bytes, { args: ['rows', type, JSON.stringify(asked)], ...(signal && { signal }), startsOthers: isOldOfficeType(type) })
      return answer.ok ? (JSON.parse(answer.said) as RowsRead) : notRead(answer.why === 'broken' ? 'damaged' : 'too_much')
    },
    async tables(type, bytes, order, signal) {
      const answer = await ofAll.run(bytes, { args: ['tables', type, JSON.stringify(order)], ...(signal && { signal }), startsOthers: isOldOfficeType(type) })
      return answer.ok ? (JSON.parse(answer.said) as TablesOfFile) : { ok: false, why: WHY_UNREADABLE[answer.why === 'broken' ? 'damaged' : 'too_much'] }
    },
    async begin(type, bytes, order, signal) {
      const answer = await ofAll.run(bytes, { args: ['begin', type, JSON.stringify(order)], ...(signal && { signal }), startsOthers: isOldOfficeType(type) })
      return answer.ok ? (JSON.parse(answer.said) as TableBegin) : { ok: false, why: answer.why === 'broken' ? 'damaged' : 'too_much' }
    },
    async starts(type, bytes, order, signal) {
      const answer = await ofAll.run(bytes, { args: ['starts', type, JSON.stringify(order)], ...(signal && { signal }), startsOthers: isOldOfficeType(type) })
      return answer.ok ? (JSON.parse(answer.said) as StartTableRead) : { ok: false, why: answer.why === 'broken' ? 'damaged' : 'too_much' }
    },
    async lines(type, bytes, order, signal) {
      if (type === TYPES.zip || isMessageType(type) || isOldOfficeType(type)) return { ok: false, why: 'other_file' }
      const answer = await here.run(bytes, { args: ['lines', type, JSON.stringify(order)], ...(signal && { signal }) })
      return answer.ok ? (JSON.parse(answer.said) as LinesOfFile) : { ok: false, why: answer.why === 'broken' ? 'damaged' : 'too_much' }
    },
    async unlock(type, bytes, passwords, signal) {
      const head = passwords.length === 0 ? null : new TextEncoder().encode(JSON.stringify(passwords))
      const order: UnlockOrder = { before: head?.length ?? 0 }
      const answer = await here.run(head ? behind(head, bytes) : bytes, { args: ['unlock', type, JSON.stringify(order)], ...(signal && { signal }) })
      if (!answer.ok) return { is: answer.why === 'broken' ? 'damaged' : 'too_much' }
      const said = JSON.parse(answer.said) as UnlockSaid
      return said.is === 'opened' ? { ...said, bytes: new Uint8Array(Buffer.from(said.bytes, 'base64')) } : said
    },
  }
}
