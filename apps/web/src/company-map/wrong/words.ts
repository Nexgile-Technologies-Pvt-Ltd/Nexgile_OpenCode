/** What became of an answer that somebody called wrong, in a sentence, and why something about it was refused (DRF-5). */
import type { TFunction } from 'i18next'
import type { MapRightNumber, MapWrongSaid } from '@nexgile/platform-client'
import { dataProblem, type DataProblem } from '../../cloud/data/words'
import { codeOf, detailsOf, invalidPaths } from '../../shell/errors'
import { numberWords } from '../quality/known'

/** Without `found` the state says all. What the agent wrote itself stands beside it, in its own words. */
export const stateWords = ({ state, reason }: Pick<MapWrongSaid, 'state' | 'reason'>, t: TFunction): string[] =>
  [t(`companyMap.wrong.state.${state}`), ...(reason !== null && (state === 'right' || state === 'unsure') ? [t(`companyMap.wrong.reason.${reason}`)] : [])]

export const rightWords = ({ is, row }: MapRightNumber, t: TFunction): string => (row === null ? t('companyMap.wrong.right', { number: numberWords(is) }) : t('companyMap.wrong.rightOf', { number: numberWords(is), row }))

const REASONS: Readonly<Record<string, string>> = { gone: 'companyMap.wrong.refused.mapChanged', off: 'companyMap.quality.refused.off', changed: 'companyMap.wrong.refused.changed', closed: 'companyMap.wrong.refused.closed', nobody: 'companyMap.wrong.refused.nobody', not_yours: 'companyMap.wrong.refused.notYours' }
export function wrongProblem(error: unknown): DataProblem {
  const problem = dataProblem(error)
  const { reason, limit } = detailsOf(error)
  if (typeof reason === 'string' && Object.hasOwn(REASONS, reason)) return { key: REASONS[reason]!, isOld: true }
  if (problem.gone) return { ...problem, key: 'companyMap.wrong.refused.gone' }
  if (problem.notAllowed) return { ...problem, key: 'companyMap.wrong.refused.notAllowed' }
  if (codeOf(error) === 'limit_reached') return { ...problem, key: limit === 'company_wrong_answers_person' ? 'companyMap.wrong.refused.manyOfYours' : 'companyMap.wrong.refused.many' }
  if (codeOf(error) === 'validation_failed') return { key: invalidPaths(error).some((path) => path.includes('right')) ? 'companyMap.wrong.refused.number' : 'companyMap.wrong.refused.words' }
  return problem
}
