import { getModelShortName } from '@config/models'
import { getModelsForProviderType, type LlmConnection } from '@config/llm-connections'

export interface ModelChoice {
  value: string
  label: string
}

/** The models a setting offers for a connection: its own list, else its provider's. */
export function connectionModelChoices(connection: Pick<LlmConnection, 'models' | 'providerType' | 'piAuthProvider'>): ModelChoice[] {
  return connection.models?.length
    ? connection.models.map(model => (typeof model === 'string' ? { value: model, label: getModelShortName(model) } : { value: model.id, label: model.name }))
    : getModelsForProviderType(connection.providerType, connection.piAuthProvider).map(model => ({ value: model.id, label: model.name }))
}

/** The models of several connections, each once. */
export function modelChoicesOf(connections: Parameters<typeof connectionModelChoices>[0][]): ModelChoice[] {
  const byId = new Map(connections.flatMap(connectionModelChoices).map(choice => [choice.value, choice]))
  return [...byId.values()]
}
