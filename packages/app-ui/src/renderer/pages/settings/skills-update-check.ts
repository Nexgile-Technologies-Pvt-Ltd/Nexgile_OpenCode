import type { TFunction } from 'i18next'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import type { MarketplaceInstallState, SkillsMarketplaceError } from '@nexgile/shared/skills/marketplace/types'

/** When GitHub's limit ends, as this computer writes a time; undefined for another error or without one */
export function rateLimitResetTime(error: SkillsMarketplaceError): string | undefined {
  const resetAt = error.code === 'rate_limited' ? error.details?.resetAt : undefined
  const date = resetAt ? new Date(resetAt) : undefined
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleTimeString(shownLocale(), { hour: 'numeric', minute: '2-digit' }) : undefined
}

/**
 * What an error says besides its headline. GitHub's limit is told with the time in the clock of this computer, so the
 * host's sentence with UTC stays away, and so does a sentence that only repeats the headline.
 */
export function skillsErrorDetail(error: SkillsMarketplaceError, headline: string): string | undefined {
  if (error.code === 'rate_limited') return undefined
  const message = error.message.trim()
  return message && message !== headline.trim() ? message : undefined
}

/**
 * Why "Check for updates" could not check the skills installed from the marketplace: a line for each reason, with the
 * skills that it holds for. One limit of GitHub usually stops all of them, and is said once.
 */
export function skillsUpdateCheckProblems(states: readonly MarketplaceInstallState[], t: TFunction): string {
  const namesByReason = new Map<string, string[]>()
  for (const state of states) {
    if (!state.updateError) continue
    const resetTime = rateLimitResetTime(state.updateError)
    const reason = [
      t(`skillsMarketplace.errors.${state.updateError.code}`),
      resetTime ? t('skillsMarketplace.errors.rateLimitedReset', { time: resetTime }) : '',
    ].filter(Boolean).join(' ')
    const names = namesByReason.get(reason) ?? []
    const name = state.displayName || state.name
    // The same skill can be installed for everything and for this folder
    if (!names.includes(name)) names.push(name)
    namesByReason.set(reason, names)
  }
  return [...namesByReason].map(([reason, names]) => `${names.join(', ')}: ${reason}`).join('\n')
}
