/**
 * A list of agents that comes page by page. The first answer after a start of the service can have a part of them only (`waiting`): then it asks
 * again until all are there. What stood there before stays while it reads for other words or after a change, so the page does not jump.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { keptCount, useKeepPlace } from '../kept-place'

/** So often it asks for the rest by itself. The largest organisation needs fewer. */
const TURNS = 60

export interface Part {
  /** Where the next page begins. Null: there is none. */
  next: number | null
  /** Files that were not read yet. */
  waiting: number
}

export interface Paged<S extends Part, I> {
  /** What the service said last. Null before the first answer. */
  said: S | null
  items: readonly I[]
  error: unknown
  reading: boolean
  readingMore: boolean
  /** Reads the same again, and as many as there are now. */
  again(): void
  /** The same without a word of it: what is shown may be older than what is true. Does nothing while something is read. */
  refresh(): void
  more(): void
  /** Reads all pages that are left, up to `most` entries. Null: that did not work, and `error` says why. */
  rest(most: number): Promise<readonly I[] | null>
}

/** The pages one after the other. While somebody saves, an entry can move from one page to the next: it stays where it was first. */
export function joinedBy<I>(before: readonly I[], next: readonly I[], keyOf: (item: I) => string): I[] {
  const there = new Set(before.map(keyOf))
  return [...before, ...next.filter((one) => !there.has(keyOf(one)))]
}

/** `ask` gives one page: keep it with `useCallback`. Another one stops the one before. `itemsOf` and `keyOf` never change. `name`: under which the page keeps how much there was. */
export function usePaged<S extends Part, I>(name: string, ask: (after: number, signal: AbortSignal) => Promise<S>, itemsOf: (said: S) => readonly I[], keyOf: (item: I) => string): Paged<S, I> {
  const [state, setState] = useState<Pick<Paged<S, I>, 'said' | 'items' | 'error' | 'reading' | 'readingMore'>>({ said: null, items: [], error: null, reading: true, readingMore: false })
  const [turn, setTurn] = useState(0)
  const stop = useRef<AbortController | null>(null)
  /** Who comes back, and who changed something, gets as many as they had. */
  const atLeast = useRef(keptCount(name))
  const asked = useRef(ask)
  /** The next reading is one of `refresh`. */
  const isQuiet = useRef(false)

  useEffect(() => {
    const now = new AbortController()
    stop.current = now
    if (asked.current !== ask) atLeast.current = 0
    asked.current = ask
    const least = atLeast.current
    const quiet = isQuiet.current
    isQuiet.current = false
    if (!quiet) setState((before) => ({ ...before, error: null, reading: true, readingMore: false }))
    void (async () => {
      try {
        for (let turns = 0; turns < TURNS; turns++) {
          let said = await ask(0, now.signal)
          let items = [...itemsOf(said)]
          while (!now.signal.aborted && said.waiting === 0 && said.next !== null && items.length < least) {
            said = await ask(said.next, now.signal)
            items = joinedBy(items, itemsOf(said), keyOf)
          }
          if (now.signal.aborted) return
          const isAll = said.waiting === 0 || turns === TURNS - 1
          setState({ said, items, error: null, reading: !isAll && !quiet, readingMore: false })
          if (isAll) return
        }
      } catch (error) {
        if (!now.signal.aborted) setState((before) => ({ ...before, error, reading: false }))
      }
    })()
    return () => stop.current?.abort()
  }, [ask, itemsOf, keyOf, turn])

  const readOn = useCallback(async (most: number): Promise<readonly I[] | null> => {
    let { said, items } = state
    if (!said || state.reading || state.readingMore) return null
    // A silent reading would bring as many as there were before
    stop.current?.abort()
    const now = new AbortController()
    stop.current = now
    setState((before) => ({ ...before, error: null, readingMore: true }))
    try {
      while (said.next !== null && items.length < most) {
        const page = await ask(said.next, now.signal)
        if (now.signal.aborted) return null
        items = joinedBy(items, itemsOf(page), keyOf)
        said = page
      }
      const [last, all] = [said, items]
      setState((before) => ({ ...before, said: last, items: all, readingMore: false }))
      return all
    } catch (error) {
      if (!now.signal.aborted) setState((before) => ({ ...before, error, readingMore: false }))
      return null
    }
  }, [ask, itemsOf, keyOf, state])

  const count = state.items.length
  const isBusy = state.reading || state.readingMore
  useKeepPlace(name, state.said ? count : keptCount(name))
  return {
    ...state,
    more: useCallback(() => void readOn(count + 1), [readOn, count]),
    rest: readOn,
    again: useCallback(() => {
      atLeast.current = count
      setTurn((last) => last + 1)
    }, [count]),
    refresh: useCallback(() => {
      if (isBusy) return
      atLeast.current = count
      isQuiet.current = true
      setTurn((last) => last + 1)
    }, [count, isBusy]),
  }
}
