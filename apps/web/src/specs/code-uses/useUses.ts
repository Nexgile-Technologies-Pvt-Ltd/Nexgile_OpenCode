/** A question about uses while a component shows it (DBR-4): a new one for another thing, the same one for other filters. */
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { CodeUsesQuery } from '@nexgile/platform-client'
import { UsesStore, type UsesClient, type UsesSnapshot } from './store'

export function useUses(client: UsesClient, orgId: string, projectId: string, query: CodeUsesQuery): { snapshot: UsesSnapshot; store: UsesStore } {
  const { repository, symbol, match, column, kind, tests } = query
  const current = useRef(query)
  current.current = query
  // the filters are not in it: another one asks the same store again
  const store = useMemo(() => new UsesStore(client, { orgId, projectId }, { repository, symbol, ...(match ? { match } : {}), ...(column ? { column } : {}) }), [client, orgId, projectId, repository, symbol, match, column])
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useEffect(() => {
    void store.filter(current.current)
    return store.stop
  }, [store, kind, tests])
  return { snapshot, store }
}
