/** KNW-1: the tree of a project's knowledge for the page that shows it: kept up to date. */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useProjectEvents } from '../hooks/useSpecsProject'
import { KNOWLEDGE_POLL_MS } from './model'
import { isOnItsWay, knowledgeTreeStore, type KnowledgeTreeData, type KnowledgeTreeStore } from './tree-store'

/** What no event tells of: a file whose last day is over, a connection that was paused in the settings. */
const TREE_REFRESH_MS = 60_000

/** `isOn` false: for who sees a part of the project only, there is no tree. */
export function useKnowledgeTree(client: Pick<PlatformClient, 'call'>, orgId: string, projectId: string, isOn: boolean): { data: KnowledgeTreeData; store: KnowledgeTreeStore } {
  const store = useMemo(() => knowledgeTreeStore(client, orgId, projectId), [client, orgId, projectId])
  const data = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => {
    if (isOn) void store.refresh()
  }, [store, isOn])
  const soon = useCallback(() => store.refreshSoon(), [store])
  useProjectEvents(orgId, isOn ? projectId : null, soon)
  // KNW-3: of what only the person sees nothing is told in the project
  useProjectEvents(orgId, isOn ? (data.area?.id ?? null) : null, soon)
  usePeriodicRefresh(() => isOn && store.refreshSoon(), TREE_REFRESH_MS)
  // the number and the files are read one after the other: what is on its way can be told by either alone
  const isReading = isOn && ((data.place?.reading ?? 0) > 0 || [...data.levels.values()].some(({ items }) => items.some(isOnItsWay)))
  useEffect(() => {
    if (!isReading) return
    const timer = setInterval(() => void store.refreshWaiting(), KNOWLEDGE_POLL_MS)
    return () => clearInterval(timer)
  }, [store, isReading])
  return { data, store }
}
