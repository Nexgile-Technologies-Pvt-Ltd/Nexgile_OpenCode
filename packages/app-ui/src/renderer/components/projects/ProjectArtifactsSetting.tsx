/**
 * Project Settings → General → Create artifacts automatically (ART-35, #268): the project's own
 * choice for its chats, coordinator and threads, over Settings → Artifacts. "Same as Settings"
 * inherits it; an organisation's managed value wins over both and shows locked.
 *
 * The choice reaches each session's system prompt when the session starts (ART-14's pinned
 * `## Artifacts` section), so it applies to chats and threads started after the change.
 */

import * as React from 'react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { SettingsMenuSelect } from '@/components/settings'
import { useArtifactsPolicy } from '@/hooks/useArtifactsPolicy'
import type { LoadedProject } from '@nexgile/shared/projects/types'

type Choice = 'inherit' | 'on' | 'off'

const choiceOf = (value: boolean | undefined): Choice => (value === true ? 'on' : value === false ? 'off' : 'inherit')

export function ProjectArtifactsAutoCreateSetting({ workspaceId, project }: { workspaceId: string; project: LoadedProject }) {
  const { t } = useTranslation()
  const policy = useArtifactsPolicy()
  const labelId = useId()
  const [value, setValue] = React.useState<Choice>(choiceOf(project.config.artifactsAutoCreate))

  // The project's config is reloaded by the page on every change broadcast
  React.useEffect(() => {
    setValue(choiceOf(project.config.artifactsAutoCreate))
  }, [project.config.artifactsAutoCreate])

  const managed = policy.managed.includes('autoCreate') || policy.managed.includes('enabled')
  const inherited = policy.autoCreate ? t('projectSettings.artifacts.on') : t('projectSettings.artifacts.off')

  const save = async (next: Choice) => {
    const previous = value
    setValue(next)
    try {
      await window.electronAPI.updateProject(workspaceId, project.config.slug, { artifactsAutoCreate: next === 'inherit' ? null : next === 'on' })
    } catch (error) {
      console.error('[ProjectArtifactsSetting] Failed to save:', error)
      toast.error(t('projectSettings.artifacts.saveFailed'), { description: error instanceof Error ? error.message : undefined })
      setValue(previous)
    }
  }

  const options = [
    { value: 'inherit', label: t('projectSettings.artifacts.inherit', { value: inherited }) },
    { value: 'on', label: t('projectSettings.artifacts.on') },
    { value: 'off', label: t('projectSettings.artifacts.off') },
  ]
  const shown = options.find(o => o.value === value)?.label ?? value

  return (
    <div className="space-y-2 border-t border-separator px-3.5 py-3.5" data-testid="project-artifacts-autocreate" data-value={value} data-managed={managed ? 'true' : 'false'}>
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="min-w-0">
          <div id={labelId} className="text-label font-medium text-foreground">{t('projectSettings.artifacts.autoCreate')}</div>
          <div className="text-label-sm text-tertiary">
            {!policy.enabled
              ? t('projectSettings.artifacts.turnedOff')
              : managed
                ? t('settings.artifacts.policy.setByOrganisation')
                : t('projectSettings.artifacts.hint', { name: project.config.name })}
          </div>
        </div>
        <SettingsMenuSelect
          // Named by the setting and the choice it shows (axe: the visible text is part of the name)
          aria-label={`${t('projectSettings.artifacts.autoCreate')}: ${shown}`}
          value={value}
          disabled={managed || !policy.enabled}
          options={options}
          onValueChange={next => void save(next as Choice)}
        />
      </div>
    </div>
  )
}
