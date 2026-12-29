/**
 * The server's time for what a page says of a time ("1 minute ago"). A page may stay open for a whole day without a change, so it goes on
 * by itself: each minute while somebody sees the page, and at once when they come back to it. What a page read just now is newer than the
 * last minute, so whoever reads sets it too, as with a state.
 */
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { serverNow } from '../server-clock'

export const MINUTE_MS = 60_000

const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined

const tell = () => {
  if (document.visibilityState !== 'hidden') for (const listener of [...listeners]) listener()
}

/** One timer for all that listen, so that a page is drawn once a minute and not once for each of its parts. */
export function onEachMinute(listener: () => void): () => void {
  if (listeners.size === 0) {
    timer = setInterval(tell, MINUTE_MS)
    document.addEventListener('visibilitychange', tell)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0) return
    clearInterval(timer)
    document.removeEventListener('visibilitychange', tell)
  }
}

export function useNow(): [number, Dispatch<SetStateAction<number>>] {
  const [now, setNow] = useState(serverNow)
  useEffect(() => onEachMinute(() => setNow(serverNow())), [])
  return [now, setNow]
}
