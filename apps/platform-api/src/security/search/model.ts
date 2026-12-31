/** Which model the agents of a search work with, and what it costs (SCN-2): the default connection of the organisation, as every agent of the platform. */
import type { OrgTx } from '@nexgile/db'
import type { AiModelDetails } from '@nexgile/platform-client'
import { enteredTokenPrices } from '@nexgile/shared/config/model-prices'
import { chatModelsOf, pricedModel } from '../../modules/ai-settings/cowork-models.ts'
import { readAiPolicy } from '../../modules/ai-settings/service.ts'
import type { Usage } from '../../review/ask.ts'
import { type ModelPrice, UNKNOWN_PRICE } from './plan.ts'

export interface SearchModel {
  name: string | null
  price: ModelPrice
  /** False: nobody entered a price and no list has one, so that of a large model is counted. */
  isKnown: boolean
}

interface Row {
  presetId: string
  providerType: string
  baseUrl: string | null
  models: string[]
  defaultModel: string | null
  details: Record<string, AiModelDetails> | null
}

export async function searchModel(tx: OrgTx): Promise<SearchModel> {
  const policy = await readAiPolicy(tx)
  const [row] = await tx.named('code_search.model')<Row>`
    select preset_id as "presetId", provider_type as "providerType", base_url as "baseUrl", models, default_model as "defaultModel", model_details as details
    from org_ai_connections where org_id = ${tx.orgId} and slug = ${policy.defaultConnectionSlug ?? ''}`
  if (!row) return { name: null, price: UNKNOWN_PRICE, isKnown: false }
  const known = chatModelsOf(row)
  const name = row.defaultModel ?? row.models[0] ?? known[0]?.id ?? null
  if (name === null) return { name, price: UNKNOWN_PRICE, isKnown: false }
  const listed = known.length > 0 ? pricedModel(known, name, row.details?.[name]) : null
  const cost = listed?.priced ? listed.asked.cost : enteredTokenPrices(row.details?.[name])
  return cost ? { name, price: { input: cost.input, output: cost.output, cacheRead: cost.cacheRead }, isKnown: true } : { name, price: UNKNOWN_PRICE, isKnown: false }
}

/** What an answer cost: as the runner says, or, for a model without a price, by its tokens at the usual price of a large one. */
export function costOfAnswer(usage: Usage | null, model: Pick<SearchModel, 'price' | 'isKnown'>): Usage | null {
  if (!usage || usage.costUsd > 0 || model.isKnown) return usage
  return { ...usage, costUsd: Math.round((usage.inputTokens * model.price.input + usage.outputTokens * model.price.output) / 100) / 10_000 }
}
