import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from './handler-deps'

export const GUI_HANDLED_CHANNELS = [
  RPC_CHANNELS.power.SET_KEEP_AWAKE,
  RPC_CHANNELS.settings.SET_NETWORK_PROXY,
  RPC_CHANNELS.privacy.GET_CRASH_REPORTING,
  RPC_CHANNELS.privacy.SET_CRASH_REPORTING,
  RPC_CHANNELS.privacy.GET_CREDENTIAL_STORAGE,
  RPC_CHANNELS.tools.GET_ALLOW_REMOTE_EVALUATE,
  RPC_CHANNELS.tools.SET_ALLOW_REMOTE_EVALUATE,
  RPC_CHANNELS.background.GET_SETTINGS,
  RPC_CHANNELS.background.SET_SETTINGS,
  RPC_CHANNELS.settings.SET_BROWSER_SITE_POLICY,
] as const

// ============================================================
// GUI-only settings (require Electron-specific APIs)
// ============================================================

export function registerSettingsGuiHandlers(server: RpcServer, deps: HandlerDeps): void {
  // Set keep awake while running setting (requires Electron power-manager)
  server.handle(RPC_CHANNELS.power.SET_KEEP_AWAKE, async (_ctx, enabled: boolean) => {
    const { setKeepAwakeWhileRunning } = await import('@nexgile/shared/config/storage')
    const { setKeepAwakeSetting } = await import('../power-manager')
    // Save to config
    setKeepAwakeWhileRunning(enabled)
    // Update the power manager's cached value and power state
    setKeepAwakeSetting(enabled)
  })

  // Crash reporting consent (the Sentry client and its transport gate live in this process)
  server.handle(RPC_CHANNELS.privacy.GET_CRASH_REPORTING, async () => {
    const { getCrashReportingStatus } = await import('../crash-reporting')
    return getCrashReportingStatus()
  })

  server.handle(RPC_CHANNELS.privacy.SET_CRASH_REPORTING, async (_ctx, consent: 'granted' | 'denied') => {
    if (consent !== 'granted' && consent !== 'denied') {
      throw new Error(`Invalid crash reporting consent: ${String(consent)}`)
    }
    const { setConsent, getCrashReportingStatus } = await import('../crash-reporting')
    setConsent(consent)
    return getCrashReportingStatus()
  })

  // How saved credentials are protected (OS keychain via safeStorage lives in this process)
  server.handle(RPC_CHANNELS.privacy.GET_CREDENTIAL_STORAGE, async () => {
    const { getCredentialManager } = await import('@nexgile/shared/credentials')
    return getCredentialManager().getProtectionStatus()
  })

  // Remote agents running JavaScript in this client's browser (checked in browser-pane-manager/capabilities.ts)
  server.handle(RPC_CHANNELS.tools.GET_ALLOW_REMOTE_EVALUATE, async () => {
    const { getAllowRemoteEvaluate } = await import('@nexgile/shared/config/storage')
    return getAllowRemoteEvaluate()
  })

  server.handle(RPC_CHANNELS.tools.SET_ALLOW_REMOTE_EVALUATE, async (_ctx, allowed: boolean) => {
    const { setAllowRemoteEvaluate } = await import('@nexgile/shared/config/storage')
    setAllowRemoteEvaluate(allowed === true)
  })

  // Set network proxy settings (requires Electron session proxy)
  server.handle(RPC_CHANNELS.settings.SET_NETWORK_PROXY, async (_ctx, settings: import('@nexgile/shared/config/types').NetworkProxySettings) => {
    const { updateConfiguredProxySettings } = await import('../network-proxy')
    await updateConfiguredProxySettings(settings)
  })

  // Background running: tray, launch at login (OS login items / XDG autostart), schedules
  server.handle(RPC_CHANNELS.background.GET_SETTINGS, async () => {
    const { getBackgroundSettings } = await import('../background')
    return getBackgroundSettings()
  })

  server.handle(RPC_CHANNELS.background.SET_SETTINGS, async (_ctx, patch: Partial<import('@nexgile/shared/config/types').BackgroundSettings>) => {
    const { setBackgroundSettings } = await import('../background')
    return setBackgroundSettings(patch ?? {})
  })

  // Save the built-in browser's site allow-list / block-list (issue #16) and apply it to the
  // browser session right away. Rejects, saving nothing, when an entry is not a valid pattern.
  server.handle(RPC_CHANNELS.settings.SET_BROWSER_SITE_POLICY, async (_ctx, policy: import('@nexgile/shared/config/browser-site-policy').BrowserSitePolicy) => {
    const { setBrowserSitePolicy } = await import('@nexgile/shared/config/storage')
    const saved = setBrowserSitePolicy(policy)
    deps.browserPaneManager?.setSitePolicy(saved)
    return saved
  })
}
