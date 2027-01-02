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
import { costNow, costOfCall, factorOfSpeed, mostOfCall, type ListCost } from '@nexgile/shared/config/list-prices'
import { enteredTokenPrices, type TokenPrices } from '@nexgile/shared/config/model-prices'
import { getPiCatalogModels } from '@nexgile/shared/config/models-pi'
import { getModelDisplayName } from '@nexgile/shared/config/models'
import { profileModelPrices } from '@nexgile/shared/config/profile-settings'
import { getManagedSettings, isModelAllowed } from '@nexgile/shared/managed-settings'
import { isOrgConnectionSlug } from '@nexgile/shared/config/org-ai-connections'
import { regionalProviderBaseUrl, toPiProviderId } from '@nexgile/shared/config/pi-provider-ids'
import type { UsedTokens } from './measure.ts'

export interface KnownPrice extends TokenPrices {
  /** It costs nothing, and somebody who knows says so: it goes on at the end of a budget. */
  isFree: boolean
  /** The longest answer that the model can write. */
  mostOutput: number | null
  /** The organisation entered it: then not what the provider says that a call cost. */
  isEntered?: boolean
  /** How many times as much a call costs that the provider answered at another speed than the usual one. */
  atSpeed?: Readonly<Record<string, number>>
}

const MICRO = 1_000_000

/** Whole millionths of a dollar, rounded up: a call that costs less than one still costs. Nothing where nobody knows the price, and the provider does not say. */
export function costOf(price: KnownPrice | TokenPrices | null, used: UsedTokens): number {
  const known: Partial<KnownPrice> | null = price
  const up = (usd: number): number => Math.ceil(usd * MICRO - 1e-6)
  if (used.saidUsd !== undefined && !known?.isEntered) return up(used.saidUsd)
  if (!price) return 0
  const speed = (used.speed && known?.atSpeed?.[used.speed]) || 1
  return up(costOfCall(price, used) * speed) + Math.round((used.searchUsd ?? 0) * MICRO)
}

/** What an answer cost: at the price of the model that gave it. `priced` false: nobody knows, and it counts as nothing. */
export function costOfAnswer({ model, price, priceOfAnother }: { model: string; price: KnownPrice | null; priceOfAnother?: (model: string) => KnownPrice | null }, used: UsedTokens): { cost: number; priced: boolean } {
  const of = (used.model && used.model !== model && priceOfAnother?.(used.model)) || price
  return { cost: costOf(of, used), priced: of !== null || used.saidUsd !== undefined }
}

/** What a call can cost at most. */
export const mostOf = (price: TokenPrices, inputTokens: number, outputTokens: number): number => Math.ceil(mostOfCall(price, inputTokens, outputTokens) * MICRO - 1e-6)

interface Listed {
  prices: ListCost
  mostOutput: number | null
  provider: string
  model: string
}
const bare = (id: string): string => (id.startsWith('pi/') ? id.slice(3) : id)

const lists = new Map<string, ReadonlyMap<string, Listed>>()
function listOf(provider: string): ReadonlyMap<string, Listed> {
  const known = lists.get(provider)
  if (known) return known
  let list = new Map<string, Listed>()
  try {
    list = new Map(getPiCatalogModels(provider).map((model) => [model.id, { prices: model.cost, mostOutput: model.maxTokens || null, provider: toPiProviderId(provider), model: model.id }]))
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

/** Speeds that an answer can name. */
const SPEEDS = ['priority', 'fast', 'flex'] as const
function speedsOf({ provider, model }: Listed): Pick<KnownPrice, 'atSpeed'> {
  const other = SPEEDS.map((speed) => [speed, factorOfSpeed(provider, model, speed)] as const).filter(([, factor]) => factor !== 1)
  return other.length > 0 ? { atSpeed: Object.fromEntries(other) } : {}
}

/** The list's price at this hour, and where this connection asks. Claude at Google is in Anthropic's list, and costs there what Google says for the place. */
function listedNow(connection: LlmConnection, { provider, model, prices }: Listed, now: Date): ListCost {
  const host = regionalProviderBaseUrl(connection.piAuthProvider)
  const place = connection.vertex ? connection.vertex.region?.trim() : host && new URL(host).host
  return costNow(connection.vertex ? 'google-vertex' : provider, model, prices, { region: connection.providerOptions?.bedrock?.region, ...(place ? { place } : {}) }, now)
}

const isNought = (price: TokenPrices): boolean => price.input === 0 && price.output === 0 && price.cacheRead === 0 && price.cacheWrite === 0

/** `now`: when the call goes out. Some providers ask less at night. */
export function priceOf(connection: LlmConnection | null, model: string | null, now: Date = new Date()): KnownPrice | null {
  if (!connection || !model) return null
  const names = [...new Set(namesOf(model))]
  const listed = providersOf(connection).flatMap((provider) => names.map((name) => listOf(provider).get(name)).filter((one) => one !== undefined))[0]
  const ofConnection = connection.models?.find((one) => typeof one !== 'string' && names.includes(bare(one.id)))
  const defined = typeof ofConnection === 'object' ? ofConnection : undefined
  const mostOutput = defined?.maxOutputTokens ?? listed?.mostOutput ?? null
  const known = (prices: TokenPrices, isFree = isNought(prices)): KnownPrice => ({ ...prices, isFree, mostOutput, ...(listed && speedsOf(listed)) })
  const pricing = defined?.pricing && enteredTokenPrices({ inputPrice: defined.pricing.input, outputPrice: defined.pricing.output, ...(defined.pricing.cacheRead === undefined ? {} : { cachedInputPrice: defined.pricing.cacheRead }) })

  // A gateway in front of Claude, whose models have the names that they have at Anthropic: nobody said that it asks for less
  const byName = () => names.map((name) => (/^claude-/.test(name) ? listOf('anthropic').get(name) : undefined)).find((one) => one !== undefined)
  if (isOrgConnectionSlug(connection.slug)) {
    const contract = names.map((name) => connection.modelPrices?.[name]).find((one) => one !== undefined)
    if (contract) return { ...known(contract), isEntered: true }
    if (listed) return known(listedNow(connection, listed, now))
    if (pricing) return known(pricing)
  } else {
    if (listed) return known(listedNow(connection, listed, now))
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
