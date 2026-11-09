/**
 * Computer use settings (Settings > App): the on/off switch, background-window mode vs
 * Full control, the apps the user always allows, and the app blocklist.
 */

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  SettingsCard,
  SettingsInput,
  SettingsRadioCard,
  SettingsRadioGroup,
  SettingsRow,
  SettingsSection,
  SettingsToggle,
} from '@/components/settings'
import type { ComputerUseMode, ComputerUseSettings as Settings } from '@nexgile/shared/computer-use/types'

function AppChips({ apps, onRemove, removeLabel }: { apps: string[]; onRemove: (app: string) => void; removeLabel: (app: string) => string }) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {apps.map(app => (
        <li key={app} className="inline-flex h-6 items-center gap-1 rounded-full bg-sunken pl-2.5 pr-1 text-label-sm text-foreground">
          <span>{app}</span>
          <button
            type="button"
            aria-label={removeLabel(app)}
            onClick={() => onRemove(app)}
            className="inline-flex size-4 items-center justify-center rounded-full text-tertiary hover:bg-fill-hover hover:text-foreground"
          >
            <X className="size-3" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  )
}

export function ComputerUseSettings() {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [newBlockedApp, setNewBlockedApp] = useState('')

  useEffect(() => {
    let cancelled = false
    window.electronAPI.getComputerUseSettings()
      .then(value => { if (!cancelled) setSettings(value) })
      .catch(error => console.error('Failed to load computer use settings:', error))
    return () => { cancelled = true }
  }, [])

  const update = useCallback(async (patch: Partial<Settings>) => {
    setSettings(prev => (prev ? { ...prev, ...patch } : prev))
    const saved = await window.electronAPI.setComputerUseSettings(patch)
    setSettings(saved)
  }, [])

  if (!settings) return null

  const removeLabel = (app: string) => t('settings.computerUse.removeApp', { app })
  const addBlocked = () => {
    const app = newBlockedApp.trim()
    if (!app) return
    setNewBlockedApp('')
    if (!settings.blockedApps.some(entry => entry.toLowerCase() === app.toLowerCase())) {
      void update({ blockedApps: [...settings.blockedApps, app] })
    }
  }

  return (
    <SettingsSection title={t('settings.computerUse.title')}>
      <SettingsCard>
        <SettingsToggle
          label={t('settings.computerUse.enable')}
          description={t('settings.computerUse.enableDesc')}
          checked={settings.enabled}
          onCheckedChange={enabled => void update({ enabled })}
        />
      </SettingsCard>

      {settings.enabled && (
        <>
          <SettingsRow label={t('settings.computerUse.mode')} inCard={false} />
          <SettingsRadioGroup<ComputerUseMode> value={settings.mode} onValueChange={mode => void update({ mode })}>
            <SettingsRadioCard
              value="background"
              label={t('settings.computerUse.modeBackground')}
              description={t('settings.computerUse.modeBackgroundDesc')}
            />
            <SettingsRadioCard
              value="full"
              label={t('settings.computerUse.modeFull')}
              description={t('settings.computerUse.modeFullDesc')}
            />
          </SettingsRadioGroup>

          <SettingsCard>
            <SettingsRow label={t('settings.computerUse.allowedApps')} description={t('settings.computerUse.allowedAppsDesc')} />
            <div className="px-4 pb-3" aria-label={t('settings.computerUse.allowedApps')} role="group">
              {settings.allowedApps.length > 0 ? (
                <AppChips
                  apps={settings.allowedApps}
                  removeLabel={removeLabel}
                  onRemove={app => void update({ allowedApps: settings.allowedApps.filter(entry => entry !== app) })}
                />
              ) : (
                <p className="text-label-sm text-tertiary">{t('settings.computerUse.allowedAppsEmpty')}</p>
              )}
            </div>
          </SettingsCard>

          <SettingsCard>
            <SettingsRow label={t('settings.computerUse.blockedApps')} description={t('settings.computerUse.blockedAppsDesc')} />
            <div className="px-4 pb-3" aria-label={t('settings.computerUse.blockedApps')} role="group">
              <AppChips
                apps={settings.blockedApps}
                removeLabel={removeLabel}
                onRemove={app => void update({ blockedApps: settings.blockedApps.filter(entry => entry !== app) })}
              />
            </div>
            <SettingsInput
              value={newBlockedApp}
              onChange={setNewBlockedApp}
              placeholder={t('settings.computerUse.blockedAppPlaceholder')}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addBlocked()
                }
              }}
              action={
                <Button variant="secondary" size="md" onClick={addBlocked} disabled={!newBlockedApp.trim()}>
                  {t('settings.computerUse.addBlockedApp')}
                </Button>
              }
              inCard
            />
          </SettingsCard>
        </>
      )}
    </SettingsSection>
  )
}
