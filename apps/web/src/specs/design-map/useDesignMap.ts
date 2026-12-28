/**
 * The map of a project's system, and of the part that is open, read from the platform (MAP-2). What was open before shows at once and is read again
 * behind it; a change in the project's documents, and coming back to the window, read it again without a sign. A read that fails then
 * keeps what is shown.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DesignMap } from '@nexgile/platform-client'
import { LINKS_REBUILD_MS, useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'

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
  /** Why there is none. */
  problem: SpecsProblem | null
  isReading: boolean
  reload(): Promise<void>
}

type State = { key: string; map: DesignMap | null; problem: SpecsProblem | null; isReading: boolean }

/** One level; null reads nothing. */
export function useMapLevel(client: Pick<SpecsClient, 'call'>, orgId: string, projectId: string, level: string | null): ReadMap {
  const key = `${orgId}/${projectId}/${level ?? ''}`
  const [state, setState] = useState<State | null>(null)
  const round = useRef(0)
  const reload = useCallback(async () => {
    if (level === null) return
    const mine = ++round.current
    setState((was) => (was?.key === key ? { ...was, isReading: true } : { key, map: kept.get(key) ?? null, problem: null, isReading: true }))
    let next: Partial<State>
    try {
      const map = await client.call('specs.designMap.get', { params: { orgId, projectId }, query: { level } })
      keep(key, map)
      next = { map, problem: null }
    } catch (error) {
      const problem = specsProblem(error)
      if (problem.gone) kept.delete(key)
      // what was read stays, unless it is not there any more or not for this person
      next = problem.gone || problem.notAllowed ? { map: null, problem } : { problem }
    }
    if (round.current === mine) setState((was) => ({ key, map: null, problem: null, ...was, ...next, isReading: false }))
  }, [client, orgId, projectId, level, key])
  useEffect(() => {
    void reload()
    const reads = round
    return () => {
      reads.current++
    }
  }, [reload])
  const later = useRef<ReturnType<typeof setTimeout>>(undefined)
  useProjectEventsOf(orgId, projectId, () => true, () => {
    void reload()
    // the blocks and the links of a document are read out just after its new text is stored
    clearTimeout(later.current)
    later.current = setTimeout(() => void reload(), LINKS_REBUILD_MS)
  })
  useEffect(() => () => clearTimeout(later.current), [reload])
  useEffect(() => {
    const back = () => document.visibilityState === 'visible' && void reload()
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [reload])
  const now = state?.key === key ? state : { map: kept.get(key) ?? null, problem: null, isReading: level !== null }
  return useMemo(() => ({ map: now.map, problem: now.map ? null : now.problem, isReading: now.isReading, reload }), [now.map, now.problem, now.isReading, reload])
}
