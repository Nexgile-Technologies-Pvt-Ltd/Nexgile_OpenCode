/**
 * RUL-9 step 2: what becomes of each old file of a plan before the agent reads anything, and which it reads next. Pure.
 *
 * - A file without text is left out as `empty`, a scan of which next to nothing could be read, or one that is refused or
 *   could not be converted, as `unreadable`; one that is still being read waits as `not_ready`; one that its label keeps from
 *   the agent (SRC-15), as `label`. A file that was compared before it got the label keeps what was found.
 * - Of near-copies (REG-2) one is compared whole, the newest; of the others only what it does not have. A file that was
 *   compared keeps its part: a newer copy that is found later is the copy.
 * - A file that was compared waits again once it has another version, and no other file does.
 */
import { OLD_SPEC_LIMITS, type OldSpecLeftOut } from '@nexgile/platform-client'
import { groupsOf, type SimilarPair } from '../../knowledge/copies/groups.ts'

const L = OLD_SPEC_LIMITS

export type OldSpecFileState = 'waiting' | 'comparing' | 'done' | 'failed' | 'left_out'

/** A file as the plan has it. */
export interface SortedFile {
  fileId: string
  position: number
  state: OldSpecFileState
  reason: OldSpecLeftOut | null
  copyOf: string | null
  /** The version that was compared, or that waits for it; null of a file that is left out. */
  version: number | null
  readTo: number
  /** Of its text, or of what the original of a copy does not have. */
  characters: number
  tries: number
  error: string | null
}

/** A file as it is in the folder or the source now. */
export interface FileNow {
  id: string
  name: string
  /** Of the text that can be read; null: there is none. */
  version: number | null
  leftOut: OldSpecLeftOut | null
  characters: number
  changedAt: number
}

const isOver = (f: Pick<SortedFile, 'state'>) => f.state === 'done' || f.state === 'failed'

/** The files of the plan as they are to be: `files` in the order in which new ones are added. What the agent reads now stays as it is. */
export function sortFiles(rows: readonly SortedFile[], files: readonly FileNow[], pairs: readonly SimilarPair[]): { rows: SortedFile[]; tooMany: number } {
  const before = new Map(rows.map((r) => [r.fileId, r]))
  const now = new Map(files.map((f) => [f.id, f]))
  const out: SortedFile[] = []
  for (const row of rows) {
    const file = now.get(row.fileId)
    if (row.state === 'comparing') out.push(row)
    // it is somewhere else now: what was found in it stays, what was not compared yet is not an old spec any more
    else if (!file) isOver(row) && out.push(row)
    // a new version that is not read yet: until then the one that was compared counts
    else if (isOver(row) && (file.version === row.version || file.leftOut === 'not_ready')) out.push(row)
    else out.push(waitingOf(row, file))
  }
  let position = Math.max(0, ...rows.map((r) => r.position))
  let tooMany = 0
  for (const file of files) {
    if (before.has(file.id)) continue
    if (out.length >= L.files) tooMany++
    else out.push(waitingOf({ fileId: file.id, position: ++position, state: 'waiting', reason: null, copyOf: null, version: null, readTo: 0, characters: 0, tries: 0, error: null }, file))
  }
  return { rows: withCopies(out, now, pairs), tooMany }
}

function waitingOf(row: SortedFile, file: FileNow): SortedFile {
  if (file.leftOut !== null || file.version === null) return { ...row, state: 'left_out', reason: file.leftOut ?? 'empty', copyOf: null, version: null, readTo: 0, characters: 0, tries: 0, error: null }
  const goesOn = row.state === 'waiting' && row.version === file.version
  return { ...row, ...(goesOn ? {} : { state: 'waiting' as const, reason: null, version: file.version, readTo: 0, tries: 0, error: null }), characters: file.characters }
}

/** Says of each file that waits whether it is a copy, and of which: of one that was compared, is being compared, or else of the newest. */
function withCopies(rows: SortedFile[], now: ReadonlyMap<string, FileNow>, pairs: readonly SimilarPair[]): SortedFile[] {
  const byFile = new Map(rows.map((r) => [r.fileId, r]))
  const can = (r: SortedFile | undefined): r is SortedFile => r !== undefined && r.state !== 'left_out' && r.state !== 'failed'
  const groups = groupsOf(pairs.filter((p) => can(byFile.get(p.a.id)) && can(byFile.get(p.b.id))))
  const leader = new Map<string, string>()
  for (const ids of groups) {
    const members = ids.map((id) => byFile.get(id)!)
    const whole = members.filter((r) => r.copyOf === null)
    const newest = (a: SortedFile, b: SortedFile) => (now.get(b.fileId)?.changedAt ?? 0) - (now.get(a.fileId)?.changedAt ?? 0) || a.position - b.position
    const first = whole.filter((r) => r.state === 'done').sort((a, b) => a.position - b.position)[0] ?? whole.find((r) => r.state === 'comparing' || r.readTo > 0 || r.tries > 0) ?? whole.toSorted(newest)[0] ?? members.toSorted(newest)[0]!
    for (const id of ids) if (id !== first.fileId) leader.set(id, first.fileId)
  }
  return rows.map((r) => (r.state === 'waiting' && r.copyOf !== (leader.get(r.fileId) ?? null) ? { ...r, copyOf: leader.get(r.fileId) ?? null, readTo: 0 } : r))
}

/**
 * The files of the next run: up to ten that wait, by name, as far as their text fits; the first always, a long one in parts.
 * Files that were in a run that failed go in smaller ones, so that a file which breaks the answer is alone in the end. The
 * copies of a file come with it; those whose original was compared before are read when nothing else waits.
 */
export function nextRun<F extends SortedFile>(rows: readonly F[]): F[] {
  const waiting = rows.filter((r) => r.state === 'waiting').sort((a, b) => a.tries - b.tries || a.position - b.position)
  const whole = waiting.filter((r) => r.copyOf === null)
  const from = whole.length > 0 ? whole : waiting
  const first = from[0]
  if (!first) return []
  const most = Math.max(1, Math.floor(L.filesPerRun / 3 ** first.tries))
  const taken: F[] = []
  let room: number = L.charsPerRun
  for (const row of from) {
    const size = Math.max(0, row.characters - row.readTo)
    if (taken.length >= most || row.tries !== first.tries || (taken.length > 0 && size > room)) break
    taken.push(row)
    room -= size
  }
  if (whole.length === 0) return taken
  const ids = new Set(taken.map((r) => r.fileId))
  return [...taken, ...waiting.filter((r) => r.copyOf !== null && ids.has(r.copyOf)).slice(0, COPIES_AT_ONCE)]
}
/** Near-copies that are read with the files of one run: the others follow by themselves. */
const COPIES_AT_ONCE = 40

/** How many runs are left, as `nextRun` takes them. */
export function runsLeft(rows: readonly SortedFile[]): number {
  let left = rows.filter((r) => r.state === 'waiting' || r.state === 'comparing').map((r): SortedFile => ({ ...r, state: 'waiting' }))
  let runs = 0
  while (left.length > 0) {
    const run = nextRun(left)
    const [first] = run
    if (first && first.characters - first.readTo > L.charsPerRun) left = left.map((r) => (r === first ? { ...r, readTo: r.readTo + L.charsPerRun } : r))
    else left = left.filter((r) => !run.includes(r))
    runs++
  }
  return runs
}
