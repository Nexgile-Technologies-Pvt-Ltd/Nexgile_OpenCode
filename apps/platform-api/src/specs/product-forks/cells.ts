/**
 * RPO-15 step 2: what a fork does with one feature, or with one folder of code: the same, something else, nothing, or
 * something that the base does not have. No agent takes part.
 *
 * Files with the same content are never read. The others are read at both commits, and what only looks different is taken out
 * as RUL-7 does it (`feature-rechecks/differences.ts`): another format, imports and comments, lines that stand elsewhere, in
 * another file or in one that was cut in two. A file that has nothing left after that is the same. Of a file that both sides
 * changed, the lines that are left say who changed those (`changers.ts`).
 *
 * What is kept: the names of the files that are different, for the agent, and the lines of both sides for a person, never a
 * line of code.
 */
import { FORK_LIMITS, type ForkCause, type ForkFiles, type ForkReason, type ForkVerdict } from '@nexgile/platform-client'
import type { Difference, FilePair } from '../feature-rechecks/differences.ts'
import { differencesWith, mayHaveMoved } from '../feature-rechecks/differences.ts'
import { mostAlike } from '../feature-rechecks/feature-files.ts'
import { causeOfLines, changersOf, type Changers, type FileBefore } from './changers.ts'
import type { Counterparts, Files, ForkFile, Item } from './files.ts'

/** Files of others that are looked at for lines that went there or came from there. */
const OTHERS = 100

/** A file to read on both sides. `other`: not the feature's or the folder's, only looked at for lines that went there. */
export interface StoredPair {
  base: string | null
  fork: string | null
  cause: ForkCause | null
  /** Of a file that both changed: the path it had when they parted. */
  was?: string
  other?: true
}

/** Lines of a file; `from` null: the whole file. */
export interface StoredLines {
  path: string
  from: number | null
  to: number | null
}
export interface StoredFolder {
  folder: string
}
export type StoredSide = StoredLines | StoredFolder

export interface StoredPlace {
  kind: 'same' | 'different' | 'missing' | 'only'
  cause: ForkCause | null
  base: StoredSide
  fork: StoredSide
}

/** A pair with its text; `unread`: it holds no text, or too much of it. */
export interface ReadPair extends FilePair {
  file: StoredPair
  unread: boolean
}
export type ReadPairs = (pairs: readonly StoredPair[]) => Promise<ReadPair[]>
/** A file of the last commit that both have; null: it holds no text, or too much of it. */
export type ReadBefore = (path: string) => Promise<string[] | null>

export interface Seen {
  verdict: ForkVerdict
  cause: ForkCause | null
  reason: ForkReason | null
  files: ForkFiles
  pairs: StoredPair[]
  places: StoredPlace[]
  morePlaces: number
  /** There are lines to read for the agent. */
  readable: boolean
  /** A sign of what the agent would read: the same one, the same answer. */
  digest: string | null
  /** Files with another content that say the same. */
  rewritten: ForkFile[]
}

export interface Sides {
  base: { files: Files; folders: ReadonlySet<string> }
  fork: { files: Files; folders: ReadonlySet<string> }
  where: Counterparts
  /** Without it a file that both changed is changed by both in every line. */
  before?: ReadBefore | null
}

/** How many files a comparison may still read. */
export interface Room {
  files: number
}

/** Both when each changed something. */
export function causeOf(some: ReadonlyArray<{ cause: ForkCause | null }>): ForkCause | null {
  const causes = new Set(some.map((f) => f.cause))
  if (some.length === 0 || causes.has(null)) return null
  return causes.size === 1 ? some[0]!.cause : 'both'
}

/** The nearest folder of a path that is there; `''` when none is. */
export function nearestFolder(path: string, folders: ReadonlySet<string>): StoredFolder {
  for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) if (folders.has(path.slice(0, at))) return { folder: path.slice(0, at) }
  return { folder: '' }
}

/** The place of a file that one side does not have. */
export function sideOf(sides: Sides, which: 'base' | 'fork', file: Pick<StoredPair, 'base' | 'fork'>): StoredSide {
  const path = file[which]
  if (path !== null) return { path, from: null, to: null }
  return which === 'base' ? nearestFolder(sides.where.inBase(file.fork!), sides.base.folders) : nearestFolder(sides.where.inFork(file.base!), sides.fork.folders)
}

const kindOf = (f: Pick<StoredPair, 'base' | 'fork'>) => (f.fork === null ? ('missing' as const) : f.base === null ? ('only' as const) : ('different' as const))
const pairOf = ({ base, fork, cause, was }: ForkFile): StoredPair => ({ base, fork, cause, ...(cause === 'both' && was !== undefined ? { was } : {}) })

/** What is different in a file; `changers`: who changed the lines of each hunk, of a file that both changed. */
export interface Change {
  file: StoredPair
  difference: Difference
  changers: readonly Changers[] | null
}

/** The changes with who made them: a file that both changed is asked at the last commit that both have, `room` of them at most. */
export async function changesOf(changed: ReadonlyArray<{ pair: ReadPair; difference: Difference }>, before: ReadBefore | null | undefined, room: number): Promise<Change[]> {
  const wanted = before ? changed.filter((c) => c.pair.file.was !== undefined).slice(0, room) : []
  const was = new Map(await Promise.all(wanted.map(async ({ pair }) => [pair, await before!(pair.file.was!)] as const)))
  return changed.map(({ pair, difference }): Change => {
    const lines = was.get(pair) ?? null
    if (lines === null) return { file: pair.file, difference, changers: null }
    const changers = changersOf(pair, { path: pair.file.was!, lines } satisfies FileBefore, difference.hunks)
    const cause = causeOfLines(changers.flat()) ?? pair.file.cause
    // of a file that one side changed, every line is that side's: nothing has to be asked again
    const { was: _, ...file } = pair.file
    return cause === 'both' ? { file: pair.file, difference, changers } : { file: { ...file, cause }, difference, changers }
  })
}

/** The lines of each hunk of a file that both sides have. */
function linesOf({ file: pair, difference, changers }: Change): StoredPlace[] {
  return difference.hunks.map(({ numbers }, i): StoredPlace => {
    const range = (path: string, side: 0 | 1): StoredLines => {
      const lines = numbers.flatMap((n) => n[side] ?? [])
      return { path, from: lines.length > 0 ? Math.min(...lines) : null, to: lines.length > 0 ? Math.max(...lines) : null }
    }
    return { kind: 'different', cause: changers ? causeOfLines(changers[i]!) : pair.cause, base: range(pair.base!, 0), fork: range(pair.fork!, 1) }
  })
}

export function digestOf(sides: Pick<Sides, 'base' | 'fork'>, pairs: readonly StoredPair[]): string {
  const sha = (files: Files, path: string | null) => (path === null ? '' : (files.get(path)?.sha ?? ''))
  const lines = pairs.map((p) => JSON.stringify([p.base, sha(sides.base.files, p.base), p.fork, sha(sides.fork.files, p.fork), p.cause, p.other ?? false])).sort()
  return new Bun.CryptoHasher('sha256').update(lines.join('\n')).digest('hex')
}

/** What only the base went on with comes last: a list that is cut keeps what the fork did itself. */
const ownOf = (item: Item) => {
  const own = item.files.filter((f) => !f.isSame)
  return [...own.filter((f) => f.cause !== 'base'), ...own.filter((f) => f.cause === 'base')]
}

/**
 * Compares the features and folders, one after another: the files of all of them are not in memory together. When they have more
 * files than may be read, those that the fork changed itself come first: that is what somebody compares for. Files of others are
 * only looked at with what the rest leaves.
 */
export async function compareItems(items: readonly Item[], sides: Sides, differing: readonly ForkFile[], room: Room, read: ReadPairs): Promise<Seen[]> {
  const needs = (item: Item) => {
    const { length } = ownOf(item)
    return length > FORK_LIMITS.filesPerItem ? 0 : length
  }
  const isOfFork = (item: Item) => ownOf(item).some((f) => f.cause !== 'base')
  const seen = new Map<Item, Seen>()
  let later = items.reduce((n, item) => n + needs(item), 0)
  for (const item of [...items.filter(isOfFork), ...items.filter((i) => !isOfFork(i))]) {
    later -= needs(item)
    seen.set(item, await compareItem(item, sides, differing, room, read, later))
  }
  return items.map((item) => seen.get(item)!)
}

/** `later`: the files that those after it need. */
export async function compareItem(item: Item, sides: Sides, differing: readonly ForkFile[], room: Room, read: ReadPairs, later = 0): Promise<Seen> {
  const own = ownOf(item)
  const files: ForkFiles = { same: item.files.length - own.length, changed: 0, missing: 0, only: 0 }
  const seen = (verdict: ForkVerdict, more: Partial<Seen> = {}): Seen => ({ verdict, cause: null, reason: null, files, pairs: [], places: [], morePlaces: 0, readable: false, digest: null, rewritten: [], ...more })
  const placed = (places: StoredPlace[], all = places.length) => ({ places: places.slice(0, FORK_LIMITS.places), morePlaces: Math.max(0, all - FORK_LIMITS.places) })
  if (!item.files.some((f) => f.base !== null) && item.documentId !== null) return seen('unknown', { reason: 'no_code' })
  /** Of files that are the same: each with itself. */
  const same = () => {
    const both = item.files.filter((f) => f.base !== null && f.fork !== null)
    return placed(both.slice(0, FORK_LIMITS.places).map((f): StoredPlace => ({ kind: 'same', cause: null, base: sideOf(sides, 'base', f), fork: sideOf(sides, 'fork', f) })), both.length)
  }
  if (own.length === 0) return seen('same', same())
  const count = (some: ReadonlyArray<Pick<StoredPair, 'base' | 'fork'>>) => {
    files.changed = some.filter((f) => kindOf(f) === 'different').length
    files.missing = some.filter((f) => kindOf(f) === 'missing').length
    files.only = some.filter((f) => kindOf(f) === 'only').length
    files.same = item.files.length - some.length
  }
  const whole = (some: readonly StoredPair[]): StoredPlace[] => some.map((p) => ({ kind: kindOf(p), cause: p.cause, base: sideOf(sides, 'base', p), fork: sideOf(sides, 'fork', p) }))
  const oneSided = item.files.every((f) => f.fork === null) ? ('missing' as const) : item.files.every((f) => f.base === null) ? ('only' as const) : null
  if (own.length > FORK_LIMITS.filesPerItem || own.length > room.files) {
    count(own)
    // nothing of it is on the other side: whatever the files say, that holds
    return oneSided ? seen(oneSided, { cause: causeOf(own), ...placed(whole(own.map(pairOf))) }) : seen('unknown', { reason: 'too_many_files' })
  }
  room.files -= own.length
  const pairs = await read(own.map(pairOf))
  const unread = pairs.filter((p) => p.unread)
  const readable = pairs.filter((p) => !p.unread)
  let found = differencesWith(readable)
  if (mayHaveMoved({ changed: found.changed.map((c) => c.difference) })) {
    const mine = new Set(own)
    const others = mostAlike(readable, differing.filter((f) => !mine.has(f)).map((f) => ({ path: f.fork, previousPath: f.base, file: pairOf(f) })), Math.max(0, Math.min(OTHERS, room.files - later)))
    room.files -= others.length
    if (others.length > 0) found = differencesWith(readable, (await read(others.map((o) => ({ ...o.file, other: true as const })))).filter((p) => !p.unread))
  }
  const mayAsk = Math.max(0, room.files - later)
  const changes = await changesOf(found.changed, sides.before, mayAsk)
  room.files -= Math.min(mayAsk, found.changed.filter((c) => c.pair.file.was !== undefined).length)
  // what is left of a file of others is that file's own matter
  const left = changes.filter((c) => !c.file.other)
  // one side has none of the files, and no line of them stands elsewhere: so it is with the empty ones among them too
  const isOneSided = oneSided !== null && found.used.length === 0
  const different = isOneSided ? own.map(pairOf) : [...left.map((c) => c.file), ...unread.map((p) => p.file)]
  count(different)
  const isLeft = new Set(different.map((p) => JSON.stringify([p.base, p.fork])))
  const rewritten = own.filter((f) => !isLeft.has(JSON.stringify([f.base, f.fork])))
  if (different.length === 0) return seen('same', { ...same(), rewritten })
  const kept = [...left.map((c) => c.file), ...found.used.map((p) => p.file)]
  const places = isOneSided ? whole(different) : [...left.flatMap((c) => (kindOf(c.file) === 'different' ? linesOf(c) : whole([c.file]))), ...whole(unread.map((p) => p.file))]
  // when some of its lines stand elsewhere, somebody has to read what became of the rest
  return seen(isOneSided ? oneSided : 'different', { cause: causeOf(different), pairs: kept, ...placed(places), readable: left.length > 0, digest: digestOf(sides, kept), rewritten })
}
