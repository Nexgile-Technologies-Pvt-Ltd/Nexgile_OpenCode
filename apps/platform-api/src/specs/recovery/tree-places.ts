/**
 * WHL-1: from the tree of an agent to the tree of a run (docs/specs/recovery-runs.md, "The tree"). Pure.
 *
 * The agent placed findings; here every file gets its one place: in a feature, in a shared part, or left out with a reason.
 * A file that no finding names goes where the files beside it went. The count at the end proves that none is missing and none
 * is there twice.
 */
import type { TreeAnswer, TreeDiffersKind, AgentLeftOut } from '@nexgile/spec-model/product-reading'
import { UNREAD_WHY, type UnreadKind, type UnreadWhy } from './read-parts.ts'
import type { NamedSource } from './tree-findings.ts'

export type LeftOutWhy = AgentLeftOut | UnreadWhy | 'not_sorted'

/** A finding of the parts, with the files it speaks for. */
export interface FoundThing {
  id: string
  /** Null: a document said it. */
  code: { repositoryId: string; files: readonly string[]; alsoReads: readonly string[] } | null
  /** The documents that say it. */
  sources: readonly NamedSource[]
}

export interface PlacedPath {
  repositoryId: string
  /** `src/a/`: a folder with everything below it; `src/a/*`: only its own files; `/`: the whole repository; `*`: the files at its top; or one file. */
  path: string
  files: number
  /** Another feature writes it down; this one only needs it. */
  alsoRead?: true
}

export interface PlacedDifference {
  kind: TreeDiffersKind
  short: string
  text: string
  a: string | null
  b: string | null
  notBuilt?: true
  /** All that its two sides stand in; null when one of them stands in no file and no document, a page of the project for one. */
  rests: { sources: NamedSource[]; files: Array<{ repositoryId: string; path: string }> } | null
}

export interface PlacedFeature {
  code: string
  name: string
  sentence: string
  under: string | null
  places: PlacedPath[]
  files: number
  sources: NamedSource[]
  /** `notBuilt`: a document asks for it, and nothing found in the code does it. */
  differs: PlacedDifference[]
  page: string | null
  /** WHL-7: of a product without code. */
  later?: true
  idea?: string
  requirements?: number
}

export interface PlacedLeftOut {
  why: LeftOutWhy
  /** What it is, in the words of the agent; empty where the files say it by themselves (`kind`). */
  text: string
  /** What was left out before anybody read it. */
  kind?: UnreadKind
  files: number
  places: PlacedPath[]
}

export interface PlacedTree {
  features: PlacedFeature[]
  shared: Array<{ name: string; sentence: string; files: number; places: PlacedPath[] }>
  leftOut: PlacedLeftOut[]
  count: { files: number; inFeatures: number; shared: number; leftOut: number }
}

const parentOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1)
const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Who has each file. `owned`: what was said; `all`: every file of the repository that needs somebody. A file that nobody
 * named goes to whoever has the most files of its folder, else of the one above it, and so on; null: nobody has any file here.
 */
export function withNeighbours(all: readonly string[], owned: ReadonlyMap<string, number>): Map<string, number | null> {
  const most = new Map<string, Map<number, number>>()
  for (const [path, owner] of owned)
    for (let folder = parentOf(path); ; folder = parentOf(folder.slice(0, -1))) {
      let counts = most.get(folder)
      if (!counts) most.set(folder, (counts = new Map()))
      counts.set(owner, (counts.get(owner) ?? 0) + 1)
      if (folder === '') break
    }
  const winners = new Map<string, number | null>()
  const winnerOf = (folder: string): number | null => {
    const known = winners.get(folder)
    if (known !== undefined) return known
    const counts = most.get(folder)
    const winner = counts ? [...counts].reduce((a, b) => (b[1] > a[1] || (b[1] === a[1] && b[0] < a[0]) ? b : a))[0] : folder === '' ? null : winnerOf(parentOf(folder.slice(0, -1)))
    winners.set(folder, winner)
    return winner
  }
  return new Map(all.map((path) => [path, owned.get(path) ?? winnerOf(parentOf(path))]))
}

interface Folder {
  path: string
  own: string[]
  folders: Map<string, Folder>
  /** Whoever has all files in it; undefined: several do. */
  only: number | undefined
  files: number
}

/** The places of one repository's files by who has them: whole folders where one has all of it, else single files. */
export function placesByOwner(owners: ReadonlyMap<string, number>): Map<number, Array<{ path: string; files: number }>> {
  const root: Folder = { path: '', own: [], folders: new Map(), only: undefined, files: 0 }
  for (const path of [...owners.keys()].sort(byName)) {
    let at = root
    let from = 0
    for (let slash = path.indexOf('/'); slash >= 0; slash = path.indexOf('/', from)) {
      const name = path.slice(from, slash)
      let next = at.folders.get(name)
      if (!next) at.folders.set(name, (next = { path: `${at.path}${name}/`, own: [], folders: new Map(), only: undefined, files: 0 }))
      at = next
      from = slash + 1
    }
    at.own.push(path)
  }
  const measure = (f: Folder): void => {
    const whose = new Set<number | undefined>(f.own.map((p) => owners.get(p)!))
    f.files = f.own.length
    for (const inner of f.folders.values()) {
      measure(inner)
      whose.add(inner.only)
      f.files += inner.files
    }
    f.only = whose.size === 1 ? [...whose][0] : undefined
  }
  measure(root)
  const out = new Map<number, Array<{ path: string; files: number }>>()
  const add = (owner: number, path: string, files: number): void => {
    const list = out.get(owner)
    if (list) list.push({ path, files })
    else out.set(owner, [{ path, files }])
  }
  const walk = (f: Folder): void => {
    if (f.only !== undefined) return add(f.only, f.path || '/', f.files)
    const own = new Set(f.own.map((p) => owners.get(p)!))
    if (own.size === 1 && f.own.length > 1) add([...own][0]!, `${f.path}*`, f.own.length)
    else for (const p of f.own) add(owners.get(p)!, p, 1)
    for (const inner of f.folders.values()) walk(inner)
  }
  walk(root)
  return out
}

/** How many places an entry names that nobody writes down; the rest of a long list says nothing to a reader. The files are counted all the same. */
const PLACES_MAX = 300

/**
 * The files of repositories that were left out before anybody read them: one row for each kind. A folder stands in it only when
 * all of it is of that kind. A folder of a feature stands for its code: a test beside it has its own line here.
 */
export function unreadRows(repositories: ReadonlyArray<{ repositoryId: string; code: readonly string[]; unread: ReadonlyMap<UnreadKind, readonly string[]> }>): PlacedLeftOut[] {
  const rows = new Map<UnreadKind, PlacedLeftOut>()
  for (const { repositoryId, code, unread } of repositories) {
    const kinds = [...unread]
    const places = placesByOwner(new Map([...code.map((path) => [path, -1] as const), ...kinds.flatMap(([, paths], i) => paths.map((path) => [path, i] as const))]))
    for (const [i, [kind, paths]] of kinds.entries()) {
      const row = rows.get(kind) ?? { why: UNREAD_WHY[kind], text: '', kind, files: 0, places: [] }
      row.files += paths.length
      row.places.push(...(places.get(i) ?? []).map((p) => ({ repositoryId, ...p })))
      rows.set(kind, row)
    }
  }
  return [...rows.values()].map((r) => ({ ...r, places: largest(r.places) })).sort((a, b) => b.files - a.files)
}

const placesOf = (repositoryId: string, paths: readonly string[]): PlacedPath[] => (placesByOwner(new Map(paths.map((p) => [p, 0]))).get(0) ?? []).map((p) => ({ repositoryId, ...p }))
const largest = (places: PlacedPath[]): PlacedPath[] => (places.length <= PLACES_MAX ? places : places.toSorted((a, b) => b.files - a.files).slice(0, PLACES_MAX))

/** Every file in its one place. `repositories`: the code that was to be read; `unread`: the rows of all other files. */
export function placeFiles(answer: TreeAnswer, found: readonly FoundThing[], repositories: ReadonlyArray<{ repositoryId: string; code: readonly string[] }>, unread: readonly PlacedLeftOut[]): PlacedTree {
  const byId = new Map(found.map((f) => [f.id, f]))
  const { features, shared, leftOut } = answer
  // one number for each entry of the tree: features, then shared parts, then what is left out
  const entries = [...features, ...shared, ...leftOut]
  const said = new Map<string, Map<string, number>>()
  for (const [i, entry] of entries.entries())
    for (const id of entry.from) {
      const code = byId.get(id)?.code
      if (!code) continue
      let files = said.get(code.repositoryId)
      if (!files) said.set(code.repositoryId, (files = new Map()))
      // a finding has its files alone, and the first entry that names it has the finding
      for (const path of code.files) if (!files.has(path)) files.set(path, i)
    }

  const places = entries.map((): PlacedPath[] => [])
  const counts = entries.map(() => 0)
  const notSorted: PlacedLeftOut = { why: 'not_sorted', text: '', files: 0, places: [] }
  let files = unread.reduce((n, r) => n + r.files, 0)
  const ownersIn = new Map<string, Map<string, number>>()
  for (const { repositoryId, code } of repositories) {
    const all = new Set(code)
    const known = new Map([...(said.get(repositoryId) ?? [])].filter(([path]) => all.has(path)))
    const owners = withNeighbours(code, known)
    const placed = new Map<string, number>()
    const nobodys: string[] = []
    for (const [path, owner] of owners) {
      if (owner === null) nobodys.push(path)
      else {
        placed.set(path, owner)
        counts[owner]!++
      }
    }
    ownersIn.set(repositoryId, placed)
    for (const [owner, list] of placesByOwner(placed)) places[owner]!.push(...list.map((p) => ({ repositoryId, ...p })))
    notSorted.files += nobodys.length
    notSorted.places.push(...placesOf(repositoryId, nobodys))
    files += code.length
  }

  const alsoRead = (i: number, ids: readonly string[]): PlacedPath[] => {
    const out: PlacedPath[] = []
    const paths = new Map<string, Set<string>>()
    const add = (repositoryId: string, list: readonly string[]): void => {
      const owners = ownersIn.get(repositoryId)
      for (const p of list) if (owners?.has(p) && owners.get(p) !== i) (paths.get(repositoryId) ?? paths.set(repositoryId, new Set()).get(repositoryId)!).add(p)
    }
    for (const id of features[i]!.from) if (byId.get(id)?.code) add(byId.get(id)!.code!.repositoryId, byId.get(id)!.code!.alsoReads)
    for (const id of ids) if (byId.get(id)?.code) add(byId.get(id)!.code!.repositoryId, byId.get(id)!.code!.files)
    for (const [repositoryId, set] of paths) for (const path of [...set].sort(byName)) out.push({ repositoryId, path, files: 0, alsoRead: true })
    return out
  }

  const n = features.length
  const placedFeatures = features.map((f, i): PlacedFeature => {
    // a document that only a difference names is one of its sources too: whoever may not open it is told nothing of what it says.
    // A page is none: what it asks for is held against the code, and it is no source of itself
    const between = f.differs.flatMap((d) => [d.a, d.b]).flatMap((id) => (id === null ? [] : (byId.get(id)?.sources.slice(0, 1) ?? []))).filter((s) => s.kind !== 'page')
    const sources = new Map([...f.from.flatMap((id) => byId.get(id)?.sources ?? []), ...between].map((s) => [`${s.kind}:${s.id}`, s]))
    const nameOf = (id: string | null): string | null => {
      const thing = id === null ? undefined : byId.get(id)
      return thing ? (thing.sources[0]?.title ?? thing.code?.files[0] ?? null) : null
    }
    const restsOn = (...ids: Array<string | null>): PlacedDifference['rests'] => {
      const things = ids.flatMap((id) => (id === null ? [] : (byId.get(id) ?? [])))
      if (things.some((t) => t.sources.length === 0 && !t.code)) return null
      return { sources: things.flatMap((t) => t.sources), files: things.flatMap(({ code }) => (code ? [...code.files, ...code.alsoReads].map((path) => ({ repositoryId: code.repositoryId, path })) : [])) }
    }
    return {
      code: f.code,
      name: f.name,
      sentence: f.does,
      under: f.under,
      // what a feature writes down is whole: its branch gets these places
      places: [...places[i]!, ...largest(alsoRead(i, f.alsoReads))],
      files: counts[i]!,
      sources: [...sources.values()],
      differs: f.differs.map((d) => ({ ...d, a: nameOf(d.a), b: nameOf(d.b), rests: restsOn(d.a, d.b), ...(d.kind === 'differs' && d.b === null ? { notBuilt: true as const } : {}) })),
      page: f.page,
      ...(f.later ? { later: true as const } : {}),
      ...(f.idea === undefined ? {} : { idea: f.idea }),
      ...(f.requirements === undefined ? {} : { requirements: f.requirements }),
    }
  })
  const placedShared = shared.flatMap((s, i) => (counts[n + i]! > 0 ? [{ name: s.name, sentence: s.does, files: counts[n + i]!, places: largest(places[n + i]!) }] : []))
  const agents = leftOut.map((o, i): PlacedLeftOut => ({ why: o.why, text: o.text, files: counts[n + shared.length + i]!, places: largest(places[n + shared.length + i]!) }))
  const placedLeftOut = [...agents.filter((o) => o.files > 0 || o.why === 'plan_only' || o.why === 'not_wanted'), ...(notSorted.files > 0 ? [{ ...notSorted, places: largest(notSorted.places) }] : []), ...unread]
  const sum = (list: ReadonlyArray<{ files: number }>): number => list.reduce((m, x) => m + x.files, 0)
  return { features: placedFeatures, shared: placedShared, leftOut: placedLeftOut, count: { files, inFeatures: sum(placedFeatures), shared: sum(placedShared), leftOut: sum(placedLeftOut) } }
}
