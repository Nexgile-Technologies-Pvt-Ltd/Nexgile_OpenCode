import { useCallback, useEffect, useState } from 'react'
import { useRead } from './use-read'

export interface PageOf<T> {
  items: readonly T[]
  more: boolean
}

export interface Pages<T> {
  /** Null before the first page is there. */
  items: readonly T[] | null
  more: boolean
  reading: boolean
  readMore(): void
  error: unknown
  again(): void
}

/**
 * A list that comes in pages, the newest first. `read` gets the number that the last page ended with (`endOf`); keep both of them stable.
 * Another `read` begins again from the first page, and what was there stays until it answers.
 */
export function usePages<T>(read: (before: number | undefined, signal: AbortSignal) => Promise<PageOf<T>>, endOf: (last: T) => number): Pages<T> {
  const first = useRead(useCallback((signal: AbortSignal) => read(undefined, signal), [read]))
  const [shown, setShown] = useState<PageOf<T> | null>(null)
  useEffect(() => {
    if (first.value) setShown(first.value)
  }, [first.value])

  const [before, setBefore] = useState<number | null>(null)
  const readNext = useCallback((signal: AbortSignal) => read(before!, signal), [read, before])
  const next = useRead(before === null ? null : readNext)
  useEffect(() => {
    if (!next.value) return
    const { items, more } = next.value
    setBefore(null)
    // The list may have begun again meanwhile, and end somewhere else
    setShown((now) => (now && now.items.length > 0 && endOf(now.items.at(-1)!) === before ? { items: [...now.items, ...items], more } : now))
  }, [next.value, before, endOf])

  return {
    items: shown?.items ?? null,
    more: shown?.more ?? false,
    reading: first.reading || next.reading,
    readMore: () => { if (shown?.items.length) setBefore(endOf(shown.items.at(-1)!)) },
    error: first.error ?? next.error,
    again: first.error !== null ? first.again : next.again,
  }
}
