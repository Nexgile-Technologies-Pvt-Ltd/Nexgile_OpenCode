import { useRef } from 'react'
import { useRead, type Answer } from '../changes/use-read'

/** As `useRead`, but the last answer stays while the next one is on its way, or when that one failed. A page about something else needs a `key`. */
export function useKept<T>(read: ((signal: AbortSignal) => Promise<T>) | null): Answer<T> {
  const answer = useRead(read)
  const last = useRef<T | null>(null)
  if (answer.value !== null) last.current = answer.value
  return { ...answer, value: answer.value ?? last.current }
}
