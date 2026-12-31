/**
 * RPO-2.1: what works with a GitLab connection's token, on its card of the Git settings page: each thing Nexgile does with
 * the repositories, and what it needs when it does not work yet (a scope, the webhook, or a new token). RPO-3.3: the same of
 * an Azure DevOps connection, with the right to push and the service hooks. RPO-4: of a Bitbucket connection, with what its
 * token may write. RPO-9: of a server behind a relay, with what the relay's file allows.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { GitConnection, GitInstallation } from '@nexgile/platform-client'
import { CircleAlert, CircleCheck } from 'lucide-react'
import { azureFunctions, bitbucketFunctions, commandFunction, gitlabFunctions, reviewFunction, type ConnectionFunction } from './git-model'
import { relayFunctions } from './relay-git-model'

type Words = Record<ConnectionFunction['state'], string>
type FunctionsProvider = Extract<GitInstallation['provider'], 'gitlab' | 'azure_devops' | 'bitbucket' | 'generic'>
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
const RELAY_WORDS: Words = {
  works: 'web.settings.git.functions.works',
  later: 'web.settings.git.functions.worksLater',
  scope: 'web.settings.git.relay.functions.needsPush',
  webhook: 'web.settings.git.relay.functions.needsWebhook',
  both: 'web.settings.git.relay.functions.needsBoth',
  token: 'web.settings.git.relay.functions.waits',
}

interface HostWords {
  title: string
  words: Words
  of(connection: ConnectionFunctionsProps['connection']): ConnectionFunction[]
}
const HOSTS: Readonly<Record<Exclude<FunctionsProvider, 'generic'>, HostWords>> = {
  gitlab: { title: 'web.settings.git.functions.title', words: GITLAB_WORDS, of: gitlabFunctions },
  azure_devops: { title: 'web.settings.git.azure.functions.title', words: AZURE_WORDS, of: azureFunctions },
  bitbucket: { title: 'web.settings.git.functions.title', words: BITBUCKET_WORDS, of: bitbucketFunctions },
}

/** Null: a Git server without a REST API that is called from here, which works for workspaces alone. */
const hostWords = (provider: FunctionsProvider, connection: ConnectionFunctionsProps['connection']): HostWords | null =>
  connection.relay ? { title: 'web.settings.git.relay.functions.title', words: RELAY_WORDS, of: c => relayFunctions(provider, c) } : provider === 'generic' ? null : HOSTS[provider]

export interface ConnectionFunctionsProps {
  provider: FunctionsProvider
  connection: Pick<GitConnection, 'host' | 'scopes' | 'canPush' | 'webhook' | 'credentialState' | 'relay'> & Partial<Pick<GitConnection, 'signIn'>>
  /** The automatic review is switched on for the organisation (PRQ-3). */
  hasReview?: boolean
  /** Commands in the comments of pull requests are switched on (DOR-9). */
  hasCommands?: boolean
}

export function ConnectionFunctions({ provider, connection, hasReview = false, hasCommands = false }: ConnectionFunctionsProps) {
  const { t } = useTranslation()
  const id = useId()
  const host = hostWords(provider, connection)
  if (!host) return null
  const { title, words, of } = host
  return (
    <section aria-labelledby={id} className="@container flex min-w-0 flex-col gap-2" data-connection-functions="">
      <h3 id={id} className="text-label font-medium">{t(title)}</h3>
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
        {[...of(connection), ...(hasReview && provider !== 'generic' ? [reviewFunction(provider, connection)] : []), ...(hasCommands && provider !== 'generic' ? [commandFunction(provider, connection)] : [])].map(f => {
          const works = f.state === 'works' || f.state === 'later'
          const Icon = works ? CircleCheck : CircleAlert
          return (
            <li key={f.key} className="flex min-w-0 flex-col gap-1 p-3 text-label-sm @lg:flex-row @lg:items-start @lg:justify-between @lg:gap-4" data-connection-function={f.key.slice(f.key.lastIndexOf('.') + 1)} data-state={f.state}>
              <span className="min-w-0">{t(f.key)}</span>
              <span className={`inline-flex items-start gap-1.5 text-foreground/70 ${f.state === 'later' || f.needs ? 'min-w-0 @lg:max-w-72' : 'shrink-0'}`}>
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
