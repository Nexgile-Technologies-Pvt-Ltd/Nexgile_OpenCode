/**
 * Signing in to a source in a shared cloud workspace (WEB-16), and the network checks around a source.
 *
 * - `SourceSignInPanel`: the Sources page's Sign in (or Sign in again) for a source that signs in with OAuth, for
 *   the workspace's editors and owner (D11: viewers never see it), and Sign out for the owner. The browser opens the provider in a popup; when
 *   the browser blocks it, the panel shows `ContinueSignInLink` instead of an error.
 * - `ContinueSignInLink`: the provider's address as a link the person clicks, so the browser opens it from their
 *   click in a new tab (with no opener). Only an http(s) address is ever made a link.
 * - `SharedSignInNotice`: a source's sign-in belongs to the workspace, so every member's sessions use it.
 * - `useEgressCheck` and `EgressRefusedNotice`: which of a source's hosts the workspace's network allow-list refuses
 *   (`cloud-workspace:check-egress`, offered only by a cloud runner), and the words that tell the person to ask an
 *   organisation admin. Saving stays allowed: an admin may add the host later.
 * - `OwnClientRedirect`: a Google source with the person's own OAuth client signs in through the platform's hosted
 *   callback in the cloud, so that client must be a "Web application" client listing the callback (step 10).
 *
 * Shown only in the cloud (`useSharedWorkspace`); the desktop's screens are unchanged.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Check, Copy, ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { confirmDialog } from '@/components/ui/confirm-dialog'
import { Info_Alert, Info_Section } from '@/components/info'
import { deriveConnectionStatus } from '@/components/ui/source-status-indicator'
import { peekAppHost, useRoleAllows, useSharedWorkspace } from '@/host'
import type { LoadedSource } from '../../../shared/types'
import { CHECK_EGRESS_MAX_HOSTS, isOAuthSource, REFUSED_HOST_KEYS, signInLinkHref, watchRefusedHosts, type RefusedHost } from './source-hosts'
import { forgetFailedSignIn, runSignIn, sourceSignInKey, useSignInRun } from './sign-in-runs'

export { CHECK_EGRESS_CHANNEL, hostOf, isOAuthSource, refusedHosts, signInLinkHref, sourceHosts, sourcesNotAllowed, type RefusedHost } from './source-hosts'

/** "Continue sign-in": the provider's page in a new tab, from the person's own click (the popup was blocked). */
export function ContinueSignInLink({ url, className }: { url: string | null | undefined; className?: string }) {
  const { t } = useTranslation()
  const href = signInLinkHref(url)
  if (!href) return null
  return (
    <p className={className ?? 'text-label text-foreground'} role="status" data-testid="source-sign-in-blocked">
      {t('web.sourceOAuth.popupBlocked')}{' '}
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 font-medium text-accent underline underline-offset-2"
        data-testid="source-sign-in-continue"
      >
        {t('web.sourceOAuth.continue')}
        <ExternalLink className="size-3" aria-hidden />
      </a>
    </p>
  )
}

/** In the cloud, a source's sign-in serves every member of the workspace: say so beside the sign-in. */
export function SharedSignInNotice({ className }: { className?: string }) {
  const { t } = useTranslation()
  const shared = useSharedWorkspace()
  if (!shared) return null
  return <p className={className ?? 'text-label-sm text-muted-foreground'} data-testid="source-sign-in-shared">{t('web.sourceOAuth.sharedNotice')}</p>
}

/**
 * The hosts of `hosts` that the workspace's allow-list refuses, once the runner answered; [] where there is no such
 * check (the desktop, a development runner) or it failed.
 */
export function useEgressCheck(hosts: readonly string[]): RefusedHost[] {
  const key = [...new Set(hosts.map(host => host.toLowerCase()))].sort().slice(0, CHECK_EGRESS_MAX_HOSTS).join('\n')
  const [refused, setRefused] = React.useState<{ key: string; hosts: RefusedHost[] }>({ key: '', hosts: [] })
  React.useEffect(() => key ? watchRefusedHosts(key.split('\n'), hosts => setRefused({ key, hosts })) : undefined, [key])
  return refused.key === key ? refused.hosts : []
}

/** One line for each refused host: who can allow it, and where; or that its port or its IP address cannot be allowed. */
export function EgressRefusedNotice({ refused, className }: { refused: readonly RefusedHost[]; className?: string }) {
  const { t } = useTranslation()
  if (refused.length === 0) return null
  return (
    <ul className={className ?? 'flex flex-col gap-1 text-label text-info'} data-testid="source-egress-refused">
      {refused.map(({ name, why }) => (
        <li key={name}>{t(REFUSED_HOST_KEYS[why], { host: name })}</li>
      ))}
    </ul>
  )
}

/** "Not reachable from the cloud", with the hosts to ask an admin for, on the source's page. */
export function EgressRefusedAlert({ refused }: { refused: readonly RefusedHost[] }) {
  const { t } = useTranslation()
  if (refused.length === 0) return null
  return (
    <Info_Alert variant="warning" icon={<AlertCircle />} data-testid="source-not-reachable">
      <Info_Alert.Title>{t('cloud.sources.notReachable')}</Info_Alert.Title>
      <Info_Alert.Description>{t('cloud.sources.notReachableDescription')}</Info_Alert.Description>
      <EgressRefusedNotice refused={refused} className="mt-1.5 flex flex-col gap-1 text-label text-foreground" />
    </Info_Alert>
  )
}

/**
 * A Google source with the person's own OAuth client, in the cloud: the client must be a "Web application" client
 * whose redirect URIs include the platform's hosted callback (the README's "Desktop app" client is for the desktop).
 */
export function OwnClientRedirect({ source }: { source: LoadedSource }) {
  const { t } = useTranslation()
  const [copied, setCopied] = React.useState(false)
  const callback = peekAppHost()?.sourceCallbackUrl
  if (!callback || source.config.provider !== 'google' || !source.config.api?.googleOAuthClientId) return null
  const copy = () => {
    void navigator.clipboard?.writeText(callback).then(() => setCopied(true), () => setCopied(false))
  }
  return (
    <div className="flex flex-col gap-1.5" data-testid="source-own-client">
      <p className="text-label-sm text-muted-foreground">{t('web.sourceOAuth.ownClient')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="break-all rounded bg-foreground/5 px-1.5 py-0.5 text-label-sm" data-testid="source-own-client-redirect">{callback}</code>
        <Button variant="secondary" size="sm" onClick={copy} aria-label={t('web.sourceOAuth.copyRedirect')} data-testid="source-own-client-copy">
          {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
          {copied ? t('web.sourceOAuth.copied') : t('web.sourceOAuth.copy')}
        </Button>
      </div>
    </div>
  )
}

/**
 * The Sources page's sign-in for an OAuth source in the cloud that has one sign-in for all: Sign in, the wait for the provider (with the
 * Continue sign-in link when the popup was blocked), and how it ended. Hidden for viewers and on desktop. The wait is
 * kept in `sign-in-runs`, so it survives the panel being mounted again.
 */
export function SourceSignInPanel({ source }: { source: LoadedSource }) {
  const { t } = useTranslation()
  const shared = useSharedWorkspace()
  const mayStart = useRoleAllows('oauth:start')
  const slug = source.config.slug
  const key = sourceSignInKey(source.workspaceId, slug)
  const state = useSignInRun(key)
  const connected = deriveConnectionStatus(source) === 'connected'
  const maySignOut = useRoleAllows('oauth:revoke')
  const [signOut, setSignOut] = React.useState<'idle' | 'running' | 'failed'>('idle')

  const askSignOut = async () => {
    const yes = await confirmDialog({
      title: t('web.sourceOAuth.signOutTitle', { name: source.config.name }),
      description: t('web.sourceOAuth.signOutDescription'),
      confirmLabel: t('web.sourceOAuth.signOut'),
      destructive: true,
    })
    if (!yes) return
    setSignOut('running')
    try {
      await window.electronAPI.oauthRevoke({ sourceSlug: slug })
      forgetFailedSignIn(key)
      setSignOut('idle')
    } catch {
      setSignOut('failed')
    }
  }

  // Called within the click: the web host opens the popup before anything else
  const start = (restart: boolean) => {
    void runSignIn(key, onSignInLink => window.electronAPI.performOAuth({ sourceSlug: slug, restart, onSignInLink }), t('web.sourceOAuth.failed'))
  }

  // Each person signs in with their own account there (CTL-7): the host's part of the page offers that
  if (!shared || !mayStart || !isOAuthSource(source.config) || source.ownSignIn?.mode === 'own') return null
  const running = state?.kind === 'running'
  const blocked = running && !!signInLinkHref(state.link)

  return (
    <Info_Section title={t('web.sourceOAuth.title')} description={t('web.sourceOAuth.description')}>
      <div className="flex flex-col gap-2 px-3.5 py-3" data-testid="source-sign-in" data-state={running ? 'running' : connected ? 'connected' : 'signed-out'}>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={connected ? 'secondary' : 'primary'}
            size="sm"
            onClick={() => start(false)}
            disabled={running}
            data-testid="source-sign-in-button"
          >
            <ExternalLink className="size-3.5" aria-hidden />
            {connected ? t('web.sourceOAuth.signInAgain') : t('web.sourceOAuth.signIn')}
          </Button>
          {connected && maySignOut && !running && (
            <Button variant="ghost" size="sm" onClick={() => void askSignOut()} disabled={signOut === 'running'} data-testid="source-sign-out-button">
              {t('web.sourceOAuth.signOut')}
            </Button>
          )}
          {running && (
            <Button variant="ghost" size="sm" onClick={() => start(true)} data-testid="source-sign-in-restart">
              {t('web.sourceOAuth.restart')}
            </Button>
          )}
        </div>
        {running && !blocked && <p className="text-label text-secondary" role="status" data-testid="source-sign-in-waiting">{t('web.sourceOAuth.waiting')}</p>}
        {state?.kind === 'running' && <ContinueSignInLink url={state.link} />}
        {state?.kind === 'failed' && <p className="text-label text-destructive" role="alert" data-testid="source-sign-in-error">{state.error}</p>}
        {signOut === 'failed' && <p className="text-label text-destructive" role="alert" data-testid="source-sign-out-error">{t('web.sourceOAuth.signOutFailed')}</p>}
        <SharedSignInNotice />
        <OwnClientRedirect source={source} />
      </div>
    </Info_Section>
  )
}
