/**
 * Undo of a bulk edit (#1865, "somebody takes back what they just did"): forty items that got one status had several before, so nobody
 * can give them back by hand. The answer of a bulk edit says what each item that changed had (`before`); from that come the changes that
 * give it back, one for all items that had the same. Pure.
 */
import type { BulkUpdateWorkItemsBody, WorkItemBefore } from '@nexgile/platform-client'

type BulkSet = BulkUpdateWorkItemsBody['set']

export interface BulkBack {
  /** What each group of items gets back. */
  groups: Array<{ keys: string[]; set: BulkSet }>
  /** Items that were canceled: a bulk edit cancels none, so each goes back alone. */
  canceled: string[]
}

const has = (names: readonly string[], name: string) => names.some((n) => n.toLowerCase() === name.toLowerCase())

/** Of the labels that a change added or took away, those that something with the labels `was` did not have, or had. */
export function labelsBack(was: readonly string[], change: { labelsAdd?: readonly string[] | undefined; labelsRemove?: readonly string[] | undefined }): { labelsAdd?: string[]; labelsRemove?: string[] } {
  const came = (change.labelsAdd ?? []).filter((n) => !has(was, n))
  const went = was.filter((n) => has(change.labelsRemove ?? [], n))
  return { ...(came.length > 0 ? { labelsRemove: came } : {}), ...(went.length > 0 ? { labelsAdd: went } : {}) }
}

/** What gives one item back what `set` wrote over; null when nothing is left to give back. */
function setBack(was: WorkItemBefore, set: BulkSet): BulkSet | null {
  const back: Record<string, unknown> = {}
  if (was.status !== undefined && was.status !== 'canceled') {
    if (was.statusId) back.statusId = was.statusId
    else back.status = was.status
    if (was.status === 'blocked' && was.blockedReason) back.blockedReason = was.blockedReason
  }
  if (was.assigneeId !== undefined) back.assignee = was.assigneeId
  if (was.priority !== undefined) back.priority = was.priority
  if (was.phaseId !== undefined) back.phase = was.phaseId
  if (was.dueDate !== undefined) back.dueDate = was.dueDate
  if (was.labels !== undefined) Object.assign(back, labelsBack(was.labels, set))
  return Object.keys(back).length > 0 ? (back as BulkSet) : null
}

/** What takes the bulk edit `set` back for the items that it changed; null when there is nothing to take back. */
export function bulkBackOf(before: readonly WorkItemBefore[], set: BulkSet): BulkBack | null {
  const groups = new Map<string, { keys: string[]; set: BulkSet }>()
  const canceled: string[] = []
  for (const was of before) {
    if (was.status === 'canceled') canceled.push(was.key)
    const back = setBack(was, set)
    if (!back) continue
    const id = JSON.stringify(back)
    const group = groups.get(id)
    if (group) group.keys.push(was.key)
    else groups.set(id, { keys: [was.key], set: back })
  }
  return groups.size + canceled.length > 0 ? { groups: [...groups.values()], canceled } : null
}
