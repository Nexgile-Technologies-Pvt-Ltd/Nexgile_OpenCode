/**
 * OfficeSettingsPage (#71)
 *
 * Settings → Office add-ins: turn on the local bridge the Nexgile add-ins for Excel and
 * PowerPoint connect to, trust its certificate, install the add-ins, pair them with a code and
 * manage the connected documents.
 */

import { useState, useEffect, useCallback } from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { routes } from '@/lib/navigate'
import { useAppShellContext } from '@/context/AppShellContext'
import { Spinner } from '@nexgile/ui'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type { OfficeBridgeState, OfficeHost, OfficeInstallResult } from '@nexgile/shared/office'

import { isWindows } from '@/lib/platform'
import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsRow,
  SettingsToggle,
  SettingsInput,
  SettingsMenuSelectRow,
} from '@/components/settings'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'office',
}

const HOST_LABEL: Record<OfficeHost, string> = { excel: 'Excel', powerpoint: 'PowerPoint' }

function InstallMessage({ result, testId }: { result: OfficeInstallResult; testId: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-1 px-4 pb-3" data-testid={testId}>
      <span className={result.ok ? 'text-label-sm text-success' : 'text-label-sm text-destructive'}>{result.message}</span>
      {result.command && !result.ok && (
        <div className="flex items-center gap-2">
          <code className="text-label-sm text-secondary break-all select-text">{result.command}</code>
          <Button variant="ghost" size="sm" onClick={() => void navigator.clipboard.writeText(result.command ?? '')}>
            {t('settings.office.copyCommand')}
          </Button>
        </div>
      )}
    </div>
  )
}

export default function OfficeSettingsPage() {
  const { t } = useTranslation()
  const { workspaces } = useAppShellContext()
  const [state, setState] = useState<OfficeBridgeState | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | undefined>()
  const [port, setPort] = useState('')
  const [trustResult, setTrustResult] = useState<OfficeInstallResult | null>(null)
  const [installResult, setInstallResult] = useState<OfficeInstallResult | null>(null)

  const apply = useCallback((next: OfficeBridgeState) => {
    setState(next)
    setPort(prev => (prev === '' ? String(next.settings.port) : prev))
  }, [])

  const refresh = useCallback(async () => {
    try {
      apply(await window.electronAPI.getOfficeState())
    } catch (err) {
      console.error('Failed to load Office add-ins state:', err)
    }
  }, [apply])

  useEffect(() => {
    void refresh()
    // Connected documents and the pairing code change while the page is open.
    const timer = setInterval(() => { void refresh() }, 2000)
    return () => clearInterval(timer)
  }, [refresh])

  const run = useCallback(async (key: string, action: () => Promise<OfficeBridgeState | void>) => {
    setBusy(key)
    setError(undefined)
    try {
      const next = await action()
      if (next) apply(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }, [apply])

  const settings = state?.settings
  const enabled = settings?.enabled ?? false
  const portDirty = settings ? port.trim() !== String(settings.port) : false

  const statusText = !state
    ? ''
    : state.running
      ? t('settings.office.statusRunning', { url: state.url })
      : state.error
        ? t('settings.office.statusError', { error: state.error })
        : t('settings.office.statusOff')

  const workspaceOptions = [
    { value: '', label: t('settings.office.workspaceFirst') },
    ...workspaces.map(w => ({ value: w.id, label: w.name })),
  ]

  return (
    <SettingsPage
      title={t('settings.office.title')}
      description={t('settings.office.description')}
      actions={<HeaderMenu route={routes.view.settings('office')} />}
    >
      <SettingsSection title={t('settings.office.bridge.title')} description={t('settings.office.bridge.description')}>
        <SettingsCard>
          <SettingsToggle
            label={t('settings.office.enable')}
            description={t('settings.office.enableDesc')}
            checked={enabled}
            disabled={!state || busy === 'enable'}
            onCheckedChange={(value) => void run('enable', () => window.electronAPI.setOfficeSettings({ enabled: value }))}
          />
          <SettingsRow label={t('settings.office.status')}>
            <span className={state?.error && !state.running ? 'text-label-sm text-destructive' : 'text-label-sm text-secondary'} data-testid="office-status">
              {statusText}
            </span>
          </SettingsRow>
          {enabled && (
            <>
              <SettingsInput
                label={t('settings.office.port')}
                description={t('settings.office.portDesc')}
                value={port}
                onChange={setPort}
                placeholder="47318"
                inCard
              />
              {portDirty && (
                <SettingsRow label="">
                  <Button variant="primary" size="md" disabled={busy === 'port'} onClick={() => void run('port', () => window.electronAPI.setOfficeSettings({ port: Number(port) }))}>
                    {busy === 'port' ? <><Spinner />{t('common.saving')}</> : t('common.save')}
                  </Button>
                </SettingsRow>
              )}
              <SettingsMenuSelectRow
                label={t('settings.office.workspace')}
                description={t('settings.office.workspaceDesc')}
                value={settings?.workspaceId ?? ''}
                options={workspaceOptions}
                onValueChange={(workspaceId) => void run('workspace', () => window.electronAPI.setOfficeSettings({ workspaceId: workspaceId || undefined }))}
                inCard
              />
            </>
          )}
          {error && (
            <SettingsRow label="">
              <span className="text-label-sm text-destructive" role="alert">{error}</span>
            </SettingsRow>
          )}
        </SettingsCard>
      </SettingsSection>

      {enabled && state?.running && (
        <>
          <SettingsSection title={t('settings.office.pairing.title')} description={t('settings.office.pairing.description')}>
            <SettingsCard>
              <SettingsRow label={t('settings.office.pairing.code')}>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xl tracking-[0.3em] select-text" data-testid="office-pairing-code">{state.pairingCode}</span>
                  <Button variant="secondary" size="md" disabled={busy === 'code'} onClick={() => void run('code', () => window.electronAPI.newOfficePairingCode())}>
                    {t('settings.office.pairing.newCode')}
                  </Button>
                </div>
              </SettingsRow>
            </SettingsCard>
          </SettingsSection>

          <SettingsSection title={t('settings.office.documents.title')}>
            <SettingsCard>
              {state.documents.length === 0 && (
                <SettingsRow label={t('settings.office.documents.empty')}>
                  <span />
                </SettingsRow>
              )}
              {state.documents.map(doc => (
                <SettingsRow
                  key={doc.id}
                  label={`${HOST_LABEL[doc.host]} · ${doc.name}`}
                  description={[
                    doc.connected ? t('settings.office.documents.connected') : t('settings.office.documents.lastSeen', { time: new Date(doc.lastSeenAt).toLocaleString(shownLocale()) }),
                    doc.selection ? t('settings.office.documents.selected', { selection: doc.selection }) : '',
                  ].filter(Boolean).join(' · ')}
                >
                  <Button
                    variant="ghost"
                    size="md"
                    aria-label={t('settings.office.documents.disconnectDocument', { name: doc.name })}
                    onClick={() => void run(`disconnect:${doc.id}`, () => window.electronAPI.disconnectOfficeDocument(doc.id))}
                  >
                    {t('settings.office.documents.disconnect')}
                  </Button>
                </SettingsRow>
              ))}
              {state.documents.length > 0 && (
                <SettingsRow label="">
                  <Button variant="ghost" size="md" onClick={() => void run('revoke', () => window.electronAPI.revokeOfficeClients())}>
                    {t('settings.office.documents.revokeAll')}
                  </Button>
                </SettingsRow>
              )}
            </SettingsCard>
          </SettingsSection>

          <SettingsSection title={t('settings.office.setup.title')} description={t('settings.office.setup.description')}>
            <SettingsCard>
              <SettingsRow label={t('settings.office.trust')} description={t('settings.office.trustDesc')}>
                <Button
                  variant="secondary"
                  size="md"
                  disabled={busy === 'trust'}
                  onClick={() => void run('trust', async () => { setTrustResult(await window.electronAPI.trustOfficeCertificate()) })}
                >
                  {busy === 'trust' ? <Spinner /> : t('settings.office.trustButton')}
                </Button>
              </SettingsRow>
              {busy === 'trust' && isWindows && (
                <p className="px-4 pb-3 text-label-sm text-secondary" role="status" data-testid="office-trust-windows-prompt">
                  {t('settings.office.trustWindowsPrompt')}
                </p>
              )}
              {trustResult && <InstallMessage result={trustResult} testId="office-trust-result" />}
              {state.certificate && (
                <div className="flex flex-col gap-1 px-4 py-3">
                  <span className="text-label">{t('settings.office.fingerprint')}</span>
                  <span className="text-label-sm text-secondary break-all select-text font-mono" data-testid="office-fingerprint">{state.certificate.fingerprint}</span>
                </div>
              )}
              <SettingsRow label={t('settings.office.install')} description={state.canInstall ? t('settings.office.installDesc') : t('settings.office.installWebDesc')}>
                {state.canInstall && (
                  <Button
                    variant="secondary"
                    size="md"
                    disabled={busy === 'install'}
                    onClick={() => void run('install', async () => { setInstallResult(await window.electronAPI.installOfficeAddins()) })}
                  >
                    {busy === 'install' ? <Spinner /> : t('settings.office.installButton')}
                  </Button>
                )}
              </SettingsRow>
              {installResult && <InstallMessage result={installResult} testId="office-install-result" />}
              <SettingsRow label={t('settings.office.manifest')} description={t('settings.office.manifestDesc')}>
                <div className="flex items-center gap-2">
                  {(['excel', 'powerpoint'] as const).map(host => (
                    <Button key={host} variant="ghost" size="md" onClick={() => void run(`manifest:${host}`, () => window.electronAPI.showOfficeManifest(host))}>
                      {t(host === 'excel' ? 'settings.office.showExcelManifest' : 'settings.office.showPowerPointManifest')}
                    </Button>
                  ))}
                </div>
              </SettingsRow>
            </SettingsCard>
          </SettingsSection>
        </>
      )}
    </SettingsPage>
  )
}
