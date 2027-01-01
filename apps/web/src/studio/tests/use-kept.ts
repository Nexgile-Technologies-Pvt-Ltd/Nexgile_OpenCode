import { useEffect, useRef } from 'react'
import { onReturn } from '../../last-use'
import { useRead, type Answer } from '../changes/use-read'

/** As `useRead`, but the last answer stays while the next one is on its way, or when that one failed. A page about something else needs a `key`. */
export function useKept<T>(read: ((signal: AbortSignal) => Promise<T>) | null): Answer<T> {
  const answer = useRead(read)
  const last = useRef<T | null>(null)
  if (answer.value !== null) last.current = answer.value
  return { ...answer, value: answer.value ?? last.current }
}

/** As `useKept`, and it is read again when the person comes back to the window, or to a screen that was left: another tab, or somebody else, may have changed it. */
export function useKeptFresh<T>(read: ((signal: AbortSignal) => Promise<T>) | null): Answer<T> {
  const answer = useKept(read)
  const { again } = answer
  useEffect(() => {
    window.addEventListener('focus', again)
    const off = onReturn(again)
    return () => {
      window.removeEventListener('focus', again)
      off()
    }
  }, [again])
  return answer
}
