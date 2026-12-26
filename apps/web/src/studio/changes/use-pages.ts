import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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

/**
 * A list of which somebody else reads the first part, again and again: the page asks each few seconds, or gets it with an entry. Older parts
 * come with a press, and stay when the first part is another one. `read` gets the id that the list ends with; keep it stable. `name` as above.
 */
export function useOlder<T extends { id: string }>(name: string, first: PageOf<T> | null, read: (before: string, signal: AbortSignal) => Promise<PageOf<T>>): Pages<T> {
  const [known, setKnown] = useState<PageOf<T> | null>(null)
  useEffect(() => {
    if (first) setKnown((now) => withFirst(now, first))
  }, [first])
  const shown = useMemo(() => first && withFirst(known, first), [known, first])

  // Who comes back gets as many as they had
  const [kept] = useState(() => keptCount(name))
  const wanted = useRef(kept)
  const [asked, setAsked] = useState<string | null>(null)
  const next = useRead(useMemo(() => (asked === null ? null : async (signal: AbortSignal) => {
    const missing = wanted.current
    let { items, more } = await read(asked, signal)
    while (more && items.length > 0 && items.length < missing) {
      const part = await read(items.at(-1)!.id, signal)
      ;[items, more] = [[...items, ...part.items], part.more]
    }
    return { items, more }
  }), [read, asked]))
  const last = shown?.items.at(-1)?.id
  useEffect(() => {
    if (!shown || wanted.current === 0 || asked !== null) return
    wanted.current = shown.more ? Math.max(0, kept - shown.items.length) : 0
    if (wanted.current > 0) setAsked(last!)
  }, [shown, asked, last, kept])
  useEffect(() => {
    if (!next.value) return
    const { items, more } = next.value
    wanted.current = 0
    setAsked(null)
    // The list may end somewhere else by now
    setKnown((now) => (now?.items.at(-1)?.id === asked ? { items: [...now!.items, ...items], more } : now))
  }, [next.value, asked])
  useKeepPlace(name, shown && wanted.current === 0 ? shown.items.length : kept)

  return { items: shown?.items ?? null, more: shown?.more ?? false, reading: next.reading, readMore: () => { if (last !== undefined) setAsked(last) }, error: next.error, again: next.again }
}

/**
 * The list with a new first part. What is older than the part stays, when it is known what stands between: the part has something that was
 * there before. Otherwise more came in the meantime than one part has, and the list begins again.
 */
export function withFirst<T extends { id: string }>(now: PageOf<T> | null, first: PageOf<T>): PageOf<T> {
  const last = first.items.at(-1)
  if (!now || !first.more || !last) return first
  const at = now.items.findIndex(({ id }) => id === last.id)
  return at === -1 || at === now.items.length - 1 ? first : { items: [...first.items, ...now.items.slice(at + 1)], more: now.more }
}
