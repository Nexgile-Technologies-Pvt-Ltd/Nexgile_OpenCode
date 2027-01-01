/**
 * Settings → Account → Nexgile Cloud (HND-03, #435): the cloud address, the computer's cloud account (Signed in as,
 * Needs sign-in, Blocked by your organisation, Cannot reach the cloud), its organisations, this workspace's
 * `nexgile-specs` source with Sign in / Sign out, and the other workspaces that use the cloud.
 *
 * Sign in: `cloudSpecs:signIn` signs the computer in (one consent page in the browser for `/api` and `/mcp`) and makes
 * the workspace's source; on `source_ready` the source's own sign-in (`performOAuth`) runs, which the same grant
 * covers, so the browser shows no second consent page. Hidden where the host has no such channels (the web app is the
 * cloud).
 *
 * Cloud workspaces (HND-05, #470): once the account is signed in, `cloudAccount:listWorkspaces` lists the cloud
 * workspaces it may open, per organisation; an account signed in before cloud workspaces is asked to sign in again.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LocalFoldersCard } from '@/components/local-folders/LocalFoldersCard'
import { Button } from '@/components/ui/button'
import { Spinner } from '@nexgile/ui'
import { peekAppHost, useHostCapabilities } from '@/host'
import { parseCloudAddress, type CloudAddressProblem } from '@nexgile/shared/cloud/config'
import type { CloudSpecsSignInResult, CloudSpecsStatus, CloudWorkspaceList } from '@nexgile/shared/cloud/types'
import { SettingsSection, SettingsCard, SettingsCardFooter, SettingsRow, SettingsInput } from '@/components/settings'

type Busy = 'signIn' | 'signOut' | 'signOutAccount' | null

/** What the Status row says for the computer's account. */
type AccountLine = 'signedIn' | 'needsSignIn' | 'blocked' | 'unreachable' | 'signedOut' | 'waiting'

function accountLine(status: CloudSpecsStatus, busy: Busy): AccountLine {
  if (busy === 'signIn' || status.account.signInPending) return 'waiting'
  if (status.blocked) return 'blocked'
  if (status.account.needsSignIn && status.account.address === status.address) return 'needsSignIn'
  if (status.account.signedIn && status.account.address === status.address) return status.unreachable && !status.me ? 'unreachable' : 'signedIn'
  return 'signedOut'
}

/** Settings' Cloud workspaces row: the cloud workspaces the account may open (HND-05), read when it is signed in. */
function CloudWorkspacesRow({ address, profileKey }: { address: string; profileKey: string }) {
  const { t } = useTranslation()
  const [list, setList] = useState<CloudWorkspaceList | null>(null)
  const [failed, setFailed] = useState<string | undefined>()

  useEffect(() => {
    let current = true
    setList(null)
    setFailed(undefined)
    window.electronAPI.listCloudWorkspaces()
      .then((next) => { if (current) setList(next) })
      .catch((err: unknown) => { if (current) setFailed(err instanceof Error ? err.message : String(err)) })
    return () => { current = false }
  }, [address, profileKey])

  const body = (() => {
    if (failed) return <span className="text-label-sm text-destructive">{failed}</span>
    if (!list) return <Spinner />
    if (list.state === 'needs_sign_in') return <span className="text-label-sm text-destructive">{list.message ?? t('settings.account.cloud.cloudWorkspacesNeedSignIn')}</span>
    if (list.state === 'unreachable') return <span className="text-label-sm text-destructive">{t('settings.account.cloud.unreachable')}</span>
    if (list.state !== 'ok') return <span className="text-label-sm text-tertiary">{list.message ?? t('settings.account.signedOut')}</span>
    const rows = list.organisations.flatMap(org => org.error
      ? [<li key={org.id} className="text-label-sm text-tertiary">{t('settings.account.cloud.cloudWorkspacesUnreadable', { organisation: org.name })}</li>]
      : org.workspaces.map(w => (
        <li key={w.id} className="text-label-sm">
          {w.name}
          <span className="text-tertiary"> · {org.name}</span>
        </li>
      )))
    if (rows.length === 0) return <span className="text-label-sm text-tertiary">{t('settings.account.cloud.noCloudWorkspaces')}</span>
    return <ul className="flex flex-col items-end text-right">{rows}</ul>
  })()

  return (
    <SettingsRow label={t('settings.account.cloud.cloudWorkspaces')} description={t('settings.account.cloud.cloudWorkspacesDescription')}>
      <div data-testid="cloud-workspaces-list" aria-live="polite">{body}</div>
    </SettingsRow>
  )
}

export function CloudAccountSection({ workspaceId }: { workspaceId: string | null }) {
  const { t } = useTranslation()
  const host = useHostCapabilities()
  const available = host.isMethodAvailable('getCloudSpecsStatus')
  const listsCloudWorkspaces = host.isMethodAvailable('listCloudWorkspaces')
  const CompanyMapRow = peekAppHost()?.companyMap?.SettingsRow
  const [status, setStatus] = useState<CloudSpecsStatus | null>(null)
  const [address, setAddress] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<string | undefined>()
  const loaded = useRef(false)

  const problemText: Record<CloudAddressProblem, string> = {
    empty: t('settings.account.cloud.addressProblem.empty'),
    invalid: t('settings.account.cloud.addressProblem.invalid'),
    not_https: t('settings.account.cloud.addressProblem.notHttps'),
    has_credentials: t('settings.account.cloud.addressProblem.hasCredentials'),
  }

  const apply = useCallback((next: CloudSpecsStatus) => {
    setStatus(next)
    // The field shows the address in force until the person types another
    if (!loaded.current) {
      loaded.current = true
      setAddress(next.address ?? '')
    }
  }, [])

  const load = useCallback(async () => {
    if (!workspaceId) return
    try {
      apply(await window.electronAPI.getCloudSpecsStatus(workspaceId))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [apply, workspaceId])

  useEffect(() => {
    if (!available || !workspaceId) return
    loaded.current = false
    void load()
    return window.electronAPI.onCloudSpecsChanged((changed) => {
      if (changed === null || changed === workspaceId) void load()
    })
  }, [available, workspaceId, load])

  if (!available || !workspaceId) return null

  const parsed = parseCloudAddress(address)
  const addressError = touched && !parsed.ok && address.trim() ? problemText[parsed.problem] : undefined

  const saveAddress = async () => {
    setTouched(true)
    const trimmed = address.trim()
    if (!status || (trimmed && !parsed.ok)) return
    const next = parsed.ok ? parsed.address : ''
    if (next === (status.addressFrom === 'settings' ? status.address ?? '' : '')) return
    if (!trimmed && status.addressFrom !== 'settings') return
    try {
      const updated = await window.electronAPI.setCloudAddress(workspaceId, next)
      setStatus(updated)
      if (!trimmed) setAddress(updated.address ?? '')
      else if (parsed.ok) setAddress(parsed.address)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const signIn = async () => {
    if (!parsed.ok) {
      setTouched(true)
      return
    }
    setBusy('signIn')
    setError(undefined)
    try {
      const result: CloudSpecsSignInResult = await window.electronAPI.signInToCloudSpecs(workspaceId, parsed.address)
      setAddress(parsed.address)
      if (result.state === 'source_ready') {
        // The workspace's own sign-in: the account's grant covers it, so no second consent page
        const done = await window.electronAPI.performOAuth({ sourceSlug: result.sourceSlug })
        if (!done.success) setError(t('settings.account.cloud.workspaceSignInFailed', { error: done.error ?? t('settings.account.signInFailed') }))
      } else if (result.state === 'blocked') {
        setError(result.message ?? t('settings.account.cloud.blocked'))
      } else if (result.state === 'unreachable') {
        setError(result.message ?? t('settings.account.cloud.unreachable'))
      } else if (result.message) {
        setError(result.message)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
      await load()
    }
  }

  const run = async (kind: Exclude<Busy, null | 'signIn'>, action: () => Promise<CloudSpecsStatus>) => {
    setBusy(kind)
    setError(undefined)
    try {
      setStatus(await action())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const cancel = async () => {
    try {
      setStatus(await window.electronAPI.cancelCloudSpecsSignIn(workspaceId))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const line = status ? accountLine(status, busy) : null
  const accountSignedIn = !!status && status.account.signedIn && status.account.address === status.address
  const workspaceState = status?.source?.enabled ? status.source.state : undefined
  const workspaceSignedIn = workspaceState === 'signed_in' || workspaceState === 'unreachable'
  const others = status?.workspaces.filter(w => !w.current) ?? []
  const waiting = line === 'waiting'

  const statusText = (() => {
    switch (line) {
      case 'signedIn': return status?.me?.email
        ? t('settings.account.cloud.signedInAs', { email: status.me.email })
        : t('settings.account.cloud.signedIn')
      case 'needsSignIn': return t('settings.account.cloud.needsSignIn')
      case 'blocked': return t('settings.account.cloud.blocked')
      case 'unreachable': return t('settings.account.cloud.unreachable')
      case 'waiting': return t('settings.account.waitingForBrowser')
      default: return t('settings.account.signedOut')
    }
  })()
  const statusClass = line === 'signedIn' ? 'text-success' : line === 'blocked' || line === 'needsSignIn' || line === 'unreachable' ? 'text-destructive' : 'text-secondary'

  const workspaceText = !status?.source || !status.source.enabled
    ? t('settings.account.signedOut')
    : workspaceState === 'blocked' ? t('settings.account.cloud.blocked')
      : workspaceSignedIn ? t('settings.account.cloud.signedIn')
        : t('settings.account.cloud.needsSignIn')

  const signedOutOfAccount = !!status && status.account.needsSignIn && status.account.address === status.address

  return (
    <div data-testid="cloud-section">
      <SettingsSection title={t('settings.account.cloud.title')} description={t('settings.account.cloud.description')}>
        {!status ? (
          <SettingsCard>
            <SettingsRow label={t('settings.account.cloud.title')}>
              <Spinner />
            </SettingsRow>
          </SettingsCard>
        ) : (
          <SettingsCard>
            <SettingsInput
              inCard
              label={t('settings.account.cloud.address')}
              description={status.addressFrom === 'environment' && status.environmentAddress
                ? t('settings.account.cloud.addressFromEnvironment')
                : status.addressProblem
                  ? t('settings.account.cloud.addressRefused', { problem: status.addressProblem })
                  : undefined}
              value={address}
              onChange={(value) => { setAddress(value); setTouched(false) }}
              onBlur={() => { void saveAddress() }}
              onKeyDown={(event) => { if (event.key === 'Enter') void saveAddress() }}
              placeholder={t('settings.account.cloud.addressPlaceholder')}
              type="url"
              disabled={busy !== null || waiting}
              error={addressError}
            />

            <SettingsRow label={t('settings.account.status')} description={line === 'blocked' ? status.blocked : line === 'unreachable' ? status.unreachable : undefined}>
              <span className={`text-label-sm ${statusClass}`} data-testid="cloud-status" aria-live="polite">{statusText}</span>
            </SettingsRow>

            {accountSignedIn && status.me && (
              <SettingsRow label={t('settings.account.cloud.organisations')}>
                <div className="flex flex-col items-end text-right" data-testid="cloud-organisations">
                  {status.me.organisations.length === 0
                    ? <span className="text-label-sm text-tertiary">{t('settings.account.cloud.noOrganisations')}</span>
                    : status.me.organisations.map(org => <span key={org.id} className="text-label-sm">{org.name}</span>)}
                </div>
              </SettingsRow>
            )}

            <SettingsRow label={t('settings.account.cloud.workspace')} description={t('settings.account.cloud.workspaceDescription')}>
              <div className="flex items-center gap-2">
                <span className="text-label-sm text-secondary" data-testid="cloud-workspace-status">{workspaceText}</span>
                {/* An account that needs a sign-in (a grant from before cloud workspaces) is signed in again from here */}
                {workspaceSignedIn && !signedOutOfAccount ? (
                  <Button variant="ghost" size="sm" onClick={() => { void run('signOut', () => window.electronAPI.signOutCloudSpecs(workspaceId)) }} disabled={busy !== null || waiting} data-testid="cloud-workspace-sign-out">
                    {busy === 'signOut' ? <><Spinner />{t('settings.account.signingOut')}</> : t('settings.account.signOut')}
                  </Button>
                ) : (
                  <Button variant="primary" size="sm" onClick={() => { void signIn() }} disabled={busy !== null || waiting || !parsed.ok} data-testid="cloud-sign-in">
                    {waiting ? <><Spinner />{t('settings.account.waitingForBrowser')}</> : t('settings.account.cloud.signIn')}
                  </Button>
                )}
              </div>
            </SettingsRow>

            {accountSignedIn && listsCloudWorkspaces && status.address && (
              <CloudWorkspacesRow address={status.address} profileKey={status.me?.email ?? ''} />
            )}

            {accountSignedIn && CompanyMapRow && <CompanyMapRow />}

            {others.length > 0 && (
              <SettingsRow label={t('settings.account.cloud.otherWorkspaces')}>
                <ul className="flex flex-col items-end text-right" data-testid="cloud-workspaces">
                  {others.map(w => (
                    <li key={w.id} className="text-label-sm">
                      {w.name}
                      <span className="text-tertiary"> · {w.signedIn ? t('settings.account.cloud.signedIn') : t('settings.account.signedOut')}</span>
                    </li>
                  ))}
                </ul>
              </SettingsRow>
            )}

            {(error || waiting || accountSignedIn || signedOutOfAccount) && (
              <SettingsCardFooter>
                {error && <span className="mr-auto text-label-sm text-destructive" role="alert" data-testid="cloud-error">{error}</span>}
                {waiting && (
                  <Button variant="ghost" size="md" onClick={() => { void cancel() }}>
                    {t('common.cancel')}
                  </Button>
                )}
                {(accountSignedIn || signedOutOfAccount) && !waiting && (
                  <Button variant="ghost" size="md" onClick={() => { void run('signOutAccount', () => window.electronAPI.signOutCloudAccount(workspaceId)) }} disabled={busy !== null} data-testid="cloud-sign-out-account">
                    {busy === 'signOutAccount' ? <><Spinner />{t('settings.account.signingOut')}</> : t('settings.account.cloud.signOutAccount')}
                  </Button>
                )}
              </SettingsCardFooter>
            )}
          </SettingsCard>
        )}
        <LocalFoldersCard className="mt-3" />
      </SettingsSection>
    </div>
  )
}
