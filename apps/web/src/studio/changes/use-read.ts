import { useCallback, useEffect, useState } from 'react'
import { isPassing } from '../studio-errors'

export interface Answer<T> {
  value: T | null
  error: unknown
  reading: boolean
  again(): void
}

/** What reads each part of the page again that got no answer: the line was gone, or the service had a fault. */
const lost = new Set<() => void>()

/**
 * The `again` of a part of the page. Pressed at one part that got no answer, it asks for every such part: a line that is back is back for all of them, and nobody has to
 * press the same button in each section. A part that was refused, or is gone, is asked for alone.
 */
export function useReadAgain(next: () => void, error: unknown): () => void {
  const isLost = error !== null && isPassing(error)
  useEffect(() => {
    if (!isLost) return
    lost.add(next)
    return () => void lost.delete(next)
  }, [isLost, next])
  return useCallback(() => (lost.has(next) ? [...lost] : [next]).forEach((one) => one()), [next])
}

/** What `read` answers. Another `read` (keep it with `useCallback`) stops the one before, and its answer is never shown. Null reads nothing. */
export function useRead<T>(read: ((signal: AbortSignal) => Promise<T>) | null): Answer<T> {
  const [turn, setTurn] = useState(0)
  const [answer, setAnswer] = useState<{ of: unknown; turn: number; value: T | null; error: unknown }>({ of: null, turn: 0, value: null, error: null })
  useEffect(() => {
    if (!read) return
    const stop = new AbortController()
    const set = (value: T | null, error: unknown) => {
      if (!stop.signal.aborted) setAnswer({ of: read, turn, value, error })
    }
    read(stop.signal).then((value) => set(value, null), (error: unknown) => set(null, error))
    return () => stop.abort()
  }, [read, turn])
  const isNow = answer.of === read && answer.turn === turn
  const again = useReadAgain(useCallback(() => setTurn((last) => last + 1), []), isNow ? answer.error : null)
  return { value: isNow ? answer.value : null, error: isNow ? answer.error : null, reading: read !== null && !isNow, again }
}

/** What was read last stays while it is read again, and when that fails. */
export function useKeptAnswer<T>({ value, error, reading }: { value: T | null; error: unknown; reading: boolean }): { value: T | null; error: unknown } {
  const [kept, setKept] = useState<{ value: T | null; error: unknown }>({ value: null, error: null })
  if (!reading && (kept.error !== error || (value !== null && kept.value !== value))) setKept({ value: value ?? kept.value, error })
  return kept
}
