/** How often a page asks again that shows tries: every few seconds while one works or is about to begin. */
import { EVERY_MS } from '../state/console.tsx'
import type { Series } from './words.ts'

const SOON_MS = 5000

export const triesSoon = (all: ReadonlyArray<Pick<Series, 'state' | 'next' | 'tries'>>, now = Date.now()): number =>
  // a run that waits for a person can wait for days, so nobody waits for that one here
  all.some(({ state, next, tries }) => (state === 'runs' && ['queued', 'running', 'failed'].includes(tries.at(-1)?.state ?? '')) || (state === 'waits' && next !== null && Math.abs(Date.parse(next.at) - now) < EVERY_MS + SOON_MS)) ? SOON_MS : EVERY_MS
