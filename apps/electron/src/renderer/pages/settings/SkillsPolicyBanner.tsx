/**
 * SkillsPolicyBanner (SKL-04, #181): Settings → Skills' and the Skills
 * Marketplace's notice of the organisation's skills policy: what it turns off,
 * the skills it keeps out of this folder, a required skill that is missing, and
 * where the policy comes from. A policy that cannot be read says why, and that
 * installing is off until it is fixed.
 *
 * Ported from the Coding Agent's `SkillsPolicyBanner.tsx` and `useSkillsPolicy.ts`
 * (f23a485). OpenCode deploys the policy as the managed setting `skillsPolicy`
 * (#79), so "the policy file" is the managed settings source it came from.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Building2 } from 'lucide-react'
import { policyRestricts, type SkillsPolicySummary } from '@nexgile/shared/skills/skills-policy'
import { useManagedSettings } from '@/hooks/useManagedSettings'
import { openReadOnlyFileInWorkbench } from '@/atoms/workbench'

const K = 'settings.skills.policy'

/** A policy read from a file (not a registry key or an MDM profile) can be opened to read */
function isPolicyFilePath(location: string): boolean {
  return /^(\/|[A-Za-z]:[\\/])/.test(location) && !/^HKEY_/i.test(location)
}

/**
 * The skills policy as the host summarises it: asked for when a view mounts, and
 * again whenever the skill list or the managed settings change (the summary names
 * the skills the policy keeps out of this folder). Undefined until the first answer.
 */
export function useSkillsPolicy(workspaceId: string | null | undefined, workingDirectory: string | undefined): SkillsPolicySummary | undefined {
  const [policy, setPolicy] = React.useState<SkillsPolicySummary | undefined>()
  const managed = useManagedSettings()
  const managedStamp = JSON.stringify(managed.settings.skillsPolicy ?? null)
  React.useEffect(() => {
    if (!workspaceId) return
    let cancelled = false
    const load = () => {
      window.electronAPI.getSkillsPolicy(workspaceId, workingDirectory)
        .then(next => { if (!cancelled) setPolicy(next) })
        .catch(() => { /* The banner is a notice: without an answer it stays hidden */ })
    }
    load()
    const off = window.electronAPI.onSkillsChanged((changedWorkspaceId: string) => {
      if (changedWorkspaceId === workspaceId) load()
    })
    return () => { cancelled = true; off() }
  }, [workspaceId, workingDirectory, managedStamp])
  return policy
}

export function SkillsPolicyBanner({ policy }: { policy: SkillsPolicySummary | undefined }) {
  const { t } = useTranslation()
  if (!policy?.file) return null

  const file = policy.file
  const fileLine = (
    <span className="flex flex-col gap-0.5">
      <span className="break-all text-tertiary" data-testid="skills-policy-file">{t(`${K}.from`, { location: file })}</span>
      {isPolicyFilePath(file) && (
        <button
          type="button"
          className="w-fit cursor-pointer border-0 bg-transparent p-0 text-left text-accent underline"
          data-testid="skills-policy-open-file"
          onClick={() => { openReadOnlyFileInWorkbench(file); window.dispatchEvent(new CustomEvent('craft:close-settings')) }}
        >
          {t(`${K}.openFile`)}
        </button>
      )}
    </span>
  )

  if (policy.failedClosed !== undefined) {
    return (
      <div role="alert" data-testid="skills-policy-banner" data-state="failed-closed" className="flex items-start gap-2 rounded-[8px] border border-warning/40 bg-warning/5 p-2.5 text-label-sm">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
        <div className="flex min-w-0 flex-col gap-1">
          <span>{t(`${K}.failedClosed`, { reason: policy.failedClosed })}</span>
          {fileLine}
        </div>
      </div>
    )
  }

  if (!policyRestricts(policy) && policy.blocked.length === 0) return null

  const lines: string[] = []
  if (!policy.catalogs.official) lines.push(t(`${K}.officialOff`))
  if (!policy.catalogs.community) lines.push(t(`${K}.communityOff`))
  if (!policy.installFromUrl) lines.push(t(`${K}.urlOff`))
  if (policy.allowedSources) {
    // A `gitUrl` rule allows an organisation skills repository, never a marketplace install
    const sources = policy.allowedSources.flatMap(source => 'githubOwner' in source ? [source.githubOwner] : 'githubRepo' in source ? [source.githubRepo] : [])
    lines.push(sources.length > 0 ? t(`${K}.allowedSources`, { sources: sources.join(', ') }) : t(`${K}.noSources`))
  }
  if (policy.forbiddenSkills.length > 0) lines.push(t(`${K}.forbidden`, { names: policy.forbiddenSkills.join(', ') }))
  if (!policy.allowProjectSkills) lines.push(t(`${K}.noProjectSkills`))
  if (!policy.allowSkillShell) lines.push(t(`${K}.noShell`))
  if (!policy.allowSkillMcp) lines.push(t(`${K}.noSkillMcp`))
  if (policy.scanBeforeInstall) lines.push(t(`${K}.scan.${policy.scanBeforeInstall}`))
  if (policy.requiredSkills.length > 0) lines.push(t(`${K}.required`, { names: policy.requiredSkills.join(', ') }))

  return (
    <div role="status" data-testid="skills-policy-banner" className="flex items-start gap-2 rounded-[8px] border border-border/60 p-2.5 text-label-sm">
      <Building2 className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <div className="flex min-w-0 flex-col gap-1">
        <span className="font-medium">{t(`${K}.managed`)}</span>
        {lines.length > 0 && (
          <ul className="m-0 list-disc pl-4 text-secondary">
            {lines.map(line => <li key={line}>{line}</li>)}
          </ul>
        )}
        {policy.blocked.length > 0 && (
          <div className="flex flex-col gap-0.5" data-testid="skills-policy-blocked">
            <span>{t(`${K}.blockedTitle`)}</span>
            <ul className="m-0 list-none p-0 text-secondary">
              {policy.blocked.map(skill => (
                <li key={`${skill.path}:${skill.name}`} className="[overflow-wrap:anywhere]" data-testid="skills-policy-blocked-skill" data-reason={skill.reason}>
                  {t(`${K}.blocked.${skill.reason}`, { name: skill.name, path: skill.path })}
                </li>
              ))}
            </ul>
          </div>
        )}
        {policy.missingRequired.length > 0 && (
          <span className="text-warning">{t(`${K}.missingRequired`, { names: policy.missingRequired.join(', ') })}</span>
        )}
        {fileLine}
      </div>
    </div>
  )
}
