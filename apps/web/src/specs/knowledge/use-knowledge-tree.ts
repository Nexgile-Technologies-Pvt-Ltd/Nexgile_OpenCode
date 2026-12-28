/** KNW-1: the tree of a project's knowledge for the page that shows it: kept up to date, with what the person keeps for themselves (KNW-3). */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useProjectEvents } from '../hooks/useSpecsProject'
import { KNOWLEDGE_POLL_MS } from './model'
import { MINE, OURS, type KeptBy, type OwnPlace } from './tree-model'
import { isOnItsWay, JoinedTree, knowledgeTreeStore, type KnowledgeTreeData, type KnowledgeTreeStore } from './tree-store'

/** What no event tells of: a file whose last day is over, a connection that was paused in the settings. */
const TREE_REFRESH_MS = 60_000

/** One place, kept up to date while the page shows it. */
function usePlaceTree(client: Pick<PlatformClient, 'call'>, orgId: string, placeId: string, of: KeptBy, isOn: boolean): { data: KnowledgeTreeData; store: KnowledgeTreeStore } {
  const store = useMemo(() => knowledgeTreeStore(client, orgId, placeId, of), [client, orgId, placeId, of])
  const data = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => {
    if (isOn) void store.refresh()
  }, [store, isOn])
  useProjectEvents(orgId, isOn ? placeId : null, useCallback(() => store.refreshSoon(), [store]))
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

export interface KnowledgeTrees {
  /** What everybody has here, with the folders and levels of the person's own place among them: every id is there once. */
  data: KnowledgeTreeData
  store: JoinedTree
  /** The person's own place; null: nothing is kept there yet. */
  mine: OwnPlace | null
}

/** `isOn` false: for who sees a part of the project only, there is no tree. `ownId`: the place in which the person keeps what only they see. */
export function useKnowledgeTree(client: Pick<PlatformClient, 'call'>, orgId: string, projectId: string, isOn: boolean, ownId: string | null): KnowledgeTrees {
  const ours = usePlaceTree(client, orgId, projectId, OURS, isOn)
  const own = usePlaceTree(client, orgId, ownId ?? '', MINE, isOn && ownId !== null)
  const mine = useMemo(() => (ownId === null ? null : { id: ownId, folders: own.data.folders }), [ownId, own.data.folders])
  const data = useMemo(() => (mine === null ? ours.data : { ...ours.data, levels: new Map([...ours.data.levels, ...own.data.levels]), folders: [...ours.data.folders, ...mine.folders] }), [ours.data, own.data.levels, mine])
  const store = useMemo(() => new JoinedTree(ours.store, ownId === null ? null : own.store), [ours.store, own.store, ownId])
  return { data, store, mine }
}
