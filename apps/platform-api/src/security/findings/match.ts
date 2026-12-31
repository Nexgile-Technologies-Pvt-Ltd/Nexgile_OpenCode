/**
 * Which finding is which (SCN-1): the findings that a source brings now are held against those that a repository has.
 * One finding from two sources is one entry, and one whose lines moved, whose file has another name or whose code was
 * formatted is still the one it was. Pure.
 *
 * Two findings can only be one when they are in the same area and of the same kind (weakness-kinds.ts). Then, from the
 * surest sign to the weakest:
 *
 * 1. the source itself calls both by the same key;
 * 2. the same package with the same advisory;
 * 3. the same file and the same code on the flagged lines;
 * 4. the same file, and what stands around the lines is alike: the lines were edited, or another source points at the
 *    line above;
 * 5. the same file and nearly the same line, when no code is known;
 * 6. another file with the same code and alike surroundings: the file has another name, or the code moved;
 * 7. another file with the same code alone, and only when the old place was looked at again and is empty.
 *
 * 6 and 7 count only when nobody knows that the code still stands in the old file as well (`stands`): then it was copied, and the copy is a second one.
 *
 * Every pair gets a number for how sure it is, and the surest pairs go together first, one to one. So of two copies of
 * the same code each keeps its own entry, and a third copy is a new one.
 */
import { likeness, type CodePrint } from '@nexgile/shared/security-scan/fingerprint'
import type { Dependency, SourceId } from './types.ts'

export interface Alike {
  area: string
  kind: string
  path: string | null
  startLine: number | null
  endLine: number | null
  print: CodePrint | null
  dependency: Dependency | null
  advisories: readonly string[]
}

/** How one source calls a finding on a branch. */
export interface SeenBy extends SourceId {
  branch: string
  key: string | null
  rule: string | null
  path: string | null
  isGone: boolean
}

export interface Known extends Alike {
  id: string
  seenBy: readonly SeenBy[]
}

export interface Brought extends Alike {
  key: string | null
  rule: string | null
}

export interface Look extends SourceId {
  branch: string
  /** Whether the place where a finding was is looked at by this source now, so that it is gone when nothing is found there. */
  covers: (path: string | null, area: string) => boolean
  /** Known findings whose code is still where it was: none of them moved to another file. */
  stands?: ReadonlySet<string>
}

/** Lines between two findings that still mean one place. */
const NEAR_LINES = 3
const SAME_CODE = 0.8
export const ALIKE_CODE = 0.3
const ALIKE_CONTEXT = 0.5
/** Surroundings that alone say which place it is, also when a formatter broke the flagged line in two. */
const SAME_CONTEXT = 0.75

const baseOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

/** The lines between two ranges (0: they touch), or null when one of them has none. */
export function linesBetween(a: Pick<Alike, 'startLine' | 'endLine'>, b: Pick<Alike, 'startLine' | 'endLine'>): number | null {
  if (a.startLine === null || b.startLine === null) return null
  const [aEnd, bEnd] = [a.endLine ?? a.startLine, b.endLine ?? b.startLine]
  return Math.max(0, a.startLine - bEnd, b.startLine - aEnd)
}

function samePackage(a: Alike, b: Alike): number {
  if (!a.dependency || !b.dependency) return 0
  if (a.dependency.ecosystem !== b.dependency.ecosystem || a.dependency.name !== b.dependency.name) return 0
  const named = a.advisories.length > 0 && b.advisories.length > 0
  if (named && !a.advisories.some((id) => b.advisories.includes(id))) return 0
  if (!named && a.dependency.version !== b.dependency.version) return 0
  if (a.path !== null && b.path !== null && a.path !== b.path) {
    // `package.json` and the lock file beside it are one place; the same package in another folder is another one
    const folder = (path: string) => path.slice(0, path.length - baseOf(path).length)
    return folder(a.path) === folder(b.path) ? 2 : 0
  }
  return a.path === b.path ? 3 : 2
}

/** How sure it is that `now` is `known`, from 0 (it is not) to 10. */
export function sureness(known: Known, now: Brought, look: Look): number {
  if (known.area !== now.area || known.kind !== now.kind) return 0
  if (known.dependency || now.dependency) return samePackage(known, now)
  const own = known.seenBy.filter((s) => s.kind === look.kind && s.name === look.name)
  // two sources that say no kind may mean anything: only the source's own rule tells
  if (now.kind === 'other' && !own.some((s) => s.rule === now.rule)) return 0
  const isSamePath = known.path !== null && known.path === now.path
  const [anchor, context] = known.print && now.print ? [likeness(known.print.anchor, now.print.anchor), likeness(known.print.context, now.print.context)] : [null, null]
  if (now.key !== null && own.some((s) => s.key === now.key) && (isSamePath || anchor === null || anchor >= ALIKE_CODE)) return 9 + (isSamePath ? 1 : 0)
  const between = linesBetween(known, now)
  const near = between === null ? 0 : 1 / (1 + between)
  if (isSamePath) {
    if (anchor === null || context === null) return between !== null && between <= NEAR_LINES ? 2 + near : 0
    if (anchor >= SAME_CODE) return 4 + 2 * context + near
    const isOtherSource = own.length === 0
    if (context >= ALIKE_CONTEXT && (anchor >= ALIKE_CODE || isOtherSource)) return 2 + context + anchor + near * 0.5
    return isOtherSource && between === 0 ? 1.5 : 0
  }
  if (known.path === null || now.path === null || anchor === null || context === null || look.stands?.has(known.id)) return 0
  const isSameName = baseOf(known.path) === baseOf(now.path) ? 0.2 : 0
  if (context >= (anchor >= SAME_CODE ? ALIKE_CONTEXT : SAME_CONTEXT) && anchor >= ALIKE_CODE) return 1 + context + anchor * 0.3 + isSameName
  if (anchor < SAME_CODE) return 0
  const isLeft = own.some((s) => s.branch === look.branch && !s.isGone && look.covers(s.path, known.area))
  return isLeft ? 0.5 + context * 0.5 + isSameName : 0
}

/** The findings that are one and the same within what a source brings at once: the same kind on the same lines. */
export function joinDoubles<T extends Brought>(brought: readonly T[]): Array<{ finding: T; indexes: number[] }> {
  const by = new Map<string, { finding: T; indexes: number[] }>()
  brought.forEach((finding, index) => {
    const place = finding.dependency
      ? `package\0${finding.dependency.ecosystem}\0${finding.dependency.name}\0${[...finding.advisories].sort().join(',') || finding.dependency.version}`
      : finding.startLine === null ? `none\0${finding.key ?? ''}\0${finding.rule ?? ''}\0${finding.print?.exact ?? ''}` : `${finding.startLine}\0${finding.endLine ?? finding.startLine}`
    const key = [finding.area, finding.kind, finding.kind === 'other' ? finding.rule ?? '' : '', finding.path ?? '', place].join('\0')
    const same = by.get(key)
    if (same) same.indexes.push(index)
    else by.set(key, { finding, indexes: [index] })
  })
  return [...by.values()]
}

/** So sure that no other pair can take its place: the source's own key, or the same code in the same file. */
const SETTLED = 4
/** With more than this in one file or with the same code, only the likely ones are held against each other. */
const CROWD = 200

type Index = Map<string, number[]>
const put = (map: Index, key: string, index: number) => {
  const list = map.get(key)
  if (list) list.push(index)
  else map.set(key, [index])
}

/**
 * For each finding of `now`, the index of the known one that it is, or null for a new one. Two rounds: first the pairs that are settled, which are
 * nearly all of them after a look at code that hardly changed, then what is left on both sides. So 10,000 findings are not held against 10,000.
 */
export function matchFindings(known: readonly Known[], now: readonly Brought[], look: Look): Array<number | null> {
  const result: Array<number | null> = now.map(() => null)
  const taken = new Set<number>()
  const settle = (pairs: Array<{ k: number; n: number; sure: number }>) => {
    pairs.sort((a, b) => b.sure - a.sure || a.n - b.n || a.k - b.k)
    for (const { k, n } of pairs) {
      if (result[n] !== null || taken.has(k)) continue
      result[n] = k
      taken.add(k)
    }
  }
  const pairsOf = (candidates: (f: Brought) => Iterable<number>, atLeast: number) => {
    const pairs: Array<{ k: number; n: number; sure: number }> = []
    now.forEach((f, n) => {
      if (result[n] !== null) return
      for (const k of candidates(f)) {
        if (taken.has(k)) continue
        const sure = sureness(known[k]!, f, look)
        if (sure > 0 && sure >= atLeast) pairs.push({ k, n, sure })
      }
    })
    return pairs
  }
  const first = indexesOf(known, known.keys(), false)
  settle(pairsOf((f) => inFile(first, known, f), SETTLED))
  const left = indexesOf(known, [...known.keys()].filter((k) => !taken.has(k)), true)
  settle(pairsOf((f) => (f.dependency ? inFile(left, known, f) : new Set([...inFile(left, known, f), ...elsewhere(left, f)])), 0))
  return result
}

interface Indexes {
  /** By area, kind and file, in the order of their lines. */
  file: Index
  /** By area, kind and the name of the file without its folders. */
  name: Index
  /** By the flagged code, in one file and in every file. */
  code: Index
  /** By every three pieces of the code and what stands around it. */
  piece: Index
  package: Index
  key: Index
}
const under = (f: Pick<Alike, 'area' | 'kind'>, what: string | number) => `${f.area}\0${f.kind}\0${what}`

function indexesOf(known: readonly Known[], which: Iterable<number>, withPieces: boolean): Indexes {
  const all: Indexes = { file: new Map(), name: new Map(), code: new Map(), piece: new Map(), package: new Map(), key: new Map() }
  for (const index of which) {
    const k = known[index]!
    if (k.dependency) {
      put(all.package, under(k, `${k.dependency.ecosystem}\0${k.dependency.name}`), index)
      continue
    }
    for (const { key } of k.seenBy) if (key !== null) put(all.key, under(k, key), index)
    if (k.path !== null) {
      put(all.file, under(k, k.path), index)
      put(all.name, under(k, baseOf(k.path)), index)
    }
    if (!k.print) continue
    put(all.code, under(k, `${k.path}\0${k.print.exact}`), index)
    put(all.code, under(k, k.print.exact), index)
    if (withPieces) for (const shingle of k.print.context) put(all.piece, under(k, shingle), index)
  }
  for (const list of all.file.values()) list.sort((a, b) => (known[a]!.startLine ?? 0) - (known[b]!.startLine ?? 0))
  return all
}

const nothing: readonly number[] = []

/** The known ones in the same file, or of the same package. In a crowded file: those with the same code, and the nearest. */
function inFile(all: Indexes, known: readonly Known[], f: Brought): Iterable<number> {
  if (f.dependency) return all.package.get(under(f, `${f.dependency.ecosystem}\0${f.dependency.name}`)) ?? nothing
  const keyed = (f.key === null ? undefined : all.key.get(under(f, f.key))) ?? nothing
  const list = (f.path === null ? undefined : all.file.get(under(f, f.path))) ?? nothing
  if (list.length <= CROWD) return keyed.length === 0 ? list : new Set([...keyed, ...list])
  let [low, high] = [0, list.length]
  while (low < high) {
    const middle = (low + high) >> 1
    if ((known[list[middle]!]!.startLine ?? 0) < (f.startLine ?? 0)) low = middle + 1
    else high = middle
  }
  const near = list.slice(Math.max(0, low - CROWD / 4), low + CROWD / 4)
  return new Set([...keyed, ...near, ...nearest(all.code.get(under(f, `${f.path}\0${f.print?.exact}`)) ?? nothing, known, f)])
}

function nearest(list: readonly number[], known: readonly Known[], f: Brought): readonly number[] {
  if (list.length <= CROWD) return list
  const away = (k: number) => Math.abs((known[k]!.startLine ?? 0) - (f.startLine ?? 0))
  return [...list].sort((a, b) => away(a) - away(b)).slice(0, CROWD)
}

/** So many of the rarest pieces of a print are looked up: names that stand nowhere else, when there are some. */
const RARE_PIECES = 12

/** The known ones in other files that may be the same place: with a rare piece of the surroundings, the same code or the same name of the file. */
function elsewhere(all: Indexes, f: Brought): Set<number> {
  const candidates = new Set<number>()
  if (!f.print) return candidates
  const lists = f.print.context.map((shingle) => all.piece.get(under(f, shingle)) ?? nothing).filter((list) => list.length > 0).sort((a, b) => a.length - b.length)
  for (const list of [...lists.slice(0, RARE_PIECES), all.code.get(under(f, f.print.exact)) ?? nothing, (f.path === null ? undefined : all.name.get(under(f, baseOf(f.path)))) ?? nothing]) {
    for (const k of list.slice(0, CROWD)) candidates.add(k)
  }
  return candidates
}
