/**
 * RPO-8: the folders of new code of one connected repository, and what one look at its default branch makes of them.
 * Pure.
 *
 * - **Which folder.** New files are listed by the topmost folder that came with them: eight files under `src/refunds/`
 *   are one row, whatever folders are inside. A new file in a folder that was there already is listed under that folder.
 *   A file at the root of the repository is in the folder ''.
 * - **A row takes what comes later.** New files in a listed folder, or in one that somebody left out, join its row, so a
 *   folder left out does not come back. But a row for a single new file in a folder that was there already (`src`) does
 *   not take the new modules that come below it later: each has its own row, as when both come with one push.
 * - **A row goes by itself** when none of its files is new code any more: they are gone, or a document covers them. A
 *   folder that was left out keeps its row, without files, because the decision was made for the folder.
 * - **A move keeps its age.** A listed file that moved is still code nobody described: it goes to its new folder with the
 *   commit and the day it was first seen. A move of any other file adds nothing.
 */
import type { BranchChanges } from './changes.ts'

/** Files kept by name for one folder; the others are only counted. */
export const FILES_KEPT = 1000
/** Rows kept for one connection, left-out folders not counted: those with the most files. */
export const FOLDERS_KEPT = 500

export interface NewFolder {
  /** The row's id; a new row has none yet. */
  id: string | null
  /** From the repository's root; '' for the root itself, which holds only the files directly in it. */
  folder: string
  /** The new files, by path. */
  files: string[]
  /** Files beyond `FILES_KEPT`. */
  more: number
  firstCommit: string
  firstSeenAt: Date
  lastAddedAt: Date
  leftOut: boolean
}

export interface LookedAt {
  changes: BranchChanges
  /** Every file of the branch now. */
  files: ReadonlyMap<string, unknown>
  /** The host cut that list: a file that is not on it may be there. */
  truncated?: boolean
  /** Whether a file is new code while no document covers it (its type, the repository's rules, the documents' links). */
  isUncovered: (path: string) => boolean
  commit: string
  at: Date
}

/** The folder a file is in; '' for the root. */
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))

/** Whether a row of `folder` holds `path`: anything below it, and for the root only what is directly in it. */
export const isIn = (path: string, folder: string): boolean => (folder === '' ? !path.includes('/') : path.startsWith(`${folder}/`))

/** The folders above a path, the topmost first; without the root. */
function foldersFromTop(path: string): string[] {
  const out: string[] = []
  for (let i = path.indexOf('/'); i > 0; i = path.indexOf('/', i + 1)) out.push(path.slice(0, i))
  return out
}

/** How many files each of `folders` holds in the branch, and how many of `came`. */
function countIn(folders: ReadonlySet<string>, paths: Iterable<string>): Map<string, number> {
  const out = new Map<string, number>()
  for (const p of paths) for (const f of foldersFromTop(p)) if (folders.has(f)) out.set(f, (out.get(f) ?? 0) + 1)
  return out
}

interface Arrival {
  path: string
  commit: string
  seenAt: Date
  addedAt: Date
}

/** Puts files into a row; those beyond what is kept by name are counted. */
function take(row: NewFolder, arrivals: readonly Arrival[]): void {
  const known = new Set(row.files)
  for (const a of arrivals) {
    if (known.has(a.path)) continue
    known.add(a.path)
    if (row.files.length < FILES_KEPT) row.files.push(a.path)
    else row.more++
    if (a.seenAt < row.firstSeenAt) {
      row.firstSeenAt = a.seenAt
      row.firstCommit = a.commit
    }
    if (a.addedAt > row.lastAddedAt) row.lastAddedAt = a.addedAt
  }
  row.files.sort()
}

function push<K, V>(lists: Map<K, V[]>, key: K, value: V): void {
  const list = lists.get(key)
  if (list) list.push(value)
  else lists.set(key, [value])
}

/** The row a file belongs to: the one of the deepest folder above it. */
function rowOf(rows: ReadonlyMap<string, NewFolder>, path: string): NewFolder | undefined {
  for (let folder = folderOf(path); folder !== ''; folder = folderOf(folder)) {
    const row = rows.get(folder)
    if (row) return row
  }
  return path.includes('/') ? undefined : rows.get('')
}

const isThere = (path: string, seen: Pick<LookedAt, 'files' | 'truncated'>): boolean => seen.files.has(path) || seen.truncated === true

/** What is left of a row's files; the ones that were only counted are taken to be there while their folder is. */
function stillNew(row: NewFolder, seen: LookedAt, folders: ReadonlySet<string>): NewFolder {
  const files = row.files.filter((p) => isThere(p, seen) && seen.isUncovered(p))
  const gone = !seen.truncated && row.folder !== '' && !folders.has(row.folder)
  return { ...row, files, more: gone || (row.files.length > 0 && files.length === 0) ? 0 : row.more }
}

/** Whether a listed folder was there before its first new file: it holds code without a document that is on no list. */
function holdsOlderCode(row: NewFolder, seen: LookedAt, came: readonly string[]): boolean {
  if (row.more > 0) return false
  const known = new Set([...row.files, ...came])
  for (const p of seen.files.keys()) if (isIn(p, row.folder) && !known.has(p) && seen.isUncovered(p)) return true
  return false
}

/** The rows after a look at the branch, by folder (see the file comment). `dropped`: rows beyond `FOLDERS_KEPT`. */
export function foldersAfter(rows: readonly NewFolder[], seen: LookedAt): { rows: NewFolder[]; dropped: number } {
  const { changes, files, isUncovered, commit, at } = seen
  const existing = new Set(rows.map((r) => r.folder))
  const present = new Set(countIn(existing, files.keys()).keys())
  const next = new Map(rows.map((r) => [r.folder, stillNew(r, seen, present)] as const))

  const listed = new Map<string, NewFolder>()
  for (const row of rows) if (!row.leftOut) for (const p of row.files) listed.set(p, row)
  const arrivals: Arrival[] = [
    ...changes.added.map((path) => ({ path, commit, seenAt: at, addedAt: at })),
    ...[...changes.moved].flatMap(([path, from]) => {
      const row = listed.get(from)
      return row ? [{ path, commit: row.firstCommit, seenAt: row.firstSeenAt, addedAt: row.lastAddedAt }] : []
    }),
  ].filter((a) => isThere(a.path, seen) && isUncovered(a.path))

  // a folder came with this change when every file in it did, whatever it is: a test, a picture, a moved file
  const above = new Set(arrivals.flatMap((a) => foldersFromTop(a.path)))
  const inBranch = countIn(above, files.keys())
  const came = [...changes.added, ...changes.moved.keys()].filter((p) => files.has(p))
  const inChange = countIn(above, came)
  const cameWhole = (path: string): string | undefined => foldersFromTop(path).find((f) => inBranch.get(f) === inChange.get(f))
  const wereThere = new Map<NewFolder, boolean>()
  const wasThere = (row: NewFolder): boolean => {
    let answer = wereThere.get(row)
    if (answer === undefined) wereThere.set(row, (answer = holdsOlderCode(row, seen, came)))
    return answer
  }

  const homeless: Arrival[] = []
  const joining = new Map<NewFolder, Arrival[]>()
  for (const a of arrivals) {
    const row = rowOf(next, a.path)
    if (!row || (!row.leftOut && (cameWhole(a.path)?.length ?? 0) > row.folder.length && wasThere(row))) homeless.push(a)
    else push(joining, row, a)
  }
  for (const [row, list] of joining) take(row, list)

  if (homeless.length > 0) {
    const byFolder = new Map<string, Arrival[]>()
    for (const a of homeless) push(byFolder, cameWhole(a.path) ?? folderOf(a.path), a)
    for (const [folder, list] of byFolder) {
      const oldest = list.reduce((a, b) => (b.seenAt < a.seenAt ? b : a))
      const row: NewFolder = { id: null, folder, files: [], more: 0, firstCommit: oldest.commit, firstSeenAt: oldest.seenAt, lastAddedAt: list[0]!.addedAt, leftOut: false }
      take(row, list)
      next.set(folder, row)
    }
  }

  const kept = [...next.values()].filter((r) => r.leftOut || r.files.length + r.more > 0)
  const open = kept.filter((r) => !r.leftOut).sort((a, b) => b.files.length + b.more - (a.files.length + a.more) || (a.folder < b.folder ? -1 : 1))
  const over = new Set(open.slice(FOLDERS_KEPT))
  return { rows: kept.filter((r) => !over.has(r)).sort((a, b) => (a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : 0)), dropped: over.size }
}
