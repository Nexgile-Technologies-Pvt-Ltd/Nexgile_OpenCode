import { findPreferredModelId, PI_PREFERRED_DEFAULTS, PI_PREFERRED_MINI_MODELS } from '@config/llm-connections'
import { toPiProviderId } from '@config/pi-provider-ids'

export interface PiModelInfo {
  id: string
  name: string
  costInput: number
  costOutput: number
  contextWindow: number
  reasoning: boolean
}

/** Pick smart defaults for 3 tiers from a cost-sorted model list (expensive-first). */
export function pickTierDefaults(models: PiModelInfo[]): { best: string; default_: string; cheap: string } {
  if (models.length === 0) return { best: '', default_: '', cheap: '' }
  if (models.length === 1) return { best: models[0].id, default_: models[0].id, cheap: models[0].id }
  const best = models[0].id
  const cheap = models[models.length - 1].id
  // ~40% from the top gives a mid-expensive model (list is top-10 + bottom-10)
  const defaultIdx = Math.min(Math.floor(models.length * 0.4), models.length - 2)
  const default_ = models[defaultIdx].id
  return { best, default_, cheap }
}

/**
 * Tier defaults for a Pi catalog provider: its preferred model (PI_PREFERRED_DEFAULTS, the one a
 * connection made without a choice gets) for Best and Balanced, its utility model for Fast. Price
 * alone picked wrong ones: the most expensive entry of OpenAI's list is `gpt-5.5-pro` at six times
 * the price of the newest flagship, and restricted models cost more too. Providers without a
 * preferred list keep {@link pickTierDefaults}.
 */
export function providerTierDefaults(models: PiModelInfo[], provider: string | undefined): { best: string; default_: string; cheap: string } {
  const byPrice = pickTierDefaults(models)
  const piProvider = provider ? toPiProviderId(provider) : undefined
  const preferred = piProvider ? findPreferredModelId(models, PI_PREFERRED_DEFAULTS[piProvider]) : undefined
  if (!piProvider || !preferred) return byPrice
  return {
    best: preferred,
    default_: preferred,
    cheap: findPreferredModelId(models, PI_PREFERRED_MINI_MODELS[piProvider]) ?? byPrice.cheap,
  }
}

export function resolveTierModels(models: PiModelInfo[], savedModels?: string[], provider?: string): { best: string; default_: string; cheap: string } {
  const defaults = providerTierDefaults(models, provider)
  const saved = (savedModels ?? []).filter(Boolean)
  if (saved.length === 0) return defaults

  const valid = new Set(models.map(m => m.id))
  const best = saved[0] && valid.has(saved[0]) ? saved[0] : defaults.best
  const default_ = saved[1] && valid.has(saved[1]) ? saved[1] : defaults.default_
  const cheap = saved[2] && valid.has(saved[2]) ? saved[2] : defaults.cheap

  return { best, default_, cheap }
}

/**
 * Tier defaults for a PRV-01 catalog provider: the provider's recommended model for
 * Best and Balanced (as the reference preselects it), the cheapest model for Fast.
 * `sameForAllTiers` (fetched lists, which carry no prices) uses the recommended model
 * for every tier. Falls back to {@link pickTierDefaults} when the model is not listed.
 */
export function catalogTierDefaults(
  models: PiModelInfo[],
  preferredId: string | undefined,
  options: { sameForAllTiers?: boolean } = {},
): { best: string; default_: string; cheap: string } {
  const preferred = preferredId ? models.find(m => m.id === preferredId || m.id === `pi/${preferredId}`) : undefined
  if (!preferred) {
    if (options.sameForAllTiers && models.length > 0) {
      return { best: models[0].id, default_: models[0].id, cheap: models[0].id }
    }
    return pickTierDefaults(models)
  }
  if (options.sameForAllTiers) return { best: preferred.id, default_: preferred.id, cheap: preferred.id }
  const cheapest = [...models].sort((a, b) => a.costOutput - b.costOutput || a.costInput - b.costInput)[0]
  return { best: preferred.id, default_: preferred.id, cheap: cheapest?.id ?? preferred.id }
}
