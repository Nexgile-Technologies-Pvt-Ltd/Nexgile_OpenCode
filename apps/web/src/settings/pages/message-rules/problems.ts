/** Why a rule was not saved, in words that say what to do (CTL-13). */
import type { TFunction } from 'i18next'
import { MESSAGE_RULE_LIMITS } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { codeOf, invalidPaths, isMaybeOwn, MAYBE_OWN, reasonOf } from '../../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../../settings-errors'
import type { RuleField, RuleFaults } from './model'

/** Somebody else was faster: the page reads what they saved, and the same change can be sent again. */
export const isChangedMeanwhile = (error: unknown): boolean => reasonOf(error) === 'version_conflict'

export function ruleProblem(error: unknown): SettingsProblem {
  const reason = reasonOf(error)
  if (reason === 'version_conflict') return { key: isMaybeOwn(error) ? MAYBE_OWN : 'web.settings.messages.problem.changedMeanwhile' }
  if (reason === 'name_taken') return { key: 'web.settings.messages.fault.nameTaken' }
  if (reason === 'set_not_found') return { key: 'web.settings.messages.problem.setGone' }
  if (codeOf(error) === 'limit_reached' && limitOf(error) === 'message_rules_bytes') return { key: 'web.settings.messages.problem.tooManyWords', values: { max: formatNumber(MESSAGE_RULE_LIMITS.allBytes / 1024 / 1024) } }
  if (codeOf(error) === 'limit_reached') return { key: 'web.settings.messages.problem.tooManyRules', values: { max: formatNumber(MESSAGE_RULE_LIMITS.rules) } }
  return settingsProblem(error)
}

const limitOf = (error: unknown): unknown => (error as { details?: { limit?: unknown } | null }).details?.limit

const FIELDS: ReadonlyArray<[ending: RegExp, field: RuleField]> = [
  [/\bkinds\b/, 'personal'], [/\bwords\b/, 'words'], [/\bpattern\b/, 'pattern'], [/\babout\b/, 'about'], [/\bnames\b/, 'files'], [/\burl\b/, 'url'], [/^name\b/, 'name'],
]
/** The faults that the platform names, each at its field; empty where it names none of a field. */
export function faultsSaid(error: unknown, t: TFunction): RuleFaults {
  if (reasonOf(error) === 'name_taken') return { name: t('web.settings.messages.fault.nameTaken') }
  const faults: RuleFaults = {}
  // the same order as `invalidPaths`: a plain list
  const { details } = error as { details?: unknown }
  const words = Array.isArray(details) ? details.map((one: { message?: unknown } | null) => one?.message) : []
  for (const [i, path] of invalidPaths(error).entries()) {
    const field = FIELDS.find(([ending]) => ending.test(path))?.[1]
    const said = words[i]
    if (field && !faults[field]) faults[field] = typeof said === 'string' && said !== '' ? t('web.settings.messages.fault.said', { why: said }) : t('web.settings.invalid')
  }
  return faults
}
