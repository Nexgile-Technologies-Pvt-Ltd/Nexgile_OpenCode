/**
 * Crash reporting consent (issue #8).
 *
 * Crash reports are opt-in. `CrashReportingConsentPrompt` asks once, on the
 * first launch of a build that has a Nexgile Sentry DSN, and records the
 * answer in config.json through the main process (which gates the Sentry
 * transport on it). Closing the dialog without choosing counts as "no" for
 * now and asks again next launch. `PrivacySettingsSection` lets the user
 * change the answer in Settings > App, and shows the install's crash report ID
 * while reports are on (DSK-08), which the privacy contact needs to delete them.
 */

import * as React from 'react'
import { PrivacyPolicy } from './PrivacyPolicy'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useHostCapabilities } from '@/host'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useRegisterModal } from '@/context/ModalContext'
import { SettingsCard, SettingsRow, SettingsSection, SettingsToggle } from '@/components/settings'
import type { CrashReportingStatus, CredentialStorageStatus } from '../../shared/types'

function hasCrashReportingApi(): boolean {
  return typeof window.electronAPI?.getCrashReportingStatus === 'function'
}

export function CrashReportingConsentPrompt() {
  const { t } = useTranslation()
  const [status, setStatus] = React.useState<CrashReportingStatus | null>(null)
  const [open, setOpen] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  useRegisterModal(open, () => setOpen(false))

  React.useEffect(() => {
    if (!hasCrashReportingApi()) return
    let cancelled = false
    window.electronAPI.getCrashReportingStatus().then((current) => {
      if (cancelled) return
      setStatus(current)
      if (current.available && current.consent === 'unset') setOpen(true)
    }).catch((error) => {
      console.warn('[CrashReportingConsent] Failed to read consent:', error)
    })
    return () => { cancelled = true }
  }, [])

  const choose = React.useCallback(async (consent: 'granted' | 'denied') => {
    setSaving(true)
    try {
      setStatus(await window.electronAPI.setCrashReportingConsent(consent))
      setOpen(false)
    } finally {
      setSaving(false)
    }
  }, [])

  if (!status) return null
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-[480px]" data-testid="crash-reporting-consent">
        <DialogHeader>
          <DialogTitle>{t('privacy.crashReports.title')}</DialogTitle>
          <DialogDescription>{t('privacy.crashReports.body')}</DialogDescription>
        </DialogHeader>
        <p className="text-label-sm text-secondary">
          {t('privacy.crashReports.details')}{' '}
          <PrivacyPolicy url={status.privacyPolicyUrl}><button
            type="button"
            className="underline underline-offset-2 hover:text-foreground"
          >
            {t('privacy.policyLink')}
          </button></PrivacyPolicy>
        </p>
        <DialogFooter>
          <Button variant="ghost" disabled={saving} onClick={() => { void choose('denied') }}>
            {t('privacy.crashReports.deny')}
          </Button>
          <Button variant="primary" disabled={saving} onClick={() => { void choose('granted') }}>
            {t('privacy.crashReports.allow')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function credentialStorageLabel(t: (key: string, options?: Record<string, unknown>) => string, storage: CredentialStorageStatus): string {
  if (storage.mode === 'os-keychain') {
    const store = storage.store === 'keychain' ? 'macOS Keychain'
      : storage.store === 'dpapi' ? 'Windows Credential Protection'
      : storage.store === 'kwallet' || storage.store?.startsWith('kwallet') ? 'KWallet'
      // The cloud runner's protector (RUN-04): the key is held by the platform
      : storage.store === 'nexgile-cloud' ? 'Nexgile Cloud'
      : 'Secret Service (GNOME Keyring)'
    return t('settings.privacy.credentialsKeychain', { store })
  }
  if (storage.mode === 'locked') return t('settings.privacy.credentialsLocked')
  return t('settings.privacy.credentialsFile')
}

export function PrivacySettingsSection() {
  const { t } = useTranslation()
  const [status, setStatus] = React.useState<CrashReportingStatus | null>(null)
  const [storage, setStorage] = React.useState<CredentialStorageStatus | null>(null)
  // Where credentials are kept: shown where the host answers it (the desktop, and a cloud runner, RUN-04)
  const canReadStorage = useHostCapabilities().isMethodAvailable('getCredentialStorageStatus')

  React.useEffect(() => {
    if (!hasCrashReportingApi()) return
    window.electronAPI.getCrashReportingStatus().then(setStatus).catch((error) => {
      console.warn('[PrivacySettings] Failed to read consent:', error)
    })
    if (!canReadStorage) return
    window.electronAPI.getCredentialStorageStatus?.().then(setStorage).catch((error) => {
      console.warn('[PrivacySettings] Failed to read credential storage:', error)
    })
  }, [canReadStorage])

  const onChange = React.useCallback(async (enabled: boolean) => {
    setStatus(prev => prev ? { ...prev, consent: enabled ? 'granted' : 'denied', crashReportId: enabled ? prev.crashReportId : undefined } : prev)
    setStatus(await window.electronAPI.setCrashReportingConsent(enabled ? 'granted' : 'denied'))
  }, [])

  const [copied, setCopied] = React.useState(false)
  const copyId = React.useCallback(async (id: string) => {
    await navigator.clipboard.writeText(id)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }, [])

  if (!status) return null
  return (
    <SettingsSection title={t('settings.privacy.title')}>
      <SettingsCard>
        <SettingsToggle
          label={t('settings.privacy.crashReports')}
          description={status.available ? t('settings.privacy.crashReportsDesc') : t('settings.privacy.crashReportsUnavailable')}
          checked={status.consent === 'granted'}
          onCheckedChange={(enabled) => { void onChange(enabled) }}
        />
        {status.consent === 'granted' && status.crashReportId && (
          <SettingsRow label={t('settings.privacy.crashReportId')} description={t('settings.privacy.crashReportIdDesc')}>
            <code data-testid="crash-report-id" className="max-w-[300px] truncate rounded bg-fill-hover px-2 py-1 font-mono text-label-sm">
              {status.crashReportId}
            </code>
            <Button variant="secondary" size="md" onClick={() => { void copyId(status.crashReportId!) }}>
              {copied ? t('common.copied') : t('common.copy')}
            </Button>
          </SettingsRow>
        )}
        {storage && (
          <SettingsRow label={t('settings.privacy.credentials')} description={credentialStorageLabel(t, storage)}>
            <span data-testid="credential-storage-mode" className="text-label-sm text-secondary">
              {storage.mode === 'os-keychain' ? t('settings.privacy.credentialsModeKeychain') : storage.mode === 'locked' ? t('settings.privacy.credentialsModeLocked') : t('settings.privacy.credentialsModeFile')}
            </span>
          </SettingsRow>
        )}
        <SettingsRow label={t('settings.privacy.policy')}>
          <PrivacyPolicy url={status.privacyPolicyUrl}><Button variant="secondary" size="md">
            {t('settings.privacy.openPolicy')}
          </Button></PrivacyPolicy>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}
