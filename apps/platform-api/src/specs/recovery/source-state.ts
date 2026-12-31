/**
 * SOU-1: how much of what people wrote the answers of a long run read: for the answer that reads the rest, and for the run's page
 * ("What I read"). What was handed out is known by its parts (source-store.ts), and is compared with the chapters of the file as it is now.
 */
import type { OrgTx } from '@nexgile/db'
import { chaptersRead } from '@nexgile/spec-model'
import { standingOf } from '@nexgile/spec-model/source-trust'
import { fileOutline, titlesOf } from '../../knowledge/outline/outline.ts'
import { sectionId } from '../../knowledge/outline/sections.ts'
import { filesLeftOutOf } from './left-out.ts'
import type { ListedFile, ListedPromise } from './source-lines.ts'
import { readPromises, readsOfRun, type FileRead } from './source-store.ts'
import { factsOf, filesOf, readableOf, SHOWN, ticketsOf, type RunFile, type RunTicket, type SourceReader } from './sources.ts'

/** Chapters of one file that a list names. */
const CHAPTERS_NAMED = 15
/** A file with fewer characters than this has no chapters worth naming: it is read whole. */
const SMALL_CHARS = 6_000

export interface FileState {
  state: 'read' | 'partly' | 'not_read'
  /** Chapters of the file, and how many of them were read in whole or in part; null: it was not read, or was read anew since. */
  chapters: { all: number; read: number } | null
  /** What of it was not read, as far as a list names it. */
  unread: Array<{ id: string; title: string }>
}

const NOT_READ: FileState = { state: 'not_read', chapters: null, unread: [] }

/** What was read of a file, by the parts that were handed out. */
export async function stateOfFile(tx: OrgTx, fileId: string, reads: readonly FileRead[], opts: { named?: boolean } = {}): Promise<FileState> {
  const own = reads.filter((r) => r.fileId === fileId)
  if (own.length === 0 && !opts.named) return NOT_READ
  const outline = await fileOutline(tx, fileId)
  const now = outline && own.find((r) => r.reading === outline.reading)
  // it was read as it was then: which of its parts that were in the text it has now, nobody can say
  if (!outline || (own.length > 0 && !now)) return own.length > 0 ? { state: 'read', chapters: null, unread: [] } : NOT_READ
  const chapters = outline.chapters.length > 0 ? outline.chapters : outline.entries.slice(0, 1)
  const { read, partly, unread } = chaptersRead(chapters, now?.ranges ?? [])
  // a chapter of which a page was read is not named again: what was needed of it was read. A small file that nobody read is read whole
  const named = !opts.named || (own.length === 0 && (outline.chars <= SMALL_CHARS || chapters.length < 2)) ? [] : unread.slice(0, CHAPTERS_NAMED)
  const titles = named.length > 0 ? await titlesOf(tx, fileId, named) : []
  return {
    // words of it that only the search showed are not a part that was handed out, and are not nothing
    state: own.length === 0 ? 'not_read' : unread.length + partly.length === 0 ? 'read' : 'partly',
    chapters: { all: chapters.length, read: read.length + partly.length },
    unread: named.map((e, i) => ({ id: sectionId({ reading: outline.reading, from: e.from, to: e.to }), title: titles[i]! })),
  }
}

/** The files that say something about now and of which the answers left something, those that count most first, and how many there are. */
export async function unreadFiles(tx: OrgTx, files: readonly RunFile[], reads: readonly FileRead[], limit: number): Promise<{ files: Array<RunFile & Pick<FileState, 'unread'>>; more: number }> {
  const out: Array<RunFile & Pick<FileState, 'unread'>> = []
  let more = 0
  for (const file of files) {
    if (standingOf(file.told) === 'set_aside') continue
    if (out.length >= limit) {
      if (!reads.some((r) => r.fileId === file.id)) more++
      continue
    }
    const { state, unread } = await stateOfFile(tx, file.id, reads, { named: true })
    if (state !== 'read') out.push({ ...file, unread })
  }
  return { files: out, more }
}

export const unreadTickets = (tickets: readonly RunTicket[], read: ReadonlyArray<{ trackerId: string; key: string }>): RunTicket[] => {
  const known = new Set(read.map((t) => `${t.trackerId}:${t.key}`))
  return tickets.filter((t) => standingOf(t.told) !== 'set_aside' && !known.has(`${t.trackerId}:${t.key}`))
}

/** Copied tickets of which is asked whether an answer read them. */
const TICKETS_LOOKED_AT = 1_000

export interface LeftToRead {
  files: ListedFile[]
  moreFiles: number
  tickets: RunTicket[]
  moreTickets: number
  /** What the areas noted as only on paper, each after a look at its own code. */
  promises: ListedPromise[]
}

/** What the answer after the areas is for: what no area read, and what they found in no code of theirs. */
export async function leftToRead(tx: OrgTx, who: SourceReader, runId: string): Promise<LeftToRead> {
  const [reads, out] = [await readsOfRun(tx, runId), await filesLeftOutOf(tx, runId)]
  const { files, more } = await unreadFiles(tx, who.knowledge ? (await filesOf(tx, who)).filter((f) => !out.has(f.id)) : [], reads.files, SHOWN.files)
  const facts = await factsOf(tx, files)
  const { tickets } = who.tickets ? await ticketsOf(tx, who.projectId, [], TICKETS_LOOKED_AT) : { tickets: [] }
  const unread = unreadTickets(tickets, reads.tickets)
  // somebody else may go on with a run: what an area found for the one before them in a file that is closed to them is not told
  const promises = await readPromises(tx, runId, { open: true })
  const open = await readableOf(tx, who, promises.flatMap((p) => (p.fileId && !out.has(p.fileId) ? [p.fileId] : [])))
  return {
    files: files.map((f) => ({ ...f, ...facts.get(f.id)!, found: [] })),
    moreFiles: more,
    tickets: unread.slice(0, SHOWN.tickets),
    moreTickets: Math.max(0, unread.length - SHOWN.tickets),
    promises: promises.filter((p) => p.fileId === null || open.has(p.fileId)).map((p) => ({ id: p.id, says: p.says, label: p.ticketKey ?? [p.label, ...p.headingPath].join(' › ') })),
  }
}

/** Whether there is anything for that answer. */
export const isAnythingLeft = (left: LeftToRead): boolean => left.files.length + left.tickets.length + left.promises.length > 0
