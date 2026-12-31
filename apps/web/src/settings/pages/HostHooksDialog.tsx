/**
 * The events that a Git host sends for a connection, for owners and admins: Azure DevOps' service hooks (RPO-3.3, #972),
 * GitLab's webhooks (PLT-06) and Bitbucket's (RPO-4, #973), which Bitbucket Cloud and a Data Center server have on pages of their own. Nexgile makes a password or a secret, and the dialog shows it once with the address and
 * what to do at the host: Nexgile has no right there to make the hooks itself. A new one takes the place of the old one at
 * once, which the dialog says before it makes one. It lives only in this dialog's state.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import type { GitInstallation } from '@nexgile/platform-client'
import { guidePath, type GuideId } from '../../guides/guides'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { ToldValue, ToldValues } from '../components/ToldValues'
import { useCountdown } from '../components/use-countdown'
import { reportSettingsProblem } from '../settings-crash'
import type { SettingsProblem } from '../settings-errors'
import { gitProblem } from './git-model'
import { GitLabSigningToken } from './GitLabSigningToken'

/** What `git.connections.webhook` answers; only Azure DevOps has a user name. */
export interface HooksAnswer {
  url: string
  username?: string
  secretToken?: string
}

export type HooksHost = 'gitlab' | 'azure_devops' | 'bitbucket' | 'bitbucket_server'

/** The host whose words the hooks of a connection have; null for one that has none here. */
export function hooksHostOf({ provider, connection }: Pick<GitInstallation, 'provider' | 'connection'>): HooksHost | null {
  // a relay takes the webhooks of its server inside the network (RPO-9)
  if (connection?.relay) return null
  if (provider === 'bitbucket') return connection && connection.host !== 'bitbucket.org' ? 'bitbucket_server' : 'bitbucket'
  return provider === 'azure_devops' || provider === 'gitlab' ? provider : null
}

/** Of the hosts whose webhook has a secret. */
const WITH_SECRET = {
  title: 'web.settings.git.bitbucket.hooks.title',
  open: 'web.settings.git.bitbucket.hooks.open',
  help: 'web.settings.git.bitbucket.hooks.help',
  again: 'web.settings.git.bitbucket.hooks.again',
  make: 'web.settings.git.bitbucket.hooks.make',
  makeAgain: 'web.settings.git.bitbucket.hooks.makeAgain',
  once: 'web.settings.git.bitbucket.hooks.once',
  secret: 'web.settings.git.bitbucket.hooks.secret',
} as const

/** The words, by the names that each host has for its hooks, their fields and their events. */
const HOSTS = {
  gitlab: {
    ...WITH_SECRET,
    help: 'web.settings.git.gitlab.hooks.help',
    who: 'web.settings.git.gitlab.hooks.who',
    secret: 'web.settings.git.gitlab.hooks.secret',
    steps: ['web.settings.git.gitlab.hooks.stepOpen', 'web.settings.git.gitlab.hooks.stepFields', 'web.settings.git.gitlab.hooks.stepEvents', 'web.settings.git.gitlab.hooks.stepSave'],
    review: 'web.settings.git.gitlab.hooks.stepReview',
    commands: 'web.settings.git.gitlab.hooks.stepCommands',
    guide: 'connect-gitlab',
  },
  azure_devops: {
    title: 'web.settings.git.azure.hooks.title',
    open: 'web.settings.git.azure.hooks.open',
    help: 'web.settings.git.azure.hooks.help',
    who: 'web.settings.git.azure.hooks.who',
    again: 'web.settings.git.azure.hooks.again',
    make: 'web.settings.git.azure.hooks.make',
    makeAgain: 'web.settings.git.azure.hooks.makeAgain',
    once: 'web.settings.git.azure.hooks.once',
    secret: 'web.settings.git.azure.hooks.password',
    steps: ['web.settings.git.azure.hooks.stepOpen', 'web.settings.git.azure.hooks.stepEvents', 'web.settings.git.azure.hooks.stepFields', 'web.settings.git.azure.hooks.stepProjects'],
    review: 'web.settings.git.azure.hooks.stepReview',
    commands: 'web.settings.git.azure.hooks.stepCommands',
    guide: 'connect-azure-devops',
  },
  bitbucket: {
    ...WITH_SECRET,
    who: 'web.settings.git.bitbucket.hooks.who',
    steps: ['web.settings.git.bitbucket.hooks.stepOpen', 'web.settings.git.bitbucket.hooks.stepFields', 'web.settings.git.bitbucket.hooks.stepEvents', 'web.settings.git.bitbucket.hooks.stepRepositories'],
    review: 'web.settings.git.bitbucket.hooks.stepReview',
    commands: 'web.settings.git.bitbucket.hooks.stepCommands',
    guide: 'connect-bitbucket',
  },
  bitbucket_server: {
    ...WITH_SECRET,
    who: 'web.settings.git.bitbucket.hooks.whoServer',
    steps: ['web.settings.git.bitbucket.hooks.stepOpenServer', 'web.settings.git.bitbucket.hooks.stepFields', 'web.settings.git.bitbucket.hooks.stepEventsServer', 'web.settings.git.bitbucket.hooks.stepSaveServer'],
    review: 'web.settings.git.bitbucket.hooks.stepReviewServer',
    commands: 'web.settings.git.bitbucket.hooks.stepCommandsServer',
    guide: 'connect-bitbucket-server',
  },
} as const satisfies Record<HooksHost, { steps: readonly string[]; /** One more event, for the automatic review: what people ask of it in a comment. */ review: string; /** The same event, for commands in comments (DOR-9). */ commands: string; guide: GuideId } & Record<'title' | 'open' | 'help' | 'who' | 'again' | 'make' | 'makeAgain' | 'once' | 'secret', string>>

/** The steps that name the events. */
const EVENTS_STEPS: ReadonlySet<string> = new Set(['web.settings.git.gitlab.hooks.stepEvents', 'web.settings.git.azure.hooks.stepEvents', 'web.settings.git.bitbucket.hooks.stepEvents', 'web.settings.git.bitbucket.hooks.stepEventsServer'])

/** The words of the button that opens the dialog, and of the dialog's title, which takes the connection's `name`. */
export const hooksWords = (host: HooksHost): { open: string; title: string } => HOSTS[host]

export function HostHooksDialog({ host, installation, hasReview = false, hasCommands = false, onMade, onClose }: { host: HooksHost; installation: GitInstallation; /** The automatic review is switched on (PRQ-3). */ hasReview?: boolean; /** Commands in comments are switched on (DOR-9). */ hasCommands?: boolean; onMade(): void; onClose(): void }) {
  const { t } = useTranslation()
  const words = HOSTS[host]
  const org = useCurrentOrg()
  // as it was when the dialog opened: the page knows of the new password as soon as it is made
  const [had] = useState(installation.connection?.webhook === true)
  const [made, setMade] = useState<HooksAnswer | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const wait = useCountdown()
  const running = useRef(false)

  async function make() {
    if (running.current || made || wait.left > 0) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      setMade(await platform.call('git.connections.webhook', { params: { orgId: org.orgId, installationId: installation.id }, body: {} }))
      onMade()
    } catch (error) {
      const found = gitProblem(error)
      if (found.retryAfterSeconds) wait.hold(found.retryAfterSeconds)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'git')
      setProblem(found)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="host-hooks"
      wide="lg"
      scrollBody
      title={t(words.title, { name: installation.accountLogin })}
      description={made ? undefined : <p>{t(words.help)}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void make()}
      actions={made
        ? <PrimaryButton onClick={onClose} data-hooks-done="">{t('web.settings.git.hooks.done')}</PrimaryButton>
        : (
            <>
              <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
              <PrimaryButton type="submit" disabled={busy || wait.left > 0} data-hooks-make="">
                {busy ? t('web.settings.git.hooks.making') : t(had ? words.makeAgain : words.make)}
              </PrimaryButton>
            </>
          )}
    >
      {made
        ? (
            <>
              <HookValues host={host} made={made} hasReview={hasReview} hasCommands={hasCommands} />
              {host === 'gitlab' && <GitLabSigningToken installationId={installation.id} />}
            </>
          )
        : (
            <>
              {had && <Notice tone="info"><span data-hooks-again="">{t(words.again)}</span></Notice>}
              <p className="text-label-sm">{t(words.who)}</p>
              <ProblemNotice problem={problem} />
            </>
          )}
    </SettingsDialog>
  )
}

/** What to do at the host, and the values for it; the focus goes to it, because the button that was pressed is gone. */
export function HookValues({ host, made, hasReview = false, hasCommands = false }: { host: HooksHost; made: HooksAnswer; hasReview?: boolean; hasCommands?: boolean }) {
  const { t } = useTranslation()
  const words = HOSTS[host]
  const told = useRef<HTMLDivElement>(null)
  useEffect(() => told.current?.focus(), [])
  return (
    <div ref={told} tabIndex={-1} className="flex min-w-0 flex-col gap-4 rounded-md outline-none" data-hooks-made="">
      <Notice tone="info">{t(words.once)}</Notice>
      <ToldValues>
        <ToldValue name="url" label={t('web.settings.git.hooks.url')} value={made.url} copy />
        {made.username && <ToldValue name="username" label={t('web.settings.git.azure.hooks.username')} value={made.username} copy />}
        {made.secretToken && <ToldValue name="secret" label={t(words.secret)} value={made.secretToken} copy />}
      </ToldValues>
      <ol className="flex list-decimal flex-col gap-2 ps-5 text-label-sm">
        {words.steps.map(key => <li key={key}>{t(key)}{(hasReview || hasCommands) && EVENTS_STEPS.has(key) && <> {t(hasCommands ? words.commands : words.review)}</>}</li>)}
      </ol>
      <p className="text-label-sm">
        <a href={guidePath(words.guide)} target="_blank" rel="noopener" className="inline-flex min-h-6 items-center gap-1.5 font-medium text-accent underline underline-offset-4">
          {t('web.settings.connections.guideOpen')}
          <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
        </a>
      </p>
    </div>
  )
}
