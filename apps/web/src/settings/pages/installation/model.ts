/** What the card **An installation of your own** says of each line (CTL-10, docs/cloud/single-customer.md#nothing-goes-home). */
import type { TFunction } from 'i18next'
import type { Installation, InstallationUpdate, InstallationVersion, OutgoingKind, OutgoingLine, UpdateCheck } from '@nexgile/platform-client'
import { formatMonth } from '../../../format'
import { reasonOf } from '../../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../../settings-errors'

/** What people ask about first: these stand open, in this order. */
export const FIRST: readonly OutgoingKind[] = ['model', 'git_host', 'updates', 'error_reports']

/** Our own two. Everything else goes to somebody whom the company chose. */
export const isOurs = (kind: OutgoingKind): boolean => kind === 'updates' || kind === 'error_reports'

export const TO_KEYS: Record<OutgoingKind, string> = {
  model: 'web.settings.installation.to.model',
  git_host: 'web.settings.installation.to.gitHost',
  updates: 'web.settings.installation.to.updates',
  error_reports: 'web.settings.installation.to.errorReports',
  sign_in: 'web.settings.installation.to.signIn',
  own_cloud: 'web.settings.installation.to.ownCloud',
  mail: 'web.settings.installation.to.mail',
  push: 'web.settings.installation.to.push',
  chat: 'web.settings.installation.to.chat',
  sources: 'web.settings.installation.to.sources',
  addresses: 'web.settings.installation.to.addresses',
  packages: 'web.settings.installation.to.packages',
  web_search: 'web.settings.installation.to.webSearch',
  weaknesses: 'web.settings.installation.to.weaknesses',
  public_code: 'web.settings.installation.to.publicCode',
  speech: 'web.settings.installation.to.speech',
  telemetry: 'web.settings.installation.to.telemetry',
  payments: 'web.settings.installation.to.payments',
  certificates: 'web.settings.installation.to.certificates',
}

const WHAT_KEYS: Record<OutgoingKind, string> = {
  model: 'web.settings.installation.what.model',
  git_host: 'web.settings.installation.what.gitHost',
  updates: 'web.settings.installation.what.updates',
  error_reports: 'web.settings.installation.what.errorReports',
  sign_in: 'web.settings.installation.what.signIn',
  own_cloud: 'web.settings.installation.what.ownCloud',
  mail: 'web.settings.installation.what.mail',
  push: 'web.settings.installation.what.push',
  chat: 'web.settings.installation.what.chat',
  sources: 'web.settings.installation.what.sources',
  addresses: 'web.settings.installation.what.addresses',
  packages: 'web.settings.installation.what.packages',
  web_search: 'web.settings.installation.what.webSearch',
  weaknesses: 'web.settings.installation.what.weaknesses',
  public_code: 'web.settings.installation.what.publicCode',
  speech: 'web.settings.installation.what.speech',
  telemetry: 'web.settings.installation.what.telemetry',
  payments: 'web.settings.installation.what.payments',
  certificates: 'web.settings.installation.what.certificates',
}

export const toOf = (kind: OutgoingKind, t: TFunction): string => t(TO_KEYS[kind])

/** Of error reports that are off: nothing. Of every other one what would go there is the reason to switch it. */
export const whatOf = ({ kind, state }: Pick<OutgoingLine, 'kind' | 'state'>, t: TFunction): string =>
  kind === 'error_reports' && state !== 'on' ? t('web.settings.installation.what.nothing') : t(WHAT_KEYS[kind])

/** `open`: the lines that stand in the card at once; `more`: the rest. */
export function linesOf(outgoing: readonly OutgoingLine[]): { open: OutgoingLine[]; more: OutgoingLine[] } {
  return { open: FIRST.flatMap((kind) => outgoing.find((line) => line.kind === kind) ?? []), more: outgoing.filter((line) => !FIRST.includes(line.kind)) }
}
export const isOpen = (line: OutgoingLine): boolean => line.state === 'on' || line.state === 'always'

/** "Version 2027.1.0, supported until June 2027", or what is known of a build without a name. */
export function versionWords({ running, build, isSupported }: Installation['version'], t: TFunction, locale: string): string {
  if (!running) return t('web.settings.installation.version.unnamed', { build })
  return t(isSupported ? 'web.settings.installation.version.supported' : 'web.settings.installation.version.over', { version: running.name, month: monthOf(running.supportedUntil, locale) })
}
const monthOf = (day: string, locale: string): string => formatMonth(day.slice(0, 7), { locale })

/** The newest one that can be had. */
export const nextOf = ({ newer }: Installation['version']): InstallationVersion | null => newer[0] ?? null

const GOOD_KEYS: Record<UpdateCheck, string> = {
  path: 'web.settings.installation.check.path',
  database: 'web.settings.installation.check.database',
  changes: 'web.settings.installation.check.changes',
}

export function checkWords({ check, isGood, detail }: InstallationUpdate['checks'][number], t: TFunction): string {
  if (isGood) return t(GOOD_KEYS[check])
  if (check === 'path') return t('web.settings.installation.check.pathFirst', { version: detail ?? '' })
  if (check === 'changes') return t('web.settings.installation.check.changesMissing', { count: Number(detail) || 1 })
  const [here = '', needed = ''] = (detail ?? '').split(' ')
  return t('web.settings.installation.check.databaseOld', { here, needed })
}

export function installationProblem(error: unknown): SettingsProblem {
  switch (reasonOf(error)) {
    case 'locked': return { key: 'web.settings.installation.problem.locked' }
    case 'not_set_up': return { key: 'web.settings.installation.problem.notSetUp' }
    case 'only_sign_in': return { key: 'web.settings.installation.problem.onlySignIn' }
    case 'off': return { key: 'web.settings.installation.problem.off' }
    default: return settingsProblem(error)
  }
}
