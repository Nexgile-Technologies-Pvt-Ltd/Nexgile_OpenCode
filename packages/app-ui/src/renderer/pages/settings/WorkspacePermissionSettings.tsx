import * as React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AnimatedCollapsibleContent, Spinner } from '@nexgile/ui'
import { toast } from 'sonner'
import { WORKSPACE_SETTINGS_CHANGED_EVENT } from '@/context/AppShellContext'
import { useAvailablePermissionModes, usePermittedPermissionMode } from '@/hooks/useAvailablePermissionModes'
import { useManagedSettings } from '@/hooks/useManagedSettings'
import { useSettingsOfOthers } from '@/hooks/useSettingsOfOthers'
import { SettingsCard, SettingsMenuSelectRow, SettingsSection, SettingsToggle } from '@/components/settings'
import { DEFAULT_NEW_SESSION_PERMISSION_MODE, DEFAULT_PERMISSION_MODES, PERMISSION_MODE_ORDER } from '@nexgile/shared/agent/mode-types'
import type { PermissionMode, WorkspaceSettings } from '../../../shared/types'

/** Workspace defaults live beside permission rules, without changing their storage or scope. */
export function WorkspacePermissionSettings({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<WorkspaceSettings | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [saving, setSaving] = useState(false)
  const [cyclingError, setCyclingError] = useState<string | null>(null)
  const managed = useManagedSettings().settings
  const permitted = usePermittedPermissionMode()
  const managedDefaultMode = managed.defaultPermissionMode && permitted(managed.defaultPermissionMode)
  const permissionMode = permitted(settings?.permissionMode ?? DEFAULT_NEW_SESSION_PERMISSION_MODE)
  const modes = useAvailablePermissionModes(permissionMode)
  const storedModes = settings?.cyclablePermissionModes?.filter(mode => modes.includes(mode))
  const enabledModes = storedModes && storedModes.length >= 2 ? storedModes : DEFAULT_PERMISSION_MODES

  useEffect(() => {
    let cancelled = false
    void window.electronAPI.getWorkspaceSettings(workspaceId).then(value => {
      if (cancelled) return
      if (value) setSettings(value)
      else setLoadError(true)
    }).catch(() => { if (!cancelled) setLoadError(true) })
    return () => { cancelled = true }
  }, [workspaceId])
  useSettingsOfOthers(workspaceId, () => {
    void window.electronAPI.getWorkspaceSettings(workspaceId).then(value => { if (value) setSettings(value) }, () => {})
  })

  const save = async <K extends 'permissionMode' | 'cyclablePermissionModes',>(key: K, value: WorkspaceSettings[K]) => {
    setSaving(true)
    try {
      await window.electronAPI.updateWorkspaceSetting(workspaceId, key, value)
      setSettings(previous => previous ? { ...previous, [key]: value } : previous)
      window.dispatchEvent(new CustomEvent(WORKSPACE_SETTINGS_CHANGED_EVENT, { detail: { workspaceId } }))
    } catch (error) {
      toast.error(t('settings.workspace.failedToSave', { setting: t(key === 'permissionMode' ? 'settings.permissions.newChatDefaultMode' : 'settings.workspace.modeCycling') }), {
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setSaving(false)
    }
  }

  const toggleMode = (mode: PermissionMode, checked: boolean) => {
    const next = PERMISSION_MODE_ORDER.filter(value => value === mode ? checked : enabledModes.includes(value))
    if (next.length < 2) {
      setCyclingError(t('settings.workspace.atLeast2Modes'))
      return
    }
    setCyclingError(null)
    void save('cyclablePermissionModes', next)
  }

  const labels: Record<PermissionMode, { label: string; description: string; fullDescription: string }> = {
    safe: { label: t('mode.explore'), description: t('mode.exploreDesc'), fullDescription: t('mode.exploreFullDesc') },
    ask: { label: t('mode.ask'), description: t('mode.askDesc'), fullDescription: t('mode.askFullDesc') },
    'accept-edits': { label: t('mode.acceptEdits'), description: t('mode.acceptEditsDesc'), fullDescription: t('mode.acceptEditsFullDesc') },
    guarded: { label: t('mode.guarded'), description: t('mode.guardedDesc'), fullDescription: t('mode.guardedFullDesc') },
    'allow-all': { label: t('mode.execute'), description: t('mode.executeDesc'), fullDescription: t('mode.executeFullDesc') },
  }
  const defaultModes = managedDefaultMode && !modes.includes(managedDefaultMode) ? [...modes, managedDefaultMode] : modes

  if (loadError) return <p role="alert" className="text-label-sm text-destructive">{t('settings.permissions.workspaceLoadFailed')}</p>
  if (!settings) return <Spinner className="text-tertiary" />

  return (
    <div className="space-y-6" data-testid="workspace-permission-defaults">
      <SettingsSection title={t('settings.permissions.newChatDefaults')}>
        <SettingsCard>
          <SettingsMenuSelectRow
            label={t('settings.permissions.newChatDefaultMode')}
            description={managedDefaultMode ? t('settings.workspace.defaultModeManaged') : t('settings.permissions.newChatDefaultsDesc')}
            value={managedDefaultMode ?? permissionMode}
            onValueChange={value => void save('permissionMode', value as PermissionMode)}
            disabled={saving || !!managedDefaultMode}
            options={defaultModes.map(mode => ({ value: mode, label: labels[mode].label, description: labels[mode].description }))}
          />
        </SettingsCard>
      </SettingsSection>
      {managed.allowBypassPermissions === false && (
        <p role="note" data-testid="bypass-forbidden" className="text-label-sm text-secondary">{t('settings.permissions.bypassForbidden')}</p>
      )}
      <SettingsSection title={t('settings.workspace.modeCycling')} description={t('settings.workspace.modeCyclingDesc')}>
        <SettingsCard>
          {modes.map(mode => (
            <SettingsToggle
              key={mode}
              label={labels[mode].label}
              description={labels[mode].fullDescription}
              checked={enabledModes.includes(mode)}
              onCheckedChange={checked => toggleMode(mode, checked)}
              disabled={saving}
            />
          ))}
        </SettingsCard>
        <AnimatedCollapsibleContent isOpen={!!cyclingError}>
          <p role="status" className="mt-1 text-label-sm text-destructive">{cyclingError}</p>
        </AnimatedCollapsibleContent>
      </SettingsSection>
    </div>
  )
}
