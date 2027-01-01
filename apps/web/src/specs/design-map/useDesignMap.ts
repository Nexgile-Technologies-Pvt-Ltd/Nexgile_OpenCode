/**
 * The map of a project's system, and of the part that is open, read from the platform (MAP-2). What was open before shows at once and is read again
 * behind it; a change in the project's documents, and coming back to the window, read it again without a sign. A read that fails then
 * keeps what is shown.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DESIGN_MAP_SHOWS, type DesignMap, type DesignMapShow } from '@nexgile/platform-client'
import { LINKS_REBUILD_MS } from '../design-docs/links-store'
import { isOnlySums, type SpecsClient, useProjectEvents } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { twinsApart } from './map-twins'

export const SYSTEM = 'system'
const KEPT_MAX = 40
const kept = new Map<string, DesignMap>()
/** For the tests. */
export const forgetMaps = (): void => kept.clear()
function keep(key: string, map: DesignMap): void {
  kept.delete(key)
  kept.set(key, map)
  for (const old of [...kept.keys()].slice(0, Math.max(0, kept.size - KEPT_MAX))) kept.delete(old)
}

export interface ReadMap {
  map: DesignMap | null
  /** `map` was read for something else that the boxes can say, and what is asked for is on its way. */
  isOther: boolean
  /** Why there is none. */
  problem: SpecsProblem | null
  isReading: boolean
  reload(): Promise<void>
}

type State = { key: string; map: DesignMap | null; problem: SpecsProblem | null; isReading: boolean }

/** The state and the work come with every map; the tests and what changed only with one that is asked for them. */
const askedFor = (show: DesignMapShow): DesignMapShow => (show === 'work' ? 'state' : show)
const keyOf = (of: string, show: DesignMapShow): string => `${of}\n${show}`

/** One level; null reads nothing. While another of the four is read, the same level stays as it was read last. */
export function useMapLevel(client: Pick<SpecsClient, 'call'>, orgId: string, projectId: string, level: string | null, shown: DesignMapShow = 'state'): ReadMap {
  const show = askedFor(shown)
  const of = `${orgId}/${projectId}/${level ?? ''}`
  const key = keyOf(of, show)
  const [state, setState] = useState<State | null>(null)
  const round = useRef(0)
  const reload = useCallback(async () => {
    if (level === null) return
    const mine = ++round.current
    setState((was) => (was?.key === key ? { ...was, isReading: true } : { key, map: kept.get(key) ?? null, problem: null, isReading: true }))
    let next: Partial<State>
    try {
      const map = twinsApart(await client.call('specs.designMap.get', { params: { orgId, projectId }, query: { level, show } }))
      keep(key, map)
      next = { map, problem: null }
    } catch (error) {
      const problem = specsProblem(error)
      if (problem.gone || problem.notAllowed) for (const one of DESIGN_MAP_SHOWS) kept.delete(keyOf(of, one))
      // what was read stays, unless it is not there any more or not for this person
      next = problem.gone || problem.notAllowed ? { map: null, problem } : { problem }
    }
    if (round.current === mine) setState((was) => ({ key, map: null, problem: null, ...was, ...next, isReading: false }))
  }, [client, orgId, projectId, level, show, of, key])
  useEffect(() => {
    void reload()
    const reads = round
    return () => {
      reads.current++
    }
  }, [reload])
  const later = useRef<ReturnType<typeof setTimeout>>(undefined)
  useProjectEvents(orgId, projectId, () => {
    void reload()
    // the blocks and the links of a document are read out just after its new text is stored
    clearTimeout(later.current)
    later.current = setTimeout(() => void reload(), LINKS_REBUILD_MS)
  }, undefined, undefined, isOnlySums)
  useEffect(() => () => clearTimeout(later.current), [reload])
  useEffect(() => {
    const back = () => document.visibilityState === 'visible' && void reload()
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [reload])
  const now = state?.key === key ? state : { map: kept.get(key) ?? null, problem: null, isReading: level !== null }
  const isGone = now.problem !== null && (now.problem.gone || now.problem.notAllowed)
  const other = now.map || isGone ? null : ([...kept].findLast(([one]) => one.startsWith(`${of}\n`))?.[1] ?? null)
  return useMemo(() => ({ map: now.map ?? other, isOther: other !== null, problem: now.map ? null : now.problem, isReading: now.isReading, reload }), [now.map, other, now.problem, now.isReading, reload])
}
