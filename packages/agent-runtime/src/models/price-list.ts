/**
 * What Pi's list says about a model: start prices in US dollars, sizes, and what its vendor's API is like. The list comes with the
 * program and nothing is asked over the network, so a price in it can be old: the customer's own price always wins.
 */
import type { Api, Model } from '@earendil-works/pi-ai'
import { fromNumber } from './decimal.ts'
import type { ModelPrices, TokenRates } from './prices.ts'
import type { WritingConnection } from './settings.ts'

export interface ListedModel {
  prices: ModelPrices | null
  contextTokens: number
  maxOutputTokens: number
  /** It takes pictures. */
  sees: boolean
  reasoning: boolean
  thinkingLevelMap: Model<Api>['thinkingLevelMap']
  compat: Model<Api>['compat']
}

/** Finds a model by the name that its vendor uses, or null. */
export async function listedModel(connection: WritingConnection, name: string): Promise<ListedModel | null> {
  const candidates = await modelsOf(connection)
  const found = candidates.find(model => model.id === name)
  if (!found) return null
  return {
    prices: pricesOf(found),
    contextTokens: found.contextWindow,
    maxOutputTokens: found.maxTokens,
    sees: found.input.includes('image'),
    reasoning: found.reasoning,
    thinkingLevelMap: found.thinkingLevelMap,
    compat: found.compat,
  }
}

async function modelsOf(connection: WritingConnection): Promise<ReadonlyArray<Model<Api>>> {
  const list = await import('@earendil-works/pi-ai/providers/all')
  switch (connection.kind) {
    case 'anthropic':
      // At an address that nobody knows, such as a program of the customer's own in front of the models, the names are those of Anthropic
      return [...(await modelsAt(connection.address, 'anthropic-messages')), ...list.getBuiltinModels('anthropic')]
    case 'azure-openai':
      return list.getBuiltinModels('azure').filter(model => model.api === 'azure-openai-responses')
    case 'amazon-bedrock':
      return list.getBuiltinModels('amazon-bedrock')
    case 'google-vertex':
      return list.getBuiltinModels('google-vertex')
    case 'openai-compatible':
      return modelsAt(connection.address, connection.api === 'responses' ? 'openai-responses' : 'openai-completions')
  }
}

/** Many vendors have an API like OpenAI's or like Anthropic's, and some have both: the address says which vendor it is. */
async function modelsAt(address: string, api: Api): Promise<Array<Model<Api>>> {
  const models = (await (byHost ??= modelsByHost())).get(hostOf(address)) ?? []
  const own = models.filter(model => model.api === api)
  // The price and the sizes are the same for all APIs of a vendor; what the API is like is not
  return [...own, ...models.filter(model => model.api !== api).map(model => ({ ...model, compat: undefined, thinkingLevelMap: undefined }))]
}

/** The list comes with the program and never changes. An area can have a thousand roles, and each of them asks. */
let byHost: Promise<ReadonlyMap<string | null, ReadonlyArray<Model<Api>>>> | undefined
async function modelsByHost(): Promise<ReadonlyMap<string | null, ReadonlyArray<Model<Api>>>> {
  const list = await import('@earendil-works/pi-ai/providers/all')
  return Map.groupBy(list.getBuiltinProviders().flatMap(provider => list.getBuiltinModels(provider) as ReadonlyArray<Model<Api>>), model => hostOf(model.baseUrl))
}

function hostOf(address: string): string | null {
  try {
    return new URL(address).host.toLowerCase()
  } catch {
    return null
  }
}

function pricesOf(model: Model<Api>): ModelPrices | null {
  // The list has 0 for "nobody wrote down a price" too, and a call that counts as free would pass every money limit
  if (model.cost.input <= 0 || model.cost.output <= 0) return null
  const rates = (cost: { input: number; output: number; cacheRead: number; cacheWrite: number }): TokenRates => ({
    input: fromNumber(cost.input),
    output: fromNumber(cost.output),
    cacheRead: fromNumber(cost.cacheRead > 0 ? cost.cacheRead : cost.input),
    cacheWrite: fromNumber(cost.cacheWrite > 0 ? cost.cacheWrite : cost.input),
  })
  return {
    ...rates(model.cost),
    above: (model.cost.tiers ?? []).map(tier => ({ inputTokens: tier.inputTokensAbove, ...rates(tier) })),
    from: 'list',
  }
}
