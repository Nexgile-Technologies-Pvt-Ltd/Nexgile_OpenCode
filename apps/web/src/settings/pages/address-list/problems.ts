/** Why the list was not saved, in words that say what to do (CTL-4). */
import type { TFunction } from 'i18next'
import { ADDRESS_LIST_LIMITS, CALLER_GROUPS, type CallerGroup } from '@nexgile/platform-client'
import { activeLanguage, formatList } from '../../../format'
import { detailsOf, detailStrings, reasonOf } from '../../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../../settings-errors'
import { groupName } from './model'

export const isChangedMeanwhile = (error: unknown): boolean => reasonOf(error) === 'changed_meanwhile'

const isGroup = (text: string): text is CallerGroup => (CALLER_GROUPS as readonly string[]).includes(text)

export function listProblem(error: unknown, t: TFunction): SettingsProblem {
  const reason = reasonOf(error)
  if (reason === 'changed_meanwhile') return { key: 'web.settings.addresses.problem.changedMeanwhile' }
  if (reason === 'locks_you_out') {
    const { address } = detailsOf(error)
    return typeof address === 'string' ? { key: 'web.settings.addresses.problem.locksYouOut', values: { address } } : { key: 'web.settings.addresses.problem.locksYouOutUnknown' }
  }
  if (reason === 'group_without_range') {
    const groups = detailStrings(error, 'groups').filter(isGroup).map((group) => groupName(group, t))
    return { key: 'web.settings.addresses.problem.groupWithoutRange', values: { groups: formatList(groups, { locale: activeLanguage() }) } }
  }
  return settingsProblem(error)
}

/** More than a list holds: said before it is sent. */
export const isTooLong = (count: number): boolean => count > ADDRESS_LIST_LIMITS.ranges
