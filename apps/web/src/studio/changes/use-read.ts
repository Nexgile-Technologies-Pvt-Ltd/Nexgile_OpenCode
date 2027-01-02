import { useCallback, useEffect, useRef, useState } from 'react'
import { steadyNow } from '@nexgile/ui/steady-clock'
import { onBack } from '../../last-use'
import { useAsksAgain } from '../../shell/asks-again'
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
 * press the same button in each section. A part that was refused, or is gone, is asked for alone. Where nobody was reached, it is asked for without a press as soon as
 * somebody answers (`useAsksAgain`): `byItself` does that, for a part that can leave its words where they are until the answer is there.
 */
export function useReadAgain(next: () => void, error: unknown, byItself = next): () => void {
  const isLost = error !== null && isPassing(error)
  useEffect(() => {
    if (!isLost) return
    lost.add(next)
    return () => void lost.delete(next)
  }, [isLost, next])
  useAsksAgain(error, byItself)
  return useCallback(() => (lost.has(next) ? [...lost] : [next]).forEach((one) => one()), [next])
}

/** What `read` answers. Another `read` (keep it with `useCallback`) stops the one before, and its answer is never shown. Null reads nothing. */
export function useRead<T>(read: ((signal: AbortSignal) => Promise<T>) | null): Answer<T> {
  /** `isQuiet`: begun without a press. */
  const [{ turn, isQuiet }, setTurn] = useState({ turn: 0, isQuiet: false })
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
  const isNow = answer.of === read && (answer.turn === turn || (isQuiet && answer.error !== null))
  const next = useCallback(() => setTurn((last) => ({ turn: last.turn + 1, isQuiet: false })), [])
  const byItself = useCallback(() => setTurn((last) => ({ turn: last.turn + 1, isQuiet: true })), [])
  const again = useReadAgain(next, isNow ? answer.error : null, byItself)
  return { value: isNow ? answer.value : null, error: isNow ? answer.error : null, reading: read !== null && !isNow, again }
}

/** What is younger than that is not read again for somebody who comes back. */
const OLD_MS = 30_000

/**
 * As `useRead`, for a page that shows what others change and does not read it again by itself: it is read again when the person comes back to the page (`onBack`). What
 * stands there stays until the new answer comes, and when none does. That it is gone, or not for this person any more, is said. `isWanted` false: not now.
 */
export function useReadBack<T>(read: ((signal: AbortSignal) => Promise<T>) | null, isWanted = true): Answer<T> {
  const answer = useRead(read)
  const { value, error, reading, again } = answer
  /** What stands there while it is read again for somebody who came back. */
  const [kept, setKept] = useState<{ of: unknown; value: T } | null>(null)
  if (kept !== null && value !== null) setKept(null)
  const readAt = useRef(0)
  useEffect(() => { if (!reading) readAt.current = steadyNow() }, [reading, value, error])
  const shown = value ?? (kept?.of === read ? kept.value : null)
  useEffect(() => {
    if (!isWanted || shown === null || reading) return
    return onBack(() => {
      if (steadyNow() - readAt.current < OLD_MS) return
      setKept({ of: read, value: shown })
      again()
    })
  }, [isWanted, shown, reading, read, again])
  const press = useCallback(() => {
    setKept(null)
    again()
  }, [again])
  const isKept = value === null && shown !== null && (reading || (error !== null && isPassing(error)))
  return isKept ? { value: shown, error: null, reading: false, again: press } : { ...answer, again: press }
}

/** What was read last stays while it is read again, and when that fails. */
export function useKeptAnswer<T>({ value, error, reading }: { value: T | null; error: unknown; reading: boolean }): { value: T | null; error: unknown } {
  const [kept, setKept] = useState<{ value: T | null; error: unknown }>({ value: null, error: null })
  if (!reading && (kept.error !== error || (value !== null && kept.value !== value))) setKept({ value: value ?? kept.value, error })
  return kept
}
