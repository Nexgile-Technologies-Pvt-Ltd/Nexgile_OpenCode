/**
 * What a model costs where a budget counts it (CTL-1, docs/cloud/budgets.md, "In a workspace"). In this order:
 *
 * 1. what the organisation says: its contract with a provider, or its own server;
 * 2. the list of the provider, as the app knows it;
 * 3. what a person entered for a connection of their own, where nobody else knows a price. Nought is not believed there: a budget would end with it;
 * 4. Anthropic's list, for a model that has its name at another address.
 *
 * Null: nobody knows. Such a call counts as nothing, the page of the budgets names the model, and at the end of a budget it does not start either.
 */
import type { LlmConnection } from '@nexgile/shared/config'
import { enteredTokenPrices, type TokenPrices } from '@nexgile/shared/config/model-prices'
import { getPiCatalogModels } from '@nexgile/shared/config/models-pi'
import { getModelDisplayName } from '@nexgile/shared/config/models'
import { profileModelPrices } from '@nexgile/shared/config/profile-settings'
import { getManagedSettings, isModelAllowed } from '@nexgile/shared/managed-settings'
import { isOrgConnectionSlug } from '@nexgile/shared/config/org-ai-connections'
import type { UsedTokens } from './measure.ts'

export interface KnownPrice extends TokenPrices {
  /** It costs nothing, and somebody who knows says so: it goes on at the end of a budget. */
  isFree: boolean
  /** The longest answer that the model can write. */
  mostOutput: number | null
}

const MICRO = 1_000_000

/** Whole millionths of a dollar, rounded up: a call that costs less than one still costs. */
export function costOf(price: TokenPrices, used: UsedTokens): number {
  const tokens = used.input * price.input + used.output * price.output + used.cacheRead * price.cacheRead + used.cacheWrite * price.cacheWrite
  return Math.ceil(tokens - 1e-6) + Math.round((used.searchUsd ?? 0) * MICRO)
}

/** What a call can cost at most. */
export function mostOf(price: TokenPrices, inputTokens: number, outputTokens: number): number {
  return Math.ceil(inputTokens * Math.max(price.input, price.cacheWrite) + outputTokens * price.output)
}

interface Listed {
  prices: TokenPrices
  mostOutput: number | null
}
const bare = (id: string): string => (id.startsWith('pi/') ? id.slice(3) : id)

const lists = new Map<string, ReadonlyMap<string, Listed>>()
function listOf(provider: string): ReadonlyMap<string, Listed> {
  const known = lists.get(provider)
  if (known) return known
  let list = new Map<string, Listed>()
  try {
    list = new Map(getPiCatalogModels(provider).map((model) => [model.id, { prices: { input: model.cost.input, output: model.cost.output, cacheRead: model.cost.cacheRead, cacheWrite: model.cost.cacheWrite }, mostOutput: model.maxTokens || null }]))
  } catch {
    // no provider of the list
  }
  lists.set(provider, list)
  return list
}

/** The provider writes the same model in more than one way: with a date, with the size of its window, with the region in front. */
function* namesOf(model: string): Generator<string> {
  const plain = bare(model)
  yield plain
  const short = plain.replace(/\[[^\]]*\]$/, '')
  if (short !== plain) yield short
  yield short.replace(/[-@]20\d{6}$/, '')
  yield short.replace(/-20\d\d-\d\d-\d\d$/, '')
  yield short.replace(/-latest$/, '')
  // us.anthropic.claude-…, eu.…, global.…
  yield short.replace(/^(?:us|eu|apac|global|us-gov|au|jp|ca)\./, '')
  yield short.replace(/^models\//, '')
}

/** Whose list says what this connection's models cost. */
function providersOf(connection: LlmConnection): string[] {
  if (connection.customEndpoint || connection.providerType === 'pi_compat') return []
  const own = connection.piAuthProvider ? [connection.piAuthProvider] : []
  if (connection.providerType === 'anthropic' || connection.vertex || connection.foundry) return [...own, 'anthropic']
  return own
}

/** The list's word for a model at a provider, for the prices of a contract that leave something out. */
export function listPrices(provider: string, model: string): TokenPrices | undefined {
  const list = listOf(provider)
  for (const name of namesOf(model)) {
    const found = list.get(name)
    if (found) return found.prices
  }
  return undefined
}

const isNought = (price: TokenPrices): boolean => price.input === 0 && price.output === 0 && price.cacheRead === 0 && price.cacheWrite === 0

export function priceOf(connection: LlmConnection | null, model: string | null): KnownPrice | null {
  if (!connection || !model) return null
  const names = [...new Set(namesOf(model))]
  const listed = providersOf(connection).flatMap((provider) => names.map((name) => listOf(provider).get(name)).filter((one) => one !== undefined))[0]
  const ofConnection = connection.models?.find((one) => typeof one !== 'string' && names.includes(bare(one.id)))
  const defined = typeof ofConnection === 'object' ? ofConnection : undefined
  const mostOutput = defined?.maxOutputTokens ?? listed?.mostOutput ?? null
  const known = (prices: TokenPrices, isFree = isNought(prices)): KnownPrice => ({ ...prices, isFree, mostOutput })
  const pricing = defined?.pricing && enteredTokenPrices({ inputPrice: defined.pricing.input, outputPrice: defined.pricing.output, ...(defined.pricing.cacheRead === undefined ? {} : { cachedInputPrice: defined.pricing.cacheRead }) })

  // A gateway in front of Claude, whose models have the names that they have at Anthropic: nobody said that it asks for less
  const byName = () => names.map((name) => (/^claude-/.test(name) ? listOf('anthropic').get(name) : undefined)).find((one) => one !== undefined)
  if (isOrgConnectionSlug(connection.slug)) {
    const contract = names.map((name) => connection.modelPrices?.[name]).find((one) => one !== undefined)
    if (contract) return known(contract)
    if (listed) return known(listed.prices)
    if (pricing) return known(pricing)
  } else {
    if (listed) return known(listed.prices)
    const entered = profileModelPrices(connection.modelSettings)
    const own = pricing && !isNought(pricing) ? pricing : entered ? { input: entered.input, output: entered.output, cacheRead: entered.cacheReads, cacheWrite: entered.cacheWrites } : undefined
    if (own && !isNought(own)) return known(own, false)
  }
  const named = byName()
  return named ? known(named.prices) : null
}

/** A model of this workspace that costs nothing, those of the chat's own connection first. */
export function freeModelOf(connections: readonly LlmConnection[], own: string | undefined): { connection: string; model: string; name: string } | null {
  const settings = getManagedSettings()
  for (const connection of [...connections].sort((a, b) => Number(b.slug === own) - Number(a.slug === own))) {
    for (const one of connection.models ?? []) {
      const id = typeof one === 'string' ? one : one.id
      if (priceOf(connection, id)?.isFree && isModelAllowed(settings, id)) return { connection: connection.slug, model: id, name: (typeof one === 'string' ? undefined : one.name) || getModelDisplayName(id) }
    }
  }
  return null
}
