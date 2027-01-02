/** When the page about schedules asks again: at once after something was done on it, and every few seconds while a run is at work or a time is about to come. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useRef } from 'react'
import { EVERY_MS } from '../../state/console.tsx'
import { isAtWork } from '../../tries/soon.ts'
import type { Schedule } from '../form.ts'

const SOON_MS = 5000

/** How often to ask for these. */
export const soon = (all: ReadonlyArray<Pick<Schedule, 'last' | 'nextAt' | 'state'>>, now = serverNow()): number =>
  all.some(({ last, nextAt, state }) => (last !== null && isAtWork(last.run?.state, last.run?.startedAt ?? last.at, now)) || (state === 'on' && nextAt !== null && Math.abs(Date.parse(nextAt) - now) < EVERY_MS + SOON_MS)) ? SOON_MS : EVERY_MS

/** Asks once more whenever `changes` goes up, and not before. */
export function useAfter(changes: number, refresh: () => Promise<void>): void {
  const seen = useRef(changes)
  useEffect(() => {
    if (seen.current === changes) return
    seen.current = changes
    void refresh()
  }, [changes, refresh])
}
