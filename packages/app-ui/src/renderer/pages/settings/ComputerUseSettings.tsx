/**
 * Computer use settings (Settings > App): the on/off switch, background-window mode vs
 * Full control, the apps the user always allows, and the app blocklist.
 */

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, TriangleAlert, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useHostCapabilities } from '@/host'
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
  const [newAllowedApp, setNewAllowedApp] = useState('')
  // Whether computer use can work on this machine (missing xdotool, X11, macOS permissions)
  const [status, setStatus] = useState<{ supported: boolean; reason: string | null } | null>(null)
  const [checking, setChecking] = useState(false)

  // Computer use drives the person's own desktop apps (WEB-02 hides it in the browser)
  const available = useHostCapabilities().isMethodAvailable('getComputerUseSettings')

  useEffect(() => {
    if (!available) return
    let cancelled = false
    window.electronAPI.getComputerUseSettings()
      .then(value => { if (!cancelled) setSettings(value) })
      .catch(error => console.error('Failed to load computer use settings:', error))
    return () => { cancelled = true }
  }, [available])

  const checkStatus = useCallback(async () => {
    setChecking(true)
    try {
      setStatus(await window.electronAPI.getComputerUseStatus())
    } catch (error) {
      console.error('Failed to check computer use:', error)
    } finally {
      setChecking(false)
    }
  }, [])

  const enabled = settings?.enabled === true
  useEffect(() => {
    if (enabled) void checkStatus()
  }, [enabled, checkStatus])

  const update = useCallback(async (patch: Partial<Settings>) => {
    setSettings(prev => (prev ? { ...prev, ...patch } : prev))
    const saved = await window.electronAPI.setComputerUseSettings(patch)
    setSettings(saved)
  }, [])

  if (!settings) return null

  const removeLabel = (app: string) => t('settings.computerUse.removeApp', { app })
  const addAllowed = () => {
    const app = newAllowedApp.trim()
    if (!app) return
    setNewAllowedApp('')
    if (!settings.allowedApps.some(entry => entry.toLowerCase() === app.toLowerCase())) {
      void update({ allowedApps: [...settings.allowedApps, app] })
    }
  }
  const allowedButBlocked = settings.allowedApps.filter(app => settings.blockedApps.some(entry => entry.toLowerCase() === app.toLowerCase()))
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
          {status && (
            <SettingsCard>
              <div className="flex items-start gap-2 px-4 py-3 text-label" role="status" data-testid="computer-use-status">
                {status.supported && !status.reason ? (
                  <>
                    <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                    <span className="text-secondary">{t('settings.computerUse.statusReady')}</span>
                  </>
                ) : (
                  <>
                    <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                    <span className="min-w-0 flex-1 text-foreground">
                      {t('settings.computerUse.statusUnavailable', { reason: status.reason ?? '' })}
                    </span>
                    <Button variant="secondary" size="md" onClick={() => void checkStatus()} disabled={checking}>
                      {t('settings.computerUse.checkAgain')}
                    </Button>
                  </>
                )}
              </div>
            </SettingsCard>
          )}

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
              {allowedButBlocked.length > 0 && (
                <p className="mt-2 text-label-sm text-warning">
                  {t('settings.computerUse.allowedButBlocked', { apps: allowedButBlocked.join(', ') })}
                </p>
              )}
            </div>
            <SettingsInput
              value={newAllowedApp}
              onChange={setNewAllowedApp}
              placeholder={t('settings.computerUse.allowedAppPlaceholder')}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addAllowed()
                }
              }}
              action={
                <Button variant="secondary" size="md" onClick={addAllowed} disabled={!newAllowedApp.trim()}>
                  {t('settings.computerUse.addAllowedApp')}
                </Button>
              }
              inCard
            />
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
