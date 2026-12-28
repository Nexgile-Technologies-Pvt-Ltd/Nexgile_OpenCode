/**
 * What of a work item is shown on the new screens, and where (WRK-2), as data, so it is tested without a browser: a field without a
 * value is not shown but listed under **Add a field**, the states that come next stand first in the menu of the state, and a
 * change that is on its way shows at once.
 */
import type { WorkItemDetail, WorkItemStatus, WorkItemStatusList } from '@nexgile/platform-client'
import { setInJira, taskOwned, type ItemChange } from './model'
import type { StatusChoice } from './statuses'

/** The fields at the right, in their order. */
export const ITEM_FIELDS = ['assignee', 'priority', 'phase', 'model', 'waitsFor', 'blocks', 'startDate', 'dueDate', 'labels', 'type', 'parent', 'requirementIds'] as const
export type ItemField = (typeof ITEM_FIELDS)[number]

type Shown = Pick<WorkItemDetail, 'assigneeId' | 'priority' | 'phaseId' | 'waitsFor' | 'blocks' | 'startDate' | 'dueDate' | 'labels' | 'type' | 'parentKey' | 'requirementIds' | 'specId'>

/** The usual value counts as none: nobody has to read "No priority" or "Feature". */
const HAS_VALUE: Record<ItemField, (item: Shown) => boolean> = {
  assignee: (item) => item.assigneeId !== null,
  priority: (item) => item.priority !== 'none',
  phase: (item) => item.phaseId !== null,
  // The one that says its usual value too, where there is something to choose (`shownFields`)
  model: () => false,
  waitsFor: (item) => item.waitsFor.length > 0,
  blocks: (item) => item.blocks.length > 0,
  startDate: (item) => item.startDate !== null,
  dueDate: (item) => item.dueDate !== null,
  labels: (item) => item.labels.length > 0,
  type: (item) => item.type !== 'feature',
  parent: (item) => item.parentKey !== null,
  requirementIds: (item) => item.requirementIds.length > 0 || item.specId !== null,
}

/** `mayChooseModel`: the words for a model mean different ones here (CWK-7), so the item says which one works on it. */
export const shownFields = (item: Shown, { mayChooseModel = false }: { mayChooseModel?: boolean } = {}): ItemField[] =>
  ITEM_FIELDS.filter((field) => (field === 'model' ? mayChooseModel : HAS_VALUE[field](item)))

/** What an item can have more than one of: it stays in the list of what can be added. */
const MANY: ReadonlySet<ItemField> = new Set(['waitsFor'])

/** The fields that a person who may change the item can add to it. What a task line or a ticket sets is changed there. */
export function fieldsToAdd(item: Shown & Pick<WorkItemDetail, 'taskRef' | 'detachedAt' | 'status' | 'ticket'>): ItemField[] {
  const isOwned = taskOwned(item)
  return ITEM_FIELDS.filter((field) => {
    if (field === 'blocks' || field === 'model') return false
    if (isOwned && (field === 'parent' || field === 'requirementIds')) return false
    if (field === 'requirementIds') return item.requirementIds.length === 0
    return !setInJira(item, field) && (MANY.has(field) || !HAS_VALUE[field](item))
  })
}

/** Nobody has said yet what is to be done. */
export const isEmptyItem = (item: Pick<WorkItemDetail, 'description' | 'criteria'>): boolean => item.description.purpose.trim() === '' && !hasCriteria(item)
export const hasCriteria = (item: Pick<WorkItemDetail, 'description' | 'criteria'>): boolean => item.description.acceptance.length > 0 || item.criteria.length > 0

/** Where the work goes from each state, the most usual first. */
const NEXT: Readonly<Record<WorkItemStatus, readonly WorkItemStatus[]>> = {
  backlog: ['ready', 'in_progress'],
  ready: ['in_progress', 'blocked'],
  in_progress: ['in_review', 'done', 'blocked'],
  in_review: ['done', 'in_progress'],
  blocked: ['in_progress', 'ready'],
  done: ['in_progress'],
  canceled: [],
}

/**
 * The states to choose from: the one it has, under it those that come next, then the others. So one press of the arrow key is the usual next
 * step. In a project with states of its own, the later ones of the same kind come first of the next ones.
 */
export function statesByNext(choices: readonly StatusChoice[], value: string): { now: StatusChoice | null; next: StatusChoice[]; others: StatusChoice[] } {
  const at = choices.findIndex((choice) => choice.value === value)
  const now = choices[at]
  if (!now) return { now: null, next: [], others: [...choices] }
  const next = [
    ...choices.slice(at + 1).filter((choice) => choice.category === now.category),
    ...NEXT[now.category].flatMap((category) => choices.filter((choice) => choice.category === category)),
  ]
  return { now, next, others: choices.filter((choice) => choice !== now && !next.includes(choice)) }
}

export type StateTone = 'neutral' | 'accent' | 'good' | 'wait' | 'bad'
export const STATE_TONES: Readonly<Record<WorkItemStatus, StateTone>> = { backlog: 'neutral', ready: 'neutral', in_progress: 'accent', in_review: 'wait', blocked: 'bad', done: 'good', canceled: 'neutral' }

interface Known {
  people: ReadonlyArray<{ userId: string; displayName: string | null }>
  statuses: Pick<WorkItemStatusList, 'items'> | null
}

/** The item with a change that is not answered yet: the person sees at once what they chose. When it is refused, the old value is back. */
export function withChange(item: WorkItemDetail, change: ItemChange | null, { people, statuses }: Known): WorkItemDetail {
  if (!change) return item
  const { status, statusId, assigneeId, labels, parent, description, title, priority, type, phaseId, startDate, dueDate, requirementIds, blockedReason, model } = change
  const own = statusId ? statuses?.items.find((one) => one.id === statusId) : undefined
  return {
    ...item,
    ...defined({ title, priority, type, phaseId, startDate, dueDate, requirementIds, blockedReason, model, parentKey: parent }),
    ...(own ? { status: own.category, statusId: own.id, statusName: own.name } : status ? { status, statusId: null, statusName: null } : {}),
    ...(assigneeId !== undefined ? { assigneeId, assigneeName: people.find((one) => one.userId === assigneeId)?.displayName ?? null, assigneeFormer: false } : {}),
    ...(labels ? { labels: labels.map((name) => item.labels.find((label) => label.name === name) ?? { id: name, name, colour: '#808080' }) } : {}),
    ...(description ? { description: { ...item.description, ...defined(description) } } : {}),
  }
}

const defined = <T extends object>(fields: T) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as { [K in keyof T]-?: Exclude<T[K], undefined> }
