/**
 * The list of quiet rows (WRK-4), apart from React: which groups it shows and in which order, what is folded, and its lines.
 *
 * By phase: the finished phases come first, each as one grey line, or all of them as one when there are several; then the current
 * one, then the others as the project orders them, and what has no phase at the end. A phase stands there also when it has no items,
 * and when the filters hide them all. Other groups (person, state, requirement) keep the order they were read in.
 */
import type { WorkItemGroupField, WorkItemListItem, WorkItemPhase } from '@nexgile/platform-client'
import { emptySection, NONE, type Section } from './sections'

export interface ListGroup {
  section: Section
  /** The phase of the heading; null for other groups, "No phase" and a phase that is gone. */
  phase: WorkItemPhase | null
  isFinished: boolean
  /** Items of the phase that the filters leave out. */
  hidden: number
}

/** What a person folded, and what they opened that is folded by itself. */
export interface Folds {
  closed: ReadonlySet<string>
  opened: ReadonlySet<string>
}

export const NO_FOLDS: Folds = { closed: new Set(), opened: new Set() }
/** The line that stands for all the finished phases together. */
export const FINISHED = 'finished'

const isFinished = (phase: WorkItemPhase) => phase.finishedAt !== null

/** The phase that work goes on in: the dates of today are its own, else the first one with something left to do. */
export function currentPhase(phases: readonly WorkItemPhase[], today: string): WorkItemPhase | null {
  const open = phases.filter((p) => !isFinished(p))
  const isNow = ({ startDate, targetDate }: WorkItemPhase) => startDate !== null && targetDate !== null && startDate <= today && today <= targetDate
  return open.find((p) => isNow(p) && p.openCount > 0) ?? open.find((p) => p.openCount > 0) ?? open.find(isNow) ?? open[0] ?? null
}

/** The phases as the list shows them: the finished ones, the current one, the others. */
export function phasesInOrder(phases: readonly WorkItemPhase[], today: string): WorkItemPhase[] {
  const inOrder = [...phases].sort((a, b) => a.position - b.position)
  const current = currentPhase(inOrder, today)
  return [...inOrder.filter(isFinished), ...(current ? [current] : []), ...inOrder.filter((p) => !isFinished(p) && p !== current)]
}

/**
 * The ids of the sections that are folded: those the person folded, and the finished phases they did not open. Somebody who searches or
 * filters wants to see what is found, also in a phase that is finished.
 */
export function foldedNow(folds: Folds, group: WorkItemGroupField | null, phases: readonly WorkItemPhase[], isFiltered = false): ReadonlySet<string> {
  const finished = group === 'phase' && !isFiltered ? phases.filter((p) => isFinished(p) && !folds.opened.has(p.id)).map((p) => p.id) : []
  return new Set([...folds.closed, ...finished])
}

/**
 * How the finished phases stand in the list: whether their one line is open, and which of them are folded because nothing was found there. Whoever
 * asked for the work from before (PAS-2) sees its phases at once: one press shows it, not two.
 */
export function finishedNow(folds: Folds, groups: readonly ListGroup[], isFiltered: boolean, isPastFolded = true): { isOpen: boolean; folded: readonly string[] } {
  const hasFound = ({ section }: ListGroup) => (section.count ?? section.items.length) > 0
  const finished = groups.filter((g) => g.isFinished)
  return {
    isOpen: folds.opened.has(FINISHED) || (!folds.closed.has(FINISHED) && finished.some((g) => hasFound(g) && (isFiltered || (!isPastFolded && g.phase?.fromPast === true)))),
    folded: isFiltered ? finished.filter((g) => !hasFound(g) && !folds.opened.has(g.section.id)).map((g) => g.section.id) : [],
  }
}

/** One heading or line pressed. */
export function toggleFold(folds: Folds, id: string, isFolded: boolean): Folds {
  const [closed, opened] = [new Set(folds.closed), new Set(folds.opened)]
  if (isFolded) {
    closed.delete(id)
    opened.add(id)
  } else {
    closed.add(id)
    opened.delete(id)
  }
  return { closed, opened }
}

/** The groups in the order of the list. */
export function listGroups(sections: readonly Section[], group: WorkItemGroupField | null, phases: readonly WorkItemPhase[], { today, isFiltered, isPastFolded = false }: { today: string; isFiltered: boolean; isPastFolded?: boolean }): ListGroup[] {
  const plain = (section: Section): ListGroup => ({ section, phase: null, isFinished: false, hidden: 0 })
  if (group !== 'phase') return sections.map(plain)
  const read = new Map(sections.map((s) => [s.id, s]))
  const known = new Set(phases.map((p) => p.id))
  const [none, gone] = [sections.filter((s) => s.id === NONE), sections.filter((s) => s.id !== NONE && !known.has(s.id))]
  return [
    ...phasesInOrder(phases, today).map((phase): ListGroup => {
      const section = read.get(phase.id) ?? { ...emptySection(phase.id, phase.id, phase.name, 0), complete: true }
      const shown = section.count ?? section.items.length
      return { section, phase, isFinished: isFinished(phase), hidden: isFiltered && !(phase.fromPast && isPastFolded) ? Math.max(0, phase.itemCount - shown) : 0 }
    }),
    ...gone.map(plain),
    ...none.filter((s) => (s.count ?? s.items.length) > 0).map(plain),
  ]
}

/** The sections in the order in which their first rows are read. */
export function readingOrder(sections: readonly Section[], group: WorkItemGroupField | null, phases: readonly WorkItemPhase[], today: string): Section[] {
  if (group !== 'phase') return [...sections]
  const place = new Map(phasesInOrder(phases, today).map((p, at) => [p.id, at]))
  return [...sections].sort((a, b) => (place.get(a.id) ?? Infinity) - (place.get(b.id) ?? Infinity) || 0)
}

export type ListLine =
  /** All finished phases as one line. */
  | { kind: 'finished'; id: string; groups: readonly ListGroup[]; isOpen: boolean }
  | { kind: 'group'; id: string; group: ListGroup; isFolded: boolean }
  | { kind: 'item'; id: string; item: WorkItemListItem; section: Section }
  /** The end of a section with more to read. */
  | { kind: 'more'; id: string; section: Section }
  /** The place to write a new item. */
  | { kind: 'new'; id: string; section: Section }

/** The lines of the list, in order. `isFolded`: also of a phase without a section of its own. */
export function linesOf(groups: readonly ListGroup[], { isGrouped, folded, isFinishedOpen, canAdd }: { isGrouped: boolean; folded: ReadonlySet<string>; isFinishedOpen: boolean; canAdd(section: Section): boolean }): ListLine[] {
  const lines: ListLine[] = []
  const finished = groups.filter((g) => g.isFinished)
  const isOneLine = finished.length > 1
  if (isOneLine) lines.push({ kind: 'finished', id: FINISHED, groups: finished, isOpen: isFinishedOpen })
  for (const group of groups) {
    const { section } = group
    if (group.isFinished && isOneLine && !isFinishedOpen) continue
    const isFolded = isGrouped && folded.has(section.id)
    if (isGrouped) lines.push({ kind: 'group', id: `g:${section.id}`, group, isFolded })
    if (isFolded) continue
    // A label puts an item into several groups: the line belongs to both
    for (const item of section.items) lines.push({ kind: 'item', id: `i:${section.id}:${item.id}`, item, section })
    if (!section.complete) lines.push({ kind: 'more', id: `m:${section.id}`, section })
    if (canAdd(section)) lines.push({ kind: 'new', id: `n:${section.id}`, section })
  }
  return lines
}

/** What a row says about its item, only when somebody has to look at it: it is blocked, its requirement changed since the work began, it is late, or it waits for something. */
export type Attention = { kind: 'blocked'; why: string | null } | { kind: 'reworded'; criteria: readonly string[] } | { kind: 'overdue'; day: string } | { kind: 'waits'; keys: string[] }

export function attentionOf(item: WorkItemListItem, today: string): Attention | null {
  if (item.status === 'canceled') return null
  if (item.status === 'blocked') return { kind: 'blocked', why: item.blockedReason ?? null }
  // done for the old words is what nobody would look at again
  if (item.rewordedCriteria?.length) return { kind: 'reworded', criteria: item.rewordedCriteria }
  if (item.status === 'done') return null
  if (item.dueDate && item.dueDate < today) return { kind: 'overdue', day: item.dueDate }
  const keys = (item.waitsFor ?? []).filter((w) => w.status !== 'done' && w.status !== 'canceled').map((w) => w.key)
  return keys.length > 0 ? { kind: 'waits', keys } : null
}

/** The next group of the list that an item can go to with the keyboard, up (-1) or down (1); null at the end. */
export function groupBeside(groups: readonly ListGroup[], sectionId: string, step: -1 | 1): ListGroup | null {
  const at = groups.findIndex((g) => g.section.id === sectionId)
  return at < 0 ? null : (groups[at + step] ?? null)
}

// --- What this browser remembers -----------------------------------------------------------------------------------------------------

const KEY = 'nexgile.specs.workFolds.'
type FoldStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function foldStorage(): FoldStorage | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps per-browser choices here (WEB-02): what is folded in this list
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** `place`: the project, or the saved view that is open. */
const foldKey = (place: string, group: WorkItemGroupField) => `${KEY}${place}.${group}`
const idsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string').slice(0, 200) : [])

/** `saved`: what the saved view folds for somebody who has folded nothing in it yet. */
export function readFolds(place: string, group: WorkItemGroupField, saved: readonly string[] = [], storage: Pick<Storage, 'getItem'> | null = foldStorage()): Folds {
  const first: Folds = saved.length > 0 ? { closed: new Set(saved), opened: new Set() } : NO_FOLDS
  try {
    const kept = JSON.parse(storage?.getItem(foldKey(place, group)) ?? 'null') as { closed?: unknown; opened?: unknown } | null
    return kept ? { closed: new Set(idsOf(kept.closed)), opened: new Set(idsOf(kept.opened)) } : first
  } catch {
    return first
  }
}

export function keepFolds(place: string, group: WorkItemGroupField, folds: Folds, saved: readonly string[] = [], storage: FoldStorage | null = foldStorage()): void {
  try {
    if (folds.closed.size + folds.opened.size + saved.length === 0) storage?.removeItem(foldKey(place, group))
    else storage?.setItem(foldKey(place, group), JSON.stringify({ closed: [...folds.closed], opened: [...folds.opened] }))
  } catch {
    // A browser that refuses only forgets what was folded
  }
}
