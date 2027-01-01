/**
 * AccountSettingsPage
 *
 * Optional Nexgile account sign-in, used for licensing only (#82). Signing in opens the
 * account server's page in the browser. Model access does not depend on it: agents keep
 * using the user's own providers under Settings → AI. Below it, Nexgile Cloud (HND-03,
 * `CloudAccountSection`): a separate sign-in, to the cloud where the team's specs and
 * work items live.
 */

import { useState, useEffect, useCallback, useRef } from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { routes } from '@/lib/navigate'
import { Spinner } from '@nexgile/ui'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type { NexgileAccountStatus, NexgileLicenseStatus } from '@nexgile/shared/account/types'
import { useAppShellContext } from '@/context/AppShellContext'
import { CloudAccountSection } from './CloudAccountSection'

import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsCardFooter,
  SettingsRow,
} from '@/components/settings'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'account',
}

const LICENSE_CLASS: Record<NexgileLicenseStatus, string> = {
  active: 'text-success',
  trial: 'text-info',
  expired: 'text-destructive',
  none: 'text-secondary',
}

function formatDate(iso: string | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(shownLocale())
}

export default function AccountSettingsPage() {
  const { t } = useTranslation()
  const { activeWorkspaceId } = useAppShellContext()
  const [status, setStatus] = useState<NexgileAccountStatus | null>(null)
  const [busy, setBusy] = useState<'signIn' | 'signOut' | 'check' | null>(null)
  const [error, setError] = useState<string | undefined>()
  const wasPending = useRef(false)

  const applyStatus = useCallback((next: NexgileAccountStatus) => {
    setStatus(next)
    // A browser sign-in finished: show its error, if any
    if (wasPending.current && !next.signInPending) setError(next.signedIn ? undefined : next.error)
    wasPending.current = next.signInPending
  }, [])

  const load = useCallback(async () => {
    try {
      applyStatus(await window.electronAPI.getNexgileAccountStatus())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [applyStatus])

  useEffect(() => { void load() }, [load])

  // While the browser sign-in is open, watch for it to finish
  const pending = status?.signInPending ?? false
  useEffect(() => {
    if (!pending) return
    const timer = setInterval(() => { void load() }, 1000)
    return () => clearInterval(timer)
  }, [pending, load])

  const run = useCallback(async (kind: 'signIn' | 'signOut' | 'check', action: () => Promise<NexgileAccountStatus>) => {
    setBusy(kind)
    setError(undefined)
    try {
      const next = await action()
      applyStatus(next)
      if (kind === 'check' && next.error) setError(next.error)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }, [applyStatus])

  const handleSignIn = useCallback(() => run('signIn', async () => {
    const result = await window.electronAPI.startNexgileSignIn()
    if (!result.ok && !result.canceled) throw new Error(result.error ?? t('settings.account.signInFailed'))
    return result.status
  }), [run, t])

  const handleCancel = useCallback(async () => {
    wasPending.current = false
    applyStatus(await window.electronAPI.cancelNexgileSignIn())
  }, [applyStatus])

  const handleSignOut = useCallback(() => run('signOut', () => window.electronAPI.signOutNexgileAccount()), [run])
  const handleCheck = useCallback(() => run('check', () => window.electronAPI.checkNexgileLicense()), [run])

  const account = status?.account
  const license = status?.license

  return (
    <SettingsPage
      title={t('settings.account.title')}
      description={t('settings.account.description')}
      actions={<HeaderMenu route={routes.view.settings('account')} />}
    >
      <SettingsSection title={t('settings.account.nexgile.title')} description={t('settings.account.nexgile.description')}>
        <SettingsCard>
          {!status && (
            <SettingsRow label={t('settings.account.nexgile.title')}>
              <Spinner />
            </SettingsRow>
          )}

          {status && !status.signedIn && (
            <SettingsRow label={t('settings.account.status')}>
              <span className="text-label-sm text-secondary" data-testid="account-status">
                {status.signInPending ? t('settings.account.waitingForBrowser') : t('settings.account.signedOut')}
              </span>
            </SettingsRow>
          )}

          {status?.signedIn && account && (
            <>
              <SettingsRow label={t('settings.account.account')}>
                <div className="flex flex-col items-end text-right" data-testid="account-status">
                  <span className="text-label-sm">{account.name ?? account.email ?? account.id}</span>
                  {account.email && account.name && <span className="text-label-sm text-tertiary">{account.email}</span>}
                </div>
              </SettingsRow>
              {account.organization && (
                <SettingsRow label={t('settings.account.organization')}>
                  <span className="text-label-sm text-secondary">{account.organization.name ?? account.organization.id}</span>
                </SettingsRow>
              )}
              <SettingsRow label={t('settings.account.license')}>
                <div className="flex flex-col items-end text-right" data-testid="account-license">
                  <span className={`text-label-sm ${LICENSE_CLASS[license?.status ?? 'none']}`}>
                    {[license?.plan, t(`settings.account.licenseStatus.${license?.status ?? 'none'}`)].filter(Boolean).join(' · ')}
                  </span>
                  {license?.expiresAt && (
                    <span className="text-label-sm text-tertiary">
                      {t(license.status === 'expired' ? 'settings.account.expired' : 'settings.account.expires', { date: formatDate(license.expiresAt) })}
                    </span>
                  )}
                  {license?.seats !== undefined && (
                    <span className="text-label-sm text-tertiary">{t('settings.account.seats', { count: license.seats })}</span>
                  )}
                </div>
              </SettingsRow>
              {status.licenseCheckedAt && (
                <SettingsRow label={t('settings.account.lastChecked')}>
                  <span className="text-label-sm text-secondary" data-testid="account-last-checked">
                    {formatDate(status.licenseCheckedAt)}
                    {status.offline ? ` · ${t('settings.account.offline')}` : ''}
                  </span>
                </SettingsRow>
              )}
              {status.needsSignIn && (
                <SettingsRow label="">
                  <span className="text-label-sm text-destructive">{t('settings.account.needsSignIn')}</span>
                </SettingsRow>
              )}
            </>
          )}

          {status && (
            <SettingsRow label={t('settings.account.server')} description={status.issuerFromEnvironment ? t('settings.account.serverFromEnvironment') : undefined}>
              <span className="text-label-sm text-tertiary break-all" data-testid="account-server">{status.issuer}</span>
            </SettingsRow>
          )}

          {status && (
            <SettingsCardFooter>
              {error && <span className="mr-auto text-label-sm text-destructive" data-testid="account-error">{error}</span>}
              {status.signInPending && (
                <Button variant="ghost" size="md" onClick={() => { void handleCancel() }}>
                  {t('common.cancel')}
                </Button>
              )}
              {status.signedIn && !status.signInPending && (
                <>
                  <Button variant="ghost" size="md" onClick={handleSignOut} disabled={busy !== null}>
                    {busy === 'signOut' ? <><Spinner />{t('settings.account.signingOut')}</> : t('settings.account.signOut')}
                  </Button>
                  {status.needsSignIn ? (
                    <Button variant="primary" size="md" onClick={handleSignIn} disabled={busy !== null}>
                      {t('settings.account.signInAgain')}
                    </Button>
                  ) : (
                    <Button variant="secondary" size="md" onClick={handleCheck} disabled={busy !== null}>
                      {busy === 'check' ? <><Spinner />{t('settings.account.checking')}</> : t('settings.account.checkLicense')}
                    </Button>
                  )}
                </>
              )}
              {!status.signedIn && (
                <Button variant="primary" size="md" onClick={handleSignIn} disabled={busy !== null || status.signInPending}>
                  {status.signInPending || busy === 'signIn'
                    ? <><Spinner />{t('settings.account.waitingForBrowser')}</>
                    : t('settings.account.signIn')}
                </Button>
              )}
            </SettingsCardFooter>
          )}
        </SettingsCard>
      </SettingsSection>

      <CloudAccountSection workspaceId={activeWorkspaceId} />

      <SettingsSection title={t('settings.account.models.title')}>
        <SettingsCard>
          <SettingsRow label={t('settings.account.models.label')} description={t('settings.account.models.description')}>
            <span className="text-label-sm text-secondary">{t('settings.account.models.value')}</span>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </SettingsPage>
  )
}
