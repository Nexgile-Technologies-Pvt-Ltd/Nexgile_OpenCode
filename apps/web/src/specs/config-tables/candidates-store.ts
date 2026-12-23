/** The tables of a repository that look like settings (DBR-2), asked of the code graph on the project's agent machine. */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { ConfigTableCandidates } from '@nexgile/platform-client'
import { browserClock, FIRST_LOOK, GraphQuestion, type GraphClient, type GraphSnapshot, type UsesClock } from '../code-uses/graph-question'

export type CandidatesSnapshot = GraphSnapshot<ConfigTableCandidates>

export class CandidatesStore extends GraphQuestion<ConfigTableCandidates> {
  constructor(
    client: GraphClient,
    project: { orgId: string; projectId: string },
    private readonly repository: string,
    clock: UsesClock = browserClock,
  ) {
    super(client, project, clock, FIRST_LOOK)
  }

  protected shown(answer: ConfigTableCandidates | null) {
    return { answer }
  }

  protected get(): Promise<ConfigTableCandidates> {
    return this.client.call('specs.configTables.candidates', { params: this.project, query: { repository: this.repository } })
  }
}

/** Asked when it is shown, and again when `asked` counts on: a table was imported or removed. */
export function useCandidates(client: GraphClient, orgId: string, projectId: string, repository: string, asked: number): { snapshot: CandidatesSnapshot; store: CandidatesStore } {
  const store = useMemo(() => new CandidatesStore(client, { orgId, projectId }, repository), [client, orgId, projectId, repository])
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useEffect(() => {
    void store.ask()
    return store.stop
  }, [store, asked])
  return { snapshot, store }
}
