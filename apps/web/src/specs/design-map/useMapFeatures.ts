/**
 * The features on a project's map (DGN-4), read from the platform as the map itself is (`useDesignMap.ts`): what was open before shows at once and is read
 * again behind it, a change in the project's documents reads it again without a sign, and a read that fails then keeps what is shown.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MapAbout, MapFeaturePlaces, MapFeatures } from '@nexgile/platform-client'
import { LINKS_REBUILD_MS } from '../design-docs/links-store'
import { isOnlySums, type SpecsClient, useProjectEvents } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { indexOfFeatures, type MapFeatureIndex } from './map-features'

const kept = new Map<string, MapFeatures>()
/** For the tests. */
export const forgetFeatures = (): void => kept.clear()

export interface ReadFeatures {
  /** Null until they are here, and when they could not be read. */
  index: MapFeatureIndex | null
  answer: MapFeatures | null
  problem: SpecsProblem | null
  isReading: boolean
  reload(): Promise<void>
  /** Where a feature lives now, as the platform answered it to what the person said. */
  put(places: MapFeaturePlaces): void
}

type State<T> = { key: string; answer: T | null; problem: SpecsProblem | null; isReading: boolean }

/** `key` null reads nothing. Another key begins anew; the same one keeps what it had while it is read again. */
function useRead<T>(key: string | null, read: () => Promise<T>, before: (key: string) => T | null, onRead: (key: string, answer: T | null) => void) {
  const [state, setState] = useState<State<T> | null>(null)
  const round = useRef(0)
  const latest = useRef({ read, before, onRead })
  latest.current = { read, before, onRead }
  const reload = useCallback(async () => {
    if (key === null) return
    const mine = ++round.current
    setState((was) => (was?.key === key ? { ...was, isReading: true } : { key, answer: latest.current.before(key), problem: null, isReading: true }))
    let next: Partial<State<T>>
    try {
      const answer = await latest.current.read()
      latest.current.onRead(key, answer)
      next = { answer, problem: null }
    } catch (error) {
      const problem = specsProblem(error)
      const isGone = problem.gone || problem.notAllowed
      if (isGone) latest.current.onRead(key, null)
      next = isGone ? { answer: null, problem } : { problem }
    }
    if (round.current === mine) setState((was) => (was?.key === key ? { ...was, ...next, isReading: false } : was))
  }, [key])
  useEffect(() => {
    void reload()
    const reads = round
    return () => {
      reads.current++
    }
  }, [reload])
  const change = useCallback((to: (answer: T) => T) => setState((was) => {
    if (!was?.answer) return was
    const answer = to(was.answer)
    latest.current.onRead(was.key, answer)
    // an answer that is on its way was made before this
    round.current++
    return { ...was, answer, isReading: false }
  }), [])
  const now = state?.key === key ? state : { answer: key === null ? null : before(key), problem: null, isReading: key !== null }
  return { answer: now.answer, problem: now.answer ? null : now.problem, isReading: now.isReading, reload, change }
}

/** So long the map waits for its features before it is drawn without them. */
const LATE_MS = 700

/** That `waits` holds for longer than somebody should look at an empty page. */
export function useIsLate(waits: boolean): boolean {
  const [isLate, setLate] = useState(false)
  useEffect(() => {
    if (!waits) return
    const timer = setTimeout(() => setLate(true), LATE_MS)
    return () => {
      clearTimeout(timer)
      setLate(false)
    }
  }, [waits])
  return waits && isLate
}

/** Every feature that the person may read, with the boxes on which it lives; nothing while `isOn` is false. */
export function useMapFeatures(client: Pick<SpecsClient, 'call'>, orgId: string, projectId: string, isOn: boolean): ReadFeatures {
  const { answer, problem, isReading, reload, change } = useRead<MapFeatures>(
    isOn ? `${orgId}/${projectId}` : null,
    () => client.call('specs.mapFeatures.get', { params: { orgId, projectId } }),
    (key) => kept.get(key) ?? null,
    (key, next) => void (next ? kept.set(key, next) : kept.delete(key)),
  )
  const later = useRef<ReturnType<typeof setTimeout>>(undefined)
  useProjectEvents(orgId, isOn ? projectId : null, () => {
    void reload()
    // the links to the code are read out just after a new text is stored
    clearTimeout(later.current)
    later.current = setTimeout(() => void reload(), LINKS_REBUILD_MS)
  }, undefined, undefined, isOnlySums)
  useEffect(() => () => clearTimeout(later.current), [reload])
  useEffect(() => {
    const back = () => document.visibilityState === 'visible' && void reload()
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [reload])
  const put = useCallback((places: MapFeaturePlaces) => change((was) => ({ ...was, items: was.items.map((f) => (f.id === places.id ? { ...f, ...places } : f)) })), [change])
  const index = useMemo(() => answer && indexOfFeatures(answer.items), [answer])
  return useMemo(() => ({ index, answer, problem, isReading, reload, put }), [index, answer, problem, isReading, reload, put])
}

export interface ReadAbout {
  about: MapAbout | null
  problem: SpecsProblem | null
  isReading: boolean
  reload(): Promise<void>
}

/** What stands behind one box or one feature; read again when the features of the map were (`features`). */
export function useMapAbout(client: Pick<SpecsClient, 'call'>, orgId: string, projectId: string, of: { box: string } | { feature: string } | null, features: MapFeatures | null): ReadAbout {
  const last = useRef<{ key: string; answer: MapAbout } | null>(null)
  const key = of && `${orgId}/${projectId}/${'box' in of ? `box ${of.box}` : `feature ${of.feature}`}`
  const { answer, problem, isReading, reload } = useRead<MapAbout>(key, () => client.call('specs.mapFeatures.about', { params: { orgId, projectId }, query: of! }), (one) => (last.current?.key === one ? last.current.answer : null), (one, next) => void (last.current = next && { key: one, answer: next }))
  const seen = useRef(features)
  useEffect(() => {
    if (seen.current === features) return
    const isFirst = seen.current === null
    seen.current = features
    if (!isFirst) void reload()
  }, [features, reload])
  return useMemo(() => ({ about: answer, problem, isReading, reload }), [answer, problem, isReading, reload])
}
