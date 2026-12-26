/**
 * RPO-15 step 2: which file of the base is which file of a fork, and which side changed it since the two parted. Pure.
 *
 * With a common ancestor each file is followed from there to both sides (`new-code/changes.ts`: a file with another path and the
 * same content, a rename that the host named, a folder that was renamed), so a file that both moved is still one file, and a
 * file that only one side has was either taken away by the other or came to this one after they parted. Without an ancestor
 * the two lists are compared by path and content, and nobody can tell which side changed anything.
 *
 * Files that are not the repository's own code (copied, generated, documents of the project), and tests, settings and texts,
 * say nothing about what the product does: they are left out, unless a feature names them.
 */
import type { ForkCause } from '@nexgile/platform-client'
import { isWorthDocumenting } from '@nexgile/shared/codebase-index/worth-documenting'
import type { TreeFile } from '../design-docs/tree-cache.ts'
import { changesOfTrees } from '../new-code/changes.ts'

export type Files = ReadonlyMap<string, TreeFile>

/** A file of the two repositories; null: that side does not have it. */
export interface ForkFile {
  base: string | null
  fork: string | null
  /** Both have the same content. */
  isSame: boolean
  /** The side that changed, added or took it away since they parted; null when it is the same, or when nobody can tell. */
  cause: ForkCause | null
  /** The path it had when they parted, of a file that both changed, or that one side has with another content than then. */
  was?: string
}

export interface TwoSides {
  base: Files
  fork: Files
  /** The files of the last commit that both have, with the renames that the hosts name since then (the new path, and the one it had). */
  ancestor: { files: Files; toBase: ReadonlyMap<string, string>; toFork: ReadonlyMap<string, string> } | null
}

/** A blob that is not known (a list made from a comparison) is no reason to call two files the same. */
const sameBlob = (a: TreeFile | undefined, b: TreeFile | undefined): boolean => a !== undefined && b !== undefined && a.sha !== '' && a.sha === b.sha

const without = (files: Files, taken: ReadonlySet<string>): Files => new Map([...files].filter(([path]) => !taken.has(path)))

export function pairFiles({ base, fork, ancestor }: TwoSides): ForkFile[] {
  /** Where each file of a side was in the ancestor. */
  const originsOf = (side: Files, renames: ReadonlyMap<string, string>): Map<string, string> => {
    const { moved } = changesOfTrees(ancestor!.files, side, renames)
    return new Map([...side.keys()].flatMap((path): Array<[string, string]> => {
      const from = moved.get(path) ?? (ancestor!.files.has(path) ? path : null)
      return from === null ? [] : [[path, from]]
    }))
  }
  const baseFrom = ancestor ? originsOf(base, ancestor.toBase) : new Map<string, string>()
  const forkFrom = ancestor ? originsOf(fork, ancestor.toFork) : new Map<string, string>()
  const inFork = new Map([...forkFrom].map(([path, from]) => [from, path]))
  const pairs = new Map<string, string>()
  for (const [path, from] of baseFrom) {
    const there = inFork.get(from)
    if (there !== undefined) pairs.set(path, there)
  }
  // what is left: the same path or the same content on both sides, such as a file that the fork took over by hand
  const restOfBase = without(base, new Set(pairs.keys()))
  const restOfFork = without(fork, new Set(pairs.values()))
  const { moved } = changesOfTrees(restOfFork, restOfBase)
  for (const path of restOfBase.keys()) {
    const there = moved.get(path) ?? (restOfFork.has(path) ? path : undefined)
    if (there !== undefined) pairs.set(path, there)
  }

  const changeOf = (path: string, there: string): Pick<ForkFile, 'cause' | 'was'> => {
    if (!ancestor) return { cause: null }
    const [from, fromThere] = [baseFrom.get(path), forkFrom.get(there)]
    if (from === undefined || from !== fromThere) return { cause: 'both' }
    const was = ancestor.files.get(from)
    const [inBase, inFork] = [!sameBlob(was, base.get(path)), !sameBlob(was, fork.get(there))]
    return inBase && inFork ? { cause: 'both', was: from } : { cause: inFork ? 'fork' : 'base' }
  }
  /** Of a file that the other side does not have: whether this side changed it, for the case that it is there under another name (`joined`). */
  const changedOf = (file: TreeFile, from: string | undefined): Pick<ForkFile, 'was'> => (from === undefined || sameBlob(ancestor!.files.get(from), file) ? {} : { was: from })
  const taken = new Set(pairs.values())
  return [
    ...[...base.keys()].sort().map((path): ForkFile => {
      const there = pairs.get(path)
      // a file that the ancestor had was taken away by the fork, another one came to the base later
      if (there === undefined) return { base: path, fork: null, isSame: false, cause: ancestor ? (baseFrom.has(path) ? 'fork' : 'base') : null, ...changedOf(base.get(path)!, baseFrom.get(path)) }
      const isSame = sameBlob(base.get(path), fork.get(there))
      return { base: path, fork: there, isSame, ...(isSame ? { cause: null } : changeOf(path, there)) }
    }),
    ...[...fork.keys()].filter((path) => !taken.has(path)).sort().map((path): ForkFile => ({ base: null, fork: path, isSame: false, cause: ancestor ? (forkFrom.has(path) ? 'base' : 'fork') : null, ...changedOf(fork.get(path)!, forkFrom.get(path)) })),
  ]
}

// ── what belongs to a feature, and to a folder ──────────────────────────────

/** The code of a feature in the base: what its links name, and the files that hold evidence for its rules. */
export interface FeaturePlaces {
  documentId: string
  targets: ReadonlySet<string>
  evidence: ReadonlySet<string>
}

export interface CodeRules {
  base: (path: string, file: TreeFile) => boolean
  fork: (path: string, file: TreeFile) => boolean
}

export interface Item {
  /** Null for a folder. */
  documentId: string | null
  area: string | null
  files: ForkFile[]
}

const isPlain = (file: TreeFile | undefined) => file !== undefined && file.type === 'blob' && !file.link
const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
/** Every folder above a file, the nearest first; without the root. */
function* foldersAbove(path: string): Generator<string> {
  for (let folder = folderOf(path); folder; folder = folderOf(folder)) yield folder
}

/** Where a path of one side would be on the other: as the files beside it, or beside its folder, that both sides have. */
export interface Counterparts {
  inBase: (path: string) => string
  inFork: (path: string) => string
}

export function counterpartsOf(files: readonly ForkFile[]): Counterparts {
  const [toBase, toFork] = [new Map<string, Map<string, number>>(), new Map<string, Map<string, number>>()]
  const count = (map: typeof toBase, from: string, to: string) => {
    const seen = map.get(from) ?? new Map<string, number>()
    seen.set(to, (seen.get(to) ?? 0) + 1)
    map.set(from, seen)
  }
  for (const { base, fork } of files) {
    if (base === null || fork === null) continue
    count(toBase, folderOf(fork), folderOf(base))
    count(toFork, folderOf(base), folderOf(fork))
  }
  const by = (map: typeof toBase) => (path: string) => {
    for (const folder of [...foldersAbove(path), '']) {
      const seen = map.get(folder)
      if (!seen) continue
      const there = [...seen].reduce((a, b) => (b[1] > a[1] ? b : a))[0]
      const rest = folder === '' ? path : path.slice(folder.length + 1)
      return there === '' ? rest : `${there}/${rest}`
    }
    return path
  }
  return { inBase: by(toBase), inFork: by(toFork) }
}

export interface Items {
  items: Item[]
  /** The files of the product's own code that are not the same: where lines of a file may have gone. */
  differing: ForkFile[]
}

/**
 * The files of each feature, and the others by the folder they are in. A file of two features is in both. A file that only the
 * fork has is a feature's when it is in a folder that the feature's links name.
 */
export function itemsOf(files: readonly ForkFile[], sides: Pick<TwoSides, 'base' | 'fork'>, features: readonly FeaturePlaces[], isCode: CodeRules, knownAreas: readonly string[], maxAreas: number, where: Counterparts = counterpartsOf(files)): Items {
  const inBase = (path: string | null) => path !== null && isPlain(sides.base.get(path)) && isCode.base(path, sides.base.get(path)!)
  const inFork = (path: string | null) => path !== null && isPlain(sides.fork.get(path)) && isCode.fork(path, sides.fork.get(path)!)
  // what the product has is judged as the product's own code is: of a fork nobody may have read yet which files a tool wrote
  const isWorth = (f: ForkFile) => (f.base !== null ? isWorthDocumenting(f.base) && inBase(f.base) : isWorthDocumenting(f.fork!) && inFork(f.fork))
  const [named, linked] = [new Map<string, number[]>(), new Map<string, number[]>()]
  const add = (map: typeof named, path: string, feature: number) => map.set(path, [...(map.get(path) ?? []), feature])
  features.forEach(({ targets, evidence }, i) => {
    for (const path of targets) add(linked, path, i)
    for (const path of new Set([...targets, ...evidence])) add(named, path, i)
  })
  const own = features.map(({ documentId }): Item => ({ documentId, area: null, files: [] }))
  const rest: Array<{ file: ForkFile; home: string }> = []
  const differing: ForkFile[] = []
  for (const file of files) {
    const home = file.base ?? where.inBase(file.fork!)
    const mine = new Set(isPlain(file.base === null ? undefined : sides.base.get(file.base)) ? named.get(home) : [])
    const worth = isWorth(file)
    if (worth) for (const place of [...foldersAbove(home), '']) for (const i of linked.get(place) ?? []) mine.add(i)
    for (const i of mine) own[i]!.files.push(file)
    if (!worth) continue
    if (!file.isSame) differing.push(file)
    if (mine.size === 0) rest.push({ file, home })
  }
  const byArea = new Map(areasOf(rest.map((r) => r.home), knownAreas, maxAreas).map((area) => [area, [] as ForkFile[]]))
  for (const { file, home } of rest) byArea.get(areaOf(home, byArea))!.push(file)
  return { items: [...own, ...[...byArea].filter(([, some]) => some.length > 0).map(([area, some]) => ({ documentId: null, area, files: some }))], differing }
}

/** The nearest of `areas` above a file; `''` is every folder's. */
function areaOf(path: string, areas: { has(area: string): boolean }): string {
  for (const folder of foldersAbove(path)) if (areas.has(folder)) return folder
  return ''
}

/** A folder with more than this part of the files is looked into. */
const LARGE = 1 / 5
/** Files of a folder that are always one area. */
const SMALL = 5

/** The deepest folder that all of these files are in. */
function commonFolder(paths: readonly string[]): string {
  const [first = '', ...rest] = paths
  let folder = folderOf(first)
  for (const path of rest) while (folder && !path.startsWith(`${folder}/`)) folder = folderOf(folder)
  return folder
}

/**
 * The folders that files are grouped by: those of `known` (what the project chose, and what was used for its other forks, so that
 * the rows of the table are the same for all), and for files outside of them the folders below the one that they are all
 * in, and below the ones that hold most of them: `src/main/java/com/acme/shop` is one step to its parts. `''` takes what is in none.
 */
export function areasOf(paths: readonly string[], known: readonly string[], max: number): string[] {
  const areas = new Set([...known.slice(0, max - 1), ''])
  const open = paths.filter((p) => areaOf(p, areas) === '')
  const limit = Math.max(SMALL, open.length * LARGE)
  const top = commonFolder(open)
  const add = (folder: string) => {
    if (folder !== '' && areas.size < max) areas.add(folder)
  }
  const visit = (folder: string, files: readonly string[]) => {
    const below = Map.groupBy(files, (p) => {
      const rest = folder === '' ? p : p.slice(folder.length + 1)
      return rest.includes('/') ? (folder === '' ? '' : `${folder}/`) + rest.slice(0, rest.indexOf('/')) : null
    })
    const folders = [...below].filter((b): b is [string, string[]] => b[0] !== null).sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))
    // a small folder, or one without folders, is one area with everything below it
    if (folders.length === 0 || (folder !== top && files.length <= limit)) return add(folder)
    if (below.has(null)) add(folder)
    for (const [path, some] of folders) visit(path, some)
  }
  if (open.length > 0) visit(top, open)
  return [...areas].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a < b ? -1 : 1))
}

// ── files that moved and changed ────────────────────────────────────────────

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
/** Files of one name that a file is compared with. */
const NAMESAKES = 3

/**
 * Files that only one side has and that may be the same one, moved and changed or formatted anew: those with the same name, the
 * nearest folder first. Their text has to say whether they are (`samePairs`).
 */
export function namesakes(files: readonly ForkFile[], isCode: (file: ForkFile) => boolean, max: number): Array<{ base: ForkFile; fork: ForkFile }> {
  const byName = Map.groupBy(files.filter((f) => f.base === null && isCode(f)), (f) => nameOf(f.fork!))
  const near = (a: string, b: string) => {
    const [x, y] = [a.split('/').reverse(), b.split('/').reverse()]
    let same = 0
    while (same < x.length && x[same] === y[same]) same++
    return same
  }
  return files
    .filter((f) => f.fork === null && isCode(f))
    // of two files that both sides had when they parted, each side took one away: they are two files
    .flatMap((base) => (byName.get(nameOf(base.base!)) ?? []).filter((fork) => base.cause !== 'fork' || fork.cause !== 'base').sort((a, b) => near(b.fork!, base.base!) - near(a.fork!, base.base!) || (a.fork! < b.fork! ? -1 : 1)).slice(0, NAMESAKES).map((fork) => ({ base, fork })))
    .slice(0, max)
}

/** The part of the lines that two files must have in common to be one file. */
const ALIKE = 0.5

/** How much of two files says the same: lines that say something, whatever their order. */
export function likeness(a: readonly string[], b: readonly string[]): number {
  const count = (lines: readonly string[]) => {
    const out = new Map<string, number>()
    for (const l of lines) if (/[\p{L}\p{N}]/u.test(l)) out.set(l, (out.get(l) ?? 0) + 1)
    return out
  }
  const [x, y] = [count(a), count(b)]
  const all = Math.max([...x.values()].reduce((n, c) => n + c, 0), [...y.values()].reduce((n, c) => n + c, 0))
  if (all === 0) return 0
  let same = 0
  for (const [line, n] of x) same += Math.min(n, y.get(line) ?? 0)
  return same / all
}

/** Puts together what is one file on both sides by its text; `alike` says how much two candidates have in common. One that was there when they parted was moved by one side, and changed by the other too when its content is another one since. */
export function joined(files: readonly ForkFile[], candidates: ReadonlyArray<{ base: ForkFile; fork: ForkFile; alike: number }>): ForkFile[] {
  const pairs = new Map<ForkFile, ForkFile>()
  const taken = new Set<ForkFile>()
  for (const { base, fork } of [...candidates].filter((c) => c.alike >= ALIKE).sort((a, b) => b.alike - a.alike)) {
    if (pairs.has(base) || taken.has(fork)) continue
    pairs.set(base, fork)
    taken.add(fork)
  }
  return files.flatMap((f): ForkFile[] => {
    if (taken.has(f)) return []
    const there = pairs.get(f)
    if (!there) return [f]
    const file = { base: f.base, fork: there.fork, isSame: false }
    if (f.cause === null || there.cause === null) return [{ ...file, cause: null }]
    if (f.cause !== there.cause) return [{ ...file, cause: 'both' }]
    const was = f.was ?? there.was
    return [was === undefined ? { ...file, cause: f.cause } : { ...file, cause: 'both', was }]
  })
}
