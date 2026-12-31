/**
 * What the list of quiet rows does (WRK-4), beside the table's own reading and changing: its groups and lines, what is folded, an item
 * that goes to another group and back again, and new items, written one after the other. `ListView.tsx` draws it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type CreateWorkItemBody, type SpecProjectDetail, type UpdateWorkItemBody, type WorkItemDetail, type WorkItemGroupField, type WorkItemListItem, type WorkItemPhase } from '@nexgile/platform-client'
import { workItemProblem } from '../items/errors'
import { itemRights } from '../items/model'
import { isStatusId, type StatusChoice } from '../items/statuses'
import { onPartsOnly } from '../permissions'
import type { TableLookups } from './cells'
import type { Written } from './ListRows'
import { BOARD_FIELDS, fieldChange, mayMoveTo, shownOf, valueOf, type BoardField } from './model/board-model'
import { finishedNow, foldedNow, keepFolds, linesOf, listGroups, NO_FOLDS, readFolds, toggleFold, type Folds, type ListGroup } from './model/by-phase'
import { findItem, NONE, type Section } from './model/sections'
import { WRITE_TIMEOUT_MS, type TableClient, type TableStore } from './model/table-store'

const isBoardField = (group: WorkItemGroupField | null): group is BoardField => (BOARD_FIELDS as readonly (string | null)[]).includes(group)

/** What a new item of a group has from the start. */
export function fieldsOfGroup(group: WorkItemGroupField | null, value: string | null): Partial<CreateWorkItemBody> {
  if (group === null || value === null) return {}
  if (group === 'label') return { labels: [value] }
  if (group === 'spec') return { specId: value }
  return fieldChange(group, value) as Partial<CreateWorkItemBody>
}

/** Whether a new item can begin in this group: not as blocked, which needs a reason, and not with what is gone. */
export function mayBeginIn(group: WorkItemGroupField | null, section: Pick<Section, 'value'>, { statuses, phases, people, isPart }: { statuses: readonly StatusChoice[]; phases: readonly Pick<WorkItemPhase, 'id'>[]; people: readonly { userId: string }[]; isPart: boolean }): boolean {
  const { value } = section
  // Without a requirement it would belong to none of the parts that the person works on (SGN-7)
  if (isPart) return group === 'spec' && value !== null
  if (value === null) return true
  if (group === 'status') {
    const category = isStatusId(value) ? statuses.find((s) => s.value === value)?.category : value
    return category !== undefined && category !== 'blocked' && category !== 'canceled'
  }
  if (group === 'phase') return phases.some((p) => p.id === value)
  if (group === 'assignee') return people.some((p) => p.userId === value)
  return true
}

/** Another group for the item: what is changed, and what the row shows at once. */
interface Way {
  sectionId: string
  value: string | null
  name: string | null
  change: Omit<UpdateWorkItemBody, 'version'>
  shown: Partial<WorkItemListItem>
}

export interface Moved {
  id: string
  key: string
  /** Where it is now, in words. */
  to: string
  back: (() => void) | null
}

export interface WorkListOptions {
  isOn: boolean
  orgId: string
  project: SpecProjectDetail | null
  client: TableClient
  store: TableStore
  sections: readonly Section[]
  group: WorkItemGroupField | null
  /** The saved view that is open. This browser remembers what a person folds in each view, and in the project without one. */
  viewId: string | null
  /** What that view was saved with. */
  savedFolds: readonly string[]
  isFiltered: boolean
  /** PAS-2: the work from before is folded away. */
  isPastFolded?: boolean
  phases: readonly WorkItemPhase[]
  lookups: TableLookups
  statuses: readonly StatusChoice[]
  today: string
  onChanged(): void
  /** Blocked asks why first. */
  onBlock(item: WorkItemListItem, statusId?: string): void
  /** Changes of one item go one after the other, also those of the sheet beside the list. */
  inTurn(item: WorkItemListItem, seen: number | undefined, save: (seen: number | undefined) => Promise<boolean>): Promise<boolean>
  nameOf(group: Pick<Section, 'id' | 'value' | 'name'>): string
}

export function useWorkList(options: WorkListOptions) {
  const { t } = useTranslation()
  const { isOn, project, store, sections, group, viewId, savedFolds, phases, lookups, statuses, today, isFiltered, isPastFolded = false } = options
  const latest = useRef(options)
  latest.current = options
  const projectId = project?.id ?? ''

  // --- What is folded --------------------------------------------------------------------------------------------------------------------

  const place = viewId ?? projectId
  const [kept, setKept] = useState<{ at: string; folds: Folds } | null>(null)
  // Another group, or another view: what this browser remembers of it
  const folds = useMemo(() => (!isOn || !group ? NO_FOLDS : kept?.at === `${place}.${group}` ? kept.folds : readFolds(place, group, savedFolds)), [kept, place, isOn, group, savedFolds])
  const setFolds = useCallback((next: Folds) => {
    const { group, savedFolds } = latest.current
    if (!group) return
    setKept({ at: `${place}.${group}`, folds: next })
    keepFolds(place, group, next, savedFolds)
  }, [place])
  const folded = useMemo(() => foldedNow(folds, group, phases, isFiltered), [folds, group, phases, isFiltered])
  const onFold = useCallback((id: string, isFolded: boolean) => setFolds(toggleFold(folds, id, isFolded)), [folds, setFolds])

  // --- The lines -------------------------------------------------------------------------------------------------------------------------

  const canEdit = project !== null && itemRights(project.allowed).edit
  const isPart = project !== null && onPartsOnly(project)
  const people = lookups.assignees ?? lookups.people
  const groups = useMemo(() => (isOn ? listGroups(sections, group, phases, { today, isFiltered, isPastFolded }) : []), [isOn, sections, group, phases, today, isFiltered, isPastFolded])
  const groupsNow = useRef(groups)
  groupsNow.current = groups
  const lines = useMemo(() => {
    const finished = finishedNow(folds, groups, isFiltered, isPastFolded)
    return linesOf(groups, { isGrouped: group !== null, folded: new Set([...folded, ...finished.folded]), isFinishedOpen: finished.isOpen, canAdd: (section) => canEdit && mayBeginIn(group, section, { statuses, phases, people, isPart }) })
  }, [groups, group, folded, folds, isFiltered, isPastFolded, canEdit, statuses, phases, people, isPart])

  // --- To another group ------------------------------------------------------------------------------------------------------------------

  const [moved, setMoved] = useState<Moved | null>(null)
  const isGone = useRef(false)
  useEffect(() => {
    isGone.current = false
    return () => {
      isGone.current = true
    }
  }, [])
  const mayMove = useCallback((item: WorkItemListItem, to: ListGroup): boolean => {
    const { group, statuses, phases } = latest.current
    const { value } = to.section
    if (!isBoardField(group) || value === valueOf(item, group) || !mayMoveTo(item, group, value, statuses)) return false
    if (group === 'phase') return value === null || phases.some((p) => p.id === value)
    if (group !== 'status') return true
    const category = isStatusId(value) ? statuses.find((s) => s.value === value)?.category : value
    return item.status !== 'canceled' && category !== 'canceled'
  }, [])

  const wayTo = useCallback((field: BoardField, value: string | null, name: string | null): Way => {
    const { lookups, statuses } = latest.current
    const change = fieldChange(field, value)
    const person = field === 'assignee' ? lookups.people.find((p) => p.userId === value)?.displayName : null
    return { sectionId: value ?? NONE, value, name, change: change as Way['change'], shown: shownOf(change, { assigneeName: person ?? null, status: statuses.find((s) => s.value === value) ?? null }) }
  }, [])

  const send = useCallback(async (item: WorkItemListItem, field: BoardField, way: Way, seen: number | undefined): Promise<WorkItemDetail | null> => {
    const { store, group, inTurn } = latest.current
    let answer: WorkItemDetail | null = null
    await inTurn(item, seen, async (from) => {
      if (!findItem(store.getSnapshot().sections, item.id)) answer = await store.changeUnseen(item, way.change, from)
      // Of a list by something else the item stays where it is
      else if (group === field) answer = await store.regroup(item.id, way, way.change, way.shown, from)
      else if (await store.edit(item.id, way.change, way.shown, undefined, from)) answer = findItem(store.getSnapshot().sections, item.id) as unknown as WorkItemDetail
      return answer !== null
    })
    return answer
  }, [])

  const moveTo = useCallback(async (item: WorkItemListItem, field: BoardField, value: string | null, name: string | null, seen: number | undefined): Promise<boolean> => {
    const { nameOf, lookups, statuses, onBlock } = latest.current
    setMoved(null)
    const category = field === 'status' ? (isStatusId(value) ? statuses.find((s) => s.value === value)?.category : value) : null
    if (category === 'blocked') {
      onBlock(item, isStatusId(value) ? value : undefined)
      return false
    }
    const before = valueOf(item, field)
    const answer = await send(item, field, wayTo(field, value, name), seen)
    if (!answer || isGone.current) return answer !== null
    const words = field === 'phase' ? (value === null ? t('specs.views.groups.noPhase') : (name ?? t('specs.views.phaseUnknown'))) : nameOf({ id: value ?? NONE, value, name })
    const old = field === 'phase' ? (lookups.phases.find((p) => p.id === before)?.name ?? null) : null
    setMoved({
      id: item.id,
      key: item.key,
      to: words,
      back: () => {
        setMoved(null)
        const now = findItem(latest.current.store.getSnapshot().sections, item.id) ?? { ...item, version: answer.version }
        const way = wayTo(field, before, old)
        if (field === 'status' && item.status === 'blocked') Object.assign(way.change, { blockedReason: item.blockedReason }), Object.assign(way.shown, { blockedReason: item.blockedReason })
        void send(now, field, way, undefined)
      },
    })
    return true
  }, [send, wayTo, t])

  const onMove = useCallback((item: WorkItemListItem, to: ListGroup, seen: number): Promise<boolean> => {
    const { group } = latest.current
    return isBoardField(group) ? moveTo(item, group, to.section.value, to.phase?.name ?? to.section.name, seen) : Promise.resolve(false)
  }, [moveTo])
  const onMoveToPhase = useCallback((item: WorkItemListItem, phaseId: string | null) => moveTo(item, 'phase', phaseId, latest.current.phases.find((p) => p.id === phaseId)?.name ?? null, undefined), [moveTo])

  // --- New items -------------------------------------------------------------------------------------------------------------------------

  type Waiting = Written & { sectionId: string; body: CreateWorkItemBody }
  const [waiting, setWaiting] = useState<readonly Waiting[]>([])
  const [madeOutOfSight, setMadeOutOfSight] = useState<string | null>(null)
  const turns = useRef<Promise<void>>(Promise.resolve())
  const make = useCallback((one: Waiting) => {
    // One after the other: the keys follow the order in which they were written
    turns.current = turns.current.then(async () => {
      const { client, orgId, store, onChanged } = latest.current
      try {
        const item = await client.call('specs.workItems.create', { params: { orgId, projectId }, body: one.body }, { idempotencyKey: one.id, signal: AbortSignal.timeout(WRITE_TIMEOUT_MS) })
        await store.recheck(new Set([item.id]))
        if (isGone.current) return
        setWaiting((all) => all.filter((w) => w.id !== one.id))
        setMadeOutOfSight(findItem(store.getSnapshot().sections, item.id) ? null : item.key)
        onChanged()
      } catch (error) {
        if (isGone.current) return
        const problem = workItemProblem(error)
        setWaiting((all) => all.map((w) => (w.id === one.id ? { ...w, problem: t(problem.key, problem.values) } : w)))
      }
    })
  }, [projectId, t])
  const onNew = useCallback((sectionId: string, title: string) => {
    const { group, store } = latest.current
    const value = group === null || sectionId === NONE ? null : (store.getSnapshot().sections.find((s) => s.id === sectionId)?.value ?? sectionId)
    const one: Waiting = { id: createIdempotencyKey(), title, problem: null, sectionId, body: { title, ...fieldsOfGroup(group, value) } }
    setMadeOutOfSight(null)
    setWaiting((all) => [...all, one])
    make(one)
  }, [make])
  const onNewAgain = useCallback((id: string) => {
    const one = waiting.find((w) => w.id === id)
    if (!one) return
    // Its phase was deleted meanwhile: the item is made without one. It is another question then, so it has a key of its own
    const isGroupThere = latest.current.group !== 'phase' || groupsNow.current.some((g) => g.section.id === one.sectionId)
    const again: Waiting = isGroupThere ? { ...one, problem: null } : { id: createIdempotencyKey(), title: one.title, problem: null, sectionId: NONE, body: { title: one.title } }
    setWaiting((all) => all.map((w) => (w.id === id ? again : w)))
    make(again)
  }, [waiting, make])
  const onNewDrop = useCallback((id: string) => setWaiting((all) => all.filter((w) => w.id !== id)), [])
  const written = useMemo(() => Map.groupBy(waiting, (w) => w.sectionId) as ReadonlyMap<string, readonly Written[]>, [waiting])

  return {
    groups, lines, folds, folded, setFolds, onFold,
    mayMove, onMove, onMoveToPhase, moved, forgetMoved: () => setMoved(null),
    written, onNew, onNewAgain, onNewDrop, madeOutOfSight, forgetMade: () => setMadeOutOfSight(null),
  }
}
