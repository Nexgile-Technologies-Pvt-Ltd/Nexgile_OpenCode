/**
 * The table's row selection (SPC-11 step 3): a checkbox per row, Shift+click for the rows between the last one
 * clicked and this one, and the header's checkbox for every row read. Selected items are kept by id, so a row that
 * another person edits (or that moves) stays selected. A bulk edit takes at most 200 items.
 */
import { WORK_ITEM_QUERY_LIMITS } from '@nexgile/platform-client'

export interface Selection {
  ids: ReadonlySet<string>
  /** The row clicked last without Shift: where a Shift+click range starts. */
  anchor: string | null
}

export const NO_SELECTION: Selection = { ids: new Set(), anchor: null }

/** The most items one bulk edit changes. */
export const BULK_MAX = WORK_ITEM_QUERY_LIMITS.bulkItems

/**
 * A click on a row's checkbox. With `shift` and an anchor among `order` (the ids of the rows read, in order), every
 * row between the anchor and this one takes this row's new state.
 */
export function clickRow(sel: Selection, id: string, order: readonly string[], shift: boolean): Selection {
  const on = !sel.ids.has(id)
  const next = new Set(sel.ids)
  const from = shift && sel.anchor !== null ? order.indexOf(sel.anchor) : -1
  const to = order.indexOf(id)
  if (from !== -1 && to !== -1) {
    const [a, b] = from < to ? [from, to] : [to, from]
    for (const x of order.slice(a, b + 1)) {
      if (on) next.add(x)
      else next.delete(x)
    }
    return { ids: next, anchor: sel.anchor }
  }
  if (on) next.add(id)
  else next.delete(id)
  return { ids: next, anchor: id }
}

/** The header's checkbox: every row read, or none when they all were. */
export function toggleAll(sel: Selection, order: readonly string[]): Selection {
  const all = order.length > 0 && order.every((id) => sel.ids.has(id))
  return all ? NO_SELECTION : { ids: new Set(order), anchor: null }
}

/** `checked`, `mixed` or `unchecked`, for the header's checkbox. */
export function headerState(sel: Selection, order: readonly string[]): 'checked' | 'mixed' | 'unchecked' {
  const n = order.filter((id) => sel.ids.has(id)).length
  return n === 0 ? 'unchecked' : n === order.length ? 'checked' : 'mixed'
}

/** The selected ids still among the rows read, in row order. */
export function selectedInOrder(sel: Selection, order: readonly string[]): string[] {
  return order.filter((id) => sel.ids.has(id))
}
