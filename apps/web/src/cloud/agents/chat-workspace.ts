/**
 * The workspace a new chat works in (docs/cloud/home.md): the personal one for a chat without code. With a repository it is
 * the person's own workspace that has exactly this repository, or a new one: private, and named after the repository.
 */
import type { Workspace } from '@nexgile/platform-client'
import { ChatProblem, type ChatRequest } from './chat-start'
import { createProblem, defaultNameFor } from './new-workspace'
import { openPersonalWorkspace } from './personal-workspace'
import { workspaceWith } from './repository-search'
import type { AgentsClient, WorkspacesStore } from './workspaces-store'

export async function openChatWorkspace({ client, store, userId, mayCreate, request, signal }: {
  client: AgentsClient
  store: WorkspacesStore
  userId: string
  mayCreate: boolean
  request: ChatRequest
  signal: AbortSignal
}): Promise<Workspace | null> {
  const { repository, settings } = request
  if (repository === null) return openPersonalWorkspace(client, store, userId, mayCreate)
  await store.refresh()
  const { items, error } = store.getSnapshot()
  if (error) throw error
  const existing = workspaceWith(items, userId, repository.id)
  if (existing) return existing
  if (!mayCreate) return null
  signal.throwIfAborted()
  try {
    const { workspace } = await client.call('workspaces.create', {
      params: { orgId: store.orgId },
      body: { name: defaultNameFor(repository.fullName), repositoryIds: [repository.id], timeZone: settings.timeZone, resourceClass: settings.size },
    }, { idempotencyKey: request.key })
    store.upsert(workspace)
    return workspace
  } catch (cause) {
    throw new ChatProblem(createProblem(cause))
  }
}
