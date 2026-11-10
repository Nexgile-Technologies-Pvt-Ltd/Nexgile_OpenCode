/**
 * PRV-07: what a TAA build refuses when a connection is set up, tested, saved or made the
 * default. The same rules as the backend factory (`assertAllowedInEdition`), applied before
 * anything is written, so the setup form gets the message instead of a saved connection that
 * cannot chat.
 */
import { editionBlockFor, editionBlockMessage, editionDefaultModelId, filterModelsForEdition, NEXGILE_EDITION, type NexgileEdition } from '@nexgile/shared/config/taa'

export interface EditionSetupInput {
  piAuthProvider?: string | null
  providerPreset?: string | null
  baseUrl?: string | null
  /** The test model, the default model, and the models of the connection. */
  models?: ReadonlyArray<string | { id: string } | null | undefined> | null
}

/** The message that refuses `input` in `edition`, or null when the edition allows it. */
export function editionSetupError(input: EditionSetupInput, edition: NexgileEdition = NEXGILE_EDITION): string | null {
  if (edition !== 'taa') return null
  const connection = {
    piAuthProvider: input.piAuthProvider ?? undefined,
    providerPreset: input.providerPreset ?? undefined,
    baseUrl: input.baseUrl ?? undefined,
  }
  const providerBlock = editionBlockFor(connection, null, edition)
  if (providerBlock) return editionBlockMessage(providerBlock)
  for (const model of input.models ?? []) {
    const id = typeof model === 'string' ? model : model?.id
    const block = id ? editionBlockFor(null, id, edition) : null
    if (block) return editionBlockMessage(block)
  }
  return null
}

interface ConnectionModels {
  models?: Array<string | { id: string }>
  defaultModel?: string
}

/**
 * A connection as the pickers see it in `edition`: in a TAA build without the
 * Chinese-origin models a standard build may have saved (OpenRouter, Vercel AI Gateway, a
 * fetched catalog), and with a default that is still on the list.
 */
export function connectionForEdition<T extends ConnectionModels>(connection: T, edition: NexgileEdition = NEXGILE_EDITION): T {
  if (edition !== 'taa' || !connection.models?.length) return connection
  const models = filterModelsForEdition(connection.models, edition)
  if (models.length === connection.models.length) return connection
  const defaultModel = editionDefaultModelId(connection.defaultModel, models, edition)
  return { ...connection, models, defaultModel }
}
