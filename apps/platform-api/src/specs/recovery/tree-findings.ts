/**
 * WHL-1: what the readers of a product found, on its way to one tree (docs/specs/recovery-runs.md, "The tree"). Pure.
 *
 * A reader answers with the keys of its prompt. What is kept are the files and documents behind them, so that the reading can go
 * on after any stop from what is stored. The agent of the tree gets every finding with an id that says its part, and files
 * that no reader gave a place as findings of their own: nothing gets lost between the two.
 */
import { faultyNames, inOrder, nameFault, plainName, PRODUCT_TREE_LIMITS, treeCodes, treeParents, type AgentLeftOut, type PartAnswer, type TreeAnswer, type TreeFeature, type TreeFinding, type TreePage } from '@nexgile/spec-model/product-reading'
import { ID_PREFIX_REGEX } from '@nexgile/spec-model/requirement-ids'
import { placesByOwner, type FoundThing } from './tree-places.ts'

/** A document as a finding names it. */
export interface NamedSource {
  kind: 'knowledge' | 'repository' | 'page' | 'description' | 'answers'
  /** The file of Knowledge or the page; for a document of a repository its connection, with the path in `title`; else the project. */
  id: string
  title: string
  /** WHL-7: the day it is from, of a product without code: there the newer of two holds. */
  date?: string
}

export interface KeptFinding {
  kind: 'feature' | 'shared' | 'left_out'
  name: string
  does: string
  under: string | null
  says: string[]
  isPlan: boolean
  why: AgentLeftOut | null
  /** Of a part of the code: the files it speaks for, and those it only uses. */
  files: string[]
  alsoReads: string[]
  /** Of a part of the documents. */
  sources: NamedSource[]
}

/** What a key of a prompt stands for: a file of the part's repository, or a document. */
export type KeyMeaning = string | NamedSource

/** A reader's answer without the keys of its prompt. */
export function keptAnswer(answer: PartAnswer, meaning: ReadonlyMap<string, KeyMeaning>): KeptFinding[] {
  const filesOf = (keys: readonly string[]): string[] => keys.flatMap((k) => { const m = meaning.get(k); return typeof m === 'string' ? [m] : [] })
  const sourcesOf = (keys: readonly string[]): NamedSource[] => {
    // two pieces of one document are one document
    const out = new Map<string, NamedSource>()
    for (const k of keys) {
      const m = meaning.get(k)
      if (m !== undefined && typeof m !== 'string') out.set(sourceKey(m), m)
    }
    return [...out.values()]
  }
  const without = { under: null, says: [], isPlan: false, why: null, alsoReads: [] }
  return [
    ...answer.features.map((f): KeptFinding => ({ kind: 'feature', name: f.name, does: f.does, under: f.under, says: f.says, isPlan: f.isPlan, why: null, files: filesOf(f.from), alsoReads: filesOf(f.alsoReads), sources: sourcesOf(f.from) })),
    ...answer.shared.map((s): KeptFinding => ({ ...without, kind: 'shared', name: s.name, does: s.does, files: filesOf(s.from), sources: sourcesOf(s.from) })),
    ...answer.leftOut.map((o): KeptFinding => ({ ...without, kind: 'left_out', name: o.text, does: '', why: o.why, files: filesOf(o.from), sources: sourcesOf(o.from) })),
  ]
}

export const sourceKey = (s: Pick<NamedSource, 'kind' | 'id' | 'title'>): string => (s.kind === 'knowledge' || s.kind === 'page' ? s.id : `${s.id}:${s.title}`)

/** A part that is over. */
export interface ReadPart {
  /** Its place in the reading, from 1: the letters of its findings' ids. */
  position: number
  /** Null: documents. */
  repositoryId: string | null
  /** The files that its reader saw. */
  files: readonly string[]
  /** Null: nobody could read it. */
  findings: readonly KeptFinding[] | null
}

/** `a` for the first part, `z` for the 26th, then `aa`. */
export function lettersOfPart(position: number): string {
  let out = ''
  for (let n = position; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(97 + ((n - 1) % 26)) + out
  return out
}

/** Places that a finding names in the prompt. */
const PLACES_SHOWN = 5
/** Rows that say which files of one part nobody sorted. */
const UNSORTED_ROWS = 12

const shownPlaces = (places: ReadonlyArray<{ path: string; files: number }>): string[] => [
  ...places.toSorted((a, b) => b.files - a.files).slice(0, PLACES_SHOWN).map((p) => p.path),
  ...(places.length > PLACES_SHOWN ? [`and ${places.length - PLACES_SHOWN} more`] : []),
]

/** The findings of all parts, for the agent of the tree and for the places of the files. `names`: of the repositories, when there are several. */
export function findingsOf(parts: readonly ReadPart[], names: ReadonlyMap<string, string>): { findings: TreeFinding[]; found: FoundThing[] } {
  const findings: TreeFinding[] = []
  const found: FoundThing[] = []
  // who has each file, in each repository: a folder stands for the files of a finding only when all of it is theirs
  const owners = new Map<string, Map<string, number>>()
  for (const part of parts.toSorted((a, b) => a.position - b.position)) {
    const letters = lettersOfPart(part.position)
    let n = 0
    const repository = part.repositoryId !== null && names.size > 1 ? (names.get(part.repositoryId) ?? null) : null
    const add = (f: KeptFinding | (Omit<KeptFinding, 'kind'> & { kind: 'unsorted' })): void => {
      const id = `${letters}${++n}`
      const isCode = part.repositoryId !== null
      if (part.repositoryId !== null) {
        let own = owners.get(part.repositoryId)
        if (!own) owners.set(part.repositoryId, (own = new Map()))
        for (const path of f.files) own.set(path, findings.length)
      }
      findings.push({
        id,
        kind: f.kind,
        name: f.name,
        does: f.does,
        under: f.under,
        says: f.says,
        // what only uses others' files names these
        code: isCode ? { files: f.files.length, places: f.files.length > 0 ? [] : shownPlaces(f.alsoReads.map((path) => ({ path, files: 1 }))), repository } : null,
        document: isCode ? null : f.sources.map((s) => (s.date ? `${s.title} (${s.date})` : s.title)).join('", "'),
        ...(f.isPlan ? { isPlan: true } : {}),
        ...(f.why ? { why: f.why } : {}),
      })
      found.push({ id, code: isCode ? { repositoryId: part.repositoryId!, files: f.files, alsoReads: f.alsoReads } : null, sources: f.sources })
    }
    for (const f of part.findings ?? []) add(f)
    if (part.repositoryId === null) continue
    const sorted = new Set((part.findings ?? []).flatMap((f) => f.files))
    const left = part.files.filter((p) => !sorted.has(p))
    for (const files of byFolder(left, UNSORTED_ROWS)) add({ kind: 'unsorted', name: files.length === 1 ? files[0]!.slice(files[0]!.lastIndexOf('/') + 1) : `${files.length} files`, does: '', under: null, says: [], isPlan: false, why: null, files, alsoReads: [], sources: [] })
  }
  for (const own of owners.values()) for (const [i, places] of placesByOwner(own)) findings[i] = { ...findings[i]!, code: { ...findings[i]!.code!, places: shownPlaces(places) } }
  return { findings, found }
}

/** Files in at most `max` groups: by their folder, the smaller ones by the folder above it, and so on. */
export function byFolder(files: readonly string[], max: number): string[][] {
  if (files.length === 0) return []
  const deepest = Math.max(...files.map((f) => f.split('/').length - 1))
  for (let depth = deepest; depth > 0; depth--) {
    const groups = Map.groupBy(files, (f) => f.split('/').slice(0, -1).slice(0, depth).join('/'))
    if (groups.size <= max) return [...groups.values()]
  }
  return [[...files]]
}

/** The names of all folders of the code, as they stand there; those in many places first. */
export function folderNames(files: Iterable<string>): string[] {
  const folders = new Set<string>()
  for (const f of files) for (let at = f.lastIndexOf('/'); at > 0; at = f.lastIndexOf('/', at - 1)) {
    const folder = f.slice(0, at)
    if (folders.has(folder)) break
    folders.add(folder)
  }
  const counts = new Map<string, number>()
  for (const folder of folders) {
    const name = folder.slice(folder.lastIndexOf('/') + 1)
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([name]) => name)
}

/**
 * The findings that have no place in a tree. One of a document may be nowhere: what it says may be no feature of this product. Of a product
 * without code (`isNew`) the documents are all that there is: what they ask for is in the tree, or left out with a reason.
 */
export function withoutPlace(tree: TreeAnswer, findings: readonly TreeFinding[], isNew = false): TreeFinding[] {
  const placed = new Set([...tree.features, ...tree.shared, ...tree.leftOut].flatMap((e) => e.from))
  return findings.filter((f) => (isNew ? f.kind === 'feature' : f.code !== null && f.code.files > 0) && !placed.has(f.id))
}

/**
 * A tree as it is written when nobody is asked any more: each page of the project is in it, with the name that people gave it, the letters
 * of its numbers and the place where it stands; and a feature whose name is still a folder's, a path, a piece of code or another feature's has one from its sentence.
 * `toldOn`: of a second run the page that speaks most of a finding which is as it was (`toldPages`).
 */
export function finishedTree(tree: TreeAnswer, pages: readonly TreePage[], folders: ReadonlySet<string>, toldOn: ReadonlyMap<string, string> = new Map()): TreeAnswer {
  const known = new Map(pages.map((p) => [p.key, p.name]))
  const about = new Map(pages.flatMap((p) => (p.about ? [[p.key, p.about] as const] : [])))
  const named = withPagesTold(withPagesByName(tree.features, pages), pages, toldOn).map((f): TreeFeature => (f.page !== null && known.has(f.page) ? { ...f, name: known.get(f.page)! } : f))
  const faults = new Map(faultyNames(named, folders).map((f) => [f.code, f.fault]))
  const used = new Set(named.map((f) => f.name))
  const features = named.map((f): TreeFeature => {
    const fault = faults.get(f.code)
    // a word such as "service" may be the customer's: it was asked about, and it stayed
    if (fault === undefined || fault === 'layer') return f
    const name = fromSentence(f.does, folders) ?? f.name
    const free = used.has(name) ? `${name} (${f.code})` : name
    used.add(free)
    return { ...f, name: free.slice(0, PRODUCT_TREE_LIMITS.nameChars) }
  })
  const there = new Set(features.flatMap((f) => f.page ?? []))
  const missing = pages.filter((p) => !there.has(p.key))
  const codes = treeCodes(missing.map((p) => ({ code: '', name: p.name, parent: null })), features.map((f) => f.code))
  const all = [...features, ...missing.map((p, i): TreeFeature => ({ code: codes[i]!, name: p.name, does: '', under: null, from: [], alsoReads: [], page: p.key, differs: [] }))]
  // the code of a page is there, also when what was found of it stands in the tree under another name, as written already
  const toldBy = Map.groupBy(toldOn.keys(), (id) => toldOn.get(id)!)
  const withCode = all.map((f) => (f.page !== null && f.from.length === 0 && toldBy.has(f.page) ? { ...f, alsoReads: [...new Set([...f.alsoReads, ...toldBy.get(f.page)!])] } : f))
  return { ...tree, features: pagesInPlace(withCode.map((f) => (f.does === '' && f.page !== null ? { ...f, does: about.get(f.page) ?? '' } : f)), pages) }
}

/** WLK-3: a feature with the name of a page that the tree does not have is that page: the answer forgot to say so. */
function withPagesByName(features: readonly TreeFeature[], pages: readonly TreePage[]): TreeFeature[] {
  const there = new Set(features.flatMap((f) => f.page ?? []))
  const missing = new Map(pages.flatMap((p) => (there.has(p.key) ? [] : [[plainName(p.name), p.key] as const])))
  return features.map((f) => {
    const page = f.page === null ? missing.get(plainName(f.name)) : undefined
    if (page === undefined) return f
    missing.delete(plainName(f.name))
    return { ...f, page }
  })
}

/**
 * The same for a page that a person gave another name: a feature is that page when the page speaks of all that was found of it. Only one with something
 * new below it, which is written anew else, under the name that the person changed; without that it is left out as written already (`writtenBefore`).
 */
function withPagesTold(features: readonly TreeFeature[], pages: readonly TreePage[], toldOn: ReadonlyMap<string, string>): TreeFeature[] {
  if (toldOn.size === 0) return [...features]
  const there = new Set(features.flatMap((f) => f.page ?? []))
  const missing = new Set(pages.flatMap((p) => (there.has(p.key) ? [] : [p.key])))
  const below = Map.groupBy(features, (f) => f.under)
  const isTold = (f: TreeFeature): boolean => f.page === null && f.from.every((id) => toldOn.has(id)) && (below.get(f.code) ?? []).every(isTold)
  return features.map((f) => {
    const on = new Set(f.from.map((id) => toldOn.get(id)))
    const [page] = on
    if (f.page !== null || on.size !== 1 || page === undefined || !missing.has(page) || isTold(f)) return f
    missing.delete(page)
    return { ...f, page }
  })
}

/**
 * WHL-7: the pages of the project stand in the tree as they stand in the project: one below the other, in their order, each with the
 * letters of its numbers. What the agent found besides stays below the page or the feature where it put it, behind the pages, and its
 * code follows. A heading that only held pages is gone with them. `features`: every page of `pages` is there once.
 */
function pagesInPlace(features: readonly TreeFeature[], pages: readonly TreePage[]): TreeFeature[] {
  const order = new Map(pages.map((p, i) => [p.key, i]))
  const pageOf = (f: TreeFeature): TreePage | undefined => (f.page === null ? undefined : pages[order.get(f.page) ?? -1])
  if (!features.some((f) => pageOf(f)?.under !== undefined)) return [...features]
  const known = features.toSorted((a, b) => (order.get(a.page ?? '') ?? Infinity) - (order.get(b.page ?? '') ?? Infinity) || 0)
  const indexOf = new Map(known.map((f, i) => [f.code, i]))
  const byPage = new Map(known.flatMap((f, i) => (f.page === null ? [] : [[f.page, i] as const])))
  const aboveOf = (f: TreeFeature): number | null => {
    const under = pageOf(f)?.under
    return under === undefined ? (f.under === null ? null : (indexOf.get(f.under) ?? null)) : under === null ? null : (byPage.get(under) ?? null)
  }
  const above = known.map(aboveOf)
  const had = new Set(known.flatMap((f) => (f.under === null ? [] : [f.under])))
  // the last ones first: a heading that held only such headings goes as well
  const gone = new Set<number>()
  for (let isMore = true; isMore; ) {
    const holds = new Set(above.filter((a, i) => a !== null && !gone.has(i)))
    const empty = known.findIndex((f, i) => !gone.has(i) && f.page === null && f.from.length === 0 && had.has(f.code) && !holds.has(i))
    isMore = empty >= 0
    if (isMore) gone.add(empty)
  }
  const kept = known.flatMap((f, i) => (gone.has(i) ? [] : [i]))
  const at = new Map(kept.map((i, n) => [i, n]))
  const parents = treeParents(kept.map((i) => (above[i] === null ? null : at.get(above[i]!)!)))
  const letters = new Map<string, number>()
  for (const [n, i] of kept.entries()) {
    const code = pageOf(known[i]!)?.code
    if (code && ID_PREFIX_REGEX.test(code) && !letters.has(code)) letters.set(code, n)
  }
  const codes = treeCodes(kept.map((i, n) => {
    const own = pageOf(known[i]!)?.code
    const isFixed = !!own && letters.get(own) === n
    const { code, name } = known[i]!
    // at the top only its own part is left of a code that began with another one
    return { code: isFixed ? own : parents[n] === null ? code.slice(code.lastIndexOf('-') + 1) : code, name, parent: parents[n]!, isFixed }
  }))
  return inOrder(kept.map((i, n) => ({ ...known[i]!, code: codes[n]!, under: parents[n] === null ? null : codes[parents[n]!]! })))
}

/** The beginning of a sentence as a name: up to its first pause, at most eight words. */
function fromSentence(does: string, folders: ReadonlySet<string>): string | null {
  const words = (does.split(/[,;:.–—(]/)[0] ?? '').trim().split(/\s+/).filter(Boolean)
  if (words.length < 2) return null
  const name = words.slice(0, 8).join(' ')
  return nameFault(name, folders) === null ? name : null
}
