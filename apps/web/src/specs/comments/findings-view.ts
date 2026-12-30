/**
 * RVW-2: how somebody looks at the findings of a document: those of one kind only, the marks in the text hidden for
 * reading, the order of the list. It is theirs alone and stands in the address (`?findings=missing&marks=off&order=text`), so
 * a reload and a second tab with the same address show the same; the page's other parameters stay.
 *
 * SOU-2: `flags=open` shows what each flag of a page with many says, under its line.
 */
import { FINDING_KINDS, type FindingKind } from '@nexgile/platform-client'
import { allOf, type FindingOrder, type KindCounts } from './kinds'

export interface FindingsView {
  kind: FindingKind | null
  hidden: boolean
  order: FindingOrder
  /** SOU-2: each flag stands in a row under its line, also where the page has so many that only their chips would. */
  isUnfolded: boolean
}

export const ALL_FINDINGS: FindingsView = { kind: null, hidden: false, order: 'weight', isUnfolded: false }

/**
 * What of it holds for the findings that there are: a kind that nothing is left of is not looked for, and nothing is hidden when no
 * finding is there to show it again. So nobody stands before an empty list, or a text without marks, that they cannot change.
 */
export const viewFor = (view: FindingsView, counts: KindCounts): FindingsView => ({ kind: view.kind && counts[view.kind] > 0 ? view.kind : null, hidden: view.hidden && allOf(counts) > 0, order: view.order, isUnfolded: view.isUnfolded })

export function viewOfSearch(search: string): FindingsView {
  const params = new URLSearchParams(search)
  const kind = params.get('findings')
  return { kind: FINDING_KINDS.find((k) => k === kind) ?? null, hidden: params.get('marks') === 'off', order: params.get('order') === 'text' ? 'text' : 'weight', isUnfolded: params.get('flags') === 'open' }
}

/** `search` with `view` in it; what is usual is not written. */
export function searchWithView(search: string, view: FindingsView): string {
  const params = new URLSearchParams(search)
  const write = (name: string, value: string | null) => (value === null ? params.delete(name) : params.set(name, value))
  write('findings', view.kind)
  write('marks', view.hidden ? 'off' : null)
  write('order', view.order === 'text' ? 'text' : null)
  write('flags', view.isUnfolded ? 'open' : null)
  const text = params.toString()
  return text === '' ? '' : `?${text}`
}

export const sameView = (a: FindingsView, b: FindingsView): boolean => a.kind === b.kind && a.hidden === b.hidden && a.order === b.order && a.isUnfolded === b.isUnfolded

export function writeViewToAddress(view: FindingsView): void {
  if (typeof window === 'undefined' || sameView(viewOfSearch(window.location.search), view)) return
  const { pathname, search, hash } = window.location
  window.history.replaceState(window.history.state, '', `${pathname}${searchWithView(search, view)}${hash}`)
}
