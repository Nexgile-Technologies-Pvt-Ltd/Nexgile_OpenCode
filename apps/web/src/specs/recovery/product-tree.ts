/**
 * WHL-2: what the page of the product's tree works out for itself (docs/specs/recovery-runs.md#the-tree-of-the-product): the rows that
 * show, what a key or a drop asks for, which branches somebody chose to write first, and the numbers in words. No React.
 *
 * A change is made in the page at once with the function by which the service makes it (`changeTree`), and `ProductTreeStore`
 * sends it. What the page cannot know is only the id of a new feature: until the answer comes it has one of the page's own.
 */
import { RECOVERY_LIMITS, RECOVERY_TREE_LIMITS, type RecoveryFeature, type RecoveryFeatureChange, type RecoveryNoFeatureReason, type RecoveryRun, type RecoveryTree, type RecoveryTreeFeatureChange, type RecoveryTreeLeftOut, type RecoveryTreeQuestion, type RecoveryTreeRead, type RecoveryTreeRefusal, type RecoveryTreeSource, type RecoveryUnreadKind } from '@nexgile/platform-client'
import { branchOf, builtOf, changeTree, chosenBranches, familiesWithin, partsOf, treeEstimate, type BuiltState, type ProductTreeContext, type ProductTreeEstimate, type ProductTreeRefusal } from '@nexgile/spec-model/product-tree'
import { formatDay, formatDollars, formatMonth, formatNumber, lowerCase } from '../../format'
import { reasonOf } from '../../shell/errors'
import { budgetOffered } from '../old-specs/model'
import { recoveryProblem, type RecoveryProblem } from './model'

const L = RECOVERY_TREE_LIMITS
const LIMITS: ProductTreeContext['limits'] = { features: L.features, levels: L.levels, sentenceChars: L.sentenceChars, places: L.places, sources: L.sources, differences: L.differences }

type T = (key: string, values?: Record<string, unknown>) => string
export type ModelChoice = RecoveryTree['model']

/** A person is asked whether the tree is right: before anything is written, and again when only a part of it is. */
export const asksForTree = (run: Pick<RecoveryRun, 'state' | 'pause' | 'treeVersion'>): boolean => run.treeVersion !== undefined && (run.state === 'planned' || (run.state === 'paused' && run.pause === 'part'))

// ---- changes ----

const OWN_ID = 'new:'
/** The service has not said yet which id it has: nothing can be done with it until then. */
export const isUnsent = (id: string | null): boolean => id?.startsWith(OWN_ID) === true

/** What one press changes: all of it or nothing, and taken back in one step. `key`: of the request that sends it. */
export interface SentChange {
  key: string
  changes: readonly RecoveryTreeFeatureChange[]
}

/** The features after a press, as the service will have them. */
export function changed(features: readonly RecoveryFeature[], { key, changes }: SentChange): { ok: true; features: RecoveryFeature[] } | { ok: false; reason: ProductTreeRefusal } {
  let [made, now] = [0, [...features]]
  for (const change of changes) {
    const next = changeTree(now, change, { by: 'person', newId: () => `${OWN_ID}${key}:${++made}`, limits: LIMITS })
    if (!next.ok) return next
    now = next.features
  }
  return { ok: true, features: now }
}

/** The features with every change that is on its way. One that does not fit any more is left out here, and refused by the service. */
export const withChanges = (features: readonly RecoveryFeature[], changes: readonly SentChange[]): RecoveryFeature[] =>
  changes.reduce<RecoveryFeature[]>((now, sent) => {
    const next = changed(now, sent)
    return next.ok ? next.features : now
  }, [...features])

/** The same change of the features as they are now: for somebody who read what another person did meanwhile, and still wants it. */
export function again(change: RecoveryTreeFeatureChange, features: readonly RecoveryFeature[]): RecoveryTreeFeatureChange {
  if (change.do === 'add') return change
  const versionOf = (id: string, was: number) => features.find((f) => f.id === id)?.version ?? was
  const own = { ...change, version: versionOf(change.id, change.version) }
  return own.do === 'join' ? { ...own, intoVersion: versionOf(own.into, own.intoVersion) } : own
}

/** Everything that was asked for is so already, because another person did the same. */
export const isAsAsked = (features: readonly RecoveryFeature[], sent: readonly SentChange[]): boolean =>
  sent.every(({ key, changes }) => {
    const next = changed(features, { key, changes: changes.map((change) => again(change, features)) })
    return next.ok && next.features.length === features.length && next.features.every((f, i) => f === features[i])
  })

const REFUSAL_KEYS = {
  tree_missing: 'specs.recovery.tree.refused.missing',
  tree_approved: 'specs.recovery.tree.refused.approved',
  tree_feature_gone: 'specs.recovery.tree.refused.gone',
  tree_cycle: 'specs.features.tree.refused.cycle',
  tree_too_deep: 'specs.features.tree.refused.tooDeep',
  tree_too_many: 'specs.recovery.tree.refused.tooMany',
  tree_code_taken: 'specs.recovery.tree.refused.codeTaken',
  tree_parent_left_out: 'specs.recovery.tree.refused.parentLeftOut',
  tree_two_pages: 'specs.recovery.tree.refused.twoPages',
  tree_place_gone: 'specs.recovery.tree.refused.placeGone',
  tree_document_gone: 'specs.recovery.tree.refused.documentGone',
  tree_nothing: 'specs.recovery.tree.refused.nothing',
  tree_no_change: 'specs.recovery.tree.refused.noChange',
  tree_asked: 'specs.recovery.tree.refused.asked',
  tree_question_gone: 'specs.recovery.tree.refused.questionGone',
  tree_question_answered: 'specs.recovery.tree.refused.questionAnswered',
} as const satisfies Record<RecoveryTreeRefusal, string>
/** Refusals that say something of the change itself, and not that the tree is another one by now. */
const NOT_STALE: ReadonlySet<string> = new Set<RecoveryTreeRefusal>(['tree_cycle', 'tree_too_deep', 'tree_too_many', 'tree_code_taken', 'tree_two_pages', 'tree_nothing'])

const LOCAL_REASONS: Record<Exclude<ProductTreeRefusal, 'version'>, RecoveryTreeRefusal> = {
  gone: 'tree_feature_gone',
  approved: 'tree_approved',
  cycle: 'tree_cycle',
  too_deep: 'tree_too_deep',
  too_many: 'tree_too_many',
  code_taken: 'tree_code_taken',
  parent_left_out: 'tree_parent_left_out',
  two_pages: 'tree_two_pages',
  place_gone: 'tree_place_gone',
  no_change: 'tree_no_change',
}
const refusal = (reason: RecoveryTreeRefusal): RecoveryProblem => ({
  key: REFUSAL_KEYS[reason],
  values: { max: reason === 'tree_too_deep' ? L.levels : formatNumber(L.features) },
  ...(NOT_STALE.has(reason) ? {} : { stale: true }),
})
/** Why the page does not even send a change. */
export const localProblem = (reason: ProductTreeRefusal): RecoveryProblem => (reason === 'version' ? { key: 'specs.recovery.tree.refused.changed', stale: true } : refusal(LOCAL_REASONS[reason]))

/** Why a change cannot be made; null: it can. */
export function refusedBefore(features: readonly RecoveryFeature[], change: RecoveryTreeFeatureChange): RecoveryProblem | null {
  const made = changed(features, { key: '', changes: [change] })
  return made.ok ? null : localProblem(made.reason)
}

export function treeProblem(error: unknown): RecoveryProblem {
  const reason = reasonOf(error)
  if (reason && Object.hasOwn(REFUSAL_KEYS, reason)) return refusal(reason as RecoveryTreeRefusal)
  const problem = recoveryProblem(error)
  return problem.key === 'specs.recovery.errors.changed' ? { ...problem, key: 'specs.recovery.tree.refused.changed' } : problem
}

// ---- the rows ----

export interface TreeRow {
  feature: RecoveryFeature
  /** From 1. */
  level: number
  posinset: number
  setsize: number
  /** Everything under it that is in. */
  parts: number
  isOpen: boolean
}

/** What shows of the tree: the features that are in, without what is under a closed one. Those that are left out stand in a box of their own. */
export function treeRows(features: readonly RecoveryFeature[], closed: ReadonlySet<string>): TreeRow[] {
  const parts = partsOf(features.filter((f) => f.state === 'in'))
  const counts = new Map<string, number>()
  const count = (id: string): number => {
    const known = counts.get(id)
    if (known !== undefined) return known
    const all = (parts.get(id) ?? []).reduce((n, f) => n + 1 + count(f.id), 0)
    counts.set(id, all)
    return all
  }
  const rows: TreeRow[] = []
  const add = (list: readonly RecoveryFeature[] | undefined, level: number) =>
    list?.forEach((feature, i) => {
      const under = count(feature.id)
      const isOpen = under > 0 && !closed.has(feature.id)
      rows.push({ feature, level, posinset: i + 1, setsize: list.length, parts: under, isOpen })
      if (isOpen) add(parts.get(feature.id), level + 1)
    })
  add(parts.get(null), 1)
  return rows
}

/** "9 features and 14 parts". */
export function treeSize(features: readonly RecoveryFeature[]): { features: number; parts: number } {
  const inside = features.filter((f) => f.state === 'in')
  const tops = inside.filter((f) => f.parentId === null).length
  return { features: tops, parts: inside.length - tops }
}

/** Those that somebody left out, without what went with them. */
export const leftOutOf = (features: readonly RecoveryFeature[]): RecoveryFeature[] => features.filter((f) => f.state === 'left_out' && f.leftWith === null)

// ---- a product without code ----

/** Ideas of the agent with nothing below them that somebody asked for: "Leave out all ideas" is those, each with what is under it. */
export function ideasOf(features: readonly RecoveryFeature[]): RecoveryFeature[] {
  const inside = features.filter((f) => f.state === 'in')
  const parts = partsOf(inside)
  const isOnlyIdea = (f: RecoveryFeature): boolean => isWaiting(f) && f.idea !== undefined && (parts.get(f.id) ?? []).every(isOnlyIdea)
  const all = new Set(inside.filter(isOnlyIdea).map((f) => f.id))
  return inside.filter((f) => all.has(f.id) && !(f.parentId !== null && all.has(f.parentId)))
}

/** The features of the first release, and those that come later. */
export function releasesOf(features: readonly RecoveryFeature[]): { first: number; later: number; ideas: number } {
  const inside = features.filter((f) => f.state === 'in')
  const later = inside.filter((f) => f.later === true).length
  return { first: inside.length - later, later, ideas: inside.filter((f) => f.idea !== undefined).length }
}

/** The name of what somebody wrote: a document's own, and the platform's word for the description and the answers. */
export const sourceTitle = ({ kind, title }: Pick<RecoveryTreeSource, 'kind' | 'title'>, t: T): string => (kind === 'description' ? t('specs.recovery.tree.read.description') : kind === 'answers' ? t('specs.recovery.tree.read.answers') : title)

/** Who asks for a feature: the first of them, how many more, and all in a sentence; null: no source does by itself. */
export function askedBy({ sources }: Pick<RecoveryFeature, 'sources'>, t: T, list: (words: string[]) => string): { name: string; more: number; said: string; isDecision: boolean } | null {
  // a decision about the tree has its question and its answer for a name, for which a row has no room
  const said = sources.map((s) => (s.kind !== 'decision' ? sourceTitle(s, t) : s.at === null ? t('specs.recovery.tree.new.told', { text: s.title }) : t('specs.recovery.tree.new.answer', { answer: s.at, question: s.title })))
  const names = [...new Set(said)]
  const [first] = sources
  if (!first) return null
  const isDecision = first.kind === 'decision'
  return { name: isDecision ? t('specs.recovery.tree.new.decided') : names[0]!, more: names.length - 1, said: t('specs.recovery.tree.new.from', { sources: list(names) }), isDecision }
}

/** The features that were ideas and are asked for now: what an answer changed at once, before any agent did. */
export function askedForNow(before: readonly RecoveryFeature[], now: readonly RecoveryFeature[]): string[] {
  const ideas = new Set(before.filter((f) => f.idea !== undefined).map((f) => f.id))
  return now.filter((f) => ideas.has(f.id) && f.idea === undefined).map((f) => f.name)
}

/** What a question was answered with, in words; null: nobody answered it. */
export const answerWords = ({ answer, options }: Pick<RecoveryTreeQuestion, 'answer' | 'options'>): string | null => (answer === null ? null : answer.option === null ? answer.text : (options[answer.option]?.label ?? answer.text))

/** The question that shows: the one that somebody chose, else the first that is open and that nobody passed over. */
export function questionShown(questions: readonly RecoveryTreeQuestion[], chosen: string | null, passed: ReadonlySet<string>): RecoveryTreeQuestion | null {
  return questions.find((q) => q.id === chosen) ?? questions.find((q) => q.answer === null && !passed.has(q.id)) ?? null
}

export interface FoundDifference {
  feature: RecoveryFeature
  text: string
}
/** What a feature's sources say differently, without what was there when an earlier run wrote its page (WLK-3): that run's report has it. */
export const newDifferences = (f: Pick<RecoveryFeature, 'differences'>): RecoveryFeature['differences'] => f.differences.filter((d) => !d.known)
export const differencesOf = (features: readonly RecoveryFeature[]): FoundDifference[] => features.filter((f) => f.state === 'in').flatMap((feature) => newDifferences(feature).map(({ text }) => ({ feature, text })))
export const countKnown = (features: readonly RecoveryFeature[]): number => features.reduce((n, f) => n + (f.state === 'in' ? f.differences.length - newDifferences(f).length : 0), 0)

// ---- a product that was planned before its code ----

export const BUILT_KEYS = {
  built: { word: 'specs.recovery.tree.built.yes', why: 'specs.recovery.tree.built.yesWhy' },
  partly: { word: 'specs.recovery.tree.built.partly', why: 'specs.recovery.tree.built.partlyWhy' },
  not_built: { word: 'specs.recovery.tree.built.no', why: 'specs.recovery.tree.built.noWhy' },
} as const satisfies Record<BuiltState, { word: string; why: string }>

/** How many features have a page of the project already, and how far the code is with them; null: none has one. */
export function builtCount(built: ReadonlyMap<string, BuiltState>): Record<BuiltState | 'all', number> | null {
  if (built.size === 0) return null
  const of = (state: BuiltState) => [...built.values()].filter((s) => s === state).length
  return { all: built.size, built: of('built'), partly: of('partly'), not_built: of('not_built') }
}
export { builtOf, type BuiltState }

// ---- moving ----

export type NoMove = 'first' | 'last' | 'noPrevious' | 'top'
export type Moved = { ok: true; change: Extract<RecoveryTreeFeatureChange, { do: 'move' }> } | { ok: false; reason: NoMove }
export type Arrow = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'

/** The one before `id` under the same feature, the left out ones too, since they keep their places. */
const before = (all: readonly RecoveryFeature[], id: string, moving: string): string | null => {
  const others = all.filter((f) => f.id !== moving)
  return others[others.findIndex((f) => f.id === id) - 1]?.id ?? null
}

/** Alt and an arrow: before the one above, after the one below, under the one above, or beside the one it is under. */
export function arrowMove(features: readonly RecoveryFeature[], own: RecoveryFeature, arrow: Arrow): Moved {
  const parts = partsOf(features)
  const beside = parts.get(own.parentId) ?? []
  const shown = beside.filter((f) => f.state === 'in')
  const at = shown.findIndex((f) => f.id === own.id)
  const to = (parentId: string | null, after?: string | null): Moved => ({ ok: true, change: { do: 'move', id: own.id, version: own.version, parentId, ...(after === undefined ? {} : { after }) } })
  const no = (reason: NoMove): Moved => ({ ok: false, reason })
  switch (arrow) {
    case 'ArrowUp':
      return at <= 0 ? no('first') : to(own.parentId, before(beside, shown[at - 1]!.id, own.id))
    case 'ArrowDown':
      return at >= shown.length - 1 ? no('last') : to(own.parentId, shown[at + 1]!.id)
    case 'ArrowRight':
      return at <= 0 ? no('noPrevious') : to(shown[at - 1]!.id)
    case 'ArrowLeft':
      return own.parentId === null ? no('top') : to(features.find((f) => f.id === own.parentId)?.parentId ?? null, own.parentId)
  }
}

export type DropZone = 'before' | 'inside' | 'after'
/** The move of a feature that is let go on the row of another; null: on its own. */
export function dropOn(features: readonly RecoveryFeature[], own: RecoveryFeature, on: RecoveryFeature, zone: DropZone): RecoveryTreeFeatureChange | null {
  if (own.id === on.id) return null
  const base = { do: 'move', id: own.id, version: own.version } as const
  if (zone === 'inside') return { ...base, parentId: on.id }
  return { ...base, parentId: on.parentId, after: zone === 'after' ? on.id : before(partsOf(features).get(on.parentId) ?? [], on.id, own.id) }
}

// ---- keys ----

export type TreeKey =
  | { is: 'focus'; id: string }
  | { is: 'open' | 'close'; id: string }
  | { is: 'move'; arrow: Arrow }
  | { is: 'show' | 'rename' | 'leave_out' | 'tick' }
  | null

type Pressed = Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>

/**
 * What a key does at a row (the tree pattern of ARIA): the arrows, Home and End go through the rows, a letter goes to the next name that
 * begins with it, Enter shows what the feature is made of. For who may change the tree Alt and an arrow moves it, F2 renames it and Delete
 * leaves it out; while branches are chosen the space bar ticks it.
 */
export function treeKey(rows: readonly TreeRow[], id: string, { key, altKey, ctrlKey, metaKey, shiftKey }: Pressed, { mayChange, isChoosing }: { mayChange: boolean; isChoosing: boolean }): TreeKey {
  const at = rows.findIndex((r) => r.feature.id === id)
  const row = rows[at]
  if (!row || ctrlKey || metaKey) return null
  const isArrow = key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight'
  if (altKey) return isArrow && !shiftKey && mayChange ? { is: 'move', arrow: key } : null
  const to = (n: number): TreeKey => (rows[n] ? { is: 'focus', id: rows[n].feature.id } : null)
  switch (key) {
    case 'ArrowDown':
      return to(at + 1)
    case 'ArrowUp':
      return to(at - 1)
    case 'Home':
      return to(0)
    case 'End':
      return to(rows.length - 1)
    case 'ArrowRight':
      if (row.parts === 0) return null
      return row.isOpen ? to(at + 1) : { is: 'open', id }
    case 'ArrowLeft':
      if (row.isOpen) return { is: 'close', id }
      return row.feature.parentId === null ? null : { is: 'focus', id: row.feature.parentId }
    case 'Enter':
      return { is: 'show' }
    case ' ':
      return isChoosing ? { is: 'tick' } : { is: 'show' }
    case 'F2':
      return mayChange ? { is: 'rename' } : null
    case 'Delete':
      return mayChange ? { is: 'leave_out' } : null
  }
  if (shiftKey || [...key].length !== 1) return null
  const letter = key.toLowerCase()
  const next = [...rows.slice(at + 1), ...rows.slice(0, at)].find((r) => r.feature.name.toLowerCase().startsWith(letter))
  return next ? { is: 'focus', id: next.feature.id } : null
}

// ---- a part first ----

/** What can still be written: in the tree, and approved by nobody. */
export const isWaiting = (f: Pick<RecoveryFeature, 'state' | 'approvedAt'>): boolean => f.state === 'in' && f.approvedAt === null

/** What can be ticked: where something can still be written, there or in a part. A family whose own page came first, with some of its parts, is still chosen for the others. */
export function tickable(features: readonly RecoveryFeature[]): ReadonlySet<string> {
  const byId = new Map(features.map((f) => [f.id, f]))
  const out = new Set<string>()
  for (const f of features) if (isWaiting(f)) for (let at: RecoveryFeature | undefined = f; at && !out.has(at.id); at = at.parentId === null ? undefined : byId.get(at.parentId)) out.add(at.id)
  return out
}

/** Of the features that somebody ticked: each stands for everything under it. */
export type Chosen = ReadonlySet<string>
export type Tick = 'yes' | 'some' | 'no'

/** Whether each feature is ticked, by itself or by one above it; `some`: only something under it is, so that its own page comes too. */
export function ticks(features: readonly RecoveryFeature[], chosen: Chosen): Map<string, Tick> {
  const out = new Map<string, Tick>()
  const parts = partsOf(features)
  const open = tickable(features)
  const visit = (f: RecoveryFeature, isUnder: boolean): boolean => {
    // what is written is not written again, whatever is ticked above it
    const own = open.has(f.id) && (isUnder || chosen.has(f.id))
    // each of them, since every one has to be there
    const below = (parts.get(f.id) ?? []).map((p) => visit(p, own)).includes(true)
    out.set(f.id, own ? 'yes' : below ? 'some' : 'no')
    return own || below
  }
  for (const top of parts.get(null) ?? []) visit(top, false)
  return out
}

/** After a tick. A feature whose parts are all ticked is ticked itself, and one of them taken away leaves the others. */
export function ticked(features: readonly RecoveryFeature[], chosen: Chosen, id: string): Chosen {
  const open = tickable(features)
  const parts = partsOf(features.filter((f) => open.has(f.id)))
  const byId = new Map(features.map((f) => [f.id, f]))
  const next = new Set(chosen)
  const path: string[] = []
  for (let at: string | null = id; at !== null; at = byId.get(at)?.parentId ?? null) path.push(at)
  const holder = path.find((one) => next.has(one))
  if (holder !== undefined) {
    next.delete(holder)
    // from the one that was ticked down to this one: what stands beside the way stays
    for (let i = path.indexOf(holder); i > 0; i--) for (const f of parts.get(path[i]!) ?? []) if (f.id !== path[i - 1]) next.add(f.id)
    return next
  }
  for (const f of branchOf(features, id)) next.delete(f.id)
  next.add(id)
  for (const above of path.slice(1)) {
    const own = parts.get(above) ?? []
    if (!own.every((f) => next.has(f.id))) break
    for (const f of own) next.delete(f.id)
    next.add(above)
  }
  return next
}

/** The features that are written when somebody presses: the ticked ones with all they need, or everything. */
export const toWrite = (features: readonly RecoveryFeature[], chosen: Chosen | null): RecoveryFeature[] => (chosen === null ? [...features] : chosenBranches(features, chosen)).filter(isWaiting)

// ---- what it will be ----

export interface TreePlan {
  estimate: ProductTreeEstimate
  /** US dollars that the budget has left; null: nobody said one. */
  left: number | null
  /** The families that the budget is enough for, when it is not enough for all of it; null: it is. */
  within: RecoveryFeature[] | null
}

/** WHL-7: nobody built the product: how many pages of the product itself come first. */
export const newOf = (tree: Pick<RecoveryTree, 'isNew' | 'productPages'>): { pages: number } | undefined => (tree.isNew ? { pages: tree.productPages ?? 0 } : undefined)

/** What it will be, and whether `budget` is enough. */
export function planOf(tree: Pick<RecoveryTree, 'rates' | 'factors' | 'shared' | 'designPages' | 'spentUsd' | 'isNew' | 'productPages'>, features: readonly RecoveryFeature[], chosen: Chosen | null, model: ModelChoice, budget: number | null): TreePlan {
  const written = new Set(toWrite(features, chosen).map((f) => f.id))
  // what several features share is written with the whole
  const o = { rates: tree.rates, factors: tree.factors, shared: chosen === null ? tree.shared.length : 0, system: chosen === null ? tree.designPages : 0, model, isNew: newOf(tree) }
  const estimate = treeEstimate(chosen === null ? features : features.filter((f) => written.has(f.id) || !isWaiting(f)), o)
  const left = budget === null ? null : Math.max(0, budget - tree.spentUsd)
  return { estimate, left, within: left !== null && estimate.highUsd > left ? familiesWithin(features, left, o) : null }
}

/** What the field for the most it may cost begins with: what somebody said before, else enough for all of it. */
export const budgetFirst = (tree: Pick<RecoveryTree, 'budgetUsd' | 'spentUsd'>, estimate: ProductTreeEstimate): number =>
  tree.budgetUsd !== null && tree.budgetUsd > tree.spentUsd ? tree.budgetUsd : budgetOffered({ budgetUsd: null, spentUsd: tree.spentUsd, estimate })
/** The whole dollars that are enough. */
export const budgetEnough = (spentUsd: number, estimate: ProductTreeEstimate): number => Math.min(RECOVERY_LIMITS.budgetMaxUsd, budgetOffered({ budgetUsd: null, spentUsd, estimate }))

/** An amount as nobody can know it better: 163 is "about 160". */
export function roughly(n: number): number {
  if (n < 20) return n
  const step = 10 ** Math.max(1, Math.floor(Math.log10(n)) - 1)
  return Math.round(n / step) * step
}

/** Whole dollars from two on, cents below. */
export function costRange({ lowUsd, highUsd }: Pick<ProductTreeEstimate, 'lowUsd' | 'highUsd'>): { low: string; high: string } {
  const whole = highUsd >= 2
  return { low: formatDollars(whole ? Math.floor(lowUsd) : lowUsd, { short: true }), high: formatDollars(whole ? Math.ceil(highUsd) : highUsd, { short: true }) }
}
/** One number for a range, where there is room for one only. */
export const middleOf = ({ lowUsd, highUsd }: Pick<ProductTreeEstimate, 'lowUsd' | 'highUsd'>): number => (lowUsd + highUsd) / 2
export const money = (usd: number): string => formatDollars(usd, { short: true })

/** "about 50 minutes", "about 1.5 hours", "about 6 hours". */
export function timeRoughly(minutes: number): { key: string; values: { count: number; number: string } } {
  const isShort = minutes <= 90
  const count = Math.max(1, isShort ? (minutes <= 10 ? minutes : Math.round(minutes / 5) * 5) : minutes < 240 ? Math.round(minutes / 30) / 2 : Math.round(minutes / 60))
  return { key: isShort ? 'specs.recovery.tree.will.minutes' : 'specs.recovery.tree.will.hours', values: { count, number: formatNumber(count) } }
}

// ---- words ----

/** #2231: " ORD has this name too.", of another feature of the tree that is called so: nobody forbids it, and two pages of one name are easily taken for each other. */
function alsoCalled(name: string, own: string | null, features: readonly RecoveryFeature[], t: T): string {
  const key = (words: string) => lowerCase(words.trim())
  const same = features.filter((f) => f.state === 'in' && key(f.name) === key(name))
  // the new one is the last of them
  const other = own === null ? same.at(-2) : same.find((f) => f.id !== own)
  return other ? ` ${t('specs.recovery.tree.done.sameName', { code: other.code })}` : ''
}

/** What was done, in one sentence: said after a change, and shown over the tree. `features`: as they are after it. */
export function doneWords(change: RecoveryTreeFeatureChange, before: readonly RecoveryFeature[], features: readonly RecoveryFeature[], t: T): string {
  const nameOf = (id: string | null) => (features.find((f) => f.id === id) ?? before.find((f) => f.id === id))?.name ?? ''
  if (change.do === 'add') return t('specs.recovery.tree.done.add', { name: change.name }) + alsoCalled(change.name, null, features, t)
  const name = before.find((f) => f.id === change.id)?.name ?? ''
  switch (change.do) {
    case 'rename':
      return change.name === undefined || change.name === name ? t('specs.recovery.tree.done.change', { name }) : t('specs.recovery.tree.done.rename', { before: name, name: change.name }) + alsoCalled(change.name, change.id, features, t)
    case 'move': {
      const row = treeRows(features, new Set()).find((r) => r.feature.id === change.id)
      if (!row) return ''
      const values = { title: name, level: row.level, position: row.posinset, count: row.setsize }
      return row.feature.parentId === null ? t('specs.features.tree.movedTop', values) : t('specs.features.tree.movedUnder', { ...values, parent: nameOf(row.feature.parentId) })
    }
    case 'join':
      return t('specs.recovery.tree.done.join', { name, into: nameOf(change.into) })
    case 'divide':
      return t('specs.recovery.tree.done.divide', { name, count: change.parts.length, number: formatNumber(change.parts.length) })
    case 'leave_out':
      return t('specs.recovery.tree.done.leaveOut', { name })
    case 'take_back':
      return t('specs.recovery.tree.done.takeBack', { name })
    case 'release':
      return t(change.later ? 'specs.recovery.tree.done.later' : 'specs.recovery.tree.done.first', { name })
  }
}
/** What a person wanted, for one that was not made: "rename Returns". */
export function wantedWords(change: RecoveryTreeFeatureChange, features: readonly RecoveryFeature[], t: T): string {
  if (change.do === 'add') return t('specs.recovery.tree.wanted.add', { name: change.name })
  const name = features.find((f) => f.id === change.id)?.name ?? ''
  if (change.do === 'rename' && change.name !== undefined && change.name !== name) return t('specs.recovery.tree.wanted.rename', { before: name, name: change.name })
  if (change.do === 'release') return t(change.later ? 'specs.recovery.tree.wanted.later' : 'specs.recovery.tree.wanted.first', { name })
  return t(WANTED_KEYS[change.do], { name })
}
const WANTED_KEYS = {
  rename: 'specs.recovery.tree.wanted.change',
  move: 'specs.recovery.tree.wanted.move',
  join: 'specs.recovery.tree.wanted.join',
  divide: 'specs.recovery.tree.wanted.divide',
  leave_out: 'specs.recovery.tree.wanted.leaveOut',
  take_back: 'specs.recovery.tree.wanted.takeBack',
} as const

const CHANGE_KEYS = {
  added: 'specs.recovery.tree.mark.added',
  name: 'specs.recovery.tree.mark.name',
  sentence: 'specs.recovery.tree.mark.sentence',
  code: 'specs.recovery.tree.mark.code',
  moved: 'specs.recovery.tree.mark.moved',
  joined: 'specs.recovery.tree.mark.joined',
  divided: 'specs.recovery.tree.mark.divided',
  left_out: 'specs.recovery.tree.mark.leftOut',
  taken_back: 'specs.recovery.tree.mark.takenBack',
  release: 'specs.recovery.tree.mark.release',
} as const satisfies Record<RecoveryFeatureChange, string>

/** What somebody changed of a feature: one word for its chip, and all of it with who did it. */
export function markOf(f: Pick<RecoveryFeature, 'changed' | 'changedBy'>, t: T, list: (words: string[]) => string): { word: string; said: string } | null {
  if (f.changed.length === 0) return null
  const words = f.changed.map((c) => t(CHANGE_KEYS[c]))
  return { word: words.length === 1 ? words[0]! : t('specs.recovery.tree.mark.changed'), said: t(f.changedBy === 'agent' ? 'specs.recovery.tree.mark.byAgent' : 'specs.recovery.tree.mark.byPerson', { changes: list(words) }) }
}

const LEFT_KEYS = {
  plan_only: 'specs.recovery.tree.left.planOnly',
  tools: 'specs.recovery.tree.left.tools',
  tests: 'specs.recovery.tree.left.tests',
  generated: 'specs.recovery.tree.left.generated',
  unused: 'specs.recovery.tree.left.unused',
  no_code: 'specs.recovery.tree.left.noCode',
  not_sorted: 'specs.recovery.tree.left.notSorted',
  not_wanted: 'specs.recovery.tree.left.notWanted',
} as const satisfies Record<RecoveryNoFeatureReason, string>
export const leftKey = (why: RecoveryNoFeatureReason): string => LEFT_KEYS[why]

/** WHL-1: files that were left out before an agent read them, by what they are. */
const LEFT_KIND_KEYS = {
  tests: 'specs.recovery.tree.left.kind.tests',
  unused: 'specs.recovery.tree.left.kind.unused',
  dependency: 'specs.recovery.tree.left.kind.dependency',
  generated: 'specs.recovery.tree.left.kind.generated',
  tools: 'specs.recovery.tree.left.kind.tools',
  project_document: 'specs.recovery.tree.left.kind.projectDocument',
  ignored: 'specs.recovery.tree.left.kind.ignored',
  hidden: 'specs.recovery.tree.left.kind.hidden',
  too_large: 'specs.recovery.tree.left.kind.tooLarge',
  settings: 'specs.recovery.tree.left.kind.settings',
  other: 'specs.recovery.tree.left.kind.other',
} as const satisfies Record<RecoveryUnreadKind, string>
/** What it is that no feature is written of: in the words of the agent, without the point at the end since the reason follows, else what the files are. */
export const leftName = ({ text, kind }: Pick<RecoveryTreeLeftOut, 'text' | 'kind'>, t: T): string => text.replace(/[\s.。:]+$/u, '') || t(LEFT_KIND_KEYS[kind ?? 'other'])

const WHY_KEYS = {
  no_access: 'specs.recovery.tree.read.noAccess',
  too_many: 'specs.recovery.tree.read.tooMany',
  too_large: 'specs.recovery.tree.read.tooLarge',
  failed: 'specs.recovery.tree.read.failed',
  no_text: 'specs.recovery.tree.read.noText',
  stopped: 'specs.recovery.tree.read.stopped',
  left_out: 'specs.recovery.tree.read.leftOut',
  held: 'specs.recovery.tree.read.held',
  in_work: 'specs.recovery.tree.read.inWork',
  later: 'specs.recovery.tree.read.later',
} as const satisfies Record<NonNullable<RecoveryTreeRead['why']>, string>

/** WHL-7: of a product without code the newer of two documents holds, so its day is said as exactly as the document says it. */
const dayWords = (date: string): string => (/^\d{4}(?:-01-01)?$/.test(date) ? date.slice(0, 4) : /^\d{4}-\d\d(?:-01)?$/.test(date) ? formatMonth(date.slice(0, 7)) : formatDay(date))

/** Why not all of a source was read. `isBefore`: before a run, when somebody can still do something about it. */
function whyWords({ kind, files, read, why }: RecoveryTreeRead, t: T, isBefore: boolean): string | null {
  if (why === null) return null
  // everybody of the project sees the tree, so a file that only some may open is not read for it
  if (why === 'no_access') return t(kind === 'knowledge' ? 'specs.recovery.tree.read.notForAll' : files === 0 ? 'specs.recovery.tree.read.notOpened' : WHY_KEYS.no_access)
  if (why === 'no_text' && read === 0) return t('specs.recovery.tree.read.noTextAtAll')
  if (why === 'failed' && kind === 'knowledge') return t('specs.recovery.tree.read.unreadable')
  return t(isBefore && why === 'held' ? 'specs.recovery.sources.why.held' : isBefore && why === 'in_work' ? 'specs.wholeProduct.text.inWork' : WHY_KEYS[why])
}

/** How much of a source was read: "all read", "2023, 24 pages", "700 of 778 read", and why not all of it. */
export function readWords(row: RecoveryTreeRead, t: T, isNew = false, isBefore = false): { much: string; why: string | null } {
  const { kind, files, read, amount, date, why, otherProduct } = row
  // WLK-2: what is said of it stands under "Something odd"
  if (otherProduct && !otherProduct.isUsed) return { much: t('specs.recovery.tree.read.none'), why: t('specs.recovery.tree.read.otherProduct') }
  // nobody counted the files of what could not be opened
  const isAll = files > 0 ? read >= files : why === null
  const year = date && (isNew ? (kind === 'knowledge' ? dayWords(date) : formatDay(date)) : date.slice(0, 4))
  const long = amount && t(amount.unit === 'pages' ? 'specs.recovery.tree.read.pages' : 'specs.recovery.tree.read.minutes', { count: amount.count, number: formatNumber(amount.count) })
  const much = isAll ? [year, long].filter(Boolean).join(', ') || t('specs.recovery.tree.read.all') : read === 0 ? t(why === 'later' ? 'specs.recovery.tree.read.notYet' : 'specs.recovery.tree.read.none') : t('specs.recovery.tree.read.some', { count: files, read: formatNumber(read), files: formatNumber(files) })
  return { much, why: isAll ? null : whyWords(row, t, isBefore) }
}

/** The sources as the tree lists them: after the code, whatever was not read or not all of it, since the end of a long list is folded away. What the person left out is no news to them. */
export function readInOrder<R extends RecoveryTreeRead>(read: readonly R[]): R[] {
  const place = (r: R): number => (r.kind === 'repository' ? 0 : r.why !== null && r.why !== 'left_out' ? 1 : 2)
  return [...read].sort((a, b) => place(a) - place(b))
}

/** WLK-2: the files that the agent took for ones about another product, as the page shows them. */
export const oddProducts = (tree: Pick<RecoveryTree, 'read'>): Array<{ fileId: string; file: string; name: string; why: string; isUsed: boolean }> =>
  tree.read.flatMap((r) => (r.otherProduct && r.id !== null ? [{ fileId: r.id, file: r.name, ...r.otherProduct }] : []))

/** What a run does one after another; `now` waits for a person or goes on. */
export type TodoState = 'done' | 'now' | 'open'
export const TODO_KEYS = {
  read: 'specs.recovery.tree.todo.read',
  find: 'specs.recovery.tree.todo.find',
  agree: 'specs.recovery.tree.todo.agree',
  overview: 'specs.recovery.tree.new.todo.overview',
  design: 'specs.recovery.tree.todo.design',
  features: 'specs.recovery.tree.todo.features',
  check: 'specs.recovery.tree.todo.check',
  report: 'specs.recovery.tree.todo.report',
} as const
export type TodoStep = keyof typeof TODO_KEYS
/** The same of a product without code, where the words are others. */
const NEW_TODO_KEYS: Partial<Record<TodoStep, string>> = {
  find: 'specs.recovery.tree.new.todo.find',
  design: 'specs.recovery.tree.new.todo.design',
  check: 'specs.recovery.tree.new.todo.check',
}
export const todoKey = (step: TodoStep, isNew: boolean): string => (isNew ? NEW_TODO_KEYS[step] : undefined) ?? TODO_KEYS[step]
/** While the tree waits for a person everything before it is done. Of a product without code the designs are proposals and come after the features, and the pages about the whole product are written of it alone, while nobody wrote them (`newOf`). */
export function todoOf(product?: { pages: number }): Array<{ step: TodoStep; state: TodoState }> {
  const all = Object.keys(TODO_KEYS) as TodoStep[]
  const steps = product ? all.filter((step) => step !== 'design' && (step !== 'overview' || product.pages > 0)).flatMap((step): TodoStep[] => (step === 'features' ? [step, 'design'] : [step])) : all.filter((step) => step !== 'overview')
  const at = steps.indexOf('agree')
  return steps.map((step, i) => ({ step, state: i < at ? 'done' : i === at ? 'now' : 'open' }))
}
