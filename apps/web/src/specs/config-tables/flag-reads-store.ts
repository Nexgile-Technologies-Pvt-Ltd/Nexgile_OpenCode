/** Where the code of a repository reads the flags of a list (DBR-5), asked of the code graph on the project's agent machine. */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { FeatureFlagReads } from '@nexgile/platform-client'
import { browserClock, FIRST_LOOK, GraphQuestion, type GraphClient, type GraphSnapshot, type UsesClock } from '../code-uses/graph-question'

export type FlagReadsSnapshot = GraphSnapshot<FeatureFlagReads>

export class FlagReadsStore extends GraphQuestion<FeatureFlagReads> {
  constructor(
    client: GraphClient,
    private readonly list: { orgId: string; projectId: string; tableId: string },
    private readonly repository: string,
    clock: UsesClock = browserClock,
  ) {
    super(client, { orgId: list.orgId, projectId: list.projectId }, clock, FIRST_LOOK)
  }

  protected shown(answer: FeatureFlagReads | null) {
    return { answer }
  }

  protected get(): Promise<FeatureFlagReads> {
    return this.client.call('specs.configTables.flagReads', { params: this.list, query: { repository: this.repository } })
  }
}

/** Asked when it is shown, and again for another import of the list (`version`). */
export function useFlagReads(client: GraphClient, { orgId, projectId, tableId, version }: { orgId: string; projectId: string; tableId: string; version: number }, repository: string): { snapshot: FlagReadsSnapshot; store: FlagReadsStore } {
  const store = useMemo(() => new FlagReadsStore(client, { orgId, projectId, tableId }, repository), [client, orgId, projectId, tableId, repository])
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useEffect(() => {
    void store.ask()
    return store.stop
  }, [store, version])
  return { snapshot, store }
}
