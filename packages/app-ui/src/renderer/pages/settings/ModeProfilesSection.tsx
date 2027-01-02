/**
 * Settings → AI → Profile per mode (MSH-04), the Coding Agent's Settings → Model routing →
 * "Profile per mode": each mode and the profile it last ran on in this workspace, read-only, and
 * the workspace's "Lock profile across modes" switch. A mode's profile is chosen by switching a
 * chat to the mode and picking a profile in the composer's model menu.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Lock } from 'lucide-react'
import { toast } from 'sonner'
import { normalizeModeProfiles } from '@nexgile/shared/modes'
import { SettingsCard, SettingsSection, SettingsToggle } from '@/components/settings'
import { WORKSPACE_SETTINGS_CHANGED_EVENT } from '@/context/AppShellContext'
import { useCustomModes } from '@/hooks/useCustomModes'
import { useListedModes } from '@/hooks/useListedModes'
import { useSettingsOfOthers } from '@/hooks/useSettingsOfOthers'
import type { LlmConnectionWithStatus } from '../../../shared/types'

export interface ModeProfilesSectionProps {
  workspaceId: string
  connections: readonly Pick<LlmConnectionWithStatus, 'slug' | 'name'>[]
}

export function ModeProfilesSection({ workspaceId, connections }: ModeProfilesSectionProps) {
  const { t } = useTranslation()
  const [bindings, setBindings] = React.useState<Record<string, string>>()
  const [locked, setLocked] = React.useState(false)
  // Custom modes too (MSH-05)
  const { customModes } = useCustomModes(workspaceId)
  const modes = useListedModes(customModes)

  const load = React.useCallback(() => {
    if (!window.electronAPI) return
    window.electronAPI.getWorkspaceSettings(workspaceId).then(ws => {
      setBindings(normalizeModeProfiles(ws?.modeProfiles))
      setLocked(ws?.lockProfileAcrossModes === true)
    }).catch(console.error)
  }, [workspaceId])

  // Bindings change as a side effect of chats (picking a profile, entering a mode): read them again
  // whenever the page shows or the profiles change
  const connectionKey = connections.map(connection => connection.slug).join('\n')
  React.useEffect(() => { load() }, [load, connectionKey])
  useSettingsOfOthers(workspaceId, load)
  React.useEffect(() => {
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  const toggleLock = async (next: boolean) => {
    setLocked(next)
    try {
      await window.electronAPI.updateWorkspaceSetting(workspaceId, 'lockProfileAcrossModes', next)
      window.dispatchEvent(new CustomEvent(WORKSPACE_SETTINGS_CHANGED_EVENT, { detail: { workspaceId } }))
    } catch (error) {
      setLocked(!next)
      toast.error(t('toast.failedToSaveSetting', { setting: t('settings.ai.modeProfiles.lock') }), {
        description: error instanceof Error ? error.message : undefined,
      })
    }
  }

  return (
    <SettingsSection title={t('settings.ai.modeProfiles.title')} description={t('settings.ai.modeProfiles.description')}>
      <SettingsCard>
        <SettingsToggle
          label={t('settings.ai.modeProfiles.lock')}
          description={t('settings.ai.modeProfiles.lockDescription')}
          checked={locked}
          onCheckedChange={(next) => { void toggleLock(next) }}
        />
      </SettingsCard>
      {locked && (
        <p className="mt-2 flex items-start gap-1.5 text-label-sm text-info" data-mode-profiles-locked>
          <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {t('settings.ai.modeProfiles.locked')}
        </p>
      )}
      <SettingsCard className="mt-2">
        {bindings === undefined ? (
          <p className="px-4 py-3 text-label-sm text-tertiary">{t('settings.ai.modeProfiles.loading')}</p>
        ) : (
          <table className="w-full border-collapse text-label" data-mode-profiles>
            <thead>
              <tr className="border-b border-border/50 text-left text-tertiary">
                <th className="px-4 py-2 font-medium">{t('settings.ai.modeProfiles.mode')}</th>
                <th className="px-4 py-2 font-medium">{t('settings.ai.modeProfiles.profile')}</th>
              </tr>
            </thead>
            <tbody>
              {modes.map(mode => {
                const slug = bindings[mode.slug]
                const profile = slug ? connections.find(connection => connection.slug === slug) : undefined
                return (
                  <tr key={mode.slug} data-mode-profile={mode.slug} className="border-b border-border/30 last:border-b-0">
                    <td className="px-4 py-1.5" translate="no">{mode.name}</td>
                    <td className={profile ? 'px-4 py-1.5 break-all' : 'px-4 py-1.5 italic text-tertiary'}>
                      {!slug ? t('settings.ai.modeProfiles.notSet') : (profile?.name ?? t('settings.ai.modeProfiles.deleted'))}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </SettingsCard>
    </SettingsSection>
  )
}
