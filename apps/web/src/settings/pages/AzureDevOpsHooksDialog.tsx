/**
 * RPO-3.3 (#972): the service hooks of an Azure DevOps connection, for owners and admins. Nexgile makes a password, and the
 * dialog shows it once with the address, the user name and what to do in Azure DevOps: Nexgile has no right there to make the
 * hooks itself. A new password takes the place of the old one at once, which the dialog says before it makes one. The
 * password lives only in this dialog's state.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import type { GitInstallation } from '@nexgile/platform-client'
import { guidePath } from '../../guides/guides'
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

/** What `git.connections.webhook` answers for Azure DevOps. */
export interface HooksAnswer {
  url: string
  username?: string
  secretToken?: string
}

const STEPS = ['web.settings.git.azure.hooks.stepOpen', 'web.settings.git.azure.hooks.stepEvents', 'web.settings.git.azure.hooks.stepFields', 'web.settings.git.azure.hooks.stepProjects'] as const

export function AzureDevOpsHooksDialog({ installation, onMade, onClose }: { installation: GitInstallation; onMade(): void; onClose(): void }) {
  const { t } = useTranslation()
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
      name="azure-devops-hooks"
      wide="lg"
      scrollBody
      title={t('web.settings.git.azure.hooks.title', { name: installation.accountLogin })}
      description={made ? undefined : <p>{t('web.settings.git.azure.hooks.help')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void make()}
      actions={made
        ? <PrimaryButton onClick={onClose} data-azure-hooks-done="">{t('web.settings.git.azure.hooks.done')}</PrimaryButton>
        : (
            <>
              <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
              <PrimaryButton type="submit" disabled={busy || wait.left > 0} data-azure-hooks-make="">
                {busy ? t('web.settings.git.azure.hooks.making') : t(had ? 'web.settings.git.azure.hooks.makeAgain' : 'web.settings.git.azure.hooks.make')}
              </PrimaryButton>
            </>
          )}
    >
      {made
        ? <HookValues made={made} />
        : (
            <>
              {had && <Notice tone="info"><span data-azure-hooks-again="">{t('web.settings.git.azure.hooks.again')}</span></Notice>}
              <p className="text-label-sm">{t('web.settings.git.azure.hooks.who')}</p>
              <ProblemNotice problem={problem} />
            </>
          )}
    </SettingsDialog>
  )
}

/** What to do in Azure DevOps, and the three values for it; the focus goes to it, because the button that was pressed is gone. */
export function HookValues({ made }: { made: HooksAnswer }) {
  const { t } = useTranslation()
  const told = useRef<HTMLDivElement>(null)
  useEffect(() => told.current?.focus(), [])
  return (
    <div ref={told} tabIndex={-1} className="flex min-w-0 flex-col gap-4 rounded-md outline-none" data-azure-hooks-made="">
      <Notice tone="info">{t('web.settings.git.azure.hooks.once')}</Notice>
      <ToldValues>
        <ToldValue name="url" label={t('web.settings.git.azure.hooks.url')} value={made.url} copy />
        {made.username && <ToldValue name="username" label={t('web.settings.git.azure.hooks.username')} value={made.username} copy />}
        {made.secretToken && <ToldValue name="password" label={t('web.settings.git.azure.hooks.password')} value={made.secretToken} copy />}
      </ToldValues>
      <ol className="flex list-decimal flex-col gap-2 ps-5 text-label-sm">
        {STEPS.map(key => <li key={key}>{t(key)}</li>)}
      </ol>
      <p className="text-label-sm">
        <a href={guidePath('connect-azure-devops')} target="_blank" rel="noopener" className="inline-flex min-h-6 items-center gap-1.5 font-medium text-accent underline underline-offset-4">
          {t('web.settings.connections.guideOpen')}
          <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
        </a>
      </p>
    </div>
  )
}
