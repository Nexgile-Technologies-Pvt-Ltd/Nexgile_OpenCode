/**
 * A list of a project that is read page by page and again when a colleague changes something. It stays as long as it was:
 * whoever has read five pages and stands in the last one stays there (`PagedList` has the rules, and what holds when a
 * page is loaded and the list is read again at the same time).
 */
import { useMemo, useRef } from 'react'
import type { PageAnswer, PagedList, PagedListSnapshot } from '../../settings/components/paged-list'
import { usePagedList } from '../../settings/components/use-paged-list'

export type LongListState<P> = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; page: P; loadingMore: boolean; moreError: unknown }

export interface LongListInput<T, P extends PageAnswer<T>> {
  /** What is listed: the project and the filters. Another one is another list. */
  of: string
  read(cursor: string | undefined): Promise<P>
  keyOf(item: T): string
  join?: (before: P, next: P) => P
  /** The rows of the filter before stay until those of the new one are there. */
  keeps?: boolean
}

export interface LongList<T, P extends PageAnswer<T>> {
  list: LongListState<P>
  /** The rows shown are those of this filter, and not (`keeps`) of the one before. */
  isAnswer: boolean
  /** The newest answer to any filter, for what does not depend on it (the counts beside the filters). */
  last: P | null
  reads: PagedList<T, P>
}

/** What a page shows. `last` is the answer to the filter before while the new one is read: only a page that `keeps` it shows it. */
export function longListOf<T, P extends PageAnswer<T>>(snap: PagedListSnapshot<T, P>, last: P | null, keeps = false): LongListState<P> {
  if (snap.status === 'error') return { status: 'error', error: snap.error }
  const page = snap.status === 'ready' ? snap.page : keeps ? last : null
  return page ? { status: 'ready', page, loadingMore: snap.loadingMore, moreError: snap.error } : { status: 'loading' }
}

export function useLongList<T, P extends PageAnswer<T>>({ of, read, keyOf, join, keeps }: LongListInput<T, P>): LongList<T, P> {
  const [snap, reads] = usePagedList<T, P>(of, read, { keyOf, join, quiet: true })
  const last = useRef<P | null>(null)
  if (snap.status !== 'loading') last.current = snap.page ?? null
  const before = last.current
  const list = useMemo(() => longListOf(snap, before, keeps), [snap, before, keeps])
  return { list, isAnswer: snap.status === 'ready', last: before, reads }
}
