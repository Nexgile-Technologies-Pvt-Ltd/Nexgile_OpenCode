/**
 * What Pi's list says about a model: start prices in US dollars, sizes, and what its vendor's API is like. The list comes with the
 * program and nothing is asked over the network, so a price in it can be old: the customer's own price always wins.
 */
import type { Api, Model } from '@earendil-works/pi-ai'
import { fromNumber } from './decimal.ts'
import { profileOf, vendorHost } from './end-of-life.ts'
import { modelAtMaker, modelsAtMaker, morePercent } from './maker-models.ts'
import type { PriceSource } from './maker-prices.ts'
import type { ModelPrices, TokenRates } from './prices.ts'
import { AT_GOOGLE, inBedrockRegion, isATenthMore } from './right-prices.ts'
import { type ConnectionSettings, isClaude, type MakerConnection, makerFor, vertexModel, type WritingConnection } from './settings.ts'

/**
 * Which list this is: the version of `@earendil-works/pi-ai` that the program comes with, and the day on which it was published
 * (https://www.npmjs.com/package/@earendil-works/pi-ai?activeTab=versions). Whoever takes a newer version writes both here; a test compares the version.
 */
export const PRICE_LIST = { version: '1.12.0', day: '2026-12-25' } as const

export interface ListedModel {
  prices: ModelPrices | null
  /** Null, here and below: nobody says it. */
  contextTokens: number | null
  maxOutputTokens: number | null
  /** It takes pictures. */
  sees: boolean
  /** It calls tools. */
  tools: boolean | null
  /** Its maker says that it holds an answer to a JSON Schema. */
  shape: boolean | null
  reasoning: boolean
  thinkingLevelMap: Model<Api>['thinkingLevelMap']
  compat: Model<Api>['compat']
  /** Who says it, and when that was read. Without it: the list of Pi, `PRICE_LIST`. */
  source?: PriceSource
  /** Its maker says that it is there for tries, and can go without a word. */
  onlyTries?: true
  /** The last day on which it answers, as the list of its maker says. */
  ends?: string
}

/** Finds a model by the name that its vendor uses, or null. `model`: the name that is sent, when that is one of the customer's own. */
export async function listedModel(connection: WritingConnection, name: string, model = name): Promise<ListedModel | null> {
  const maker = makerFor(connection)
  if (maker !== null) return modelAtMaker(maker, connection as MakerConnection, name, pricesOf)
  if (connection.kind !== 'anthropic' && connection.kind !== 'amazon-bedrock' && isClaude(connection, model)) return claudeElsewhere(connection, name)
  const candidates = await modelsOf(connection)
  const found = candidates.find(model => model.id === name)
  return found ? listedOf(connection, found) : null
}

const listedOf = (connection: WritingConnection, found: Model<Api>): ListedModel => ({
  prices: pricesHere(connection, found),
  contextTokens: found.contextWindow,
  maxOutputTokens: found.maxTokens,
  sees: found.input.includes('image'),
  // the list has no others
  tools: true,
  shape: null,
  reasoning: found.reasoning,
  thinkingLevelMap: found.thinkingLevelMap,
  compat: found.compat,
})

/**
 * A model that this connection leads to, as far as the list knows. The list of Pi holds only models that call tools, and each way in which it asks them
 * brings the answer piece by piece (https://www.npmjs.com/package/@earendil-works/pi-ai). Those of a maker that is ready to choose can lack the first.
 */
export interface ModelOfList extends Pick<ListedModel, 'prices' | 'contextTokens' | 'maxOutputTokens' | 'sees' | 'tools' | 'shape' | 'source' | 'onlyTries' | 'ends'> {
  /** The name that goes to the vendor, and in Azure the name of the model behind a deployment. */
  model: string
  /** For people, such as `Claude Opus 5.6`. */
  title: string
}

/** A version of a model that has its own date, where the list has the same model without it too. */
const DATED = /[-@]\d{8}$/

/** Every model of the list that a connection leads to, by its name. `today` as `2026-12-31`: what its maker took away before is left out, where its list says so. */
export async function listedModels(connection: ConnectionSettings, today = ''): Promise<ModelOfList[]> {
  if (connection.kind === 'on-this-machine') return []
  const maker = makerFor(connection)
  if (maker !== null) return (await modelsAtMaker(maker, connection as MakerConnection, pricesOf, today)).map(({ model, title, listed }) => ofList(model, title, listed)).toSorted((a, b) => (a.model < b.model ? -1 : 1))
  // Claude in Azure and at Google has the prices of `claudeElsewhere`
  const isClaudeAlone = connection.kind === 'azure-openai' && isClaude(connection, '')
  const own = isClaudeAlone ? [] : (await modelsOf(connection)).filter(({ id }) => connection.kind !== 'amazon-bedrock' || isInReach(connection.region, id)).map((one) => ofList(one.id, one.name, listedOf(connection, one)))
  const claude = isClaudeAlone ? await claudeIn(connection, '') : connection.kind === 'google-vertex' ? await claudeIn(connection, 'anthropic/') : []
  // of two with one name, `listedModel` takes the first one too
  const byName = new Map([...own, ...claude].toReversed().map((one) => [one.model, one]))
  return [...byName.values()].toSorted((a, b) => (a.model < b.model ? -1 : 1))
}

const ofList = (model: string, title: string, { prices, contextTokens, maxOutputTokens, sees, tools, shape, source, onlyTries, ends }: ListedModel): ModelOfList => ({
  model, title, prices, contextTokens, maxOutputTokens, sees, tools, shape, ...(source && { source }), ...(onlyTries && { onlyTries }), ...(ends !== undefined && { ends }),
})

/** `before`: what stands before the name there. */
async function claudeIn(connection: WritingConnection, before: string): Promise<ModelOfList[]> {
  const list = await import('@earendil-works/pi-ai/providers/all')
  const found = await Promise.all(list.getBuiltinModels('anthropic').filter(({ id }) => !DATED.test(id)).map(async ({ id, name }) => ({ id, name, listed: await listedModel(connection, `${before}${id}`) })))
  return found.flatMap(({ id, name, listed }) => (listed ? [ofList(`${before}${id}`, name, listed)] : []))
}

/**
 * Whether a region of AWS can ask a profile: `eu.` takes requests of the regions of the EU alone, and `global.` those of every one but the government's
 * (https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html). Whether the model is there is another question, and its test answers it.
 */
export function isInReach(region: string, model: string): boolean {
  const profile = profileOf(model)
  if (profile === null) return true
  if (region.startsWith('us-gov-')) return profile === 'us-gov'
  if (profile === 'global') return true
  const here = [
    [/^us-/, ['us']], [/^ca-/, ['ca', 'us']], [/^eu-/, ['eu']], [/^ap-northeast-[13]$/, ['jp', 'apac']], [/^ap-southeast-[246]$/, ['au', 'apac']], [/^ap-south-/, ['in', 'apac']], [/^ap-/, ['apac']],
  ] as const satisfies ReadonlyArray<readonly [RegExp, readonly string[]]>
  return (here.find(([regions]) => regions.test(region))?.[1] as readonly string[] | undefined)?.includes(profile) ?? false
}

/** What the model costs on this connection: some cost more in a region. */
function pricesHere(connection: WritingConnection, found: Model<Api>): ModelPrices | null {
  const prices = pricesOf(found)
  if (!prices) return null
  if (connection.kind === 'amazon-bedrock') return { ...prices, ...inBedrockRegion(connection.region, found.id) }
  return isATenthMore(connection, found.id, 'address' in connection ? hostOf(connection.address ?? '') : null) ? morePercent(prices, 10) : prices
}

/**
 * Claude in Azure and on Vertex costs what it costs at Anthropic, and a tenth more where a request stays in a region
 * (https://platform.claude.com/docs/en/about-claude/pricing). Of what its API is like, only the parts that every cloud has.
 */
async function claudeElsewhere(connection: WritingConnection, name: string): Promise<ListedModel | null> {
  const id = connection.kind === 'google-vertex' ? vertexModel(name).name.replace('@', '-') : name
  const listed = await listedModel({ ...connection, kind: 'anthropic', address: 'https://api.anthropic.com' } as WritingConnection, id)
  if (!listed) return null
  const { forceAdaptiveThinking, supportsTemperature } = (listed.compat ?? {}) as { forceAdaptiveThinking?: boolean; supportsTemperature?: boolean }
  const isInRegion = connection.kind === 'google-vertex' && connection.location !== 'global'
  return {
    ...listed,
    prices: listed.prices && isInRegion ? morePercent(listed.prices, 10) : listed.prices,
    compat: { ...(forceAdaptiveThinking !== undefined && { forceAdaptiveThinking }), ...(supportsTemperature !== undefined && { supportsTemperature }), supportsEagerToolInputStreaming: false } as ListedModel['compat'],
  }
}

async function modelsOf(connection: WritingConnection): Promise<ReadonlyArray<Model<Api>>> {
  const list = await import('@earendil-works/pi-ai/providers/all')
  switch (connection.kind) {
    case 'anthropic':
      // At an address that nobody knows, such as a program of the customer's own in front of the models, the names are those of Anthropic
      return [...(await modelsAt(connection.address, 'anthropic-messages')), ...list.getBuiltinModels('anthropic')]
    case 'azure-openai':
      return likeThis(list.getBuiltinModels('azure'), connection.api === 'chat' ? 'openai-completions' : 'azure-openai-responses')
    case 'amazon-bedrock':
      return list.getBuiltinModels('amazon-bedrock')
    case 'google-vertex':
      return righted(list.getBuiltinModels('google-vertex'), AT_GOOGLE)
    case 'google-gemini':
      return []
    case 'openai-compatible':
      return modelsAt(connection.address, connection.api === 'responses' ? 'openai-responses' : 'openai-completions')
  }
}

/** Many vendors have an API like OpenAI's or like Anthropic's, and some have both: the address says which vendor it is. */
async function modelsAt(address: string, api: Api): Promise<Array<Model<Api>>> {
  const host = vendorHost(hostOf(address))
  return likeThis((await (byHost ??= modelsByHost())).get(host) ?? [], api)
}

const righted = (models: ReadonlyArray<Model<Api>>, right: Readonly<Record<string, Partial<Model<Api>['cost']>>>): Array<Model<Api>> =>
  models.map(model => (right[model.id] ? { ...model, cost: { ...model.cost, ...right[model.id] } } : model))

/** The price and the sizes are the same for all APIs of a vendor; what the API is like is not. */
const likeThis = (models: ReadonlyArray<Model<Api>>, api: Api): Array<Model<Api>> => [
  ...models.filter(model => model.api === api),
  ...models.filter(model => model.api !== api).map(model => ({ ...model, compat: undefined, thinkingLevelMap: undefined })),
]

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
