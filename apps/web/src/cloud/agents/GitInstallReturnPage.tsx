/**
 * `/o/:orgSlug/settings/git` until WEB-07 (WEB-04 step 9): where PLT-05's callback sends the person after installing
 * the GitHub App.
 *
 * - `?installed=1`: "The Nexgile GitHub App is installed" with the organisation's installations
 *   (`git.installations.list`) and "Create a workspace" (New workspace).
 * - `?error=<reason>`: the words of `cloud.github.installError.<reason>` for PLT-05's codes (`GIT_INSTALL_ERRORS`),
 *   a generic text for any other value (never the raw value), and "Try again" (`git.install`, for the people who may
 *   install). `already_attached` also names the GitHub account PLT-05 adds as `&account=`.
 * - neither: the installations, and "Install the Nexgile GitHub App" for owners and admins.
 *
 * WEB-07 replaces the route with its Git settings page and keeps both query parameters working.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GIT_INSTALL_ERRORS, type GitInstallation, type GitInstallError } from '@nexgile/platform-client'
import { Notice, PageColumn, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import { canCreateWorkspace, canInstallApp, newWorkspacePath } from './agents-model'
import { InstallButton } from './InstallButton'
import type { AgentsClient } from './workspaces-store'

export const INSTALL_ERROR_KEYS: Readonly<Record<GitInstallError, string>> = {
  not_owner: 'cloud.github.installError.not_owner',
  already_attached: 'cloud.github.installError.already_attached',
  state_invalid: 'cloud.github.installError.state_invalid',
  github_unavailable: 'cloud.github.installError.github_unavailable',
}
export const INSTALL_ERROR_OTHER_KEY = 'cloud.github.installError.other'

export type InstallReturn =
  | { kind: 'installed' }
  | { kind: 'error'; key: string; account: string | null }
  | { kind: 'none' }

/** What the page shows for its query string. An unknown error code is never shown as it came. */
export function installReturnOf(search: string): InstallReturn {
  const params = new URLSearchParams(search)
  const error = params.get('error')
  if (error !== null) {
    const known = (GIT_INSTALL_ERRORS as readonly string[]).includes(error)
    const account = known && error === 'already_attached' ? params.get('account')?.slice(0, 255) || null : null
    return { kind: 'error', key: known ? INSTALL_ERROR_KEYS[error as GitInstallError] : INSTALL_ERROR_OTHER_KEY, account }
  }
  if (params.get('installed') === '1') return { kind: 'installed' }
  return { kind: 'none' }
}

export default function GitInstallReturnPage(props: ShellPageProps & { client?: AgentsClient; search?: string }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const org = useCurrentOrg()
  const client = props.client ?? platform
  const [result] = useState(() => installReturnOf(props.search ?? window.location.search))
  const [installations, setInstallations] = useState<GitInstallation[] | null>(null)
  const [loadProblem, setLoadProblem] = useState<AgentsProblem | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    setLoadProblem(null)
    client.call('git.installations.list', { params: { orgId: org.orgId } }).then(
      (answer) => { if (live) setInstallations(answer.items) },
      (error) => {
        const found = agentsProblem(error)
        if (live && !found.silent) setLoadProblem(found)
      },
    )
    return () => { live = false }
  }, [client, org.orgId, attempt])

  const mayInstall = canInstallApp(org.role)
  const title = result.kind === 'installed' ? t('cloud.github.installed.title') : result.kind === 'error' ? t('cloud.github.installError.title') : t('cloud.github.settings.title')

  return (
    <PageColumn wide>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{title}</h1>
      {result.kind === 'error' && (
        <div className="flex flex-col items-start gap-3">
          <Notice>
            {t(result.key)}
            {result.account && <> <span className="font-mono" {...nameProps(result.account)} /></>}
          </Notice>
          {mayInstall && <InstallButton orgId={org.orgId} client={client} label={t('cloud.common.tryAgain')} />}
        </div>
      )}
      {result.kind === 'installed' && <p className="text-label-sm text-foreground/70">{t('cloud.github.installed.description')}</p>}
      <section className="flex flex-col gap-2" aria-labelledby="installations-title">
        <h2 id="installations-title" className="text-label-lg font-semibold">{t('cloud.github.installations.title')}</h2>
        {loadProblem && (
          <div className="flex flex-col items-start gap-2">
            <Notice>{t(loadProblem.key, loadProblem.values)}</Notice>
            <SecondaryButton onClick={() => setAttempt(n => n + 1)}>{t('cloud.common.retry')}</SecondaryButton>
          </div>
        )}
        {!loadProblem && installations === null && <p role="status" className="text-label-sm text-foreground/70">{t('cloud.agents.loading')}</p>}
        {installations && installations.length === 0 && <p className="text-label-sm text-foreground/70">{t('cloud.github.installations.none')}</p>}
        {installations && installations.length > 0 && (
          <ul className="flex flex-col gap-1">
            {installations.map(inst => (
              <li key={inst.id} className="flex items-center gap-2 text-label-sm">
                <span className="font-mono" {...nameProps(inst.accountLogin)} />
                {inst.suspended && <span className="text-destructive">{t('cloud.github.suspended')}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <div className="flex flex-wrap gap-2">
        {canCreateWorkspace(org.role) && (installations?.length ?? 0) > 0 && (
          <PrimaryButton onClick={() => navigateShell(newWorkspacePath(org.slug))}>{t('cloud.github.createWorkspace')}</PrimaryButton>
        )}
        {result.kind !== 'error' && mayInstall && <InstallButton orgId={org.orgId} client={client} label={(installations?.length ?? 0) > 0 ? t('cloud.github.changeRepositories') : t('cloud.github.install')} />}
      </div>
    </PageColumn>
  )
}
