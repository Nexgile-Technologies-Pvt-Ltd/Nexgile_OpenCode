/**
 * RPO-2.1: what works with a GitLab connection's token, on its card of the Git settings page: each thing Nexgile does with
 * the repositories, and what it needs when it does not work yet (a scope, the webhook, or a new token).
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { GitConnection } from '@nexgile/platform-client'
import { CircleAlert, CircleCheck } from 'lucide-react'
import { gitlabFunctions, type ConnectionFunction } from './git-model'

const STATE_KEYS: Record<ConnectionFunction['state'], string> = {
  works: 'web.settings.git.functions.works',
  later: 'web.settings.git.functions.worksLater',
  scope: 'web.settings.git.functions.needsScope',
  webhook: 'web.settings.git.functions.needsWebhook',
  both: 'web.settings.git.functions.needsBoth',
  token: 'web.settings.git.functions.needsToken',
}

export function ConnectionFunctions({ connection }: { connection: Pick<GitConnection, 'scopes' | 'webhook' | 'credentialState'> }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className="@container flex min-w-0 flex-col gap-2" data-connection-functions="">
      <h3 id={id} className="text-label font-medium">{t('web.settings.git.functions.title')}</h3>
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
        {gitlabFunctions(connection).map(f => {
          const works = f.state === 'works' || f.state === 'later'
          const Icon = works ? CircleCheck : CircleAlert
          return (
            <li key={f.key} className="flex min-w-0 flex-col gap-1 p-3 text-label-sm @lg:flex-row @lg:items-start @lg:justify-between @lg:gap-4" data-connection-function={f.key.slice(f.key.lastIndexOf('.') + 1)} data-state={f.state}>
              <span className="min-w-0">{t(f.key)}</span>
              <span className={`inline-flex items-start gap-1.5 text-foreground/70 ${f.state === 'later' ? 'min-w-0 @lg:max-w-72' : 'shrink-0'}`}>
                <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${works ? 'text-success' : 'text-info'}`} />
                {t(STATE_KEYS[f.state], { scope: f.scope })}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
