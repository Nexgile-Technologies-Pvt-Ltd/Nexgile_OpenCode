import { getModelShortName } from '@config/models'
import { getDefaultModelsForConnection, resolveEffectiveConnectionSlug, type LlmConnectionWithStatus } from '@config/llm-connections'
import type { KanbanModelProviderGroup } from './types'

export interface ModelCatalog {
  /** One group per connection that is signed in, for the board's model pickers. */
  groups: KanbanModelProviderGroup[]
  /** Model id → the connection that serves it: the default one where several do, else the last. */
  modelToConnection: Map<string, string>
  /** What a new task or subtask starts with: the model a new chat would use. Undefined without a connection. */
  defaultModel?: string
}

/** Whether a picker's group is the one of `connection`; with no connection to go by, every group is. */
export function isConnectionOf(group: KanbanModelProviderGroup, connection: string | undefined): boolean {
  return !connection || !group.connection || group.connection === connection
}

/** The models the board offers, from the connections the workspace is signed in to. */
export function buildModelCatalog(connections: LlmConnectionWithStatus[], workspaceDefault?: string): ModelCatalog {
  const groups: KanbanModelProviderGroup[] = []
  const modelToConnection = new Map<string, string>()

  for (const conn of connections) {
    if (!conn.isAuthenticated) continue
    const rawModels = conn.models?.length
      ? conn.models
      : getDefaultModelsForConnection(conn.providerType, conn.piAuthProvider)
    const models = rawModels.map(m => {
      const id = typeof m === 'string' ? m : m.id
      const name = typeof m === 'string' ? getModelShortName(m) : m.name || getModelShortName(m.id)
      return { id, name }
    })
    if (models.length === 0) continue
    for (const m of models) modelToConnection.set(m.id, conn.slug)
    // Provider key drives the brand icon: 'anthropic' resolves directly; Pi
    // connections resolve through their piAuthProvider (see resolveProviderIcon in TaskTile).
    const provider = conn.providerType === 'anthropic' ? 'anthropic' : conn.piAuthProvider || conn.providerType
    groups.push({ provider, label: conn.name, connection: conn.slug, models })
  }

  const offered = connections.filter(conn => groups.some(g => g.connection === conn.slug))
  const slug = resolveEffectiveConnectionSlug(undefined, workspaceDefault, connections)
  const own = groups.find(g => g.connection === slug) ?? groups[0]
  for (const m of own?.models ?? []) modelToConnection.set(m.id, own!.connection!)
  const preferred = offered.find(conn => conn.slug === own?.connection)?.defaultModel
  const defaultModel = own?.models.some(m => m.id === preferred) ? preferred : own?.models[0]?.id
  return { groups, modelToConnection, ...(defaultModel ? { defaultModel } : {}) }
}
