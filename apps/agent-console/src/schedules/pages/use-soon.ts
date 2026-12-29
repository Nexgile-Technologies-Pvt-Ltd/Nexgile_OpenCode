/** When the page about schedules asks again: at once after something was done on it, and every few seconds while a run is at work or a time is about to come. */
import { useEffect, useRef } from 'react'
import { EVERY_MS } from '../../state/console.tsx'
import type { Schedule } from '../form.ts'

const SOON_MS = 5000

/** How often to ask for these. A run that waits for a person can wait for days, so nobody waits for that one here. */
export const soon = (all: ReadonlyArray<Pick<Schedule, 'last' | 'nextAt' | 'state'>>, now = Date.now()): number =>
  all.some(({ last, nextAt, state }) => ['queued', 'running'].includes(last?.run?.state ?? '') || (state === 'on' && nextAt !== null && Math.abs(Date.parse(nextAt) - now) < EVERY_MS + SOON_MS)) ? SOON_MS : EVERY_MS

/** Asks once more whenever `changes` goes up, and not before. */
export function useAfter(changes: number, refresh: () => Promise<void>): void {
  const seen = useRef(changes)
  useEffect(() => {
    if (seen.current === changes) return
    seen.current = changes
    void refresh()
  }, [changes, refresh])
}
