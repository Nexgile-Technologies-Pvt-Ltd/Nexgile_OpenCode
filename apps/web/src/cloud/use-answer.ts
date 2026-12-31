/** What a page of Cowork reads from the platform: one answer, which stays while the next one is on its way. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { codeOf, statusOf } from '../shell/errors'

export interface Read<T> {
  value: T | null
  /** `value` answers another question than the one asked now, which is on its way. */
  isOther: boolean
  error: unknown
  reading: boolean
  again(): void
  /** What the platform answered to a change: it takes the place of the last answer, and of one that is on its way. */
  put(value: T): void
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
  const running = useRef<AbortController | null>(null)
  useEffect(() => {
    if (key === null) return
    const stop = (running.current = new AbortController())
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
  const put = useCallback((value: T) => {
    running.current?.abort()
    setAnswer({ key, value })
    setDone({ key, turn })
  }, [key, turn])
  const hasFailed = failed.key === key && failed.turn === turn && failed.error !== null
  const isRefused = hasFailed && isGone(failed.error)
  const hasAnswer = answer.key === key && answer.value !== null
  return {
    value: key === null || isRefused ? null : answer.value, isOther: !hasAnswer, error: hasFailed && (isRefused || !hasAnswer) ? failed.error : null,
    reading: key !== null && !(done.key === key && done.turn === turn), again, put,
  }
}

/** Not one that comes and goes: what was shown is not theirs any more. */
export const isGone = (error: unknown): boolean => [403, 404].includes(statusOf(error) ?? 0) || codeOf(error) === 'feature_disabled'
