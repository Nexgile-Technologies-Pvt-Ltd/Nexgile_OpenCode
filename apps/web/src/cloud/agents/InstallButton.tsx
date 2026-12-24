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
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import type { AgentsClient } from './workspaces-store'

/** The service has no GitHub App (503 `github_app_not_configured`): it can neither start an install nor ask GitHub anything. */
export const isAppNotConfigured = (error: unknown): boolean => error instanceof PlatformApiError && error.reason === 'github_app_not_configured'

/** Starts PLT-05's install: asks for GitHub's install URL, then sends this tab there (to `installedUrl` when the service has no App). */
export async function startInstall(client: AgentsClient, orgId: string, go: (url: string) => void = url => window.location.assign(url), installedUrl: string | null = null): Promise<void> {
  let url: string
  try {
    url = (await client.call('git.install', { params: { orgId } })).url
  } catch (error) {
    if (!installedUrl || !isAppNotConfigured(error)) throw error
    url = installedUrl
  }
  go(url)
}

export function InstallButton({ orgId, client, label, secondary = false, className, installedUrl }: { orgId: string; client: AgentsClient; label: string; secondary?: boolean; className?: string; installedUrl?: () => string | null }) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<AgentsProblem | null>(null)
  const Button = secondary ? SecondaryButton : PrimaryButton
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        className={className}
        disabled={busy}
        aria-disabled={busy}
        onClick={async () => {
          setBusy(true)
          setProblem(null)
          try {
            await startInstall(client, orgId, undefined, installedUrl?.() ?? null)
          } catch (error) {
            const found = agentsProblem(error)
            if (!found.silent) setProblem(found)
            setBusy(false)
          }
        }}
      >
        {label}
      </Button>
      {problem && <RequestError problem={problem} alwaysToast />}
    </div>
  )
}
