/** How much waits for the person in their areas, for whoever works in several: the pages of one area say nothing of the others. */
import { beginsAtWork, type AreaOfMe } from '../pages/index.ts'
import { areaPath, workPath } from '../state/address.ts'
import { useAnswer } from '../state/console.tsx'
import { MANY_AREAS } from './areas.ts'

const EVERY_MS = 30_000
/** The more areas, the longer the Runtime looks for it. */
const EVERY_MANY_MS = 120_000
/** The Runtime counts no further in one area. */
const MOST = 100

export function useWaiting(areas: readonly AreaOfMe[] = []): ReadonlyMap<string, number> {
  const { data } = useAnswer('me.waiting', undefined, { every: areas.length > MANY_AREAS ? EVERY_MANY_MS : EVERY_MS, waits: areas.length < 2 })
  return new Map(data?.areas.map(({ id, waiting }) => [id, waiting]))
}

export const inNumbers = (waiting: number): string => (waiting < MOST ? String(waiting) : `${MOST - 1}+`)

/** Where somebody sees what waits for them in an area. */
export const inboxOf = (area: AreaOfMe): string => (beginsAtWork(area) ? workPath(area.id, 'cases') : areaPath(area.id, 'inbox'))
