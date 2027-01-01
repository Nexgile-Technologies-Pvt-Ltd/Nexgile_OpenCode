/**
 * A list of agents that comes page by page. The first answer after a start of the service can have a part of them only (`waiting`): then it asks
 * again until all are there. What stood there before stays while it reads for other words or after a change, so the page does not jump.
 */
import { startTransition, useCallback, useEffect, useRef, useState } from 'react'
import { useReadAgain } from '../changes/use-read'
import { keptCount, useKeepPlace } from '../kept-place'

/** So often it asks for the rest by itself. The largest organisation needs fewer. */
const TURNS = 60

export interface Part {
  /** Where the next page begins. Null: there is none. */
  next: number | null
  /** Files that were not read yet. */
  waiting: number
  /** So many entries the whole list has. */
  total: number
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

/** So often it begins again when the list changes while it is read. After that it goes on with what there is. */
const BEGINS = 3

/**
 * Reads on until there are `most` entries. A page begins at a number: when the list has become shorter or longer since the page before, an entry can have moved over
 * the border, and nobody would see it. So the list is read from its beginning then.
 */
export async function readOnFrom<S, I>(
  so: { said: S; items: readonly I[] }, most: number,
  { ask, itemsOf, keyOf, nextOf, totalOf }: { ask(after: number): Promise<S>; itemsOf(said: S): readonly I[]; keyOf(item: I): string; nextOf(said: S): number | null; totalOf(said: S): number },
): Promise<{ said: S; items: readonly I[] }> {
  let { said, items } = so
  for (let begins = 0; items.length < most; ) {
    const next = nextOf(said)
    if (next === null) break
    const page = await ask(next)
    if (totalOf(page) !== totalOf(said) && begins < BEGINS) {
      begins++
      said = await ask(0)
      items = itemsOf(said)
    } else {
      items = joinedBy(items, itemsOf(page), keyOf)
      said = page
    }
  }
  return { said, items }
}

/** While files are still read, the list grows by itself, and no page behind the first one is asked for. */
const nextOf = ({ next, waiting }: Part): number | null => (waiting === 0 ? next : null)
const totalOf = ({ total }: Part): number => total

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
          const first = await ask(0, now.signal)
          const { said, items } = await readOnFrom<S, I>({ said: first, items: itemsOf(first) }, least, { ask: (after) => ask(after, now.signal), itemsOf, keyOf, nextOf, totalOf })
          if (now.signal.aborted) return
          const isAll = said.waiting === 0 || turns === TURNS - 1
          // A thousand rows take a while on a slow computer, and it answers a press and a letter in between
          startTransition(() => setState({ said, items, error: null, reading: !isAll && !quiet, readingMore: false }))
          if (isAll) return
        }
      } catch (error) {
        if (!now.signal.aborted) setState((before) => ({ ...before, error, reading: false }))
      }
    })()
    return () => stop.current?.abort()
  }, [ask, itemsOf, keyOf, turn])

  const readOn = useCallback(async (most: number): Promise<readonly I[] | null> => {
    if (!state.said || state.reading || state.readingMore) return null
    // A silent reading would bring as many as there were before
    stop.current?.abort()
    const now = new AbortController()
    stop.current = now
    setState((before) => ({ ...before, error: null, readingMore: true }))
    try {
      const { said, items } = await readOnFrom<S, I>({ said: state.said, items: state.items }, most, { ask: (after) => ask(after, now.signal), itemsOf, keyOf, nextOf: ({ next }) => next, totalOf })
      if (now.signal.aborted) return null
      startTransition(() => setState((before) => ({ ...before, said, items, readingMore: false })))
      return items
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
    again: useReadAgain(useCallback(() => {
      atLeast.current = count
      setTurn((last) => last + 1)
    }, [count]), state.error),
    refresh: useCallback(() => {
      if (isBusy) return
      atLeast.current = count
      isQuiet.current = true
      setTurn((last) => last + 1)
    }, [count, isBusy]),
  }
}
