/**
 * Installing the Nexgile GitHub App (WEB-04 steps 3 and 9): `git.install` (PLT-05) answers GitHub's install URL with a
 * `state` PLT-05 made, and this tab goes there (`location.assign`, the same tab). GitHub returns through PLT-05's
 * callback to `/o/<slug>/settings/git`. Only owners and admins are offered it (`git.installation.manage`).
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import type { AgentsClient } from './workspaces-store'

/** Starts PLT-05's install: asks for GitHub's install URL, then sends this tab there. */
export async function startInstall(client: AgentsClient, orgId: string, go: (url: string) => void = url => window.location.assign(url)): Promise<void> {
  const { url } = await client.call('git.install', { params: { orgId } })
  go(url)
}

export function InstallButton({ orgId, client, label, secondary = false, className }: { orgId: string; client: AgentsClient; label: string; secondary?: boolean; className?: string }) {
  const { t } = useTranslation()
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
            await startInstall(client, orgId)
          } catch (error) {
            const found = agentsProblem(error)
            if (!found.silent) setProblem(found)
            setBusy(false)
          }
        }}
      >
        {label}
      </Button>
      {problem && <Notice>{t(problem.key, problem.values)}</Notice>}
    </div>
  )
}
