/**
 * AppSettingsPage
 *
 * Global app-level settings that apply across all workspaces.
 *
 * Settings:
 * - Notifications
 * - Computer use
 * - Network (proxy)
 * - Privacy (crash reporting consent)
 * - About (version, updates, the install guide and the download page)
 *
 * Note: AI settings (connections, model, thinking) have been moved to AiSettingsPage.
 * Note: Appearance settings (theme, font) have been moved to AppearanceSettingsPage.
 */

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { closeSettings } from '@/atoms/workbench'
import { Button } from '@/components/ui/button'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { routes } from '@/lib/navigate'
import { Spinner } from '@nexgile/ui'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type { BackgroundSettings, NetworkProxySettings } from '../../../shared/types'

import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsCardContent,
  SettingsCardFooter,
  SettingsRow,
  SettingsToggle,
  SettingsInput,
  SettingsMenuSelect,
} from '@/components/settings'
import { toast } from 'sonner'
import { useUpdateChecker } from '@/hooks/useUpdateChecker'
import { useManagedSettings } from '@/hooks/useManagedSettings'
import { useHostCapabilities } from '@/host'
import { PrivacySettingsSection } from '@/components/CrashReportingConsent'
import { SandboxSettingsSection } from '@/components/SandboxSettings'
import { NOTIFICATION_KINDS, type NotificationKind, type NotificationTypeSettings } from '@nexgile/shared/config/notification-types'

const NOTIFICATION_TYPE_LABELS: Record<NotificationKind, { label: string; description: string }> = {
  needsInput: { label: 'settings.notifications.needsInput', description: 'settings.notifications.needsInputDesc' },
  success: { label: 'settings.notifications.success', description: 'settings.notifications.successDesc' },
  failure: { label: 'settings.notifications.failure', description: 'settings.notifications.failureDesc' },
}
import { CodeGraphSettings } from './CodeGraphSettings'
import { ComputerUseSettings } from './ComputerUseSettings'
import { ArtifactKitLicences } from './ArtifactKitLicences'
import { CraftySettingsSection } from './CraftySettingsSection'
import { OpenSourceNotices } from './OpenSourceNotices'
import { INSTALLING_PAGE, getDocPageUrl } from '@nexgile/shared/docs/doc-links'
import { getNexgileDownloadUrl } from '@nexgile/shared/nexgile-services'
import { NEXGILE_EDITION } from '@nexgile/shared/config/taa'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'app',
}

// ============================================
// Proxy form helpers
// ============================================

interface ProxyFormState {
  enabled: boolean
  httpProxy: string
  httpsProxy: string
  noProxy: string
}

const EMPTY_PROXY_FORM: ProxyFormState = {
  enabled: false,
  httpProxy: '',
  httpsProxy: '',
  noProxy: '',
}

function toProxyFormState(settings?: NetworkProxySettings): ProxyFormState {
  if (!settings) return EMPTY_PROXY_FORM
  return {
    enabled: settings.enabled,
    httpProxy: settings.httpProxy ?? '',
    httpsProxy: settings.httpsProxy ?? '',
    noProxy: settings.noProxy ?? '',
  }
}

function toNetworkProxySettings(form: ProxyFormState): NetworkProxySettings {
  return {
    enabled: form.enabled,
    httpProxy: form.httpProxy.trim() || undefined,
    httpsProxy: form.httpsProxy.trim() || undefined,
    noProxy: form.noProxy.trim() || undefined,
  }
}

function validateProxyUrl(url: string): string | undefined {
  if (!url.trim()) return undefined
  try {
    const parsed = new URL(url.trim())
    if (!['http:', 'https:', 'socks4:', 'socks5:'].includes(parsed.protocol)) {
      return 'proxyErrorProtocol'
    }
    return undefined
  } catch {
    return 'proxyErrorFormat'
  }
}

// ============================================
// Main Component
// ============================================

export default function AppSettingsPage() {
  const { t } = useTranslation()

  // Notifications state
  const [notificationsEnabled, setNotificationsEnabled] = useState(true)
  const [notificationTypes, setNotificationTypes] = useState<NotificationTypeSettings>({ needsInput: true, success: true, failure: true })

  // Power state
  const [keepAwakeEnabled, setKeepAwakeEnabled] = useState(false)

  // Background running state (tray / menu bar, launch at login, schedules)
  const [background, setBackground] = useState<BackgroundSettings | null>(null)

  // Tools state

  // Proxy state
  const [proxyForm, setProxyForm] = useState<ProxyFormState>(EMPTY_PROXY_FORM)
  const [savedProxyForm, setSavedProxyForm] = useState<ProxyFormState>(EMPTY_PROXY_FORM)
  const [proxyError, setProxyError] = useState<string | undefined>()
  const [isSavingProxy, setIsSavingProxy] = useState(false)

  // Auto-update state (Check Now / Update Ready only shown where the host updates the app: FND-03)
  const { appUpdates, localFolders, isMethodAvailable, notificationState } = useHostCapabilities()
  // Background running (tray, launch at login) is one desktop method's settings
  const canRunInBackground = isMethodAvailable('setBackgroundSettings')
  // Keep awake and the network proxy are settings of the computer the app runs on (WEB-02)
  const canKeepAwake = isMethodAvailable('setKeepAwakeWhileRunning')
  const canSetProxy = isMethodAvailable('setNetworkProxySettings')
  // Where the browser shows the notifications (WEB-02): a note under the switch when it shows none.
  // The browser asks for permission only from a click on the switch, so until it has been asked
  // the switch shows off, and turning it on asks.
  const [notificationPermission, setNotificationPermission] = useState(() => notificationState?.())
  const notificationsShownOn = notificationsEnabled && notificationPermission !== 'default'
  const notificationNote = notificationPermission === 'denied'
    ? t("web.notifications.blocked")
    : notificationPermission === 'unsupported'
      ? t("web.notifications.unsupported")
      : undefined
  const updateChecker = useUpdateChecker()
  const [isCheckingForUpdates, setIsCheckingForUpdates] = useState(false)

  const handleCheckForUpdates = useCallback(async () => {
    setIsCheckingForUpdates(true)
    try {
      await updateChecker.checkForUpdates()
    } finally {
      setIsCheckingForUpdates(false)
    }
  }, [updateChecker])

  // Update channel: stable or beta; locked when the organization's managed settings set it (issue #79)
  const [updateChannel, setUpdateChannelState] = useState<{ channel: 'stable' | 'beta'; managed: boolean } | null>(null)
  const managedSettings = useManagedSettings()
  // The organization installs the versions itself: the app has nothing to check, choose or download then
  const updatesOff = managedSettings.settings.appUpdates === 'off'
  const selfUpdates = appUpdates && !updatesOff
  const showsDownloadPage = NEXGILE_EDITION === 'standard' && !updatesOff
  useEffect(() => {
    if (!selfUpdates) return
    let cancelled = false
    window.electronAPI.getUpdateChannel()
      .then(state => { if (!cancelled) setUpdateChannelState(state) })
      .catch(() => { /* older main process */ })
    return () => { cancelled = true }
  }, [selfUpdates, managedSettings.settings.updateChannel])

  const handleUpdateChannelChange = useCallback(async (channel: string) => {
    if (channel !== 'stable' && channel !== 'beta') return
    try {
      setUpdateChannelState(await window.electronAPI.setUpdateChannel(channel))
    } catch (error) {
      toast.error(t("settings.about.updateChannelFailed"), {
        description: error instanceof Error ? error.message : String(error),
      })
    }
  }, [t])

  // Installing a specific (usually earlier) Nexgile release
  const [otherVersions, setOtherVersions] = useState<Array<{ version: string; date?: string }> | null>(null)
  const [versionsError, setVersionsError] = useState<string | null>(null)
  const [selectedVersion, setSelectedVersion] = useState('')
  const [isInstallingVersion, setIsInstallingVersion] = useState(false)

  useEffect(() => {
    if (!selfUpdates) return
    let cancelled = false
    window.electronAPI.listUpdateVersions()
      .then(({ currentVersion, versions }) => {
        if (cancelled) return
        setOtherVersions(versions.filter(v => v.version !== currentVersion))
      })
      .catch((error: unknown) => {
        if (!cancelled) setVersionsError(error instanceof Error ? error.message : String(error))
      })
    return () => { cancelled = true }
  }, [selfUpdates])

  const handleInstallVersion = useCallback(async () => {
    if (!selectedVersion) return
    setIsInstallingVersion(true)
    try {
      // When the download is ready the app's update toast and the "Restart to update" row below appear
      await window.electronAPI.installUpdateVersion(selectedVersion)
    } catch (error) {
      toast.error(t("settings.about.installVersionFailed", { version: selectedVersion }), {
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setIsInstallingVersion(false)
    }
  }, [selectedVersion, t])

  // Load settings on mount
  const loadSettings = useCallback(async () => {
    if (!window.electronAPI) return
    try {
      const [notificationsOn, notificationTypeSettings, keepAwakeOn, proxySettings] = await Promise.all([
        window.electronAPI.getNotificationsEnabled(),
        window.electronAPI.getNotificationTypes(),
        canKeepAwake ? window.electronAPI.getKeepAwakeWhileRunning() : false,
        canSetProxy ? window.electronAPI.getNetworkProxySettings() : undefined,
      ])
      setNotificationsEnabled(notificationsOn)
      setNotificationTypes(notificationTypeSettings)
      setKeepAwakeEnabled(keepAwakeOn)
      const form = toProxyFormState(proxySettings)
      setProxyForm(form)
      setSavedProxyForm(form)
    } catch (error) {
      console.error('Failed to load settings:', error)
    }
    if (!canRunInBackground) return
    try {
      setBackground(await window.electronAPI.getBackgroundSettings())
    } catch (error) {
      console.error('Failed to load background settings:', error)
    }
  }, [canRunInBackground, canKeepAwake, canSetProxy])

  const handleBackgroundChange = useCallback(async (patch: Partial<BackgroundSettings>) => {
    setBackground(prev => (prev ? { ...prev, ...patch } : prev))
    try {
      // Main returns the settings as they now stand (e.g. the OS refused a login item).
      setBackground(await window.electronAPI.setBackgroundSettings(patch))
    } catch (error) {
      console.error('Failed to save background settings:', error)
      setBackground(await window.electronAPI.getBackgroundSettings().catch(() => null))
    }
  }, [])

  useEffect(() => {
    loadSettings()
  }, [])

  const handleNotificationsEnabledChange = useCallback(async (enabled: boolean) => {
    setNotificationsEnabled(enabled)
    await window.electronAPI.setNotificationsEnabled(enabled)
    setNotificationPermission(notificationState?.())
  }, [notificationState])

  const handleNotificationTypeChange = useCallback(async (kind: NotificationKind, enabled: boolean) => {
    setNotificationTypes(prev => ({ ...prev, [kind]: enabled }))
    await window.electronAPI.setNotificationTypeEnabled(kind, enabled)
  }, [])

  const handleKeepAwakeEnabledChange = useCallback(async (enabled: boolean) => {
    setKeepAwakeEnabled(enabled)
    await window.electronAPI.setKeepAwakeWhileRunning(enabled)
  }, [])

  // Proxy handlers
  const isProxyDirty = useMemo(() => {
    return JSON.stringify(proxyForm) !== JSON.stringify(savedProxyForm)
  }, [proxyForm, savedProxyForm])

  const handleSaveProxy = useCallback(async () => {
    // Validate URLs
    const httpErr = validateProxyUrl(proxyForm.httpProxy)
    const httpsErr = validateProxyUrl(proxyForm.httpsProxy)
    if (httpErr || httpsErr) {
      setProxyError(httpErr || httpsErr)
      return
    }
    setProxyError(undefined)
    setIsSavingProxy(true)
    try {
      const settings = toNetworkProxySettings(proxyForm)
      await window.electronAPI.setNetworkProxySettings(settings)
      // Re-read persisted state to confirm
      const persisted = await window.electronAPI.getNetworkProxySettings()
      const form = toProxyFormState(persisted)
      setProxyForm(form)
      setSavedProxyForm(form)
    } catch (error) {
      setProxyError(error instanceof Error ? error.message : t('appNotices.failedToSave'))
    } finally {
      setIsSavingProxy(false)
    }
  }, [proxyForm])

  const handleResetProxy = useCallback(() => {
    setProxyForm(savedProxyForm)
    setProxyError(undefined)
  }, [savedProxyForm])

  return (
    <SettingsPage
      title={t("settings.app.title")}
      description={t("settings.app.description")}
      actions={<HeaderMenu route={routes.view.settings('app')} helpFeature="app-settings" />}
    >
      {/* Notifications · Power · Tools: one card. Each toggle names itself, so three one-row cards
          under three headings only added boxes (HIG Simplicity: group by layout, not containers). */}
      <SettingsCard>
        <SettingsToggle
          label={t("settings.notifications.desktopNotifications")}
          description={t("settings.notifications.desktopNotificationsDesc")}
          checked={notificationsShownOn}
          onCheckedChange={handleNotificationsEnabledChange}
        />
        {notificationNote && (
          <SettingsCardContent>
            <p data-testid="notification-state-note" className="text-label-sm text-secondary whitespace-normal break-words">{notificationNote}</p>
          </SettingsCardContent>
        )}
        {/* One switch per type (CW-68, KR-39), indented under the master switch that gates them */}
        {NOTIFICATION_KINDS.map(kind => (
          <SettingsToggle
            key={kind}
            className="pl-8"
            label={t(NOTIFICATION_TYPE_LABELS[kind].label)}
            description={t(NOTIFICATION_TYPE_LABELS[kind].description)}
            checked={notificationsShownOn && notificationTypes[kind]}
            disabled={!notificationsShownOn}
            onCheckedChange={(enabled) => handleNotificationTypeChange(kind, enabled)}
          />
        ))}
        {canKeepAwake && (
          <SettingsToggle
            label={t("settings.power.keepScreenAwake")}
            description={t("settings.power.keepScreenAwakeDesc")}
            checked={keepAwakeEnabled}
            onCheckedChange={handleKeepAwakeEnabledChange}
          />
        )}
      </SettingsCard>

      {/* Background: tray / menu bar, launch at login, scheduled automations with the window closed (desktop only) */}
      {canRunInBackground && background && (
        <SettingsSection title={t("settings.background.title")}>
          <SettingsCard>
            <SettingsToggle
              label={t("settings.background.launchAtLogin")}
              description={t("settings.background.launchAtLoginDesc")}
              checked={background.launchAtLogin}
              onCheckedChange={(launchAtLogin) => handleBackgroundChange({ launchAtLogin })}
            />
            <SettingsToggle
              label={t("settings.background.keepRunning")}
              description={t("settings.background.keepRunningDesc")}
              checked={background.keepRunningInBackground}
              onCheckedChange={(keepRunningInBackground) => handleBackgroundChange({ keepRunningInBackground })}
            />
            <SettingsToggle
              label={t("settings.background.pauseSchedules")}
              description={t("settings.background.pauseSchedulesDesc")}
              checked={background.schedulesPaused}
              onCheckedChange={(schedulesPaused) => handleBackgroundChange({ schedulesPaused })}
            />
          </SettingsCard>
        </SettingsSection>
      )}
      {/* Code graph: the agent's index of each repository, where the host can keep one */}
      <CodeGraphSettings />
      {/* Computer use: the agent operating desktop apps by screen */}
      <ComputerUseSettings />
      {/* Crafty (spike): macOS desktop only, renders nothing elsewhere */}
      <CraftySettingsSection />

      {/* Network: the proxy of the computer the app runs on */}
      {canSetProxy && (
      <SettingsSection title={t("settings.network.title")}>
        <SettingsCard>
          <SettingsToggle
            label={t("settings.network.httpProxy")}
            description={t("settings.network.httpProxyDesc")}
            checked={proxyForm.enabled}
            onCheckedChange={(enabled) => setProxyForm(prev => ({ ...prev, enabled }))}
          />
          {proxyForm.enabled && (
            <>
              <SettingsInput
                label={t("settings.network.httpProxyLabel")}
                value={proxyForm.httpProxy}
                onChange={(value) => setProxyForm(prev => ({ ...prev, httpProxy: value }))}
                placeholder={t("settings.network.proxyPlaceholder")}
                inCard
              />
              <SettingsInput
                label={t("settings.network.httpsProxyLabel")}
                value={proxyForm.httpsProxy}
                onChange={(value) => setProxyForm(prev => ({ ...prev, httpsProxy: value }))}
                placeholder={t("settings.network.proxyPlaceholder")}
                inCard
              />
              <SettingsInput
                label={t("settings.network.bypassRules")}
                value={proxyForm.noProxy}
                onChange={(value) => setProxyForm(prev => ({ ...prev, noProxy: value }))}
                placeholder={t("settings.network.bypassPlaceholder")}
                inCard
              />
            </>
          )}
          {(isProxyDirty || proxyError) && (
            <SettingsCardFooter>
              {proxyError && (
                <span className="mr-auto text-label-sm text-destructive">{proxyError === 'proxyErrorProtocol' ? t("settings.network.proxyErrorProtocol") : proxyError === 'proxyErrorFormat' ? t("settings.network.proxyErrorFormat") : proxyError}</span>
              )}
              <Button
                variant="ghost"
                size="md"
                onClick={handleResetProxy}
                disabled={!isProxyDirty || isSavingProxy}
              >
                {t("common.reset")}
              </Button>
              <Button
                variant="primary"
                size="md"
                onClick={handleSaveProxy}
                disabled={!isProxyDirty || isSavingProxy}
              >
                {isSavingProxy ? (
                  <>
                    <Spinner />
                    {t("common.saving")}
                  </>
                ) : (
                  t("common.save")
                )}
              </Button>
            </SettingsCardFooter>
          )}
        </SettingsCard>
      </SettingsSection>
      )}

      {/* Sandbox for agent commands and local MCP servers (issue #11) */}
      <SandboxSettingsSection />

      {/* Privacy: crash reporting consent (issue #8) */}
      <PrivacySettingsSection />

      {/* About */}
      <SettingsSection title={t("settings.about.title")}>
        <SettingsCard>
          <SettingsRow label={t("settings.about.version")}>
            <div className="flex items-center gap-2">
              <span className="text-label text-secondary tabular-nums">
                {updateChecker.updateInfo?.currentVersion ?? t("common.loading")}
              </span>
              {selfUpdates && updateChecker.isDownloading && updateChecker.updateInfo?.latestVersion && (
                <div className="flex items-center gap-2 text-label-sm text-tertiary">
                  <Spinner />
                  <span>{t("settings.about.downloading", { version: updateChecker.updateInfo.latestVersion, percent: updateChecker.downloadProgress })}</span>
                </div>
              )}
            </div>
          </SettingsRow>
          {selfUpdates && updateChecker.updateInfo?.downloadState === 'error' && (
            <SettingsCardContent>
              <p role="alert" className="text-label-sm text-destructive whitespace-normal break-words">
                {updateChecker.updateInfo.errorCode === 'not-verified'
                  ? t("settings.about.updateNotVerified")
                  : t("settings.about.updateFailed", { error: updateChecker.updateInfo.error || "Unknown error" })}
              </p>
            </SettingsCardContent>
          )}
          {appUpdates && updatesOff && (
            <SettingsRow label={t("settings.about.updates")} description={t("settings.about.updatesOffDesc")}>
              <span data-testid="updates-off" className="text-label text-secondary">{t("settings.about.updatesOff")}</span>
            </SettingsRow>
          )}
          {selfUpdates && (
            <SettingsRow label={t("settings.about.checkForUpdates")}>
              <Button
                variant="secondary"
                size="md"
                onClick={handleCheckForUpdates}
                disabled={isCheckingForUpdates}
              >
                {isCheckingForUpdates ? (
                  <>
                    <Spinner />
                    {t("common.checking")}
                  </>
                ) : (
                  t("settings.about.checkNow")
                )}
              </Button>
            </SettingsRow>
          )}
          {selfUpdates && updateChannel && (
            <SettingsRow
              label={t("settings.about.updateChannel")}
              description={updateChannel.managed ? t("settings.about.updateChannelManaged") : t("settings.about.updateChannelDesc")}
            >
              <div data-testid="update-channel" data-channel={updateChannel.channel} data-managed={updateChannel.managed ? 'true' : 'false'}>
                <SettingsMenuSelect
                  value={updateChannel.channel}
                  onValueChange={handleUpdateChannelChange}
                  aria-label={t("settings.about.updateChannel")}
                  disabled={updateChannel.managed}
                  options={[
                    { value: 'stable', label: t("settings.about.updateChannelStable") },
                    { value: 'beta', label: t("settings.about.updateChannelBeta") },
                  ]}
                />
              </div>
            </SettingsRow>
          )}
          {selfUpdates && (
            <SettingsRow
              label={t("settings.about.installVersion")}
              description={versionsError ? `${t("settings.about.versionsUnavailable")}: ${versionsError}` : t("settings.about.installVersionDesc")}
            >
              <div className="flex items-center gap-2">
                <SettingsMenuSelect
                  value={selectedVersion}
                  onValueChange={setSelectedVersion}
                  placeholder={t("settings.about.chooseVersion")}
                  aria-label={t("settings.about.chooseVersion")}
                  disabled={!otherVersions?.length || isInstallingVersion}
                  options={(otherVersions ?? []).map(v => ({
                    value: v.version,
                    label: `v${v.version}`,
                    ...(v.date ? { description: v.date.slice(0, 10) } : {}),
                  }))}
                />
                <Button
                  variant="secondary"
                  size="md"
                  onClick={handleInstallVersion}
                  disabled={!selectedVersion || isInstallingVersion}
                >
                  {isInstallingVersion ? <><Spinner />{t("settings.about.install")}</> : t("settings.about.install")}
                </Button>
              </div>
            </SettingsRow>
          )}
          {selfUpdates && updateChecker.isReadyToInstall && updateChecker.updateInfo?.latestVersion && (
            <SettingsRow label={t("settings.about.updateReady")}>
              <Button
                variant="primary"
                size="md"
                onClick={updateChecker.installUpdate}
              >
                {t("settings.about.restartToUpdate", { version: updateChecker.updateInfo.latestVersion })}
              </Button>
            </SettingsRow>
          )}
          {/* The install guide (opens the bundled page) and the download page (DSK-09). The download page lists the
              standard edition's installers, so a TAA build does not link it; nor does an app whose versions the
              organization installs. */}
          <SettingsRow
            label={showsDownloadPage ? t("settings.about.installAndDownload") : t("settings.about.installGuide")}
            description={showsDownloadPage ? t("settings.about.installAndDownloadDesc") : t("settings.about.installGuideDesc")}
          >
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="md"
                onClick={() => {
                  // The guide opens in the app's preview, which Settings would cover: close Settings first
                  closeSettings()
                  void window.electronAPI.openUrl(getDocPageUrl(INSTALLING_PAGE))
                }}
              >
                {t("settings.about.installGuide")}
              </Button>
              {showsDownloadPage && (
                <Button variant="secondary" size="md" onClick={() => { void window.electronAPI.openUrl(getNexgileDownloadUrl()) }}>
                  {t("settings.about.downloadPage")}
                </Button>
              )}
            </div>
          </SettingsRow>
          <ArtifactKitLicences />
          {/* Opens the licences folder of the app installed on this computer (DSK-14) */}
          {localFolders && <OpenSourceNotices />}
        </SettingsCard>
      </SettingsSection>
    </SettingsPage>
  )
}
