/**
 * Which commits changed some lines of a file, from the repository's own history (DBR-3.1).
 *
 * `git log -L` answers this too, but it does not know a commit that only formatted the lines, and it stops where they came
 * from another file. So Git only says which commits changed the file, and `linesBefore` follows the lines from version to
 * version: past commits that only moved or formatted them, through a file's old names, into the file they were cut from, and
 * into a repository that was joined to this one as a folder.
 */
import { posix } from 'node:path'
import { codeSigns, type CodeRange } from '@nexgile/spec-model/code-evidence'
import { isIndexableFileName } from '@nexgile/shared/codebase-index/file-rules'
import { git } from './git.ts'
import { CODE_HISTORY_LIMITS } from './limits.ts'
import { fileVersion, linesBefore, type FileVersion, type LinesBefore } from './lines.ts'
import { Stopped, Versions, type FileCommit } from './versions.ts'

export interface LinesAt extends CodeRange {
  file: string
  /** The whole file at that commit. */
  version: FileVersion
}
export interface HistoryCommit {
  commit: string
  /** When its author wrote it (ISO 8601). */
  date: string
}
export interface LineChange extends HistoryCommit {
  message: string
  /** `added`: the lines were not there before; `before` is then what they took the place of. */
  how: 'changed' | 'added'
  before: LinesAt | null
  after: LinesAt
}
export interface PassedOver extends HistoryCommit {
  /** `ignored`: the repository's `.git-blame-ignore-revs` names it. */
  why: 'moved' | 'formatted' | 'ignored'
}

/** Why a history ends: the lines came in there, or what stopped the search before that. */
export type CodeHistoryEnd = 'first' | 'time' | 'size' | 'shallow' | 'hidden' | 'unreachable' | 'unreadable'

export interface CodeHistory {
  file: string
  /** The lines in the file as last committed; those of the question can be others when the file has changes since. */
  range: CodeRange
  /** The commit whose file it is, and the content of that file. */
  commit: string
  blob: string
  /** The lines were changed since, and that is not committed. */
  uncommitted: boolean
  /** Newest first; the newest and the oldest ones when there are more than `CODE_HISTORY_LIMITS.changes`. */
  changes: LineChange[]
  total: number
  passedOver: PassedOver[]
  end: CodeHistoryEnd
  /** Kilobytes of old versions that were fetched for this answer. */
  fetchedKb: number
}

export type CodeHistoryProblem =
  | { problem: 'no_history' | 'not_found' | 'not_a_file' | 'too_large' | 'binary' | 'hidden' | 'not_committed' | 'time' | 'unreachable' }
  | { problem: 'lines_outside'; lines: number }

export interface CodeHistoryQuestion {
  /** The repository's checkout. */
  root: string
  /** The file's path in it. */
  file: string
  range: CodeRange
  /** The commit whose file it is; the checkout's own one when absent. */
  commit?: string
  /** The file as the checkout has it now, whose lines `range` counts; null: as committed. */
  now: string | null
  /** Whether the agent may read this path. An old name and a file that lines came from are asked about too. */
  mayRead(path: string): boolean
  /** Arguments for `git` where it talks to the remote. */
  fetchSettings?: readonly string[]
  signal?: AbortSignal
}

const HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

export async function codeHistory(question: CodeHistoryQuestion): Promise<CodeHistory | CodeHistoryProblem> {
  if (!question.mayRead(question.file)) return { problem: 'hidden' }
  const time = AbortSignal.timeout(CODE_HISTORY_LIMITS.milliseconds)
  const versions = new Versions(question.root, question.signal ? AbortSignal.any([time, question.signal]) : time, question.fetchSettings)
  try {
    return await follow(versions, question)
  } catch (error) {
    if (!(error instanceof Stopped)) throw error
    return { problem: error.why === 'size' ? 'too_large' : error.why }
  } finally {
    versions.close()
  }
}

interface Found {
  commit: string
  how: LineChange['how'] | PassedOver['why']
  before: LinesAt | null
  after: LinesAt
}

const outside = (range: CodeRange, lines: number) => !(range.from >= 1 && range.to >= range.from && range.to <= lines)

async function follow(versions: Versions, { root, file, range, commit = 'HEAD', now, mayRead }: CodeHistoryQuestion): Promise<CodeHistory | CodeHistoryProblem> {
  const present = now === null ? null : fileVersion(now)
  if (present && outside(range, present.lines.length)) return { problem: 'lines_outside', lines: present.lines.length }
  const head = (await versions.text(['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]))?.trim()
  if (!head) return { problem: 'no_history' }
  const [mode, , blob] = (await versions.text(['ls-tree', '-z', head, '--', file]))?.split('\t')[0]?.split(' ') ?? []
  if (!blob) return { problem: present ? 'not_committed' : 'not_found' }
  if (!mode!.startsWith('100')) return { problem: 'not_a_file' }
  const committed = await versions.version(blob)
  if (typeof committed !== 'object') return { problem: committed }
  if (!present && outside(range, committed.lines.length)) return { problem: 'lines_outside', lines: committed.lines.length }
  const since = present && linesBefore(present, committed, range)
  if (since?.state === 'new') return { problem: 'not_committed' }
  const at = since ? since.range : range

  const ignored = new Set((await versions.text(['show', '--no-textconv', `${head}:.git-blame-ignore-revs`]))?.split('\n').map(line => line.replace(/#.*/, '').trim()).filter(line => HASH.test(line)))
  const found: Found[] = []
  let end: CodeHistoryEnd
  try {
    end = await walk(versions, { commit: head, file, range: at, version: committed, mayRead, ignored, found })
  } catch (error) {
    if (!(error instanceof Stopped)) throw error
    end = error.why
  }
  const changes = found.filter((one): one is Found & { how: LineChange['how'] } => one.how === 'changed' || one.how === 'added')
  const passed = found.filter((one): one is Found & { how: PassedOver['why'] } => !changes.includes(one as (typeof changes)[number]))
  const half = CODE_HISTORY_LIMITS.changes / 2
  const listed = changes.length > CODE_HISTORY_LIMITS.changes ? [...changes.slice(0, half), ...changes.slice(-half)] : changes
  const about = await messagesOf(root, [...listed, ...passed].map(one => one.commit))
  const dateOf = (commit: string) => about.get(commit)?.date ?? ''
  return {
    file,
    range: at,
    commit: head,
    blob,
    uncommitted: since?.state === 'changed',
    changes: listed.map(({ commit, how, before, after }) => ({ commit, date: dateOf(commit), message: about.get(commit)?.message ?? '', how, before, after })),
    total: changes.length,
    passedOver: passed.map(({ commit, how }) => ({ commit, date: dateOf(commit), why: how })),
    end,
    fetchedKb: versions.fetchedKb,
  }
}

interface Walk extends Place {
  mayRead(path: string): boolean
  /** Commits of `.git-blame-ignore-revs`. */
  ignored: ReadonlySet<string>
  found: Found[]
}
/** Lines of a file at a commit. */
interface Place {
  commit: string
  file: string
  range: CodeRange
  version: FileVersion
}

const NEAREST = { same: 0, formatted: 1, changed: 2, new: 3 }

async function walk(versions: Versions, start: Walk): Promise<CodeHistoryEnd> {
  let { commit, file, range, version } = start
  const seen = new Set<string>()
  // Each turn is one file: its old name, or the file its lines were cut from, is the next
  for (;;) {
    const commits = await versions.commitsOf(commit, file)
    const blobs = [...commits.values()].flatMap(one => one.blob ?? [])
    let merges: ReadonlyMap<string, readonly string[]> | null = null
    let at: FileCommit | undefined = commits.values().next().value
    let next: Place | null = null
    while (at) {
      if (seen.has(`${at.commit}:${file}`)) return 'first'
      seen.add(`${at.commit}:${file}`)
      if (seen.size > CODE_HISTORY_LIMITS.versions) return 'size'
      const parents: FileCommit[] = at.parents.flatMap(parent => commits.get(parent) ?? [])
      // The list ends at a number of versions: what a commit past its end had is not known, and nothing may be said of it
      if (parents.length < at.parents.length && commits.size >= CODE_HISTORY_LIMITS.versions) return 'size'
      const after = { file, ...range, version }
      const steps = []
      for (const parent of parents) {
        if (!parent.blob) continue
        // The versions before it in the same call: one by one, each would be a fetch of its own
        const older = await versions.version(parent.blob, blobs.slice(blobs.indexOf(parent.blob), blobs.indexOf(parent.blob) + CODE_HISTORY_LIMITS.versionsAtOnce))
        if (typeof older !== 'object') return 'unreadable'
        steps.push({ parent, older, was: linesBefore(version, older, range) })
      }
      // Of a merge's sides, the one the lines are from
      const step = steps.sort((a, b) => NEAREST[a.was.state] - NEAREST[b.was.state])[0]
      if (step?.was.state !== 'same') {
        merges ??= await versions.mergesOf(commits.keys())
        const side = await fromJoinedRepository(versions, start, { commit: at.commit, file, range, version }, merges.get(at.commit) ?? [], step?.was.state ?? 'new')
        if (side === 'hidden') return side
        if (side) {
          start.found.push({ commit: at.commit, how: start.ignored.has(at.commit) ? 'ignored' : side.changed ? 'changed' : 'moved', before: { file: side.file, ...side.range, version: side.version }, after })
          next = side
          break
        }
      }
      if (step && step.was.state !== 'new') {
        const { state, range: was } = step.was
        // At another line only because others came or went above them: that is no move of these lines
        if (state !== 'same') start.found.push({ commit: at.commit, how: start.ignored.has(at.commit) ? 'ignored' : state, before: { file, ...was, version: step.older }, after })
        ;[at, version, range] = [step.parent, step.older, was]
        continue
      }
      // They were not there: did the commit bring them from elsewhere, or put back what an earlier one took away?
      const source = await cameFrom(versions, start, { commit: at.commit, file, range, version }, step?.older ?? null)
      if (typeof source === 'string') return source
      if (source) {
        start.found.push({ commit: at.commit, how: start.ignored.has(at.commit) ? 'ignored' : source.changed ? 'changed' : 'moved', before: { file: source.file, ...source.range, version: source.version }, after })
        if (source.file === file && step) {
          ;[at, version, range] = [step.parent, source.version, source.range]
          continue
        }
        next = source
        break
      }
      const replaced = step?.was.state === 'new' ? step.was.replaced : null
      start.found.push({ commit: at.commit, how: 'added', before: replaced && step ? { file, ...replaced, version: step.older } : null, after })
      const earlier = parents.find(parent => !parent.blob)?.parents.flatMap(parent => commits.get(parent) ?? []).find(parent => parent.blob)
      const old = earlier && (await versions.version(earlier.blob!))
      const was = typeof old === 'object' ? linesBefore(version, old, range) : null
      if (earlier && typeof old === 'object' && was && was.state !== 'new') {
        ;[at, version, range] = [earlier, old, was.range]
        continue
      }
      return (await versions.parentsOf(at.commit)).length === 0 && (await versions.text(['rev-parse', '--is-shallow-repository']))?.trim() === 'true' ? 'shallow' : 'first'
    }
    if (!next) return 'first'
    ;({ commit, file, range, version } = next)
  }
}

/**
 * Where a merge took lines from when one of its sides has the file without the folders in front of it: a repository that
 * was put into a folder of this one (`git subtree add`), and each later merge of it (`git subtree pull`). Git's history of
 * the file ends there, though all of the other repository's commits are in this one. `known`: how near the sides are that
 * have the file under its own name.
 */
async function fromJoinedRepository(versions: Versions, { mayRead }: Walk, { commit, file, range, version }: Place, sides: readonly string[], known: LinesBefore['state']): Promise<(Place & { changed: boolean }) | 'hidden' | null> {
  const folders = file.split('/')
  if (sides.length < 2 || folders.length < 2) return null
  // The longest first: the fewest folders in front
  const names = folders.slice(1).map((_, at) => folders.slice(at + 1).join('/'))
  let best: (Place & { state: LinesBefore['state'] }) | null = null
  for (const side of sides) {
    const there = await versions.filesAt(side, [file, ...names])
    const name = there.has(file) ? undefined : names.find(one => there.has(one))
    if (!name) continue
    const other = await versions.version(there.get(name)!)
    // Another file of the same name: every repository has a README
    if (typeof other !== 'object' || alikeFiles(version, other) < 0.5) continue
    const was = linesBefore(version, other, range)
    if (was.state !== 'new' && NEAREST[was.state] < NEAREST[best?.state ?? known]) best = { commit: side, file: name, range: was.range, version: other, state: was.state }
  }
  if (!best) return null
  return mayRead(best.file) ? { ...best, changed: best.state === 'changed' } : 'hidden'
}

/** Letters and digits that lines need to be looked for elsewhere, and from which on a part of a line, or a copy, will do. */
const TELLING = 8
const TELLING_ALONE = 40

/** Where a commit took lines from that their file did not have before it: another place of it, its old name, another file. */
async function cameFrom(versions: Versions, { mayRead }: Walk, { commit, file, range, version }: Place, older: FileVersion | null): Promise<(Place & { changed: boolean }) | 'hidden' | null> {
  const words = version.lines.slice(range.from - 1, range.to).join('\n')
  const telling = words.replace(/[^\p{L}\p{N}]/gu, '').length
  if (telling < TELLING) return null
  const signs = codeSigns(words)
  const placeIn = (other: FileVersion): CodeRange | null =>
    other.find(words, 50).find(place => telling >= TELLING_ALONE || other.signs.slice(place.from - 1, place.to).join('') === signs) ?? null
  const near = older && placeIn(older)
  if (older && near) return { commit, file, version: older, range: near, changed: false }
  const changed = await versions.changedFiles(commit)
  if (!changed) return null

  // Files that went before those that only changed; of the same name and kind first
  const [base, kind] = [posix.basename(file), posix.extname(file)]
  const score = (other: { path: string; after: string | null }) => (other.after ? 0 : 4) + (posix.basename(other.path) === base ? 2 : 0) + (posix.extname(other.path) === kind ? 1 : 0)
  const others = changed.files.filter(other => other.path !== file && other.before && isIndexableFileName(other.path)).sort((a, b) => score(b) - score(a)).slice(0, CODE_HISTORY_LIMITS.otherFiles)
  const ahead = others.map(other => other.before!)
  const from = (other: { path: string }, was: FileVersion, at: CodeRange, isChanged: boolean) =>
    mayRead(other.path) ? { commit: changed.parent, file: other.path, version: was, range: at, changed: isChanged } : 'hidden'
  let hidden = false
  for (const other of others) {
    const before = await versions.version(other.before!, ahead)
    const place = typeof before === 'object' ? placeIn(before) : null
    if (typeof before !== 'object' || !place) continue
    // A file that keeps the lines was copied: a few words may stand in both by chance
    if (telling < TELLING_ALONE && other.after) {
      const after = await versions.version(other.after)
      if (typeof after === 'object' && placeIn(after)) continue
    }
    const source = from(other, before, place, false)
    if (source !== 'hidden') return source
    hidden = true
  }
  if (hidden) return 'hidden'
  // An old name whose lines the same commit changed as well
  for (const other of others) {
    if (other.after) continue
    const before = await versions.version(other.before!)
    if (typeof before !== 'object' || alikeFiles(version, before) < 0.5) continue
    const was = linesBefore(version, before, range)
    if (was.state !== 'new') return from(other, before, was.range, was.state === 'changed')
  }
  return null
}

/** How much of two files is the same lines, 0 to 1. */
function alikeFiles(a: FileVersion, b: FileVersion): number {
  const left = new Map<string, number>()
  for (const line of a.signs) if (line) left.set(line, (left.get(line) ?? 0) + 1)
  let both = 0
  for (const line of b.signs) {
    const times = left.get(line)
    if (!times) continue
    both++
    left.set(line, times - 1)
  }
  return (2 * both) / Math.max(1, a.signs.filter(Boolean).length + b.signs.filter(Boolean).length)
}

/** The dates and texts of commits. Every clone has them, so this is also answered when the search ran out of time. */
async function messagesOf(root: string, commits: readonly string[]): Promise<Map<string, { date: string; message: string }>> {
  const out = new Map<string, { date: string; message: string }>()
  if (commits.length === 0) return out
  const run = await git(root, ['log', '--no-walk=unsorted', '-z', '--format=%H%n%aI%n%B', '--stdin'], { signal: AbortSignal.timeout(5_000), input: `${[...new Set(commits)].join('\n')}\n`, maxBytes: 16 * 1024 * 1024 })
  for (const one of run.out.toString('utf8').split('\0')) {
    const [hash, date, ...message] = one.split('\n')
    if (hash && date) out.set(hash, { date, message: message.join('\n').trim() })
  }
  return out
}
