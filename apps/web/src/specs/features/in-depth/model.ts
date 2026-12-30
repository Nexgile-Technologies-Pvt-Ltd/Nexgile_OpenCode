/**
 * EAS-1, the pure parts of the calm list of features (`FeaturesInDepth.tsx`): what each row says, the filters, the order by what is open, the
 * sentence at the top, and what the address keeps of it.
 *
 * - **A row stands for all that is below it.** Its requirements, criteria, open cases and flags are its own and those of its sub-features, and
 *   it is complete when all of them are (`treeDepths`). So a closed branch says what is in it.
 * - **A filter asks the page itself** where somebody has to go there: "with flags" and "something open" find the pages that have them, not
 *   everything above. A feature that is only above a hit stays visible, grey. "Complete" and "not complete" go by what the row says, so that the
 *   sentence and the rows never disagree.
 * - **Without the numbers** (they are loading, or could not be read) the filters that need them find nothing out, so they do not narrow the list.
 */
import type { FeatureNumbers, FeaturesNumbers, FeatureTreeNode } from '@nexgile/platform-client'
import { treeDepths, type TreeDepth } from '@nexgile/spec-model/page-depth'
import { FEATURE_VIEWS, titleMatches, type FeatureView } from '../tree-model'

/** The views of before, and the tree with what is open first. */
export const DEPTH_VIEWS = [...FEATURE_VIEWS, 'open'] as const
export type DepthView = FeatureView | 'open'

export const FEATURE_FILTERS = ['open', 'flags', 'incomplete', 'complete', 'notBuilt', 'noTests', 'mine'] as const
export type FeatureFilter = (typeof FEATURE_FILTERS)[number]
/** What the button Filter offers; the other two stand beside it and in the sentence. */
export const MENU_FILTERS = ['flags', 'incomplete', 'notBuilt', 'noTests', 'mine'] as const satisfies readonly FeatureFilter[]

/** `partly`: some of what is below it is built, and some is not. */
export type TreeWork = FeatureNumbers['work'] | 'partly'

export interface FeatureFacts extends Omit<FeatureNumbers, 'depth' | 'flags' | 'work'> {
  /** Of its own page. */
  own: { depth: FeatureNumbers['depth']; flags: number }
  /** Its page has no requirement and others stand below it: it only holds them together, and nothing of its own can be built or tested. */
  isFolder: boolean
  work: TreeWork
  /** With everything below it, as its row says it. */
  depth: TreeDepth
  flags: number
}

/** What the rows say, for each feature that the server counted. */
export function factsOf(numbers: Pick<FeaturesNumbers, 'items'>): Map<string, FeatureFacts> {
  const depths = treeDepths(numbers.items)
  const above = new Map(numbers.items.map((f) => [f.id, f.parentId]))
  const flags = new Map<string, number>()
  for (const f of numbers.items) {
    if (f.flags === 0) continue
    const seen = new Set<string>()
    for (let at: string | null = f.id; at !== null && above.has(at) && !seen.has(at); at = above.get(at) ?? null) {
      seen.add(at)
      flags.set(at, (flags.get(at) ?? 0) + f.flags)
    }
  }
  const parents = new Set(numbers.items.flatMap((f) => (f.parentId !== null && f.parentId !== f.id ? [f.parentId] : [])))
  const isFolder = (f: FeatureNumbers) => f.depth.requirements === 0 && parents.has(f.id)
  const works = treeWorks(numbers.items, isFolder)
  return new Map(numbers.items.map(({ depth, flags: own, ...f }, i) => [f.id, { ...f, own: { depth, flags: own }, isFolder: isFolder(numbers.items[i]!), work: works.get(f.id) ?? f.work, depth: depths.get(f.id)!, flags: flags.get(f.id) ?? 0 }]))
}

/** How far the work is on each feature with everything below it: being built as soon as one is, built when all are. */
function treeWorks(items: readonly FeatureNumbers[], isFolder: (f: FeatureNumbers) => boolean): Map<string, TreeWork> {
  const byId = new Map(items.map((f) => [f.id, f]))
  const all = new Map<string, FeatureNumbers[]>()
  for (const f of items) {
    if (isFolder(f) && f.work === 'not_built') continue
    const seen = new Set<string>()
    for (let at: FeatureNumbers | undefined = f; at && !seen.has(at.id); at = at.parentId === null ? undefined : byId.get(at.parentId)) {
      seen.add(at.id)
      all.set(at.id, [...(all.get(at.id) ?? []), f])
    }
  }
  return new Map([...all].map(([id, those]) => [id, those.length === 1 ? those[0]!.work : workOf(those)]))
}

function workOf(those: readonly FeatureNumbers[]): TreeWork {
  if (those.some((f) => f.work === 'doing')) return 'doing'
  const built = those.filter((f) => f.isBuilt).length
  if (built === those.length) return 'built'
  return built > 0 ? 'partly' : those.some((f) => f.work === 'planned') ? 'planned' : 'not_built'
}

const HOLDS: Record<FeatureFilter, (f: FeatureFacts) => boolean> = {
  open: (f) => f.own.depth.open > 0,
  flags: (f) => f.own.flags > 0,
  complete: (f) => f.depth.state === 'complete',
  incomplete: (f) => f.depth.state !== 'complete',
  notBuilt: (f) => !f.isBuilt && !f.isFolder,
  noTests: (f) => f.hasTests === false && !f.isFolder,
  mine: (f) => f.isMine,
}

/** Whether a feature is what every one of the filters asks for. */
export const passes = (facts: FeatureFacts, filters: Iterable<FeatureFilter>): boolean => [...filters].every((one) => HOLDS[one](facts))

/** How many features each filter would show alone. */
export function countsOf(facts: Iterable<FeatureFacts>): Record<FeatureFilter, number> {
  const counts = Object.fromEntries(FEATURE_FILTERS.map((id) => [id, 0])) as Record<FeatureFilter, number>
  for (const f of facts) for (const id of FEATURE_FILTERS) if (HOLDS[id](f)) counts[id]++
  return counts
}

/** The features that the title and the filters ask for. */
export function hitsOf(nodes: readonly FeatureTreeNode[], facts: ReadonlyMap<string, FeatureFacts> | null, { filter, only, locale }: { filter: string; only: readonly FeatureFilter[]; locale: string }): FeatureTreeNode[] {
  return nodes.filter((n) => {
    if (!titleMatches(n.title, filter, locale) && !lettersMatch(facts?.get(n.id)?.letters, filter)) return false
    if (!facts || only.length === 0) return true
    const own = facts.get(n.id)
    return own !== undefined && passes(own, only)
  })
}

/** "BAS" finds the feature whose numbers begin with it. */
const lettersMatch = (letters: string | null | undefined, filter: string): boolean => letters != null && filter.trim() !== '' && letters.toLowerCase().startsWith(filter.trim().toLowerCase().replace(/^req-/, ''))

/** What is open first: open cases and flags together, then what is not complete, then as it stands in the tree. */
export function openFirst(facts: ReadonlyMap<string, FeatureFacts>): (a: Pick<FeatureTreeNode, 'id'>, b: Pick<FeatureTreeNode, 'id'>) => number {
  const rank = (id: string): [number, number] => {
    const f = facts.get(id)
    return f ? [f.depth.open + f.flags, f.depth.state === 'complete' ? 0 : 1] : [-1, 0]
  }
  return (a, b) => {
    const [x, y] = [rank(a.id), rank(b.id)]
    return y[0] - x[0] || y[1] - x[1]
  }
}

/** The parts of the sentence at the top, each a filter; `filter: null` shows them all. A part that finds nothing is only said. */
export interface SentencePart {
  id: 'all' | 'complete' | 'flags'
  count: number
  filter: FeatureFilter | null
  isFilter: boolean
}
export function sentenceOf(features: number, total: Pick<FeaturesNumbers['total'], 'complete' | 'flags'> | null): SentencePart[] {
  const all: SentencePart = { id: 'all', count: features, filter: null, isFilter: true }
  if (!total) return [all]
  return [all, { id: 'complete', count: total.complete, filter: 'complete', isFilter: total.complete > 0 }, { id: 'flags', count: total.flags, filter: 'flags', isFilter: total.flags > 0 }]
}

// ── the address ───────────────────────────────────────────────────────────────

export interface DepthQuery {
  view: DepthView
  filter: string
  only: readonly FeatureFilter[]
}

const isOneOf = <T extends string>(list: readonly T[], value: string | null): value is T => (list as readonly string[]).includes(value ?? '')

export function readDepthQuery(search: string): DepthQuery {
  const params = new URLSearchParams(search)
  const view = params.get('view')
  const only = (params.get('only') ?? '').split(',')
  return { view: isOneOf(DEPTH_VIEWS, view) ? view : 'tree', filter: (params.get('q') ?? '').slice(0, 200), only: FEATURE_FILTERS.filter((id) => only.includes(id)) }
}

/** The query of the address; what is as always is left out, and anything else in it stays. */
export function depthQuerySearch({ view, filter, only }: DepthQuery, search: string): string {
  const params = new URLSearchParams(search)
  const put = (key: string, value: string) => (value === '' ? params.delete(key) : params.set(key, value))
  put('view', view === 'tree' ? '' : view)
  put('q', filter)
  put('only', FEATURE_FILTERS.filter((id) => only.includes(id)).join(','))
  // what a person can read stays so
  const query = params.toString().replaceAll('%2C', ',').replaceAll('%3A', ':')
  return query ? `?${query}` : ''
}

/** One filter more or less. What says the opposite of it goes. */
export function toggled(only: readonly FeatureFilter[], id: FeatureFilter): FeatureFilter[] {
  if (only.includes(id)) return only.filter((one) => one !== id)
  const opposite: Partial<Record<FeatureFilter, readonly FeatureFilter[]>> = { complete: ['incomplete', 'open'], incomplete: ['complete'], open: ['complete'] }
  return [...only.filter((one) => !opposite[id]?.includes(one)), id]
}
