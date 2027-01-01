/**
 * TIM-2: what a model costs, in US dollars for a million tokens: the price that somebody entered for a model of a server of the organisation's
 * own, else the one that its provider publishes, which the workspaces count with too (`@earendil-works/pi-ai`). Null where neither is known:
 * that is said in words, and never as 0.
 */
import type { AiModelDetails } from '@nexgile/platform-client'
import { getPiCatalogModels } from '@nexgile/shared/config/models-pi'
import { orgConnectionTakesModelDetails } from '@nexgile/shared/config/org-ai-connections'

export interface ModelPrice {
  read: number
  written: number
  /** What the provider still had from the request before. */
  cached: number
}

export interface PricedConnection {
  presetId: string
  baseUrl: string | null
  details: Record<string, AiModelDetails> | null
}

/** The size of a piece of work, in tokens. */
export interface WorkSize {
  read: number
  written: number
  cached: number
}

export function priceOfModel(connection: PricedConnection, model: string): ModelPrice | null {
  if (orgConnectionTakesModelDetails(connection)) {
    const { inputPrice, outputPrice, cachedInputPrice } = connection.details?.[model] ?? {}
    // an amount of 0 is how somebody says that nobody pays for it by the token: there is nothing to tell either
    if (!inputPrice && !outputPrice) return null
    return { read: inputPrice ?? 0, written: outputPrice ?? 0, cached: cachedInputPrice ?? inputPrice ?? 0 }
  }
  const { input, output, cacheRead, cacheWrite } = known(connection.presetId).get(model.replace(/^pi\//, '')) ?? {}
  if (!input || !output) return null
  // a provider that takes more for what it keeps takes it for nearly all that an agent reads the first time
  return { read: cacheWrite || input, written: output, cached: cacheRead || input }
}

type ListPrice = ReturnType<typeof getPiCatalogModels>[number]['cost']

function known(presetId: string): Map<string, ListPrice> {
  try {
    return new Map(getPiCatalogModels(presetId).map((model) => [model.id, model.cost]))
  } catch {
    return new Map() // a provider that the catalog does not have
  }
}

export const costOf = (price: ModelPrice, size: WorkSize): number => (price.read * size.read + price.written * size.written + price.cached * size.cached) / 1e6
