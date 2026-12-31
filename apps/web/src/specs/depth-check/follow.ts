/**
 * DPH-5: how the page learns where a check of depth is: it asks again while the check works, less and less often, and never from a window that nobody sees.
 */
import { useEffect, useRef } from 'react'

/** The first question after two seconds, then each half as long again, up to eight seconds. */
export const FIRST_MS = 2_000
export const MOST_MS = 8_000
export const nextWait = (ms: number): number => Math.min(MOST_MS, Math.round(ms * 1.5))

/**
 * Calls `ask` for `key` again and again, until it answers false or the key is another one (null: nothing to ask for). An error is one more
 * try later, `tries` at most in a row.
 */
export function useAskAgain(key: string | null, ask: () => Promise<boolean>, tries = 10): void {
  const latest = useRef(ask)
  latest.current = ask
  useEffect(() => {
    if (key === null) return
    let isOver = false
    let wait = FIRST_MS
    let failed = 0
    let timer: ReturnType<typeof setTimeout> | null = null
    const isSeen = () => document.visibilityState !== 'hidden'
    const later = () => {
      timer = setTimeout(() => void look(), wait)
      wait = nextWait(wait)
    }
    const look = async () => {
      timer = null
      if (!isSeen()) return
      try {
        if (!(await latest.current())) isOver = true
        failed = 0
      } catch {
        if (++failed >= tries) isOver = true
      }
      if (!isOver && timer === null) later()
    }
    const onSeen = () => {
      if (isOver || timer !== null || !isSeen()) return
      wait = FIRST_MS
      void look()
    }
    later()
    document.addEventListener('visibilitychange', onSeen)
    return () => {
      isOver = true
      if (timer !== null) clearTimeout(timer)
      document.removeEventListener('visibilitychange', onSeen)
    }
  }, [key, tries])
}
