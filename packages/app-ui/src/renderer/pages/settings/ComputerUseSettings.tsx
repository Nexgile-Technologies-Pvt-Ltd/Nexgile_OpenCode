/**
 * Computer use settings (Settings > App): the on/off switch, background-window mode vs
 * Full control, the apps the user always allows, and the app blocklist. In a cloud workspace with a
 * screen of its own (MCH-7) they are about the programs on that screen, and only its owner changes them.
 */

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { CircleCheck, TriangleAlert, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useRoleAllows } from '@/host'
import { useComputerUse } from '@/hooks/useComputerUse'
import {
  SettingsCard,
  SettingsInput,
  SettingsRadioCard,
  SettingsRadioGroup,
  SettingsRow,
  SettingsSection,
  SettingsToggle,
} from '@/components/settings'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { ComputerUseMode, ComputerUseSettings as Settings } from '@nexgile/shared/computer-use/types'

function AppChips({ apps, onRemove, removeLabel, disabled }: { apps: string[]; onRemove: (app: string) => void; removeLabel: (app: string) => string; disabled?: boolean }) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {apps.map(app => (
        <li key={app} className="inline-flex min-h-6 max-w-full items-center gap-1 rounded-full bg-sunken pl-2.5 pr-1 text-label-sm text-foreground">
          <span className="min-w-0 break-words pr-1">{app}</span>
          {!disabled && <button
            type="button"
            aria-label={removeLabel(app)}
            onClick={() => onRemove(app)}
            className="inline-flex size-4 items-center justify-center rounded-full text-tertiary hover:bg-fill-hover hover:text-foreground"
          >
            <X className="size-3" aria-hidden />
          </button>}
        </li>
      ))}
    </ul>
  )
}

/** The person's computer, or the workspace's screen. */
const WORDS = {
  computer: {
    title: 'settings.computerUse.title', enable: 'settings.computerUse.enable', enableDesc: 'settings.computerUse.enableDesc', statusReady: 'settings.computerUse.statusReady',
    allowedApps: 'settings.computerUse.allowedApps', allowedAppsDesc: 'settings.computerUse.allowedAppsDesc', allowedAppsEmpty: 'settings.computerUse.allowedAppsEmpty',
    allowedAppPlaceholder: 'settings.computerUse.allowedAppPlaceholder', addAllowedApp: 'settings.computerUse.addAllowedApp', blockedApps: 'settings.computerUse.blockedApps',
    blockedAppsDesc: 'settings.computerUse.blockedAppsDesc', blockedAppPlaceholder: 'settings.computerUse.blockedAppPlaceholder', addBlockedApp: 'settings.computerUse.addBlockedApp',
  },
  workspace: {
    title: 'settings.workspaceScreen.title', enable: 'settings.workspaceScreen.enable', enableDesc: 'settings.workspaceScreen.enableDesc', statusReady: 'settings.workspaceScreen.statusReady',
    allowedApps: 'settings.workspaceScreen.allowedApps', allowedAppsDesc: 'settings.workspaceScreen.allowedAppsDesc', allowedAppsEmpty: 'settings.workspaceScreen.allowedAppsEmpty',
    allowedAppPlaceholder: 'settings.workspaceScreen.allowedAppPlaceholder', addAllowedApp: 'settings.workspaceScreen.addAllowedApp', blockedApps: 'settings.workspaceScreen.blockedApps',
    blockedAppsDesc: 'settings.workspaceScreen.blockedAppsDesc', blockedAppPlaceholder: 'settings.workspaceScreen.blockedAppPlaceholder', addBlockedApp: 'settings.workspaceScreen.addBlockedApp',
  },
} as const

export function ComputerUseSettings() {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [newBlockedApp, setNewBlockedApp] = useState('')
  const [newAllowedApp, setNewAllowedApp] = useState('')
  // Whether computer use can work on this machine (missing xdotool, X11, macOS permissions)
  const [status, setStatus] = useState<{ supported: boolean; reason: string | null } | null>(null)
  const [checking, setChecking] = useState(false)

  const place = useComputerUse()
  const available = place !== null
  const readOnly = !useRoleAllows(RPC_CHANNELS.tools.SET_COMPUTER_USE_SETTINGS)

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
    try {
      setSettings(await window.electronAPI.setComputerUseSettings(patch))
    } catch (error) {
      setSettings(await window.electronAPI.getComputerUseSettings().catch(() => null))
      toast.error(t('settings.computerUse.saveFailed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }, [t])

  if (!settings || !place) return null
  const words = WORDS[place]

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
    <SettingsSection title={t(words.title)}>
      <SettingsCard>
        <SettingsToggle
          label={t(words.enable)}
          description={t(words.enableDesc)}
          checked={settings.enabled}
          disabled={readOnly}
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
                    <span className="text-secondary">{t(words.statusReady)}</span>
                  </>
                ) : (
                  <>
                    <TriangleAlert className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
                    <span className="min-w-0 flex-1 text-foreground">
                      {place === 'workspace' ? status.reason : t('settings.computerUse.statusUnavailable', { reason: status.reason ?? '' })}
                    </span>
                    <Button variant="secondary" size="md" onClick={() => void checkStatus()} disabled={checking}>
                      {t('settings.computerUse.checkAgain')}
                    </Button>
                  </>
                )}
              </div>
            </SettingsCard>
          )}

          {place === 'computer' && <SettingsRow label={t('settings.computerUse.mode')} inCard={false} />}
          {place === 'computer' && <SettingsRadioGroup<ComputerUseMode> label={t('settings.computerUse.mode')} value={settings.mode} onValueChange={mode => void update({ mode })}>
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
          </SettingsRadioGroup>}

          <SettingsCard>
            <SettingsRow label={t(words.allowedApps)} description={t(words.allowedAppsDesc)} />
            <div className="px-4 pb-3" aria-label={t(words.allowedApps)} role="group">
              {settings.allowedApps.length > 0 ? (
                <AppChips
                  apps={settings.allowedApps}
                  removeLabel={removeLabel}
                  disabled={readOnly}
                  onRemove={app => void update({ allowedApps: settings.allowedApps.filter(entry => entry !== app) })}
                />
              ) : (
                <p className="text-label-sm text-tertiary">{t(words.allowedAppsEmpty)}</p>
              )}
              {allowedButBlocked.length > 0 && (
                <p className="mt-2 text-label-sm text-info">
                  {t('settings.computerUse.allowedButBlocked', { apps: allowedButBlocked.join(', ') })}
                </p>
              )}
            </div>
            <SettingsInput
              value={newAllowedApp}
              onChange={setNewAllowedApp}
              placeholder={t(words.allowedAppPlaceholder)}
              disabled={readOnly}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addAllowed()
                }
              }}
              action={
                <Button variant="secondary" size="md" onClick={addAllowed} disabled={readOnly || !newAllowedApp.trim()}>
                  {t(words.addAllowedApp)}
                </Button>
              }
              inCard
            />
          </SettingsCard>

          <SettingsCard>
            <SettingsRow label={t(words.blockedApps)} description={t(words.blockedAppsDesc)} />
            <div className="px-4 pb-3" aria-label={t(words.blockedApps)} role="group">
              <AppChips
                apps={settings.blockedApps}
                removeLabel={removeLabel}
                disabled={readOnly}
                onRemove={app => void update({ blockedApps: settings.blockedApps.filter(entry => entry !== app) })}
              />
            </div>
            <SettingsInput
              value={newBlockedApp}
              onChange={setNewBlockedApp}
              placeholder={t(words.blockedAppPlaceholder)}
              disabled={readOnly}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addBlocked()
                }
              }}
              action={
                <Button variant="secondary" size="md" onClick={addBlocked} disabled={readOnly || !newBlockedApp.trim()}>
                  {t(words.addBlockedApp)}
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
