import { createIdempotencyKey, isTimeZone, type Workspace } from '@nexgile/platform-client'
import { isLeaving, type AgentsClient, type WorkspacesStore } from './workspaces-store'

/** Only the server's creation marker identifies the default. Names can be changed or duplicated. */
export function isPersonalWorkspace(ws: Workspace, userId: string): boolean {
  return !!ws.cowork && ws.kind === 'interactive' && ws.myAccess === 'owner'
    && ws.owner.userId === userId && !ws.owner.left && !isLeaving(ws)
}

export async function openPersonalWorkspace(client: AgentsClient, store: WorkspacesStore, userId: string, mayCreate: boolean): Promise<Workspace | null> {
  await store.refresh()
  const { items, error } = store.getSnapshot()
  if (error) throw error
  const existing = items.find(ws => isPersonalWorkspace(ws, userId))
  if (existing) return existing
  if (!mayCreate) return null

  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const { workspace } = await client.call('workspaces.create', {
    params: { orgId: store.orgId },
    body: {
      personal: true, name: 'Personal Workspace', repositoryIds: [],
      timeZone: isTimeZone(zone) ? zone : 'UTC', resourceClass: 'small',
    },
  }, { idempotencyKey: createIdempotencyKey() })
  if (!isPersonalWorkspace(workspace, userId)) throw new Error('Unexpected workspace')
  store.upsert(workspace)
  return workspace
}
