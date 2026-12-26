import type { TFunction } from 'i18next'
import type { SkillsCatalogSourceStatus } from '@nexgile/shared/skills/marketplace/types'

/**
 * What a source of the skills marketplace that failed is said to have: its error, also when the list saved last time
 * is shown in its place, so that a person whose GitHub token is wrong reads that and not only that nothing answers.
 * `refused`: the workspace's network rules refuse it, which the line above says already.
 */
export function skillsSourceProblemText(source: SkillsCatalogSourceStatus, t: TFunction, refused = false): string {
  if (!source.fromCache) return `${source.name}: ${source.error ?? ''}`
  return source.error && !refused
    ? t('skillsMarketplace.errors.cachedWhy', { name: source.name, error: source.error })
    : t('skillsMarketplace.errors.cached', { name: source.name })
}
