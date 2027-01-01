/**
 * `/account/connected-apps` (HND-06 step 11): the apps the person allowed to act for them through OAuth (coding agents
 * and their MCP clients, the desktop app), one row per app.
 *
 * - Each row: the app's name, "Verified by Nexgile" or that it registered itself (and where from), what it can do in
 *   plain words, when it was connected and last used, and what it last said it was (its `User-Agent`).
 * - "Revoke" asks first, then calls `me.oauthGrants.revoke`; the row goes, and the app is signed out on its next
 *   request (the server keeps no cache of grants). An app revoked meanwhile also leaves the list.
 * - A notice names the apps Nexgile signed out in the last 30 days because a new one went past the limit of connected
 *   apps, until the person connects them again.
 * Organisation owners never see this page for other people: each person sees only their own grants.
 *
 * Above them, where an organisation has it, the sources of its workspaces that ask for the person's own account (CTL-7, `cloud.personal_sign_ins`), and the
 * person's own secrets (CTL-8, `cloud.personal_secrets`).
 */
import { formatDateTime } from '../format'
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OAuthGrantItem, OAuthGrantsList } from '@nexgile/platform-client'
import { Plug } from 'lucide-react'
import { OwnSourcesCard } from '../cloud/source-sign-ins/OwnSourcesCard'
import { guidePath } from '../guides/guides'
import { OAUTH_SCOPE_KEYS } from '../oauth/consent'
import { DangerButton, Notice, SecondaryButton } from '../pages/page-parts'
import { SettingsCard } from '../settings/components/SettingsCard'
import { SettingsTableSkeleton } from '../settings/components/SettingsLoading'
import { SettingsDialog } from '../settings/components/SettingsDialog'
import { ListEmpty } from '../settings/components/SettingsList'
import { isHandledBySession } from '../shell/errors'
import { useFlagInAny } from '../shell/flags'
import { platform } from '../shell/platform'
import { useKnownSession } from '../shell/session'
import { useEverySpaceWording } from '../shell/space-wording'
import { OwnSecrets } from './own-secrets/OwnSecrets'
import { clientOriginKey, endedNames, grantsProblem, loadGrants, revokeGrant, type GrantsProblem } from './oauth-grants'

type ListState = { status: 'loading' } | { status: 'ready'; list: OAuthGrantsList } | { status: 'failed'; problem: GrantsProblem }

export default function ConnectedApps() {
  const { t, i18n } = useTranslation()
  const every = useEverySpaceWording()
  const id = useId()
  const [state, setState] = useState<ListState>({ status: 'loading' })
  const [revoking, setRevoking] = useState<OAuthGrantItem | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<GrantsProblem | null>(null)

  const load = useCallback(async () => {
    setState({ status: 'loading' })
    try {
      setState({ status: 'ready', list: await loadGrants(platform) })
    } catch (error) {
      if (!isHandledBySession(error)) setState({ status: 'failed', problem: grantsProblem(error) })
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // With the time: a coding agent that signed in twice on one day is two rows of the same name
  const moment = (iso: string | null) => (iso ? formatDateTime(iso, { locale: i18n.language || 'en' }) : t('web.oauth.connectedApps.never'))

  const drop = (grantId: string) =>
    setState(current => (current.status === 'ready' ? { status: 'ready', list: { ...current.list, grants: current.list.grants.filter(g => g.id !== grantId) } } : current))

  async function revoke() {
    if (!revoking || busy) return
    setBusy(true)
    setProblem(null)
    try {
      await revokeGrant(platform, revoking)
      drop(revoking.id)
      setRevoking(null)
    } catch (error) {
      if (isHandledBySession(error)) return
      const p = grantsProblem(error)
      if (p.gone) {
        drop(revoking.id)
        setRevoking(null)
      } else setProblem(p)
    } finally {
      setBusy(false)
    }
  }

  const grants = state.status === 'ready' ? state.list.grants : []
  const spaces = useKnownSession().session?.memberships.filter(m => !m.suspended).map(m => m.orgId) ?? []
  const hasOwnSources = useFlagInAny('cloud.personal_sign_ins', spaces) === 'on'
  const startsThreads = useFlagInAny('cloud.start_outside', spaces) === 'on'
  return (
    <div data-connected-apps="" className="flex min-w-0 flex-col gap-6">
      {hasOwnSources && <OwnSourcesCard client={platform} />}
      <OwnSecrets quiet />
      <SettingsCard id={`${id}-heading`} title={t('web.oauth.connectedApps.heading')} subtitle={<p>{t('web.oauth.connectedApps.intro')}{startsThreads && <> <a href={guidePath('threads-from-tools')} target="_blank" rel="noreferrer noopener" className="font-medium text-accent underline underline-offset-4" data-connected-apps-guide="">{t('web.oauth.connectedApps.threadsGuide')}</a></>}</p>} icon={Plug}>

        {state.status === 'loading' && <SettingsTableSkeleton />}
        {state.status === 'failed' && (
          <div role="alert" className="flex items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive">
            <span className="flex-1">{t(state.problem.key, state.problem.values)}</span>
            <SecondaryButton onClick={() => void load()}>{t('web.notifications.retry')}</SecondaryButton>
          </div>
        )}

        {state.status === 'ready' && state.list.endedByLimit.length > 0 && (
          <Notice tone="info">
            <span data-connected-apps-ended="">
              {t('web.oauth.connectedApps.endedByLimit', { apps: endedNames(state.list, i18n.language), max: state.list.limit })}
            </span>
          </Notice>
        )}

        {state.status === 'ready' && grants.length === 0 && (
          <div data-connected-apps-empty=""><ListEmpty icon={Plug} title={t('web.oauth.connectedApps.empty')} /></div>
        )}

        {grants.length > 0 && (
          <ul className="flex min-w-0 flex-col gap-3" aria-labelledby={`${id}-heading`} data-connected-apps-list="">
            {grants.map(grant => {
              const origin = clientOriginKey(grant.client)
              return (
                <li key={grant.id} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-sunken p-4 text-label-sm md:flex-row md:items-start md:gap-4" data-connected-app={grant.client.id} data-grant={grant.id}>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <h3 className="text-label font-semibold wrap-anywhere text-foreground" data-connected-app-name="">{grant.client.name}</h3>
                    <p className="text-foreground/70" data-connected-app-origin={grant.client.verified ? 'verified' : 'registered'}>{t(origin.key, origin.values)}</p>
                    {grant.scopes.length > 0 && (
                      <ul className="list-disc pl-5 text-foreground/80" aria-label={t('web.oauth.connectedApps.scopesLabel', { app: grant.client.name })}>
                        {grant.scopes.map(scope => (
                          <li key={scope} data-connected-app-scope={scope}>{t(OAUTH_SCOPE_KEYS[scope], every)}</li>
                        ))}
                      </ul>
                    )}
                    <p className="text-foreground/65">
                      {t('web.oauth.connectedApps.dates', { connected: moment(grant.createdAt), lastUsed: moment(grant.lastUsedAt) })}
                    </p>
                    {grant.lastClientInfo?.userAgent && (
                      <p className="break-all text-foreground/65" data-connected-app-agent="">{t('web.oauth.connectedApps.lastSeenAs', { agent: grant.lastClientInfo.userAgent })}</p>
                    )}
                  </div>
                  <SecondaryButton
                    onClick={() => {
                      setProblem(null)
                      setRevoking(grant)
                    }}
                    aria-label={t('web.oauth.connectedApps.revokeOf', { app: grant.client.name })}
                    className="self-start"
                    data-connected-app-revoke=""
                  >
                    {t('web.oauth.connectedApps.revoke')}
                  </SecondaryButton>
                </li>
              )
            })}
          </ul>
        )}

      </SettingsCard>

      {revoking && (
        <SettingsDialog
          name="revoke-connected-app"
          title={t('web.oauth.connectedApps.revokeTitle', { app: revoking.client.name })}
          description={<p>{t('web.oauth.connectedApps.revokeBody')}</p>}
          busy={busy}
          onClose={() => setRevoking(null)}
          onSubmit={() => void revoke()}
          actions={
            <>
              <SecondaryButton onClick={() => setRevoking(null)} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
              <DangerButton type="submit" disabled={busy} aria-busy={busy} data-connected-app-revoke-confirm="">
                {busy ? t('web.oauth.connectedApps.revokeBusy') : t('web.oauth.connectedApps.revoke')}
              </DangerButton>
            </>
          }
        >
          {problem && <Notice>{t(problem.key, problem.values)}</Notice>}
        </SettingsDialog>
      )}
    </div>
  )
}
