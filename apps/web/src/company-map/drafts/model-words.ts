/** The words of "Bring in a model that you have" (DRF-4): each code of a reader, of a translation and of the service as a sentence. Names out of a file are data, and stay as they are. */
import type { TFunction } from 'i18next'
import type { Instead, Note, PartKind, Why } from '@nexgile/agent-ontology/from-models'
import { written } from '@nexgile/agent-spec/signs'
import type { CompanyModelFormat, CompanyModelNotTried } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import type { StudioProblem } from '../../studio/studio-errors'
import { mapProblem } from '../../studio/ontology/map-words'
import type { ModelRefused } from './answers'
import { isChangedHere } from './model-store'

export const FORMATS = ['dbt', 'power_bi', 'snowflake', 'databricks', 'ossie'] as const satisfies readonly CompanyModelFormat[]
export const formatWord = (t: TFunction, format: CompanyModelFormat): string => t(`companyMap.model.format.${format}`)
export const whyWords = (t: TFunction, { code, name = '' }: Why): string => t(`companyMap.model.why.${code}`, { name: written(name) })
export const noteWords = (t: TFunction, { code, name = '' }: Note): string => t(`companyMap.model.note.${code}`, { name: written(name) })
export const insteadWords = (t: TFunction, instead: Instead): string => t(`companyMap.model.instead.${instead}`)
export const refusedWords = (t: TFunction, code: ModelRefused['code']): string => t(`companyMap.model.refused.${code}`)
export const notTriedWords = (t: TFunction, why: CompanyModelNotTried): string => t(`companyMap.model.notTried.${why}`)
export const partWords = (t: TFunction, kind: PartKind): string => t(`companyMap.model.part.${kind}`)

/** "3 files", "24 numbers". */
export const countWords = (t: TFunction, what: 'files' | 'tables' | 'numbers' | 'drafts', count: number): string => t(`companyMap.model.many.${what}`, { count, number: formatNumber(count) })

/** At most so many names stand in a sentence. */
const NAMES = 5
export const namesWords = (t: TFunction, names: readonly string[]): string =>
  formatList([...names.slice(0, NAMES).map((name) => written(name)), ...(names.length > NAMES ? [t('companyMap.model.more', { count: names.length - NAMES, number: formatNumber(names.length - NAMES) })] : [])])

export const modelProblem = (t: TFunction, error: unknown): StudioProblem | { text: string } => (isChangedHere(error) ? { text: t('companyMap.model.already.changedNow') } : mapProblem(t, error))
