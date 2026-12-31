/** WIS-4: the databases that this person can ask, as one workspace shows them beside its chats (`data.list`). One store for each workspace that is open. */
import type { DataConnection, PlatformClient } from '@nexgile/platform-client'

export interface DatabaseStore {
  /** Null until they were read once. */
  snapshot(): readonly DataConnection[] | null
  subscribe(listener: () => void): () => void
  /** Reads them; two at the same moment share one answer. What is known stays when nobody answers. */
  load(): Promise<readonly DataConnection[] | null>
}

export function createDatabaseStore({ client, orgId }: { client: Pick<PlatformClient, 'call'>; orgId: string }): DatabaseStore {
  const listeners = new Set<() => void>()
  let known: readonly DataConnection[] | null = null
  let running: Promise<readonly DataConnection[] | null> | null = null
  const set = (next: readonly DataConnection[] | null) => {
    known = next
    for (const listener of listeners) listener()
  }
  const read = async (): Promise<readonly DataConnection[] | null> => {
    try {
      set((await client.call('data.list', { params: { orgId } })).items)
    } catch (error) {
      // the switch is off now, or it is not this person's any more
      if ([403, 404].includes((error as { status?: number }).status ?? 0)) set([])
    }
    return known
  }
  return {
    snapshot: () => known,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    load: () => (running ??= read().finally(() => { running = null })),
  }
}
