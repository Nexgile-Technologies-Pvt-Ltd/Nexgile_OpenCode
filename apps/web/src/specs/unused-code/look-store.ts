/** A look at the code of a repository (DBR-8), asked of the code graph on the project's agent machine when a person presses **Look**. */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { UnusedCodeLooked } from '@nexgile/platform-client'
import { browserClock, GraphQuestion, type GraphClient, type GraphSnapshot, type UsesClock } from '../code-uses/graph-question'

export type LookSnapshot = GraphSnapshot<UnusedCodeLooked>

export class LookStore extends GraphQuestion<UnusedCodeLooked> {
  constructor(
    client: GraphClient,
    project: { orgId: string; projectId: string },
    private readonly repository: string,
    private readonly onLooked: () => void,
    clock: UsesClock = browserClock,
  ) {
    // nothing is asked until a person presses: what the last look found is kept
    super(client, project, clock, { answer: null, asking: false, starting: false, problem: null })
  }

  protected shown(answer: UnusedCodeLooked | null) {
    if (answer?.state === 'answered') this.onLooked()
    return { answer }
  }

  protected get(): Promise<UnusedCodeLooked> {
    return this.client.call('specs.unusedCode.look', { params: this.project, body: { repository: this.repository } })
  }
}

export function useLook(client: GraphClient, orgId: string, projectId: string, repository: string, onLooked: () => void): { snapshot: LookSnapshot; store: LookStore } {
  const store = useMemo(() => new LookStore(client, { orgId, projectId }, repository, onLooked), [client, orgId, projectId, repository, onLooked])
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useEffect(() => store.stop, [store])
  return { snapshot, store }
}
