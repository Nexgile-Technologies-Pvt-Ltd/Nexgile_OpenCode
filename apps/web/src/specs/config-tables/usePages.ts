/**
 * The list of a configuration table that is shown in views and pages: the flags of a list (DBR-5), the jobs of a plan
 * (DBR-6). The first page is read again whenever the project changes; the ones after it come on a press.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useQuietRead, type ReadState } from '../feature-rules/useQuietRead'
import type { SpecsProblem } from '../specs-errors'

interface PageOf<T> {
  /** The import that the page is of. */
  version: number
  items: readonly T[]
  total: number
}

export interface PagesInput<Q extends object, T, P extends PageOf<T>> {
  orgId: string
  projectId: string
  /** The import that is shown. */
  version: number
  /** What is shown, and how it is changed: the page keeps it in its address. */
  query: Q
  onQuery(next: Q): void
  readPage(query: Q & { offset?: number }): Promise<P>
  keyOf(item: T): string
  problemOf(error: unknown): SpecsProblem
  /** Somebody imported the table again: these are other rows. */
  onNewer(): void
}

export interface Pages<Q extends object, T, P extends PageOf<T>> {
  query: Q
  state: ReadState<P>
  /** The first page, and every one that was read. */
  found: P | null
  items: readonly T[]
  busy: boolean
  problem: SpecsProblem | null
  /** The line that counts the items: the focus goes there when the button of the last page is gone. */
  count: RefObject<HTMLParagraphElement>
  show(next: Partial<Q>): void
  loadMore(): Promise<void>
  reload(): void
}

export function usePages<Q extends object, T, P extends PageOf<T>>({ orgId, projectId, version, query, onQuery, readPage, keyOf, problemOf, onNewer }: PagesInput<Q, T, P>): Pages<Q, T, P> {
  /** The pages after the first one, of this query. */
  const [after, setAfter] = useState<{ of: Q; items: readonly T[] }>({ of: query, items: [] })
  const more = after.of === query ? after.items : []
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const round = useRef(0)
  const count = useRef<HTMLParagraphElement>(null)
  const read = useCallback(async () => {
    const page = await readPage(query)
    if (page.version !== version) onNewer()
    return page
  }, [readPage, query, version, onNewer])
  const { state, reload } = useQuietRead(read, orgId, projectId)
  const found = state.status === 'ready' ? state.value : null
  const here = new Set(found?.items.map(keyOf))
  const items = found ? [...found.items, ...more.filter((item) => !here.has(keyOf(item)))] : []

  function show(next: Partial<Q>) {
    onQuery({ ...query, ...next })
  }
  // also when somebody goes back to another query
  useEffect(() => {
    round.current++
    setProblem(null)
    setBusy(false)
  }, [query])
  async function loadMore() {
    if (!found) return
    const mine = ++round.current
    setBusy(true)
    setProblem(null)
    try {
      const page = await readPage({ ...query, offset: items.length })
      if (mine !== round.current) return
      if (page.version !== version) return onNewer()
      setAfter({ of: query, items: [...more, ...page.items] })
      // the button of the last page is gone: the focus goes to the line that counts them
      if (items.length + page.items.length >= found.total) count.current?.focus()
    } catch (error) {
      if (mine === round.current) setProblem(problemOf(error))
    } finally {
      if (mine === round.current) setBusy(false)
    }
  }
  return { query, state, found, items, busy, problem, count, show, loadMore, reload: () => void reload(false) }
}
