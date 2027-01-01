/** A long list of the platform, page by page: it can be read on, and it is looked at again without moving a row under the eyes of somebody. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { isGone } from './use-answer'

interface Row {
  id: string
}
export interface Page<T> {
  items: readonly T[]
  total: number
  nextCursor: string | null
}
export interface PagedList<T> {
  key: string
  items: readonly T[]
  total: number
  next: string | null
}

export interface ReadPages<T> {
  list: PagedList<T> | null
  isOther: boolean
  error: unknown
  reading: boolean
  /** The next page did not come. */
  moreFailed: boolean
  /** Others came or went since the list was read, and it is too long to change by itself under the eyes of somebody. */
  hasNews: boolean
  more(): void
  /** Looks what changed. `anew`: reads it from the beginning. */
  again(anew?: boolean): void
  /** What the platform answered to a change. */
  put(rows: readonly T[]): void
}

/** What stands in the list now, after its first page was read again: null when it changed in a way that would move the rows. */
export function freshened<T extends Row>(list: PagedList<T>, first: Page<T>, perPage: number): PagedList<T> | null {
  if (list.items.length <= perPage) return { key: list.key, items: first.items, total: first.total, next: first.nextCursor }
  const known = new Map(first.items.map((row) => [row.id, row]))
  const isSame = first.total === list.total && first.items.every((row, n) => list.items[n]?.id === row.id)
  return isSame ? { ...list, items: list.items.map((row) => known.get(row.id) ?? row) } : null
}

/**
 * `key` names the question; null: nothing is asked. `read` gets the page after `cursor`. `isNewer`: whether what the platform answered to a change takes the place of a row that stands there.
 */
export function usePages<T extends Row>(key: string | null, perPage: number, read: (cursor: string | null, signal: AbortSignal) => Promise<Page<T>>, isNewer: (one: T, than: T) => boolean = () => true): ReadPages<T> {
  const [list, setList] = useState<PagedList<T> | null>(null)
  const [state, setState] = useState<{ key: string | null; error: unknown; moreFailed: boolean; hasNews: boolean }>({ key: null, error: null, moreFailed: false, hasNews: false })
  const [turn, setTurn] = useState(0)
  const now = useRef({ list, key })
  now.current = { list, key }
  const running = useRef<AbortController | null>(null)

  const latest = useRef({ read, isNewer })
  latest.current = { read, isNewer }
  const page = useCallback((cursor: string | null, signal: AbortSignal) => latest.current.read(cursor, signal), [])

  /** Reads the first page again and changes what is there without moving a row. */
  const freshen = useCallback((was: PagedList<T>) => {
    const stop = (running.current = new AbortController())
    page(null, stop.signal).then(
      (first) => {
        if (stop.signal.aborted) return
        running.current = null
        const next = freshened(was, first, perPage)
        if (next) setList((last) => (last === was ? next : last))
        setState((last) => ({ ...last, hasNews: next === null }))
      },
      (error: unknown) => {
        if (stop.signal.aborted) return
        running.current = null
        // what is only away for a moment is asked again the next time
        if (isGone(error)) setState((last) => ({ ...last, error }))
      },
    )
    return stop
  }, [page, perPage])

  // the first page, for another question or from the beginning
  const readAt = useRef(turn)
  useEffect(() => {
    if (key === null) return
    running.current?.abort()
    const { list: was } = now.current
    const isBack = was?.key === key && readAt.current === turn
    readAt.current = turn
    // somebody comes back from a finding: the list is where they left it
    if (isBack) {
      const stop = freshen(was)
      return () => stop.abort()
    }
    const stop = (running.current = new AbortController())
    page(null, stop.signal).then(
      (first) => {
        if (stop.signal.aborted) return
        running.current = null
        setList({ key, items: first.items, total: first.total, next: first.nextCursor })
        setState({ key, error: null, moreFailed: false, hasNews: false })
      },
      (error: unknown) => {
        if (stop.signal.aborted) return
        running.current = null
        setState({ key, error, moreFailed: false, hasNews: false })
      },
    )
    return () => stop.abort()
  }, [key, page, freshen, turn])

  const more = useCallback(() => {
    const { list: was, key: asks } = now.current
    if (running.current || !was?.next || was.key !== asks) return
    const stop = (running.current = new AbortController())
    setState((last) => ({ ...last, moreFailed: false }))
    page(was.next, stop.signal).then(
      (next) => {
        if (stop.signal.aborted) return
        running.current = null
        setList((last) => {
          if (last?.key !== was.key) return last
          const known = new Set(last.items.map(({ id }) => id))
          return { ...last, items: [...last.items, ...next.items.filter(({ id }) => !known.has(id))], next: next.nextCursor }
        })
      },
      () => {
        if (stop.signal.aborted) return
        running.current = null
        setState((last) => ({ ...last, moreFailed: true }))
      },
    )
  }, [page])

  const again = useCallback((anew = false) => {
    const { list: was, key: asks } = now.current
    if (anew || !was || was.key !== asks) return setTurn((last) => last + 1)
    if (!running.current) freshen(was)
  }, [freshen])

  const put = useCallback((rows: readonly T[]) => {
    const said = new Map(rows.map((row) => [row.id, row]))
    setList((last) => last && { ...last, items: last.items.map((row) => { const one = said.get(row.id); return one && latest.current.isNewer(one, row) ? one : row }) })
  }, [])

  const isOther = list?.key !== key
  const error = state.key === key ? state.error : null
  return { list: error !== null && isGone(error) ? null : list, isOther, error, reading: key !== null && isOther && error === null, moreFailed: state.moreFailed, hasNews: state.hasNews, more, again, put }
}
