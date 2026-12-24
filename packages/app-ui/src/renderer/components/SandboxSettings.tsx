/**
 * Settings > App > Sandbox (issue #11).
 *
 * Turns the per-session sandbox for agent commands on or off, picks the
 * network policy (blocked / limited / open) and the allow-list, and shows
 * whether a sandbox is actually available on this computer. Commands read
 * these settings before each run, so changes apply to the next command.
 * In a cloud workspace only its owner may change them: everybody else sees them, turned off.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { useHostCapabilities, useRoleAllows } from '@/host'
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSegmentedControl,
  SettingsTextarea,
  SettingsToggle,
} from '@/components/settings'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { SandboxSettings, SandboxStatus } from '../../shared/types'

type NetworkMode = SandboxSettings['network']

function backendName(backend: SandboxStatus['backend']): string {
  if (backend === 'bwrap') return 'bubblewrap'
  if (backend === 'sandbox-exec') return 'macOS sandbox'
  if (backend === 'wsl') return 'WSL2'
  return ''
}

export function SandboxSettingsSection() {
  const { t } = useTranslation()
  const [settings, setSettings] = React.useState<SandboxSettings | null>(null)
  const [status, setStatus] = React.useState<SandboxStatus | null>(null)
  const [domainsText, setDomainsText] = React.useState('')
  const [checking, setChecking] = React.useState(false)

  const refreshStatus = React.useCallback(async (recheck = false) => {
    setChecking(recheck)
    try {
      const next = await window.electronAPI.getSandboxStatus({ recheck })
      setStatus(next)
    } finally {
      setChecking(false)
    }
  }, [])

  // The sandbox for agent commands is the computer's (the cloud runner isolates commands itself, WEB-02)
  const { isMethodAvailable, kind } = useHostCapabilities()
  const available = isMethodAvailable('getSandboxSettings')
  const readOnly = !useRoleAllows(RPC_CHANNELS.sandbox.SET_SETTINGS)

  React.useEffect(() => {
    if (!available || typeof window.electronAPI?.getSandboxSettings !== 'function') return
    window.electronAPI.getSandboxSettings().then((current) => {
      if (!current) return
      setSettings(current)
      setDomainsText(current.allowedDomains.join('\n'))
    }).catch((error) => console.warn('[SandboxSettings] Failed to read settings:', error))
    void refreshStatus().catch((error) => console.warn('[SandboxSettings] Failed to read status:', error))
  }, [available, refreshStatus])

  const update = React.useCallback(async (patch: Partial<SandboxSettings>) => {
    const before = settings
    setSettings(prev => prev ? { ...prev, ...patch } : prev)
    try {
      const saved = await window.electronAPI.setSandboxSettings(patch)
      if (saved) {
        setSettings(saved)
        if (patch.allowedDomains) setDomainsText(saved.allowedDomains.join('\n'))
      }
      await refreshStatus()
    } catch (error) {
      // Never show a network policy that is not the one commands run under
      setSettings(before)
      toast.error(t('settings.sandbox.saveFailed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }, [refreshStatus, settings, t])

  if (!settings) return null

  const savedDomains = settings.allowedDomains.join('\n')
  const domainsDirty = domainsText.trim() !== savedDomains.trim()
  const statusText = !status ? '' : status.active
    ? t('settings.sandbox.statusActive', { backend: backendName(status.backend), network: t(`settings.sandbox.network.${status.network}`) })
    : status.enabled
      ? (status.refusing ? t('settings.sandbox.statusRefusing') : t('settings.sandbox.statusUnavailable'))
      : t('settings.sandbox.statusOff')

  return (
    <SettingsSection title={t('settings.sandbox.title')} description={t(kind === 'web' ? 'settings.sandbox.descriptionCloud' : 'settings.sandbox.description')}>
      <SettingsCard>
        <SettingsToggle
          label={t('settings.sandbox.enabled')}
          description={t('settings.sandbox.enabledDesc')}
          checked={settings.enabled}
          disabled={readOnly}
          onCheckedChange={(enabled) => { void update({ enabled }) }}
        />
        <SettingsRow label={t('settings.sandbox.status')} description={status?.reason}>
          <div className="flex items-center gap-2">
            <span data-testid="sandbox-status" data-active={status?.active ? 'true' : 'false'} className="text-label-sm text-secondary">
              {statusText}
            </span>
            <Button variant="secondary" size="md" disabled={checking} onClick={() => { void refreshStatus(true) }}>
              {t('settings.sandbox.checkAgain')}
            </Button>
          </div>
        </SettingsRow>
        <SettingsRow label={t('settings.sandbox.networkLabel')} description={t(`settings.sandbox.networkDesc.${settings.network}`)}>
          <SettingsSegmentedControl<NetworkMode>
            value={settings.network}
            onValueChange={(network) => { void update({ network }) }}
            options={[
              { value: 'blocked', label: t('settings.sandbox.network.blocked'), disabled: readOnly },
              { value: 'limited', label: t('settings.sandbox.network.limited'), disabled: readOnly },
              { value: 'open', label: t('settings.sandbox.network.open'), disabled: readOnly },
            ]}
          />
        </SettingsRow>
        {settings.network === 'limited' && (
          <div className="px-4 py-3 space-y-2" data-testid="sandbox-allowed-domains">
            <SettingsTextarea
              label={t('settings.sandbox.allowedDomains')}
              description={t('settings.sandbox.allowedDomainsDesc')}
              value={domainsText}
              disabled={readOnly}
              onChange={setDomainsText}
              rows={6}
              inCard={false}
            />
            <div className="flex justify-end">
              <Button
                variant="primary"
                size="md"
                disabled={readOnly || !domainsDirty}
                onClick={() => {
                  const allowedDomains = domainsText.split(/[\s,]+/).map(d => d.trim()).filter(Boolean)
                  void update({ allowedDomains })
                }}
              >
                {t('common.save')}
              </Button>
            </div>
          </div>
        )}
        <SettingsToggle
          label={t('settings.sandbox.mcpServers')}
          description={t('settings.sandbox.mcpServersDesc')}
          checked={settings.mcpServers}
          disabled={readOnly}
          onCheckedChange={(mcpServers) => { void update({ mcpServers }) }}
        />
        <SettingsToggle
          label={t('settings.sandbox.requireSandbox')}
          description={t('settings.sandbox.requireSandboxDesc')}
          checked={settings.requireSandbox}
          disabled={readOnly}
          onCheckedChange={(requireSandbox) => { void update({ requireSandbox }) }}
        />
      </SettingsCard>
    </SettingsSection>
  )
}
