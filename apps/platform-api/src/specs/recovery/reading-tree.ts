/**
 * WHL-1: from the pieces of a reading that are over to the tree that is written (docs/specs/recovery-runs.md, "The tree"):
 * what the agent of the tree is asked, what it is asked once more, and what is written at the end. Pure: the rows go in, and
 * what to do next comes out, so that a run goes on after any stop from what is stored.
 */
import type { RecoveryTreeRead } from '@nexgile/platform-client'
import { comparedFeatures, comparedTogether, faultyNames, heldApart, oneSided, plainName, type FaultyName, type ComparedFeature, type HeldApart, type OneSided, type TreeAnswer, type TreeFinding, type TreePage, withDiffers } from '@nexgile/spec-model/product-reading'
import type { ReadingRow } from './reading-store.ts'
import { thingsOfPages, type ProjectPage } from './planned-pages.ts'
import { findingsOf, finishedTree, folderNames, withoutPlace, type ReadPart } from './tree-findings.ts'
import { placeFiles, type FoundThing, type PlacedLeftOut, type PlacedTree } from './tree-places.ts'

/** Rounds in which the tree is asked once more. */
export const REPAIR_ROUNDS = 2
/** What one agent compares: features, and characters of what was found of them. */
export const COMPARED_TOGETHER = { features: 5, chars: 8_000 } as const
/** Findings of one such round. */
const WITHOUT_MAX = 200
/** Features of the first round that may be several. */
export const APART_MAX = 60
/** What the last round holds side by side: features that only documents describe, and findings of features that only the code has. */
export const ONE_SIDED = { features: 60, findings: 400 } as const
/** Names of folders that the prompt lists. */
const FOLDERS_SHOWN = 250

/** Why nobody may see a repository any more: nothing of it stays in the tree, also not what others found there before. */
const GONE: ReadonlySet<string> = new Set(['no_access', 'repository_removed'])

/** A page that the project had when the tree was asked for. */
export interface KnownPage extends TreePage {
  /** The feature document. */
  id: string
}

export interface ReadProduct {
  findings: TreeFinding[]
  found: FoundThing[]
  /** The code of each repository that is in the tree. */
  repositories: Array<{ repositoryId: string; code: string[] }>
  /** Repositories that nobody may open any more. */
  gone: Map<string, string>
  /** The names of the folders, for the prompt, and all of them in plain letters, for the check. */
  folders: string[]
  plainFolders: Set<string>
  /** WHL-7: nothing of the product is built, and documents are all that was read. */
  isNew: boolean
}

const isPart = (r: ReadingRow): boolean => r.kind === 'code' || r.kind === 'documents'

/** What the parts of a run found. `names`: of the repositories. */
export function readProduct(readings: readonly ReadingRow[], names: ReadonlyMap<string, string>): ReadProduct {
  const gone = new Map(readings.flatMap((r) => (r.kind === 'code' && r.error !== null && GONE.has(r.error) ? [[r.repositoryId!, r.error] as const] : [])))
  const parts = readings.filter((r) => isPart(r) && !(r.repositoryId !== null && gone.has(r.repositoryId)))
  const code = new Map<string, string[]>()
  for (const p of parts) {
    if (p.repositoryId === null) continue
    const list = code.get(p.repositoryId) ?? []
    list.push(...(p.part.files ?? []), ...(p.part.rest ?? []))
    code.set(p.repositoryId, list)
  }
  const shown = new Map([...names].filter(([id]) => code.has(id)))
  const { findings, found } = findingsOf(parts.map((p): ReadPart => ({ position: p.position, repositoryId: p.repositoryId, files: p.part.files ?? [], findings: p.answer?.findings ?? null })), shown)
  const folders = folderNames([...code.values()].flat())
  return { findings, found, repositories: [...code].map(([repositoryId, files]) => ({ repositoryId, code: files })), gone, folders: folders.slice(0, FOLDERS_SHOWN), plainFolders: new Set(folders.map(plainName)), isNew: readings.every((r) => r.kind !== 'code') }
}

/** The part whose reader said it: the letters of its id (`lettersOfPart`). */
const partOfFinding = (id: string): string => id.replace(/\d+$/, '')

/** The last tree of a run's readings; null while there is none. */
export const lastTree = (readings: readonly ReadingRow[]): TreeAnswer | null => readings.findLast((r) => r.state === 'done' && r.answer?.tree)?.answer?.tree ?? null

/** Those of them that stand in the tree with code: what they require is held against it. */
export function pagesWithCode(readings: readonly ReadingRow[]): Array<KnownPage & { feature: string }> {
  const code = new Map((lastTree(readings)?.features ?? []).flatMap((f) => (f.page !== null && f.from.length + f.alsoReads.length > 0 ? [[f.page, f.code] as const] : [])))
  return pagesOfTree(readings).flatMap((p) => (code.has(p.key) ? [{ ...p, feature: code.get(p.key)! }] : []))
}

/** The pages that the project had when the tree was asked for, with their keys. */
export const pagesOfTree = (readings: readonly ReadingRow[]): KnownPage[] => readings.find((r) => r.kind === 'tree')?.part.pages ?? []

export interface ToRepair {
  names: FaultyName[]
  without: TreeFinding[]
  apart: HeldApart[]
  oneSided: OneSided | null
}

/**
 * What is still wrong with a tree. A word that may be a customer's ("service") is asked about in the first round only, and so
 * is what one reader held apart and the tree has in one feature: the answer may be that it is one. Whether a chapter and some code are
 * the same feature is asked once: by itself when nothing else is, else in the last round.
 */
export function toRepair(readings: readonly ReadingRow[], product: Asked, round: number): ToRepair | null {
  const tree = lastTree(readings)
  if (!tree) return null
  const names = faultyNames(tree.features, product.plainFolders).filter((n) => round === 1 || n.fault !== 'layer')
  const without = withoutPlace(tree, product.findings, product.isNew).slice(0, WITHOUT_MAX)
  // a reader of documents writes the same thing once for each of them: only what one document holds apart is two things
  const documentOf = new Map(product.isNew ? product.findings.map((f) => [f.id, f.document ?? '']) : [])
  const apart = round === 1 ? heldApart(tree, product.findings, (id) => `${partOfFinding(id)}:${documentOf.get(id) ?? ''}`).slice(0, APART_MAX) : []
  const others = names.length + without.length + apart.length
  const wasAsked = round > 1 && !!toRepair(readings.filter((r) => r.kind === 'tree'), product, 1)?.oneSided
  const sides = !wasAsked && (others === 0 || round === REPAIR_ROUNDS) ? oneSided(tree, product.findings, ONE_SIDED) : null
  return others === 0 && !sides ? null : { names, without, apart, oneSided: sides }
}

/** What the pages of the project require, by their keys (planned-pages.ts). */
export type RequiredByPages = ReadonlyMap<string, readonly TreeFinding[]>

/** What is asked about a tree depends on this of what was read. */
type Asked = Pick<ReadProduct, 'findings' | 'plainFolders'> & Partial<Pick<ReadProduct, 'isNew'>>

/** WHL-7: whether the comparison is what may come next: the tree is there, and nobody works. Then it is asked what the pages of the project require. */
export const isBeforeCompare = (readings: readonly ReadingRow[]): boolean =>
  readings.some((r) => r.kind === 'code') && readings.every((r) => r.kind !== 'compare' && (r.state === 'done' || r.state === 'failed')) && lastTree(readings) !== null

/** What a run's reading does next. */
export type NextStep =
  | { do: 'work'; waiting: ReadingRow[] }
  | { do: 'wait' }
  | { do: 'add'; kind: 'tree' | 'repair' }
  /** For each piece the features that it compares. */
  | { do: 'compare'; features: string[][] }
  | { do: 'write'; tree: TreeAnswer }

export function nextStep(readings: readonly ReadingRow[], product: () => Asked, required: RequiredByPages = new Map()): NextStep {
  const waiting = readings.filter((r) => r.state === 'waiting')
  if (waiting.length > 0) return { do: 'work', waiting }
  if (readings.some((r) => r.state === 'running')) return { do: 'wait' }
  const tree = lastTree(readings)
  if (!tree) return { do: 'add', kind: 'tree' }
  const rounds = readings.filter((r) => r.kind === 'repair').length
  const compared = readings.filter((r) => r.kind === 'compare')
  if (compared.length > 0) return { do: 'write', tree: withDiffers(tree, Object.assign({}, ...compared.map((r) => r.answer?.differs ?? {}))) }
  const read = product()
  const { findings } = read
  if (rounds < REPAIR_ROUNDS && toRepair(readings, read, rounds + 1)) return { do: 'add', kind: 'repair' }
  const together = comparedTogether(comparedFeatures(tree, findings, required), COMPARED_TOGETHER)
  return together.length > 0 ? { do: 'compare', features: together.map((list) => list.map((f) => f.code)) } : { do: 'write', tree }
}

/** The features of a comparison as its agent sees them. */
export const comparedOf = (tree: TreeAnswer, product: Pick<ReadProduct, 'findings'>, codes: readonly string[], required: RequiredByPages = new Map()): ComparedFeature[] => comparedFeatures(tree, product.findings, required).filter((f) => codes.includes(f.code))

export interface WrittenTree extends PlacedTree, Pick<TreeAnswer, 'questions' | 'needs'> {
  read: RecoveryTreeRead[]
}

/**
 * WLK-2: the files of Knowledge that are about another product, as the agent of the tree saw it. A file of which one thing stands beside code in a feature,
 * or on a page of the project, is about this one, whatever it says of the rest.
 */
export function filesOfOthers(tree: TreeAnswer, product: Pick<ReadProduct, 'found'>): Map<string, { name: string; why: string }> {
  const filesOf = new Map(product.found.map((f) => [f.id, f.sources.flatMap((s) => (s.kind === 'knowledge' ? [s.id] : []))]))
  const isCode = new Set(product.found.flatMap((f) => (f.code ? [f.id] : [])))
  const own = new Set(tree.features.flatMap((f) => (f.page !== null || f.from.some((id) => isCode.has(id)) ? f.from.flatMap((id) => filesOf.get(id) ?? []) : [])))
  const out = new Map<string, { name: string; why: string }>()
  for (const o of tree.otherProduct ?? []) for (const id of o.from) for (const file of filesOf.get(id) ?? []) if (!own.has(file) && !out.has(file)) out.set(file, { name: o.name, why: o.why })
  return out
}

/** The tree as it is written. `before`: what the plan wrote down of the reading; `pages`: the pages that the project has now; `toldOn`: see `finishedTree`. */
export function writtenTree(tree: TreeAnswer, product: ReadProduct, before: { read: readonly RecoveryTreeRead[]; leftOut: readonly PlacedLeftOut[] }, pages: readonly KnownPage[], toldOn?: ReadonlyMap<string, string>): WrittenTree & { pageOf: Map<string, string> } {
  // a page that is gone meanwhile is a feature like any other, and one that is new is in the tree as well
  const finished = finishedTree(tree, pages, product.plainFolders, toldOn)
  const live = new Set(pages.map((p) => p.key))
  const features = finished.features.map((f) => (f.page !== null && !live.has(f.page) ? { ...f, page: null } : f))
  const leftOut = before.leftOut.flatMap((row): PlacedLeftOut[] => {
    // the files of a repository that nobody may open any more are not counted
    const places = row.places.filter((p) => !product.gone.has(p.repositoryId))
    return places.length === row.places.length ? [row] : places.length === 0 ? [] : [{ ...row, places, files: places.reduce((n, p) => n + p.files, 0) }]
  })
  // what rested on a page that is gone goes with it
  const things = thingsOfPages(features.flatMap((f) => f.differs.flatMap((d) => [d.a, d.b])), pages)
  const known = new Set([...product.found, ...things].map((x) => x.id))
  const isThere = (id: string | null) => id === null || known.has(id)
  const placed = placeFiles({ ...finished, features: features.map((f) => (f.differs.every((d) => isThere(d.a) && isThere(d.b)) ? f : { ...f, differs: f.differs.filter((d) => isThere(d.a) && isThere(d.b)) })) }, [...product.found, ...things], product.repositories, leftOut)
  const others = filesOfOthers(tree, product)
  const read = before.read.map((r): RecoveryTreeRead => {
    const other = r.kind === 'knowledge' && r.id !== null ? others.get(r.id) : undefined
    if (other) return { ...r, otherProduct: { ...other, isUsed: false } }
    const why = r.kind === 'repository' && r.id !== null ? product.gone.get(r.id) : undefined
    return why === undefined ? r : { ...r, files: 0, read: 0, why: why === 'no_access' ? 'no_access' : 'failed' }
  })
  return { ...placed, read, ...(tree.questions ? { questions: tree.questions } : {}), ...(tree.needs ? { needs: tree.needs } : {}), pageOf: new Map(pages.map((p) => [p.key, p.id])) }
}

/** The files of Knowledge that a reader names. */
export const knowledgeIn = (product: Pick<ReadProduct, 'found'>): string[] => [...new Set(product.found.flatMap((f) => f.sources.flatMap((s) => (s.kind === 'knowledge' ? [s.id] : []))))]

/** Pages with the keys of the prompt: those that were there keep theirs. */
export function keyedPages(now: readonly ProjectPage[], before: ReadonlyArray<Pick<KnownPage, 'key' | 'id'>> = []): KnownPage[] {
  const known = new Map(before.map((p) => [p.id, p.key]))
  let last = Math.max(0, ...before.map((p) => Number(p.key.slice(1))))
  const keys = new Map(now.map((p) => [p.id, known.get(p.id) ?? `P${++last}`]))
  return now.map(({ parentId, ...p }) => ({ ...p, key: keys.get(p.id)!, under: parentId === null ? null : (keys.get(parentId) ?? null) }))
}
