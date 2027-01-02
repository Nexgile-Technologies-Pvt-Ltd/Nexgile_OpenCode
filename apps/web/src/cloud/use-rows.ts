/** A long list on a page of Cowork: the first part, more of it at a press, and all that is shown read again. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isGone } from './use-answer'

export interface Rows<T> {
  /** Null: not read yet. */
  items: T[] | null
  /** They answer another question than the one asked now. */
  isOther: boolean
  isMore: boolean
  error: unknown
  moreError: unknown
  reading: boolean
  more(): void
  /** Read again. Asked while an answer is on its way, which may be from before the change that somebody made meanwhile: once more right after it. */
  again(): void
}

const FIRST = 50
const MOST_AT_ONCE = 100

/** The rows that `page` gives for the question `key`. Reading again asks for as many as are shown, so that nothing below jumps away. */
export function useRows<T>(key: string, page: (query: { limit: number; cursor?: string }, signal: AbortSignal) => Promise<{ items: readonly T[]; nextCursor: string | null }>, idOf: (row: T) => string): Rows<T> {
  const [state, setState] = useState<{ key: string; items: T[] | null; next: string | null; error: unknown }>({ key, items: null, next: null, error: null })
  const [busy, setBusy] = useState(false)
  const [moreError, setMoreError] = useState<unknown>(null)
  const running = useRef<AbortController | null>(null)
  const isOnItsWay = useRef(false)
  const isAskedAgain = useRef(false)
  const latest = useRef({ page, idOf })
  latest.current = { page, idOf }
  const shown = useRef(0)
  shown.current = state.key === key ? (state.items?.length ?? 0) : 0

  const read = useCallback(async (cursor: string | null) => {
    running.current?.abort()
    const stop = (running.current = new AbortController())
    isOnItsWay.current = true
    if (cursor === null) isAskedAgain.current = false
    setBusy(true)
    setMoreError(null)
    try {
      const wanted = cursor === null ? Math.max(FIRST, shown.current) : FIRST
      const items: T[] = []
      let next: string | null = cursor
      do {
        const answer = await latest.current.page({ limit: Math.min(MOST_AT_ONCE, wanted - items.length), ...(next !== null && { cursor: next }) }, stop.signal)
        if (stop.signal.aborted) return
        items.push(...answer.items)
        next = answer.nextCursor
      } while (next !== null && items.length < wanted)
      // known before it is drawn, for when the list is read again right away
      shown.current = (cursor === null ? 0 : shown.current) + items.length
      setState((last) => {
        if (cursor === null) return { key, items, next, error: null }
        const known = new Set(last.items?.map(latest.current.idOf))
        return { key, items: [...(last.items ?? []), ...items.filter((row) => !known.has(latest.current.idOf(row)))], next, error: null }
      })
    } catch (error) {
      if (stop.signal.aborted) return
      if (cursor !== null && !isGone(error)) setMoreError(error)
      // what is there stays when it could not be read again
      else setState((last) => (last.items !== null && last.key === key && !isGone(error) ? last : { key, items: isGone(error) ? null : last.key === key ? last.items : null, next: null, error }))
    }
    if (running.current !== stop) return
    isOnItsWay.current = false
    if (isAskedAgain.current) void read(null)
    else setBusy(false)
  }, [key])
  useEffect(() => {
    void read(null)
    return () => running.current?.abort()
  }, [read])
  const { items, next, error } = state
  const more = useCallback(() => { if (next !== null && !busy) void read(next) }, [next, busy, read])
  const again = useCallback(() => {
    if (isOnItsWay.current) isAskedAgain.current = true
    else void read(null)
  }, [read])
  return useMemo(() => ({ items, isOther: state.key !== key, isMore: next !== null, error, moreError, reading: busy, more, again }), [items, state.key, key, next, error, moreError, busy, more, again])
}
