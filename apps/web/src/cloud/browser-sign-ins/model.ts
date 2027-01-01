/** SHW-9: what the dialog and the page of the browser's sign-ins say, without drawing it. */
import type { TFunction } from 'i18next'
import type { BrowserSignIn, BrowserSignInUse } from '@nexgile/platform-client'
import { formatDate, formatRelative } from '../../format'
import { settingsProblem, type SettingsProblem } from '../../settings/settings-errors'
import { reasonOf, statusOf } from '../../shell/errors'
import { shortName } from '../../shell/display'

/** An address as people say it: without `https://`, and without the stroke at its end. */
export const shownAddress = (address: string): string => address.replace(/^https:\/\//, '').replace(/\/$/, '')

const REASON_KEYS: Readonly<Record<string, string>> = {
  changed_meanwhile: 'cloud.browser.forAll.changedMeanwhile',
  production: 'cloud.browser.forAll.isProduction',
  too_many: 'cloud.browser.forAll.tooMany',
  no_account: 'cloud.browser.forAll.noAccount',
}

export function signInProblem(error: unknown): SettingsProblem {
  const reason = reasonOf(error)
  if (reason && Object.hasOwn(REASON_KEYS, reason)) return { key: REASON_KEYS[reason]! }
  return settingsProblem(error)
}

/** An offer that is no longer there: its minutes are over, or it was shared already in another tab. */
export const isGone = (error: unknown): boolean => statusOf(error) === 404

const personOf = (person: { name: string } | null, t: TFunction): string => shortName(person?.name || t('cloud.browser.forAll.somebody'), 60)

/** Who shared it, with which test account, and until when it holds, or how it ended. */
export function stateWords(one: BrowserSignIn, locale: string, t: TFunction): string {
  const account = one.account
  if (one.ended) {
    const date = formatDate(one.ended.at, { locale })
    switch (one.ended.why) {
      case 'person': return t('web.settings.browserSignIns.endedBy', { name: personOf(one.ended.by, t), date })
      case 'time': return t('web.settings.browserSignIns.endedTime', { date })
      case 'site': return t('web.settings.browserSignIns.endedSite', { date })
      case 'left': return t('web.settings.browserSignIns.endedLeft', { name: personOf(one.by, t), date })
      case 'production': return t('web.settings.browserSignIns.endedProduction', { date })
    }
  }
  const until = formatRelative(one.endsAt, undefined, { locale })
  if (one.state === 'renews' && one.problem?.stopped) return t('web.settings.browserSignIns.stopped', { account, name: personOf(one.by, t) })
  if (one.state === 'renews') return t('web.settings.browserSignIns.renews', { account })
  if (one.renewedAt && account) return t('web.settings.browserSignIns.renewed', { account, when: formatRelative(one.renewedAt, undefined, { locale }), until })
  const name = personOf(one.by, t)
  return account ? t('web.settings.browserSignIns.withAccount', { account, name, until }) : t('web.settings.browserSignIns.withoutAccount', { name, until })
}

const PROBLEM_KEYS = {
  no_form: 'web.settings.browserSignIns.problem.noForm',
  not_let_in: 'web.settings.browserSignIns.problem.notLetIn',
  asks_more: 'web.settings.browserSignIns.problem.asksMore',
  not_open: 'web.settings.browserSignIns.problem.notOpen',
} as const

/** Why it could not sign in again by itself, and what a person can do. */
export function problemWords({ problem, ended }: Pick<BrowserSignIn, 'problem' | 'ended'>, locale: string, t: TFunction): string | null {
  if (!problem || ended) return null
  return [
    t(PROBLEM_KEYS[problem.why], { when: formatRelative(problem.at, undefined, { locale }) }),
    ...(problem.stopped ? [t('web.settings.browserSignIns.problem.stopped')] : []),
  ].join(' ')
}

/** "Used 12 minutes ago by shop-demo, 9 times this week". */
export function wordsOfUse({ used }: Pick<BrowserSignIn, 'used'>, locale: string, t: TFunction): string {
  if (!used.last) return t('web.settings.browserSignIns.notUsed')
  const when = formatRelative(used.last.at, undefined, { locale })
  const workspace = workspaceName(used.last.workspace, t)
  return used.week > 0 ? t('web.settings.browserSignIns.used', { when, workspace, count: used.week }) : t('web.settings.browserSignIns.usedBefore', { when, workspace })
}

export const workspaceName = (workspace: BrowserSignInUse['workspace'], t: TFunction): string =>
  workspace ? shortName(workspace.name, 80) : t('web.settings.browserSignIns.deletedWorkspace')

export type Badge = 'renewed' | 'waits' | 'problem' | 'ended'
export function badgeOf({ state, renewedAt, problem }: Pick<BrowserSignIn, 'state' | 'renewedAt' | 'problem'>): Badge | null {
  if (state === 'ended') return 'ended'
  if (problem?.stopped) return 'problem'
  if (state === 'renews') return 'waits'
  return renewedAt ? 'renewed' : null
}
