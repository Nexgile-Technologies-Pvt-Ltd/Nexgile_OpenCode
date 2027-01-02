/**
 * Installing the Nexgile GitHub App (WEB-04 steps 3 and 9): `git.install` (PLT-05) answers GitHub's install URL with a
 * `state` PLT-05 made, and this tab goes there (`location.assign`, the same tab). GitHub returns through PLT-05's
 * callback to `/o/<slug>/settings/git`. Only owners and admins are offered it (`git.installation.manage`).
 *
 * A service without the App's keys (a developer's machine) cannot make that URL. Where the App is installed already,
 * `installedUrl` is GitHub's own page of its installations: the repositories are chosen there just as well.
 *
 * A dialog that asked first stays open when that is refused, with what somebody typed and the reason in it.
 */
import { GitHubTeamAccount, PlatformApiError } from '@nexgile/platform-client'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useStillHere } from '../../shell/use-still-here'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import type { AgentsClient } from './workspaces-store'

/** The service has no GitHub App (503 `github_app_not_configured`): it can neither start an install nor ask GitHub anything. */
export const isAppNotConfigured = (error: unknown): boolean => error instanceof PlatformApiError && error.reason === 'github_app_not_configured'

type InstallOptions = { installedUrl?: string | null; existing?: 'personal'; teamAccount?: string }

/** Starts PLT-05's install: asks for GitHub's install URL, then sends this tab there (to `installedUrl` when the service has no App). */
export async function startInstall(client: AgentsClient, orgId: string, go: (url: string) => void = url => window.location.assign(url), { installedUrl, existing, teamAccount }: InstallOptions = {}): Promise<void> {
  let url: string
  try {
    url = (await client.call('git.install', { params: { orgId }, query: { existing, teamAccount } })).url
  } catch (error) {
    if (!installedUrl || !isAppNotConfigured(error)) throw error
    url = installedUrl
  }
  go(url)
}

export function InstallButton({ orgId, client, label, secondary = false, className, installedUrl, personal = false, teamName }: { orgId: string; client: AgentsClient; label: string; secondary?: boolean; className?: string; installedUrl?: () => string | null; personal?: boolean | undefined; teamName?: string | undefined }) {
  const { t } = useTranslation()
  const [choosing, setChoosing] = useState(false)
  const [account, setAccount] = useState('')
  const login = account.trim()
  const valid = GitHubTeamAccount.safeParse(login).success
  const [busy, setBusy] = useState(false)
  const stillHere = useStillHere()
  const [problem, setProblem] = useState<AgentsProblem | null>(null)
  const Button = secondary ? SecondaryButton : PrimaryButton
  async function start(options: InstallOptions = {}) {
    const isHere = stillHere()
    setBusy(true)
    setProblem(null)
    try {
      await startInstall(client, orgId, (url) => { if (isHere()) window.location.assign(url); else setBusy(false) }, { installedUrl: installedUrl?.() ?? null, ...options })
    } catch (error) {
      const found = agentsProblem(error)
      if (!found.silent) setProblem(found)
      setBusy(false)
    }
  }
  const close = () => { setChoosing(false); setProblem(null) }
  const refused = problem && <RequestError problem={problem} alwaysToast />
  return (
    <div className="flex flex-wrap items-center gap-2">
      {teamName && (
        <SecondaryButton className={className} disabled={busy} aria-haspopup="dialog" onClick={() => { setAccount(''); setProblem(null); setChoosing(true) }}>
          {t('cloud.github.connectExisting')}
        </SecondaryButton>
      )}
      <Button
        className={className}
        disabled={busy}
        aria-disabled={busy}
        aria-haspopup={personal ? 'dialog' : undefined}
        onClick={() => { if (personal) { setProblem(null); setChoosing(true) } else void start() }}
      >
        {personal ? t('cloud.github.connect') : label}
      </Button>
      {choosing && teamName && (
        <SettingsDialog
          name="github-team-connect"
          title={t('cloud.github.team.title', { org: teamName })}
          description={t('cloud.github.team.description')}
          busy={busy}
          onClose={close}
          onSubmit={() => { if (valid && !busy) void start({ teamAccount: login }) }}
          actions={<>
            <SecondaryButton disabled={busy} onClick={close}>{t('cloud.common.cancel')}</SecondaryButton>
            <PrimaryButton type="submit" disabled={busy || !valid}>{t('cloud.github.team.continue')}</PrimaryButton>
          </>}
        >
          <TextField
            id="github-team-account"
            label={t('cloud.github.team.account')}
            hint={t('cloud.github.team.hint')}
            value={account}
            onChange={event => setAccount(event.target.value)}
            disabled={busy}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            error={login && !valid ? t('cloud.github.team.invalid') : null}
          />
          <p className="break-words rounded-lg bg-sunken p-3 text-label-sm">{t('cloud.github.team.access', { org: teamName })}</p>
          {refused}
        </SettingsDialog>
      )}
      {choosing && personal && (
        <SettingsDialog
          name="github-install"
          title={t('cloud.github.connect')}
          description={t('cloud.github.chooseInstallation')}
          busy={busy}
          onClose={close}
          actions={<SecondaryButton type="button" disabled={busy} onClick={close}>{t('cloud.common.cancel')}</SecondaryButton>}
        >
          <PrimaryButton type="button" disabled={busy} onClick={() => void start({ existing: 'personal' })}>{t('cloud.github.connectPersonal')}</PrimaryButton>
          <SecondaryButton type="button" disabled={busy} onClick={() => void start()}>{t('cloud.github.install')}</SecondaryButton>
          {refused}
        </SettingsDialog>
      )}
      {!choosing && refused}
    </div>
  )
}
