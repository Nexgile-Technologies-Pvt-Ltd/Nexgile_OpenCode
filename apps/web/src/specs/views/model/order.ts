/**
 * The list's order in the browser, the same as the server's (`apps/platform-api/src/specs/work-items/query.ts`): each
 * sort term in turn, nulls last both ways, then the item's key (project key, then number) when the sort does not name
 * it. Text compares lower-cased and code point by code point, as `collate "C"` does. Live updates use it to put an
 * item that changed back in its place without reading the whole list again.
 */
import { WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, type WorkItemListItem, type WorkItemSortKey } from '@nexgile/platform-client'
import { statusRank } from '../../items/statuses'

type Value = string | number | null

const cmp = (a: string | number, b: string | number): number => (a < b ? -1 : a > b ? 1 : 0)

/** Code point order (`collate "C"` on UTF-8 text). */
function codePoints(a: string, b: string): number {
  const x = [...a]
  const y = [...b]
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!
    if (d !== 0) return d < 0 ? -1 : 1
  }
  return cmp(x.length, y.length)
}

function projectKeyOf(key: string): string {
  return key.slice(0, key.lastIndexOf('-'))
}

/** The value an item sorts by for a key (null sorts last). */
export function sortValue(item: WorkItemListItem, key: WorkItemSortKey): Value {
  switch (key) {
    case 'key':
      return item.number
    case 'title':
      return item.title === undefined ? null : item.title.toLowerCase()
    case 'status':
      // the server's order (WI-4): the category, then the status's place in the project's list
      return item.status === undefined ? null : statusRank({ status: item.status, statusId: item.statusId ?? null })
    case 'priority':
      return item.priority === undefined ? null : WORK_ITEM_PRIORITIES.indexOf(item.priority)
    case 'assignee':
      return item.assigneeName ? item.assigneeName.toLowerCase() : null
    case 'due_date':
      return item.dueDate ?? null
    case 'start_date':
      return item.startDate ?? null
    case 'updated_at':
      return item.updatedAt
    case 'order':
      return item.orderKey ?? null
  }
}

function compareValues(a: Value, b: Value, desc: boolean): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  const d = typeof a === 'string' && typeof b === 'string' ? codePoints(a, b) : cmp(a, b)
  return desc ? -d : d
}

function compareKeys(a: WorkItemListItem, b: WorkItemListItem, desc: boolean): number {
  const p = codePoints(projectKeyOf(a.key), projectKeyOf(b.key))
  const d = p !== 0 ? p : cmp(a.number, b.number)
  return desc ? -d : d
}

/** The order of two items under `sort` (terms such as `priority`, `-due_date`; empty: by key). */
export function compareItems(a: WorkItemListItem, b: WorkItemListItem, sort: readonly string[]): number {
  const terms = (sort.length > 0 ? sort : ['key']).map((t) => ({ key: t.replace(/^-/, '') as WorkItemSortKey, desc: t.startsWith('-') }))
  for (const t of terms) {
    const d = t.key === 'key' ? compareKeys(a, b, t.desc) : compareValues(sortValue(a, t.key), sortValue(b, t.key), t.desc)
    if (d !== 0) return d
  }
  return terms.some((t) => t.key === 'key') ? 0 : compareKeys(a, b, false)
}

/**
 * Where `item` goes among `items` (already in order): the index of the first item it comes before. `items.length`
 * when it comes after all of them.
 */
export function placeOf(items: readonly WorkItemListItem[], item: WorkItemListItem, sort: readonly string[]): number {
  let lo = 0
  let hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (compareItems(items[mid]!, item, sort) <= 0) lo = mid + 1
    else hi = mid
  }
  return lo
}
