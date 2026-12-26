import { useCallback, useEffect, useRef, useState } from 'react'
import { KEPT_AT_MOST, keptCount, useKeepPlace } from '../kept-place'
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
 * Another `read` begins again, with as much as there was, and that stays until it answers. `name`: under it the length of the list is kept
 * for whoever comes back to it.
 */
export function usePages<T>(name: string, read: (before: number | undefined, signal: AbortSignal) => Promise<PageOf<T>>, endOf: (last: T) => number): Pages<T> {
  const [shown, setShown] = useState<PageOf<T> | null>(null)
  const count = shown?.items.length ?? keptCount(name)
  useKeepPlace(name, count)
  const wanted = useRef(count)
  wanted.current = Math.min(count, KEPT_AT_MOST)
  const first = useRead(useCallback(async (signal: AbortSignal) => {
    let { items, more } = await read(undefined, signal)
    while (more && items.length > 0 && items.length < wanted.current) {
      const next = await read(endOf(items.at(-1)!), signal)
      ;[items, more] = [[...items, ...next.items], next.more]
    }
    return { items, more }
  }, [read, endOf]))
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
