/**
 * CTL-10: the words of an installation that one company runs for itself (`isSingleOrg` of the session and of the sign-in's methods). There, people
 * sign in with the account of their company and not with one of ours, and whoever helps is somebody of the company and not our support.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useKnownSession } from './session'

export const OWN_WORDS: Readonly<Record<string, string>> = {
  'web.signIn.continue': 'web.oneOrg.continue',
  // nobody signs up there, now or later: people are invited
  'web.signIn.error.signup_closed': 'web.oneOrg.notInvited',
  'web.signIn.error.account_suspended': 'web.oneOrg.suspendedAccount',
  'web.signIn.error.sso_unavailable': 'web.oneOrg.ssoUnavailable',
  'web.invite.emailUnverified': 'web.oneOrg.emailUnverified',
  'web.suspended.body': 'web.oneOrg.suspended',
  'web.settings.activity.actor.operator': 'web.oneOrg.operator',
  'web.account.profile.changeAtAccount': 'web.oneOrg.changeAtAccount',
  'web.account.profile.accountLink': 'web.oneOrg.accountLink',
  'web.settings.people.way.account': 'web.oneOrg.way',
}

/** The key of what is said here: the company's own words in an installation of its own, else the key as it is. */
export const installationWords = (key: string, isSingleOrg: boolean | undefined): string => (isSingleOrg ? (OWN_WORDS[key] ?? key) : key)

/** `useTranslation`, in the words of an installation of its own where the person is in one. */
export function useOwnTranslation(): Pick<ReturnType<typeof useTranslation>, 't' | 'i18n'> {
  const { t, i18n } = useTranslation()
  const isSingleOrg = useKnownSession().session?.isSingleOrg
  const own = useMemo(() => {
    if (!isSingleOrg) return t
    const say = t as unknown as (...all: unknown[]) => unknown
    return ((key: string, ...rest: unknown[]) => say(installationWords(key, true), ...rest)) as unknown as typeof t
  }, [t, isSingleOrg])
  return { t: own, i18n }
}
