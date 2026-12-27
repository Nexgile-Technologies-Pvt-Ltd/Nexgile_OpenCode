import { i18n } from '@nexgile/shared/i18n'
import { createIdempotencyKey, isTimeZone, type Workspace } from '@nexgile/platform-client'
import { isLeaving, type AgentsClient, type WorkspacesStore } from './workspaces-store'

/** What it was called before: a word that nobody had to know. It is where a person's chats are, and its name says so. */
const OLD_NAME = 'Personal Workspace'

/** Only the server's creation marker identifies the default. Names can be changed or duplicated. */
export function isPersonalWorkspace(ws: Workspace, userId: string): boolean {
  return !!ws.cowork && ws.kind === 'interactive' && ws.myAccess === 'owner'
    && ws.owner.userId === userId && !ws.owner.left && !isLeaving(ws)
}

/** Nobody had a chat in it yet: it was only made. */
export function isUnused(ws: Workspace): boolean {
  return ws.lastActiveAt === null
}

export async function openPersonalWorkspace(client: AgentsClient, store: WorkspacesStore, userId: string, mayCreate: boolean): Promise<Workspace | null> {
  await store.refresh()
  const { items, error } = store.getSnapshot()
  if (error) throw error
  const existing = items.find(ws => isPersonalWorkspace(ws, userId))
  if (existing) {
    // Whoever kept the old name gets the new one, everywhere the name stands. Nobody waits for it, and a failure leaves the old one until next time
    if (mayCreate && existing.name === OLD_NAME) {
      void client.call('workspaces.update', { params: { orgId: store.orgId, workspaceId: existing.id }, body: { name: i18n.t('cloud.cowork.workspaceName') } }).then(({ workspace }) => store.upsert(workspace), () => {})
    }
    return existing
  }
  if (!mayCreate) return null

  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const { workspace } = await client.call('workspaces.create', {
    params: { orgId: store.orgId },
    body: {
      personal: true, name: i18n.t('cloud.cowork.workspaceName'), repositoryIds: [],
      timeZone: isTimeZone(zone) ? zone : 'UTC', resourceClass: 'small',
    },
  }, { idempotencyKey: createIdempotencyKey() })
  if (!isPersonalWorkspace(workspace, userId)) throw new Error('Unexpected workspace')
  store.upsert(workspace)
  return workspace
}
