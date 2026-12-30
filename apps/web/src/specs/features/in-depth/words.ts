/** EAS-1: what the numbers of a feature say, the same in its row, for a screen reader and in its details. */
import type { TFunction } from 'i18next'
import { formatNumber } from '../../../format'
import type { FeatureFacts } from './model'

export const WORK_WORDS = { not_built: 'specs.features.depth.work.notBuilt', planned: 'specs.features.depth.work.planned', doing: 'specs.features.depth.work.doing', built: 'specs.features.depth.work.built', partly: 'specs.features.depth.work.partly' } as const satisfies Record<FeatureFacts['work'], string>

const counted = (key: string) => (count: number, t: TFunction): string => t(key, { count, number: formatNumber(count) })
export const requirementsWords = counted('specs.features.depth.requirements')
export const criteriaWords = counted('specs.features.depth.criteria')
export const flagsWords = counted('specs.features.depth.flags')
export const countsWords = ({ requirements, criteria }: { requirements: number; criteria: number }, t: TFunction): string =>
  requirements === 0 ? t('specs.features.depth.noRequirement') : criteria === 0 ? requirementsWords(requirements, t) : t('specs.features.depth.counts', { requirements: requirementsWords(requirements, t), criteria: criteriaWords(criteria, t) })
