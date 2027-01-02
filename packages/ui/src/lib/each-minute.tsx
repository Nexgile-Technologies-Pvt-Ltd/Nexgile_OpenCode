/**
 * What a page says of a time ("3m ago") gets older while nothing else on the page changes, and a page may stay open for a whole day. So it is drawn again by itself: each minute while
 * somebody sees the page, and at once when they come back to it or the computer wakes up.
 */
import { useEffect, useReducer, useState, type ReactNode } from 'react'
import { hostNow } from './host-clock'
import { onWake } from './steady-clock'

export const MINUTE_MS = 60_000

const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined
let offWake = (): void => {}

const tell = () => {
  if (document.visibilityState !== 'hidden') for (const listener of [...listeners]) listener()
}

/** One timer for all that listen, so that a page is drawn once a minute and not once for each of its parts. */
export function onEachMinute(listener: () => void): () => void {
  if (listeners.size === 0) {
    timer = setInterval(tell, MINUTE_MS)
    document.addEventListener('visibilitychange', tell)
    offWake = onWake(tell)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0) return
    clearInterval(timer)
    document.removeEventListener('visibilitychange', tell)
    offWake()
  }
}

/** For a part whose words take the time as they are drawn: it is drawn again when a minute is over. */
export function useDrawnEachMinute(): void {
  const [, draw] = useReducer((count: number) => count + 1, 0)
  useEffect(() => onEachMinute(draw), [])
}

const today = (): string => new Date(hostNow()).toDateString()

/** The day it is here. For words such as "Today", and for a time that stands without its day: whoever takes it is drawn again after midnight, and not each minute. */
export function useToday(): string {
  const [day, setDay] = useState(today)
  useEffect(() => onEachMinute(() => setDay(today())), [])
  return day
}

/** The same for a few words alone, so that a long list is not drawn again for them: `<EachMinute>{() => age(at)}</EachMinute>`. */
export function EachMinute({ children }: { children: () => ReactNode }): ReactNode {
  useDrawnEachMinute()
  return children()
}
