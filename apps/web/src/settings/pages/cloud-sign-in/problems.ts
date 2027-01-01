/** Why a sign-in was not saved or checked, in words that say what to do (MCH-13). */
import type { TFunction } from 'i18next'
import { CLOUD_SIGN_IN_LIMITS } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { codeOf, detailString, invalidPaths, reasonOf } from '../../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../../settings-errors'
import type { FormFaults } from './model'

/** Somebody else was faster: the page reads what they saved, and the same change can be sent again. */
export const isChangedMeanwhile = (error: unknown): boolean => reasonOf(error) === 'version_conflict'

export function signInProblem(error: unknown): SettingsProblem {
  const reason = reasonOf(error)
  if (reason === 'version_conflict') return { key: 'web.settings.cloudSignIn.problem.changedMeanwhile' }
  if (reason === 'place_not_found') return { key: 'web.settings.cloudSignIn.problem.placeGone' }
  if (codeOf(error) === 'limit_reached') return { key: 'web.settings.cloudSignIn.problem.tooMany', values: { max: formatNumber(CLOUD_SIGN_IN_LIMITS.signIns) } }
  return settingsProblem(error)
}

/** The faults that the platform names, each at its field; empty where it names none of a field. */
export function faultsSaid(error: unknown, t: TFunction): FormFaults {
  const reason = reasonOf(error)
  if (reason === 'name_taken') return { name: t('web.settings.cloudSignIn.fault.nameTaken') }
  if (reason === 'audience_taken') return { audience: t('web.settings.cloudSignIn.fault.audienceTaken', { name: detailString(error, 'name') ?? '' }) }
  const faults: FormFaults = {}
  for (const path of invalidPaths(error)) {
    const [first, second] = path.split('.')
    if (first === 'name' || first === 'audience') faults[first] = t('web.settings.invalid')
    if (first === 'repositoryIds' || first === 'ruleSetIds') faults.places = t('web.settings.invalid')
    if (first === 'settings' && second) faults[`value.${second}`] = t('web.settings.invalid')
  }
  return faults
}
