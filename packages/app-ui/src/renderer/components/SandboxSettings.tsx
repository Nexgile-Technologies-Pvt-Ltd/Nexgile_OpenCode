/**
 * Settings > App > Sandbox (issue #11).
 *
 * Turns the per-session sandbox for agent commands on or off, picks the
 * network policy (blocked / limited / open) and the allow-list, and shows
 * whether a sandbox is actually available on this computer. Commands read
 * these settings before each run, so changes apply to the next command.
 * In a cloud workspace only its owner may change them: everybody else sees them, turned off. There the sandbox is
 * always on and the network at most limited to the hosts the workspace may reach, so what the runner would not take
 * is not offered. A list of the person's own can only narrow the workspace's there: under the field the form names
 * what it left without effect, also when the page is opened later, and gives the workspace's list back
 * (`sandbox-form.ts`, #1255).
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
import type { SandboxSettings, SandboxSettingsPatch, SandboxSettingsView, SandboxStatus } from '../../shared/types'
import { sandboxFormState } from './sandbox-form'

type NetworkMode = SandboxSettings['network']

function backendName(backend: SandboxStatus['backend']): string {
  if (backend === 'bwrap') return 'bubblewrap'
  if (backend === 'sandbox-exec') return 'macOS sandbox'
  if (backend === 'wsl') return 'WSL2'
  return ''
}

/** The host of an entry as a person types it: an address counts as its host. */
function hostOf(entry: string): string {
  return entry.toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/:?#].*$/, '')
}

/** The entries that were typed and are not among the saved ones: no host name, or a host the workspace may not reach. */
export function domainsNotAdded(typed: readonly string[], saved: readonly string[]): string[] {
  const kept = new Set(saved.map(domain => domain.toLowerCase()))
  return [...new Set(typed)].filter(entry => !kept.has(entry.toLowerCase()) && !kept.has(hostOf(entry)))
}

/** What the network of agent commands can be set to: the runner keeps a cloud workspace at most limited. */
export function networkModes(inCloud: boolean): NetworkMode[] {
  return inCloud ? ['blocked', 'limited'] : ['blocked', 'limited', 'open']
}

export function SandboxSettingsSection() {
  const { t } = useTranslation()
  const [settings, setSettings] = React.useState<SandboxSettingsView | null>(null)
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
  const inCloud = kind === 'web'
  const alwaysOn = readOnly || inCloud

  React.useEffect(() => {
    if (!available || typeof window.electronAPI?.getSandboxSettings !== 'function') return
    window.electronAPI.getSandboxSettings().then((current) => {
      if (!current) return
      setSettings(current)
      setDomainsText(current.allowedDomains.join('\n'))
    }).catch((error) => console.warn('[SandboxSettings] Failed to read settings:', error))
    void refreshStatus().catch((error) => console.warn('[SandboxSettings] Failed to read status:', error))
  }, [available, refreshStatus])

  const update = React.useCallback(async (patch: SandboxSettingsPatch) => {
    const before = settings
    const { allowedDomains: _list, ...shownAtOnce } = patch
    setSettings(prev => prev ? { ...prev, ...shownAtOnce } : prev)
    try {
      const saved = await window.electronAPI.setSandboxSettings(patch)
      if (saved) {
        setSettings(saved)
        // `null` dropped the person's own list: the field shows what commands get now
        if (patch.allowedDomains === null) setDomainsText(saved.allowedDomains.join('\n'))
        if (patch.allowedDomains) {
          setDomainsText(saved.allowedDomains.join('\n'))
          const left = domainsNotAdded(patch.allowedDomains, saved.allowedDomains)
          if (left.length > 0) {
            toast.warning(t('settings.sandbox.domainsNotAdded', { count: left.length, hosts: left.slice(0, 5).join(', ') }), {
              description: t(inCloud ? 'settings.sandbox.domainsNotAddedCloudDesc' : 'settings.sandbox.domainsNotAddedDesc'),
            })
          }
        }
      }
      await refreshStatus()
    } catch (error) {
      // Never show a network policy that is not the one commands run under
      setSettings(before)
      toast.error(t('settings.sandbox.saveFailed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }, [inCloud, refreshStatus, settings, t])

  if (!settings) return null

  const form = sandboxFormState(settings)
  const savedDomains = settings.allowedDomains.join('\n')
  const domainsDirty = domainsText.trim() !== savedDomains.trim()
  const statusText = !status ? '' : status.active
    ? t('settings.sandbox.statusActive', { backend: backendName(status.backend), network: t(`settings.sandbox.network.${status.network}`) })
    : status.enabled
      ? (status.refusing ? t('settings.sandbox.statusRefusing') : t('settings.sandbox.statusUnavailable'))
      : t('settings.sandbox.statusOff')

  return (
    <SettingsSection title={t('settings.sandbox.title')} description={t(inCloud ? 'settings.sandbox.descriptionCloud' : 'settings.sandbox.description')}>
      <SettingsCard>
        <SettingsToggle
          label={t('settings.sandbox.enabled')}
          description={t('settings.sandbox.enabledDesc')}
          checked={settings.enabled}
          disabled={alwaysOn}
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
            aria-label={t('settings.sandbox.networkLabel')}
            value={settings.network}
            onValueChange={(network) => { void update({ network }) }}
            options={networkModes(inCloud).map(value => ({ value, label: t(`settings.sandbox.network.${value}`), disabled: readOnly }))}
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
            {(form.notInEffect.length > 0 || form.noNetwork) && (
              <p role="status" data-testid="sandbox-list-note" className="text-label-sm text-secondary [overflow-wrap:anywhere]">
                {form.notInEffect.length > 0 && `${t('settings.sandbox.notInEffect', { hosts: form.notInEffect.join(', ') })} ${t('settings.sandbox.domainsNotAddedCloudDesc')}`}
                {form.notInEffect.length > 0 && form.noNetwork && ' '}
                {form.noNetwork && t('settings.sandbox.noNetworkLeft')}
              </p>
            )}
            <div className="flex justify-end gap-2">
              {form.canUseWorkspaceList && (
                <Button variant="secondary" size="md" disabled={readOnly} onClick={() => { void update({ allowedDomains: null }) }}>
                  {t('settings.sandbox.useWorkspaceList')}
                </Button>
              )}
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
          disabled={alwaysOn}
          onCheckedChange={(mcpServers) => { void update({ mcpServers }) }}
        />
        <SettingsToggle
          label={t('settings.sandbox.requireSandbox')}
          description={t('settings.sandbox.requireSandboxDesc')}
          checked={settings.requireSandbox}
          disabled={alwaysOn}
          onCheckedChange={(requireSandbox) => { void update({ requireSandbox }) }}
        />
      </SettingsCard>
    </SettingsSection>
  )
}
