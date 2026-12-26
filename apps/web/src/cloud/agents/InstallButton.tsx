/**
 * Installing the Nexgile GitHub App (WEB-04 steps 3 and 9): `git.install` (PLT-05) answers GitHub's install URL with a
 * `state` PLT-05 made, and this tab goes there (`location.assign`, the same tab). GitHub returns through PLT-05's
 * callback to `/o/<slug>/settings/git`. Only owners and admins are offered it (`git.installation.manage`).
 *
 * A service without the App's keys (a developer's machine) cannot make that URL. Where the App is installed already,
 * `installedUrl` is GitHub's own page of its installations: the repositories are chosen there just as well.
 */
import { PlatformApiError } from '@nexgile/platform-client'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import type { AgentsClient } from './workspaces-store'

/** The service has no GitHub App (503 `github_app_not_configured`): it can neither start an install nor ask GitHub anything. */
export const isAppNotConfigured = (error: unknown): boolean => error instanceof PlatformApiError && error.reason === 'github_app_not_configured'

/** Starts PLT-05's install: asks for GitHub's install URL, then sends this tab there (to `installedUrl` when the service has no App). */
export async function startInstall(client: AgentsClient, orgId: string, go: (url: string) => void = url => window.location.assign(url), { installedUrl, existing }: { installedUrl?: string | null; existing?: 'personal' | undefined } = {}): Promise<void> {
  let url: string
  try {
    url = (await client.call('git.install', { params: { orgId }, query: { existing } })).url
  } catch (error) {
    if (!installedUrl || !isAppNotConfigured(error)) throw error
    url = installedUrl
  }
  go(url)
}

export function InstallButton({ orgId, client, label, secondary = false, className, installedUrl, personal = false }: { orgId: string; client: AgentsClient; label: string; secondary?: boolean; className?: string; installedUrl?: () => string | null; personal?: boolean | undefined }) {
  const { t } = useTranslation()
  const [choosing, setChoosing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<AgentsProblem | null>(null)
  const Button = secondary ? SecondaryButton : PrimaryButton
  async function start(existing?: 'personal') {
    setBusy(true)
    setProblem(null)
    try {
      await startInstall(client, orgId, undefined, { installedUrl: installedUrl?.() ?? null, existing })
    } catch (error) {
      setChoosing(false)
      const found = agentsProblem(error)
      if (!found.silent) setProblem(found)
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        className={className}
        disabled={busy}
        aria-disabled={busy}
        aria-haspopup={personal ? 'dialog' : undefined}
        onClick={() => personal ? setChoosing(true) : void start()}
      >
        {personal ? t('cloud.github.connect') : label}
      </Button>
      {choosing && (
        <SettingsDialog
          name="github-install"
          title={t('cloud.github.connect')}
          description={t('cloud.github.chooseInstallation')}
          busy={busy}
          onClose={() => setChoosing(false)}
          actions={<SecondaryButton type="button" disabled={busy} onClick={() => setChoosing(false)}>{t('cloud.common.cancel')}</SecondaryButton>}
        >
          <PrimaryButton type="button" disabled={busy} onClick={() => void start('personal')}>{t('cloud.github.connectPersonal')}</PrimaryButton>
          <SecondaryButton type="button" disabled={busy} onClick={() => void start()}>{t('cloud.github.install')}</SecondaryButton>
        </SettingsDialog>
      )}
      {problem && <RequestError problem={problem} alwaysToast />}
    </div>
  )
}
