/** Why the key was not named, checked or put to use, in words that say what to do (CTL-9). */
import type { TFunction } from 'i18next'
import type { KeyCheckFault } from '@nexgile/platform-client'
import { codeOf, detailString, invalidPaths, reasonOf } from '../../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../../settings-errors'
import { FAULT_KEYS } from './model'

/** Somebody else was faster, or the key is in another state than the page shows: it is read again. */
export const isKeyChanged = (error: unknown): boolean => codeOf(error) === 'not_found' || ['version_conflict', 'key_in_use', 'key_not_in_use', 'key_moving', 'key_locked'].includes(reasonOf(error) ?? '')

const REASONS: Readonly<Record<string, string>> = {
  version_conflict: 'web.settings.ownKey.problem.changedMeanwhile',
  key_in_use: 'web.settings.ownKey.problem.inUse',
  key_not_in_use: 'web.settings.ownKey.problem.notInUse',
  key_moving: 'web.settings.ownKey.problem.moving',
  key_locked: 'web.settings.ownKey.problem.locked',
}

export function keyProblem(error: unknown): SettingsProblem {
  const reason = reasonOf(error) ?? ''
  if (Object.hasOwn(REASONS, reason)) return { key: REASONS[reason]! }
  // Somebody took it out
  if (codeOf(error) === 'not_found') return { key: REASONS.version_conflict! }
  if (reason === 'key_check_failed') return { key: FAULT_KEYS[(detailString(error, 'fault') ?? 'other') as KeyCheckFault] ?? FAULT_KEYS.other }
  return settingsProblem(error)
}

/** The fields that the platform names, each at its place; empty where it names none. */
export const keyFaultsSaid = (error: unknown, t: TFunction): Record<string, string> =>
  Object.fromEntries(invalidPaths(error).map((path) => path.split('.')).filter(([first, field]) => first === 'settings' && field).map(([, field]) => [field!, t('web.settings.invalid')]))
