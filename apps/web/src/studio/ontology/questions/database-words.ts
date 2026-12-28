/** Why a test database was not asked, in words (DAT-4). */
import type { TFunction } from 'i18next'
import { detailsOf, reasonOf } from '../../../shell/errors'
import type { StudioProblem } from '../../studio-errors'
import { mapProblem } from '../map-words'

const REASONS: Readonly<Record<string, string>> = {
  model_unknown: 'studio.map.questions.refused.modelUnknown', no_database: 'studio.map.questions.refused.noDatabase', nothing_to_check: 'studio.map.questions.refused.nothingToCheck',
  runtime_not_connected: 'studio.map.questions.refused.notConnected', runtime_silent: 'studio.map.questions.refused.silent', runtime_too_old: 'studio.map.questions.refused.tooOld',
  order_not_taken: 'studio.map.questions.refused.notTaken', area_unknown: 'studio.map.questions.refused.noDatabase', area_not_for_tests: 'studio.map.questions.refused.noDatabase',
  too_many_orders: 'studio.map.questions.refused.tooMuch',
}

export function databaseProblem(t: TFunction, error: unknown): StudioProblem | { text: string } {
  const key = REASONS[reasonOf(error) ?? '']
  if (key) return { text: t(key) }
  const { limit, max } = detailsOf(error)
  if (limit === 'studio_tables_checked') return { text: t('studio.map.questions.refused.checked', { max: String(max) }) }
  return mapProblem(t, error)
}
