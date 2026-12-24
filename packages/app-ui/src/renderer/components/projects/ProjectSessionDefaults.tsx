/**
 * Project Settings → General → New sessions (PRJ-09, issue #211; Coding Agent: "Thread profile
 * and effort" per project).
 *
 * The AI connection (profile), model, thinking level and permission mode that "New session in
 * {project}" starts with. Each choice saves as it changes; "The workspace default" leaves it to
 * the workspace. They are copied onto a session when it is created, so a session can still change
 * its own, and a change here leaves the sessions that exist alone.
 */

import * as React from 'react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { SettingsMenuSelect } from '@/components/settings'
import { useAppShellContext } from '@/context/AppShellContext'
import { useAvailablePermissionModes } from '@/hooks/useAvailablePermissionModes'
import { getModelShortName } from '@config/models'
import { getModelsForProviderType } from '@config/llm-connections'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import type { PermissionMode } from '@nexgile/shared/agent/mode-types'
import { thinkingLevelsForModel, type ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import { normalizeProjectSessionDefaults, type ProjectSessionDefaults } from '@nexgile/shared/projects/session-defaults'

const MODE_LABEL_KEYS: Record<PermissionMode, string> = {
  'safe': 'mode.explore',
  'ask': 'mode.ask',
  'accept-edits': 'mode.acceptEdits',
  'guarded': 'mode.guarded',
  'allow-all': 'mode.execute',
}

export function ProjectSessionDefaultsSetting({ workspaceId, project }: { workspaceId: string; project: LoadedProject }) {
  const { t } = useTranslation()
  const { llmConnections } = useAppShellContext()
  const modes = useAvailablePermissionModes()
  const labelId = useId()
  const [value, setValue] = React.useState<ProjectSessionDefaults>(project.config.sessionDefaults ?? {})

  // The project's config is reloaded by the page on every change broadcast
  React.useEffect(() => {
    setValue(project.config.sessionDefaults ?? {})
  }, [project.config.sessionDefaults])

  const connection = value.llmConnection ? llmConnections.find(c => c.slug === value.llmConnection) : undefined
  const unknownConnection = !!value.llmConnection && !connection

  const save = async (patch: Partial<ProjectSessionDefaults>) => {
    const previous = value
    const next = normalizeProjectSessionDefaults({ ...value, ...patch }) ?? {}
    setValue(next)
    try {
      await window.electronAPI.updateProject(workspaceId, project.config.slug, { sessionDefaults: Object.keys(next).length ? next : null })
    } catch (error) {
      console.error('[ProjectSessionDefaults] Failed to save:', error)
      toast.error(t('projectSettings.sessionDefaults.saveFailed'), { description: error instanceof Error ? error.message : undefined })
      setValue(previous)
    }
  }

  const connections = [
    { value: '', label: t('projectSettings.sessionDefaults.workspaceDefault') },
    ...llmConnections.map(c => ({ value: c.slug, label: c.name })),
    ...(unknownConnection ? [{ value: value.llmConnection!, label: t('projectSettings.models.unknownProfile') }] : []),
  ]
  // Models of the chosen connection (its own list, else the provider's)
  const modelIds = connection
    ? (connection.models?.length
      ? connection.models.map(m => (typeof m === 'string' ? { id: m, name: getModelShortName(m) } : { id: m.id, name: m.name }))
      : getModelsForProviderType(connection.providerType, connection.piAuthProvider).map(m => ({ id: m.id, name: m.name })))
    : []
  const models = [
    { value: '', label: t(connection ? 'projectSettings.sessionDefaults.profileModel' : 'projectSettings.sessionDefaults.workspaceDefault') },
    ...modelIds.map(m => ({ value: m.id, label: m.name })),
    ...(value.model && !modelIds.some(m => m.id === value.model) ? [{ value: value.model, label: getModelShortName(value.model) }] : []),
  ]
  const levels = [
    { value: '', label: t('projectSettings.sessionDefaults.workspaceDefault') },
    ...thinkingLevelsForModel(value.model ?? connection?.defaultModel).map(level => ({ value: level.id, label: t(level.nameKey) })),
  ]
  const permissionModes = [
    { value: '', label: t('projectSettings.sessionDefaults.workspaceDefault') },
    ...(value.permissionMode && !modes.includes(value.permissionMode) ? [...modes, value.permissionMode] : modes)
      .map(mode => ({ value: mode, label: t(MODE_LABEL_KEYS[mode]) })),
  ]

  return (
    <div className="space-y-2 border-t border-separator px-3.5 py-3.5" data-testid="project-session-defaults">
      <div id={labelId} className="text-label font-medium text-foreground">{t('projectSettings.sessionDefaults.heading')}</div>
      <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2" role="group" aria-labelledby={labelId}>
        <Choice label={t('projectSettings.sessionDefaults.profile')}>
          <SettingsMenuSelect
            aria-label={t('projectSettings.sessionDefaults.profile')}
            value={value.llmConnection ?? ''}
            options={connections}
            // A model belongs to its connection: choosing another one clears it.
            onValueChange={(slug) => void save({ llmConnection: slug || undefined, model: undefined })}
          />
        </Choice>
        <Choice label={t('projectSettings.sessionDefaults.model')}>
          <SettingsMenuSelect
            aria-label={t('projectSettings.sessionDefaults.model')}
            value={value.model ?? ''}
            options={models}
            disabled={!connection}
            onValueChange={(model) => void save({ model: model || undefined })}
          />
        </Choice>
        <Choice label={t('projectSettings.sessionDefaults.thinking')}>
          <SettingsMenuSelect
            aria-label={t('projectSettings.sessionDefaults.thinking')}
            value={value.thinkingLevel ?? ''}
            options={levels}
            onValueChange={(level) => void save({ thinkingLevel: (level || undefined) as ThinkingLevel | undefined })}
          />
        </Choice>
        <Choice label={t('projectSettings.sessionDefaults.permissions')}>
          <SettingsMenuSelect
            aria-label={t('projectSettings.sessionDefaults.permissions')}
            value={value.permissionMode ?? ''}
            options={permissionModes}
            onValueChange={(mode) => void save({ permissionMode: (mode || undefined) as PermissionMode | undefined })}
          />
        </Choice>
      </div>
      <div className="text-label-sm text-tertiary">{t('projectSettings.sessionDefaults.hint', { name: project.config.name })}</div>
    </div>
  )
}

function Choice({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-2">
      <span className="text-label-sm text-secondary">{label}</span>
      {children}
    </div>
  )
}
