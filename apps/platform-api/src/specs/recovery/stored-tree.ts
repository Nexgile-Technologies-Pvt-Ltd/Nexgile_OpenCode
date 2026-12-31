/**
 * WHL-1: the tree that the agents made as the run keeps it and a person changes and approves it (WHL-2, tree-store.ts): the
 * features one below the other with ids and codes, their places with the names of the repositories, their sources as what they
 * are, and what differs in a few words. Pure.
 *
 * The lists of a feature hold so much as its page can show. A list that is longer keeps what has the most files; the numbers
 * of files stay whole.
 */
import { RECOVERY_TREE_LIMITS, type RecoverySourceKind, type RecoveryTreeLeftOut, type RecoveryTreePlace, type RecoveryTreeRead, type RecoveryTreeShared } from '@nexgile/platform-client'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import type { TreeQuestion } from '@nexgile/spec-model/product-reading'
import { treeOfDraft, type DraftFeature, type ProductDifference, type ProductFeature, type ProductSource } from '@nexgile/spec-model/product-tree'
import type { WrittenTree } from './reading-tree.ts'
import type { TreeQuestionRow } from './tree-store.ts'
import type { PlacedFeature, PlacedLeftOut, PlacedPath } from './tree-places.ts'

const L = RECOVERY_TREE_LIMITS
const SHORT_CHARS = 120

export interface StoredTree {
  features: ProductFeature[]
  read: RecoveryTreeRead[]
  leftOut: RecoveryTreeLeftOut[]
  shared: RecoveryTreeShared[]
  questions?: TreeQuestionRow[]
  needs?: string[]
}

export interface StoredTreeContext {
  /** The names of the repositories by their connections. */
  names: ReadonlyMap<string, string>
  /** What the files of Knowledge are, by their ids; one that is not here is not named. */
  sources: ReadonlyMap<string, { kind: RecoverySourceKind; title: string }>
  /** WLK-3: the features that pages tell of already, by their codes, with the titles of these pages (written-before.ts). */
  already?: ReadonlyMap<string, readonly string[]>
  /** Those that a person left out of the last tree, with their reason. */
  dropped?: ReadonlyMap<string, string | null>
  /** What differs of a feature and was there when its page was written, by its place in the list. */
  known?: ReadonlyMap<string, ReadonlySet<number>>
  newId(): string
  language?: SpecLanguage
}

const cut = (s: string, max: number): string => {
  const chars = [...s]
  return s.length <= max ? s : `${chars.slice(0, Math.max(1, max - 1 - (s.length - chars.length))).join('').trimEnd()}…`
}

function storedPlaces(places: readonly PlacedPath[], names: ReadonlyMap<string, string>): RecoveryTreePlace[] {
  const own = places.filter((p) => !p.alsoRead)
  const kept = own.length <= L.places ? own : own.toSorted((a, b) => b.files - a.files).slice(0, L.places)
  return [...kept, ...places.filter((p) => p.alsoRead)].slice(0, L.places).map((p) => ({ repositoryId: p.repositoryId, repository: cut(names.get(p.repositoryId) || '?', 300), path: p.path, files: p.files, ...(p.alsoRead ? { alsoRead: true as const } : {}) }))
}

/** What is no feature, as the run keeps it. */
export const storedLeftOut = (rows: readonly PlacedLeftOut[], names: ReadonlyMap<string, string>): RecoveryTreeLeftOut[] => rows.slice(0, L.leftOut).map((o) => ({ why: o.why, text: o.text, ...(o.kind ? { kind: o.kind } : {}), files: o.files, places: storedPlaces(o.places, names) }))
/** The same rows, to make a tree with. */
export const placedLeftOut = (rows: readonly RecoveryTreeLeftOut[]): PlacedLeftOut[] => rows.map((o) => ({ ...o, places: o.places.flatMap((p): PlacedPath[] => (p.repositoryId === null ? [] : [{ repositoryId: p.repositoryId, path: p.path, files: p.files }])) }))

export function storedTree(tree: WrittenTree & { pageOf: ReadonlyMap<string, string> }, ctx: StoredTreeContext): StoredTree {
  const placesOf = (places: readonly PlacedPath[]) => storedPlaces(places, ctx.names)
  const sourcesOf = (f: PlacedFeature): ProductSource[] => f.sources.flatMap((s): ProductSource[] => {
    if (s.kind !== 'knowledge') return [{ kind: s.kind, fileId: null, ...(s.kind === 'page' ? { documentId: s.id } : {}), title: cut(s.title, 300), at: null }]
    const file = ctx.sources.get(s.id)
    return file ? [{ kind: file.kind, fileId: s.id, title: cut(file.title, 300), at: null }] : []
  }).slice(0, L.sources)
  const differenceOf = (d: PlacedFeature['differs'][number], isKnown: boolean): ProductDifference => {
    const between = [d.a, d.b].filter((x): x is string => x !== null && x !== '')
    return { kind: d.kind, short: cut(d.short || d.text, SHORT_CHARS), text: cut(between.length > 0 ? `${d.text} (${between.join('; ')})` : d.text, 1_000), ...(d.notBuilt ? { notBuilt: true as const } : {}), ...(isKnown ? { known: true as const } : {}) }
  }
  const below = Map.groupBy(tree.features, (f) => f.under)
  const draftOf = (f: PlacedFeature): DraftFeature => ({
    code: f.code,
    name: f.name,
    sentence: f.sentence,
    places: placesOf(f.places),
    sources: sourcesOf(f),
    differences: f.differs.slice(0, L.differences).map((d, i) => differenceOf(d, ctx.known?.get(f.code)?.has(i) ?? false)),
    files: f.files,
    documentId: f.page === null ? null : (tree.pageOf.get(f.page) ?? null),
    ...(f.later ? { later: true as const } : {}),
    ...(f.idea === undefined ? {} : { idea: cut(f.idea, L.ideaChars) }),
    ...(f.requirements === undefined ? {} : { requirements: f.requirements }),
    ...(ctx.already?.has(f.code) ? { state: 'left_out' as const, reason: cut(ctx.already.get(f.code)!.join(', '), L.reasonChars) || null } : {}),
    ...(ctx.dropped?.has(f.code) ? { state: 'left_out' as const, reason: ctx.dropped.get(f.code)!, isLeftByPerson: true as const } : {}),
    parts: (below.get(f.code) ?? []).map(draftOf),
  })
  const features = treeOfDraft((below.get(null) ?? []).map(draftOf), { newId: ctx.newId, limits: { ...L }, ...(ctx.language ? { language: ctx.language } : {}) })
  const idOf = new Map(features.map((f) => [f.code, f.id]))
  const optionOf = (a: TreeQuestion['answers'][number]): TreeQuestionRow['options'][number] => {
    const wants = (a.wants ?? []).flatMap((code) => idOf.get(code) ?? []).slice(0, L.answerWants)
    return { label: cut(a.say, L.answerSayChars), pro: cut(a.pro, L.sentenceChars), con: cut(a.con, L.sentenceChars), ...(wants.length > 0 ? { wants } : {}) }
  }
  return {
    features,
    read: tree.read.slice(0, L.read),
    leftOut: storedLeftOut(tree.leftOut, ctx.names),
    shared: tree.shared.slice(0, L.shared).map((s) => ({ name: s.name, sentence: s.sentence, files: s.files, places: placesOf(s.places) })),
    ...(tree.questions?.length
      ? { questions: tree.questions.slice(0, L.questions).map((q, i): TreeQuestionRow => ({ id: `q${i + 1}`, text: cut(q.ask, L.questionChars), why: cut(q.why, L.sentenceChars), options: q.answers.slice(0, L.answers).map(optionOf), recommended: q.recommended, answer: null })) }
      : {}),
    ...(tree.needs?.length ? { needs: tree.needs.slice(0, L.needs).map((n) => cut(n, L.questionChars)) } : {}),
  }
}
