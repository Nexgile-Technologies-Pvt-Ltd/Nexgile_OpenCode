/** A plan of batch jobs beside the code of a repository (DBR-6), asked of the code graph on the project's agent machine. */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { BatchJobsCode } from '@nexgile/platform-client'
import { browserClock, FIRST_LOOK, GraphQuestion, type GraphClient, type GraphSnapshot, type UsesClock } from '../code-uses/graph-question'

export type JobCodeSnapshot = GraphSnapshot<BatchJobsCode>

export class JobCodeStore extends GraphQuestion<BatchJobsCode> {
  constructor(
    client: GraphClient,
    private readonly plan: { orgId: string; projectId: string; tableId: string },
    private readonly repository: string,
    clock: UsesClock = browserClock,
  ) {
    super(client, { orgId: plan.orgId, projectId: plan.projectId }, clock, FIRST_LOOK)
  }

  protected shown(answer: BatchJobsCode | null) {
    return { answer }
  }

  protected get(): Promise<BatchJobsCode> {
    return this.client.call('specs.configTables.jobsCode', { params: this.plan, query: { repository: this.repository } })
  }
}

/** Asked when it is shown, and again for another import of the plan (`version`). */
export function useJobCode(client: GraphClient, { orgId, projectId, tableId, version }: { orgId: string; projectId: string; tableId: string; version: number }, repository: string): { snapshot: JobCodeSnapshot; store: JobCodeStore } {
  const store = useMemo(() => new JobCodeStore(client, { orgId, projectId, tableId }, repository), [client, orgId, projectId, tableId, repository])
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useEffect(() => {
    void store.ask()
    return store.stop
  }, [store, version])
  return { snapshot, store }
}
