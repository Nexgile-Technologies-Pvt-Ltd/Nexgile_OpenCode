/**
 * DFT-6: how many differences of a project wait, one number for every place that says it: the home, the tree beside a document and the
 * list. They read it from here, so no two of them say something else.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type { DifferenceCounts } from '@nexgile/platform-client'
import { useKnownSession } from '../../shell/session'
import { isOnlySums, type SpecsClient, useProjectEvents } from '../hooks/useSpecsProject'

export type Counts = Pick<DifferenceCounts, 'mine' | 'waiting' | 'decided' | 'gone'>

interface Store {
  counts: Counts | null
  /** The first question has its answer, or it failed. */
  isAnswered: boolean
  listeners: Set<() => void>
  /** Counts whichever was asked for last: an older answer that comes later is not shown. */
  asked: number
}

const KEPT_MAX = 16
/** By person and project. They stay when the next page opens, so that the number does not go and come back. */
const stores = new Map<string, Store>()
function storeOf(key: string): Store {
  let store = stores.get(key)
  if (store) return store
  if (stores.size >= KEPT_MAX) for (const [old, { listeners }] of stores) if (listeners.size === 0) { stores.delete(old); break }
  stores.set(key, (store = { counts: null, isAnswered: false, listeners: new Set(), asked: 0 }))
  return store
}
const isSame = (a: Counts | null, b: Counts): boolean => a !== null && a.mine === b.mine && a.waiting === b.waiting && a.decided === b.decided && a.gone === b.gone

function put(key: string, { mine, waiting, decided, gone }: Counts): void {
  const store = storeOf(key)
  const counts = { mine, waiting, decided, gone }
  const isNews = !store.isAnswered || !isSame(store.counts, counts)
  store.isAnswered = true
  if (!isNews) return
  store.counts = counts
  tell(store)
}
function tell(store: Store): void {
  for (const listener of [...store.listeners]) listener()
}

/** For the reader: what waits for them, and what they may see of it. */
const useKey = (orgId: string, projectId: string | null): string | null => {
  const me = useKnownSession().session?.user.id ?? ''
  return projectId === null ? null : `${me}:${orgId}:${projectId}`
}

/** Takes what another answer said about them, such as the list's own. */
export function usePutCounts(orgId: string, projectId: string): (counts: Counts) => void {
  const key = useKey(orgId, projectId)!
  return useCallback((counts) => putCounts(key, counts), [key])
}
export function putCounts(key: string, counts: Counts): void {
  // what was asked for before is older than this
  storeOf(key).asked++
  put(key, counts)
}

/** The numbers of a project, kept up to date while they are shown; null until they are known, and for `projectId` null. */
export function useDifferenceCounts(client: SpecsClient, orgId: string, projectId: string | null): Counts | null {
  const key = useKey(orgId, projectId)
  const read = useCallback(() => {
    if (key === null || projectId === null) return
    const store = storeOf(key)
    const mine = ++store.asked
    client.call('specs.differences.counts', { params: { orgId, projectId } }).then(
      (counts) => mine === store.asked && put(key, counts),
      // the number of before stays; without one the place says none
      () => {
        if (store.isAnswered) return
        store.isAnswered = true
        tell(store)
      },
    )
  }, [client, key, orgId, projectId])
  useEffect(read, [read])
  useProjectEvents(orgId, projectId, read, undefined, undefined, isOnlySums)
  return useStore(key, (store) => store?.counts ?? null)
}

/** Whether they are still asked for, for a place that says something only when it is not none. It does not ask itself. */
export function useIsCounting(orgId: string, projectId: string): boolean {
  return useStore(useKey(orgId, projectId), (store) => !store?.isAnswered)
}

function useStore<T>(key: string | null, of: (store: Store | undefined) => T): T {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (key === null) return () => {}
      const store = storeOf(key)
      store.listeners.add(listener)
      return () => store.listeners.delete(listener)
    },
    [key],
  )
  const get = () => of(key === null ? undefined : stores.get(key))
  return useSyncExternalStore(subscribe, get, get)
}
