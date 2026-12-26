/**
 * What a connection to Azure DevOps (RPO-3.1) or Bitbucket (RPO-4) signs in with, on its card of the Git settings page, and
 * what the last check found: a credential that ended or was refused, or a host that did not answer. The page holds the
 * actions.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, TriangleAlert } from 'lucide-react'
import type { GitConnection } from '@nexgile/platform-client'
import { formatDate, formatShortDateTime } from '../format'
import { connectionState } from './host-connection-model'

/** What the last check found, which comes in words, as a sentence of its own. */
export const asSentence = (found: string) => `${found.charAt(0).toUpperCase()}${found.slice(1)}${/[.!?]$/.test(found) ? '' : '.'}`

/** `kind`: what it signs in with, in words. `scoped`: it pushes only if its token has the scope for it, which the host does not tell. */
export function ConnectionCredential({ connection, kind, now, scoped = false }: { connection: GitConnection; kind: string; now: number; scoped?: boolean }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const state = connectionState(connection, now)
  const ends = connection.tokenExpiresAt ? formatDate(connection.tokenExpiresAt, locale) : null
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label={t('web.settings.connections.credentialLabel')} data-connection-credential={state}>
      {state === 'expired' && <Finding tone="error">{t('web.settings.git.credential.expired')}</Finding>}
      {state === 'refused' && <Finding tone="error">{t('web.settings.git.credential.refused')}{connection.lastError && <> {asSentence(connection.lastError)}</>}</Finding>}
      {state === 'unreachable' && <Finding tone="warning">{t('web.settings.git.credential.notAnswered')}{connection.lastError && <> {asSentence(connection.lastError)}</>}</Finding>}
      {state === 'ends_soon' && <Finding tone="warning">{t('web.settings.connections.endsSoon', { date: ends })}</Finding>}
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-label-sm sm:grid-cols-3">
        <Fact label={t('web.settings.connections.credentialLabel')}>{ends ? t('web.settings.connections.credentialEnds', { kind, date: ends }) : kind}</Fact>
        <Fact label={t('web.settings.connections.lastCheck')}>{formatShortDateTime(connection.validatedAt, locale)}</Fact>
        <Fact label={t('web.settings.git.credential.rights')}>{t(state === 'expired' || state === 'refused' ? 'web.settings.git.credential.none' : !connection.canPush ? 'web.settings.git.credential.readsOnly' : scoped ? 'web.settings.git.azure.pushesWithScope' : 'web.settings.git.credential.canPush')}</Fact>
      </dl>
    </section>
  )
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-caption text-secondary">{label}</dt>
      <dd className="[overflow-wrap:anywhere]">{children}</dd>
    </div>
  )
}

export function Finding({ tone, children }: { tone: 'error' | 'warning'; children: ReactNode }) {
  const Icon = tone === 'error' ? CircleAlert : TriangleAlert
  return (
    <p className={`flex items-start gap-2 rounded-md border px-3 py-2 text-label-sm ${tone === 'error' ? 'border-destructive/40 bg-destructive/5 text-destructive' : 'border-info/40 bg-info-tint text-info'}`}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </p>
  )
}
