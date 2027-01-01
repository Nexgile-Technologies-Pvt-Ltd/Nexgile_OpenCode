/** How often a page asks again that shows tries: every few seconds while one works or is about to begin. */
import { serverNow } from '@nexgile/ui/server-clock'
import { EVERY_MS } from '../state/console.tsx'
import type { Series, Try } from './words.ts'

const SOON_MS = 5000
/** A run also waits between two attempts of a step, or for a run of its own, and that is over in a moment. What waits longer waits for a person, and that can take days. */
const SHORT_MS = 120_000

/** Whether a run that began then goes on by itself, as far as its state says. */
export const isAtWork = (state: Try['state'] | undefined, began: string, now = serverNow()): boolean =>
  state === 'queued' || state === 'running' || (state === 'waiting' && Math.abs(now - Date.parse(began)) < SHORT_MS)

export const triesSoon = (all: ReadonlyArray<Pick<Series, 'state' | 'next' | 'tries'>>, now = serverNow()): number =>
  all.some(({ state, next, tries }) => {
    const last = tries.at(-1)
    // one that has ended, well or badly: nobody has looked yet what comes of it, and that is done in a moment
    if (state === 'runs') return last !== undefined && (last.state !== 'waiting' || isAtWork(last.state, last.startedAt ?? last.plannedAt, now))
    return state === 'waits' && next !== null && Math.abs(Date.parse(next.at) - now) < EVERY_MS + SOON_MS
  }) ? SOON_MS : EVERY_MS
