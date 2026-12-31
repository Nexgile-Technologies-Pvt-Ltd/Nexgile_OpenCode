/** What the page Security reads: the list, page by page, one finding, the groups and the numbers. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CODE_FINDING_LIMITS, type CodeFinding, type CodeFindingGroup, type CodeFindingNumbers, type CodeFindingRow, type PlatformClient } from '@nexgile/platform-client'
import { codeOf, statusOf } from '../../shell/errors'
import { filterOf, type Asked } from './asked'

export type SecurityClient = Pick<PlatformClient, 'call' | 'download'>

export interface Read<T> {
  value: T | null
  /** `value` answers another question than the one asked now, which is on its way. */
  isOther: boolean
  error: unknown
  reading: boolean
  again(): void
}

/**
 * The answer to `read`, which `key` names. The last one stays while the next is on its way. `again` asks once more: what was there stays when that
 * fails, unless the platform says that this person may not see it any more.
 */
export function useAnswer<T>(key: string | null, read: (signal: AbortSignal) => Promise<T>): Read<T> {
  const [turn, setTurn] = useState(0)
  const [answer, setAnswer] = useState<{ key: string | null; value: T | null }>({ key: null, value: null })
  const [failed, setFailed] = useState<{ key: string | null; turn: number; error: unknown }>({ key: null, turn: 0, error: null })
  const [done, setDone] = useState<{ key: string | null; turn: number }>({ key: null, turn: 0 })
  const latest = useRef(read)
  latest.current = read
  useEffect(() => {
    if (key === null) return
    const stop = new AbortController()
    latest.current(stop.signal).then(
      (value) => {
        if (stop.signal.aborted) return
        setAnswer({ key, value })
        setDone({ key, turn })
      },
      (error: unknown) => {
        if (stop.signal.aborted) return
        setFailed({ key, turn, error })
        setDone({ key, turn })
      },
    )
    return () => stop.abort()
  }, [key, turn])
  const again = useCallback(() => setTurn((last) => last + 1), [])
  const hasFailed = failed.key === key && failed.turn === turn && failed.error !== null
  const isRefused = hasFailed && isGone(failed.error)
  const hasAnswer = answer.key === key && answer.value !== null
  return {
    value: key === null || isRefused ? null : answer.value, isOther: !hasAnswer, error: hasFailed && (isRefused || !hasAnswer) ? failed.error : null,
    reading: key !== null && !(done.key === key && done.turn === turn), again,
  }
}

/** Not one that comes and goes: what was shown is not theirs any more. */
export const isGone = (error: unknown): boolean => [403, 404].includes(statusOf(error) ?? 0) || codeOf(error) === 'feature_disabled'

export interface FindingList {
  key: string
  items: readonly CodeFindingRow[]
  total: number
  next: string | null
}

export interface ReadList {
  list: FindingList | null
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
  put(rows: readonly CodeFindingRow[]): void
}

const PER_PAGE = CODE_FINDING_LIMITS.perPage

/** What stands in the list now, after its first page was read again: null when it changed in a way that would move the rows. */
export function freshened(list: FindingList, first: { items: readonly CodeFindingRow[]; total: number; nextCursor: string | null }): FindingList | null {
  if (list.items.length <= PER_PAGE) return { key: list.key, items: first.items, total: first.total, next: first.nextCursor }
  const known = new Map(first.items.map((row) => [row.id, row]))
  const isSame = first.total === list.total && first.items.every((row, n) => list.items[n]?.id === row.id)
  return isSame ? { ...list, items: list.items.map((row) => known.get(row.id) ?? row) } : null
}

export function useFindingList(client: SecurityClient, orgId: string, asked: Asked | null): ReadList {
  const filter = useMemo(() => (asked ? filterOf(asked) : null), [asked])
  const key = filter && JSON.stringify(filter)
  const [list, setList] = useState<FindingList | null>(null)
  const [state, setState] = useState<{ key: string | null; error: unknown; moreFailed: boolean; hasNews: boolean }>({ key: null, error: null, moreFailed: false, hasNews: false })
  const [turn, setTurn] = useState(0)
  const now = useRef({ list, key })
  now.current = { list, key }
  const running = useRef<AbortController | null>(null)

  const page = useCallback(
    (cursor: string | null, signal: AbortSignal) => client.call('security.findings.list', { params: { orgId }, query: { ...(JSON.parse(now.current.key!) as ReturnType<typeof filterOf>), limit: PER_PAGE, ...(cursor && { cursor }) } }, { signal }),
    [client, orgId],
  )

  /** Reads the first page again and changes what is there without moving a row. */
  const freshen = useCallback((was: FindingList) => {
    const stop = (running.current = new AbortController())
    page(null, stop.signal).then(
      (first) => {
        if (stop.signal.aborted) return
        running.current = null
        const next = freshened(was, first)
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
  }, [page])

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

  const put = useCallback((rows: readonly CodeFindingRow[]) => {
    const said = new Map(rows.map((row) => [row.id, row]))
    setList((last) => last && { ...last, items: last.items.map((row) => { const one = said.get(row.id); return one && one.version >= row.version ? one : row }) })
  }, [])

  const isOther = list?.key !== key
  const error = state.key === key ? state.error : null
  return { list: error !== null && isGone(error) ? null : list, isOther, error, reading: key !== null && isOther && error === null, moreFailed: state.moreFailed, hasNews: state.hasNews, more, again, put }
}

export const useFinding = (client: SecurityClient, orgId: string, findingId: string | null): Read<CodeFinding> =>
  useAnswer(findingId, (signal) => client.call('security.findings.get', { params: { orgId, findingId: findingId! } }, { signal }))

export const useNumbers = (client: SecurityClient, orgId: string): Read<CodeFindingNumbers> => useAnswer(orgId, (signal) => client.call('security.numbers.get', { params: { orgId } }, { signal }))

export function useGroups(client: SecurityClient, orgId: string, asked: Asked): Read<{ items: readonly CodeFindingGroup[] }> {
  const { by } = asked
  return useAnswer(by && JSON.stringify([by, filterOf(asked)]), (signal) => client.call('security.groups.list', { params: { orgId }, query: { ...filterOf(asked), by: by! } }, { signal }))
}
