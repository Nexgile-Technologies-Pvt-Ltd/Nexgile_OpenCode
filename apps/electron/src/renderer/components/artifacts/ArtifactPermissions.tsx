/**
 * The viewer's Permissions tab (ART-45, #278): what a page declared, and the person's answer to each.
 *
 * Every capability shows Allowed, Not allowed, or Asks the first time the page uses it. The person
 * can allow, refuse, or reset it (the page asks again at its next call). Reading the page itself,
 * or the rows it keeps (ART-46), is never asked. Answers are kept per artifact; a duplicate or an import starts with none.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Database, Download, FileCheck2, FolderOpen, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { ArtifactConfig } from '@nexgile/core/types'
import { capabilityState, type ArtifactCapability, type CapabilityDecision } from '@nexgile/shared/artifacts/capabilities'
import { isCapabilityAllowed } from '@nexgile/shared/artifacts/policy'
import { useArtifactsPolicy } from '@/hooks/useArtifactsPolicy'

const ICONS: Record<ArtifactCapability, React.ComponentType<{ className?: string }>> = {
  artifact: FileCheck2,
  downloads: Download,
  db: Database,
  files: FolderOpen,
}

export function ArtifactPermissions({ workspaceId, artifact, declared }: { workspaceId: string; artifact: ArtifactConfig; declared: readonly ArtifactCapability[] }) {
  const { t } = useTranslation()
  // ART-37: a capability the organisation (or Settings → Artifacts) turned off is shown so, with no answer to give
  const policy = useArtifactsPolicy()
  const [busy, setBusy] = React.useState<ArtifactCapability | null>(null)

  const decide = async (capability: ArtifactCapability, decision: CapabilityDecision) => {
    setBusy(capability)
    try {
      await window.electronAPI.setArtifactCapabilityGrant(workspaceId, artifact.id, capability, decision)
    } catch (error) {
      toast.error(t('artifacts.capabilities.answerFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-3 pt-6" data-testid="artifact-permissions">
      <div className="flex items-start gap-2 px-1">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-secondary" aria-hidden />
        <div className="flex flex-col gap-0.5">
          <h2 className="text-label font-medium text-foreground">{t('artifacts.capabilities.title')}</h2>
          <p className="text-label-sm text-secondary">{t('artifacts.capabilities.description')}</p>
        </div>
      </div>
      <ul className="flex flex-col divide-y divide-border-subtle rounded-lg border border-border-subtle" aria-label={t('artifacts.capabilities.title')}>
        {declared.map(capability => {
          const state = capabilityState(artifact, capability)
          const Icon = ICONS[capability]
          const turnedOff = !isCapabilityAllowed(policy, capability)
          return (
            <li key={capability} className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="artifact-permission" data-capability={capability} data-state={turnedOff ? 'off' : state}>
              <Icon className="size-4 shrink-0 text-secondary" aria-hidden />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-label-sm font-medium text-foreground">{t(`artifacts.capabilities.name.${capability}`)}</span>
                <span className="text-label-sm text-secondary">{t(`artifacts.capabilities.what.${capability}`)}</span>
                <span className="text-label-sm text-tertiary" data-testid="artifact-permission-state">
                  {turnedOff
                    ? t(policy.managed.includes('capabilities') ? 'artifacts.capabilities.state.offByOrganisation' : 'artifacts.capabilities.state.offInSettings')
                    : t(`artifacts.capabilities.state.${state}`)}
                </span>
              </div>
              {!turnedOff && <div className="flex shrink-0 items-center gap-1.5">
                {state !== 'denied' && (
                  <Button type="button" size="sm" variant="secondary" disabled={busy !== null} onClick={() => void decide(capability, 'deny')} data-testid="artifact-permission-deny">
                    {t('artifacts.capabilities.deny')}
                  </Button>
                )}
                {state !== 'allowed' && (
                  <Button type="button" size="sm" variant="secondary" disabled={busy !== null} onClick={() => void decide(capability, 'allow')} data-testid="artifact-permission-allow">
                    {t('artifacts.capabilities.allow')}
                  </Button>
                )}
                {state !== 'ask' && (
                  <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => void decide(capability, 'reset')} data-testid="artifact-permission-reset">
                    {t('artifacts.capabilities.reset')}
                  </Button>
                )}
              </div>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
