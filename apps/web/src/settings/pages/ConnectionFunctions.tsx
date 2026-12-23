/**
 * RPO-2.1: what works with a GitLab connection's token, on its card of the Git settings page: each thing Nexgile does with
 * the repositories, and what it needs when it does not work yet (a scope, the webhook, or a new token). RPO-3.3: the same of
 * an Azure DevOps connection, with the right to push and the service hooks. RPO-4: of a Bitbucket connection, with what its
 * token may write.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { GitConnection, GitInstallation } from '@nexgile/platform-client'
import { CircleAlert, CircleCheck } from 'lucide-react'
import { azureFunctions, bitbucketFunctions, gitlabFunctions, type ConnectionFunction } from './git-model'

type Words = Record<ConnectionFunction['state'], string>
type FunctionsProvider = Extract<GitInstallation['provider'], 'gitlab' | 'azure_devops' | 'bitbucket'>
const GITLAB_WORDS: Words = {
  works: 'web.settings.git.functions.works',
  later: 'web.settings.git.functions.worksLater',
  scope: 'web.settings.git.functions.needsScope',
  webhook: 'web.settings.git.functions.needsWebhook',
  both: 'web.settings.git.functions.needsBoth',
  token: 'web.settings.git.functions.needsToken',
}
const AZURE_WORDS: Words = {
  works: 'web.settings.git.functions.works',
  later: 'web.settings.git.azure.functions.worksLater',
  scope: 'web.settings.git.azure.functions.needsPush',
  webhook: 'web.settings.git.azure.functions.needsHooks',
  both: 'web.settings.git.azure.functions.needsBoth',
  token: 'web.settings.git.azure.functions.needsSignIn',
}
const BITBUCKET_WORDS: Words = { ...GITLAB_WORDS, scope: 'web.settings.git.bitbucket.functions.needsWrite' }

const HOSTS: Readonly<Record<FunctionsProvider, { title: string; words: Words; of(connection: ConnectionFunctionsProps['connection']): ConnectionFunction[] }>> = {
  gitlab: { title: 'web.settings.git.functions.title', words: GITLAB_WORDS, of: gitlabFunctions },
  azure_devops: { title: 'web.settings.git.azure.functions.title', words: AZURE_WORDS, of: azureFunctions },
  bitbucket: { title: 'web.settings.git.functions.title', words: BITBUCKET_WORDS, of: bitbucketFunctions },
}

export interface ConnectionFunctionsProps {
  provider: FunctionsProvider
  connection: Pick<GitConnection, 'host' | 'scopes' | 'canPush' | 'webhook' | 'credentialState'>
}

export function ConnectionFunctions({ provider, connection }: ConnectionFunctionsProps) {
  const { t } = useTranslation()
  const id = useId()
  const { title, words, of } = HOSTS[provider]
  return (
    <section aria-labelledby={id} className="@container flex min-w-0 flex-col gap-2" data-connection-functions="">
      <h3 id={id} className="text-label font-medium">{t(title)}</h3>
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
        {of(connection).map(f => {
          const works = f.state === 'works' || f.state === 'later'
          const Icon = works ? CircleCheck : CircleAlert
          return (
            <li key={f.key} className="flex min-w-0 flex-col gap-1 p-3 text-label-sm @lg:flex-row @lg:items-start @lg:justify-between @lg:gap-4" data-connection-function={f.key.slice(f.key.lastIndexOf('.') + 1)} data-state={f.state}>
              <span className="min-w-0">{t(f.key)}</span>
              <span className={`inline-flex items-start gap-1.5 text-foreground/70 ${f.state === 'later' ? 'min-w-0 @lg:max-w-72' : 'shrink-0'}`}>
                <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${works ? 'text-success' : 'text-info'}`} />
                {t(f.needs ?? words[f.state], { scope: f.scope })}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
