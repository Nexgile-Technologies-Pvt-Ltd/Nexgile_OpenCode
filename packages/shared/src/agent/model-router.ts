/**
 * The "Auto" model choice: pick the model for each turn from the models the session's connection
 * offers (browser-safe: the composer uses the same helpers to show the choice).
 *
 * A session on Auto stores `AUTO_MODEL_ID` as its model. Every place that needs a real model id
 * resolves it to the connection's default (`resolveModelForProvider`), and before each turn the
 * session manager routes the turn to one of three tiers of the connection's models:
 *
 *   - fast: the connection's utility model (`getMiniModel`: Haiku, a *-mini/flash model, the
 *     "Fast" tier the user picked, or the last model of a custom endpoint's list);
 *   - strong: the connection's default model (the user's main model), or a clearly more capable
 *     one when the default is itself a small model;
 *   - balanced: a mid-sized model of the same family (Sonnet next to Opus and Haiku), when there
 *     is one; otherwise the strong model.
 *
 * Trivial turns (small talk, short factual questions) run on the fast model, routine ones on the
 * balanced model, and substantial or hard work (agentic coding, debugging, long multi-step
 * requests) on the strong model. A connection with one model always uses it.
 */

import type { TurnModelRoute, TurnModelTier } from '@nexgile/core/types'
import { AUTO_MODEL_ID, type ModelDefinition } from '../config/models.ts'
import { getMiniModel, modelSupportsImages, type LlmConnection } from '../config/llm-connections.ts'
import { getRuntimeManagedSettings } from '../managed-settings/runtime.ts'
import { filterAllowedModels, isModelAllowed } from '../managed-settings/match.ts'
import type { TurnDemand } from './turn-classifier.ts'

export type { TurnModelRoute, TurnModelTier }

/** Session model id that turns the per-turn router on. Never sent to a provider. */
export { AUTO_MODEL_ID }

export function isAutoModel(model: string | null | undefined): boolean {
  return model === AUTO_MODEL_ID
}

/** A session model with the Auto sentinel removed (callers fall back to the connection default). */
export function withoutAutoModel(model: string | undefined): string | undefined {
  return isAutoModel(model) ? undefined : model
}

export type RoutableConnection = Pick<LlmConnection, 'models' | 'defaultModel' | 'providerType' | 'piAuthProvider' | 'modelSelectionMode' | 'customEndpoint'>

export interface AutoModelTiers {
  fast: string
  /** Null when the connection has no mid-sized model: balanced turns use `strong`. */
  balanced: string | null
  strong: string
}

const toId = (model: ModelDefinition | string): string => typeof model === 'string' ? model : model.id
const searchText = (model: ModelDefinition | string): string =>
  (typeof model === 'string' ? model : `${model.id} ${model.name ?? ''} ${model.shortName ?? ''}`).toLowerCase()

/** Whole-token match, so "gemini" is not "mini" and "promo" is not "pro". */
const hasToken = (text: string, tokens: readonly string[]) =>
  tokens.some(token => new RegExp(`(^|[^a-z0-9])${token}([^a-z0-9]|$)`).test(text))

const LOW_TOKENS = ['haiku', 'mini', 'nano', 'flash', 'lite', 'small', 'tiny', 'fast', 'instant', 'luna', 'micro']
// Gemini 4 names its sizes after elements: Hydrogen and Helium at Flash prices, Neon and Carbon above them.
const MID_TOKENS = ['sonnet', 'medium', 'plus', 'turbo', 'terra', 'base', 'hydrogen', 'helium']
const HIGH_TOKENS = ['opus', 'pro', 'large', 'max', 'ultra', 'sol', 'astra', 'neon', 'argon', 'carbon', 'reasoning', 'thinking']
const TOP_TOKENS = ['fable']

/**
 * Rough capability rank from a model's name: 1 small, 2 mid-sized, 3 large, 4 top. Undefined when
 * the name says nothing (most local and custom models).
 */
export function modelCapabilityRank(model: ModelDefinition | string): number | undefined {
  const text = searchText(model)
  if (hasToken(text, TOP_TOKENS)) return 4
  if (hasToken(text, LOW_TOKENS)) return 1
  if (hasToken(text, HIGH_TOKENS)) return 3
  if (hasToken(text, MID_TOKENS)) return 2
  // Parameter counts: "llama-3.1-8b" is small, "qwen-72b" large.
  const params = /(^|[^a-z0-9])(\d+(?:\.\d+)?)b([^a-z0-9]|$)/.exec(text)
  if (params) {
    const billions = Number(params[2])
    return billions < 15 ? 1 : billions < 50 ? 2 : 3
  }
  return undefined
}

/** Version numbers in an id ("claude-sonnet-4-5-20250929" → [4, 5, 20250929]), for "newest" ties. */
function versionOf(model: ModelDefinition | string): number[] {
  return (toId(model).replace(/^pi\//, '').match(/\d+(?:\.\d+)?/g) ?? []).map(Number)
}

function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/** Newer models first, by the numbers in their names. */
export function newerModelFirst(a: ModelDefinition | string, b: ModelDefinition | string): number {
  return compareVersions(versionOf(b), versionOf(a))
}

/** Leading name of a model id without provider prefixes ("pi/anthropic/claude-opus-5-5" → "claude"). */
export function modelFamily(model: ModelDefinition | string): string {
  const bare = toId(model).toLowerCase().replace(/^pi\//, '').split('/').pop() ?? ''
  const withoutRegion = bare.replace(/^(us|eu|global|apac)\./, '').replace(/^[a-z]+\./, '')
  return /^[a-z]+/.exec(withoutRegion)?.[0] ?? withoutRegion
}

/**
 * The connection's models sorted into tiers, or null when it has fewer than two distinct models
 * (Auto then keeps the connection's only model). `needsImages`: prefer models that read images.
 */
export function resolveAutoModelTiers(connection: RoutableConnection, options: { needsImages?: boolean; sessionId?: string } = {}): AutoModelTiers | null {
  // Only models the organization allows (managed settings, issue #79) take part.
  let models = filterAllowedModels(getRuntimeManagedSettings(options.sessionId), connection.models ?? [])
  if (options.needsImages) {
    const visual = models.filter(m => modelSupportsImages(connection, toId(m)))
    if (visual.length > 0) models = visual
  }
  const ids = [...new Set(models.map(toId))]
  if (ids.length < 2) return null
  const byId = new Map(models.map(m => [toId(m), m] as const))

  // The user's own Best / Balanced / Fast picks (Pi providers with large catalogs).
  if (connection.modelSelectionMode === 'userDefined3Tier' && ids.length === 3) {
    const [strong, balanced, fast] = ids as [string, string, string]
    return { strong, balanced: balanced === strong || balanced === fast ? null : balanced, fast }
  }

  const fastId = getMiniModel({ ...connection, models: ids.map(id => byId.get(id)!) })
  const defaultId = connection.defaultModel && byId.has(connection.defaultModel) ? connection.defaultModel : ids[0]!
  const rank = (id: string) => modelCapabilityRank(byId.get(id)!)

  // Strong: the default, unless the default is a small model and a larger one is listed.
  let strong = defaultId
  const defaultRank = rank(defaultId)
  if (defaultRank !== undefined && defaultRank <= 1) {
    const larger = ids
      .filter(id => (rank(id) ?? 0) > defaultRank)
      .sort((a, b) => (rank(b)! - rank(a)!) || compareVersions(versionOf(b), versionOf(a)))[0]
    if (larger) strong = larger
  }
  let fast = fastId && fastId !== strong ? fastId : undefined
  if (!fast) {
    // No utility model distinct from the strong one: the smallest other model, if any is named so.
    fast = ids.filter(id => id !== strong && (rank(id) ?? 99) < (rank(strong) ?? 3))
      .sort((a, b) => (rank(a)! - rank(b)!) || compareVersions(versionOf(b), versionOf(a)))[0]
  }
  if (!fast) return null

  // Balanced: the newest model of the strong model's family ranked between the two.
  const low = rank(fast) ?? 1
  const high = rank(strong) ?? 3
  const stem = modelFamily(strong)
  const balanced = ids
    .filter(id => id !== strong && id !== fast && modelFamily(id) === stem)
    .filter(id => { const r = rank(id); return r !== undefined && r > low && r < high })
    .sort((a, b) => compareVersions(versionOf(b), versionOf(a)))[0] ?? null

  return { fast, balanced, strong }
}

/**
 * CWK-3: a model of the connection for whoever checks the work of `builder`: another one, because a model tends to miss again what it
 * missed when it wrote it, and never a small one. The strong one first, then the mid-sized one, then the newest other of at least that
 * size. Undefined when there is none: the builder's own is asked.
 */
export function modelBeside(connection: RoutableConnection, builder: string | undefined, sessionId?: string): string | undefined {
  const tiers = resolveAutoModelTiers(connection, { sessionId })
  if (!tiers) return undefined
  const models = filterAllowedModels(getRuntimeManagedSettings(sessionId), connection.models ?? [])
  const rank = (id: string) => modelCapabilityRank(models.find(model => toId(model) === id) ?? id)
  const others = [tiers.strong, tiers.balanced, ...models.map(toId).filter(id => (rank(id) ?? 0) >= 2).sort((a, b) => (rank(b)! - rank(a)!) || compareVersions(versionOf(b), versionOf(a)))]
  return others.find((id): id is string => !!id && id !== builder && id !== tiers.fast)
}

/** The tier for a rated turn: trivial → fast, routine → balanced, substantial or hard → strong. */
export function tierForDemand(demand: TurnDemand): TurnModelTier {
  return demand <= 0 ? 'fast' : demand === 1 ? 'balanced' : 'strong'
}

/** The model for a tier (balanced falls back to strong). */
export function modelForTier(tiers: AutoModelTiers, tier: TurnModelTier): string {
  return tier === 'fast' ? tiers.fast : tier === 'balanced' ? (tiers.balanced ?? tiers.strong) : tiers.strong
}

/**
 * Route one turn. `demand` comes from the decision model or the local classifier; a connection
 * with a single usable model always gets that model (`source: 'single'`).
 */
export function routeTurnModel(
  connection: RoutableConnection,
  rating: { demand: TurnDemand; source: 'decision' | 'heuristic'; reasons?: string[] },
  options: { needsImages?: boolean; sessionId?: string } = {},
): TurnModelRoute | null {
  const tiers = resolveAutoModelTiers(connection, options)
  if (!tiers) {
    const managed = getRuntimeManagedSettings(options.sessionId)
    const allowedModels = filterAllowedModels(managed, connection.models ?? [])
    const only = (connection.defaultModel && isModelAllowed(managed, connection.defaultModel) ? connection.defaultModel : undefined)
      ?? (allowedModels[0] ? toId(allowedModels[0]) : undefined)
      ?? (managed.allowedModels ? undefined : connection.defaultModel)
    return only ? { model: only, tier: 'strong', source: 'single' } : null
  }
  const tier = tierForDemand(rating.demand)
  return {
    model: modelForTier(tiers, tier),
    tier,
    source: rating.source,
    ...(rating.reasons?.length ? { reasons: rating.reasons } : {}),
  }
}
