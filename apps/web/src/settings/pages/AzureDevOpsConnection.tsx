/**
 * RPO-3.1 (#970): what an Azure DevOps connection signs in with, on its card of the Git settings page, and what the last
 * check found: a credential that ended or was refused, or an organisation that did not answer. The page holds the actions.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, TriangleAlert } from 'lucide-react'
import type { GitConnection } from '@nexgile/platform-client'
import { formatDate, formatShortDateTime } from '../format'
import { azureState, METHOD_KEYS } from './azure-devops-model'

export function AzureDevOpsConnection({ connection, now }: { connection: GitConnection; now: number }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const state = azureState(connection, now)
  const ends = connection.tokenExpiresAt ? formatDate(connection.tokenExpiresAt, locale) : null
  const kind = t(METHOD_KEYS[connection.signIn].label)
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label={t('web.settings.connections.credentialLabel')} data-azure-connection={state}>
      {state === 'expired' && <Finding tone="error">{t('web.settings.git.azure.expired')}</Finding>}
      {state === 'refused' && <Finding tone="error">{t('web.settings.git.azure.refused')}{connection.lastError && <> {connection.lastError}</>}</Finding>}
      {state === 'unreachable' && <Finding tone="warning">{t('web.settings.git.azure.notAnswered')} {connection.lastError}</Finding>}
      {state === 'ends_soon' && <Finding tone="warning">{t('web.settings.connections.endsSoon', { date: ends })}</Finding>}
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-label-sm sm:grid-cols-3">
        <Fact label={t('web.settings.connections.credentialLabel')}>{ends ? t('web.settings.connections.credentialEnds', { kind, date: ends }) : kind}</Fact>
        <Fact label={t('web.settings.connections.lastCheck')}>{formatShortDateTime(connection.validatedAt, locale)}</Fact>
        <Fact label={t('web.settings.git.azure.rights')}>{t(connection.canPush ? 'web.settings.git.azure.canPush' : 'web.settings.git.azure.readsOnly')}</Fact>
      </dl>
    </section>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-caption text-secondary">{label}</dt>
      <dd className="[overflow-wrap:anywhere]">{children}</dd>
    </div>
  )
}

function Finding({ tone, children }: { tone: 'error' | 'warning'; children: ReactNode }) {
  const Icon = tone === 'error' ? CircleAlert : TriangleAlert
  return (
    <p className={`flex items-start gap-2 rounded-md border px-3 py-2 text-label-sm ${tone === 'error' ? 'border-destructive/40 bg-destructive/5 text-destructive' : 'border-info-border bg-info-tint text-info-text'}`}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </p>
  )
}
