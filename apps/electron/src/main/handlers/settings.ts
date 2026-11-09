import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { KeybindingChange } from '@nexgile/shared/keybindings'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from './handler-deps'
import {
  getKeybindingsState,
  onKeybindingsChanged,
  refreshKeybindings,
  startKeybindingsWatcher,
} from '../keybindings'
import { EDITOR_SETTINGS_CHANNELS, registerEditorSettingsHandlers } from './editor-settings'
import { EXTENSIONS_CHANNELS, registerExtensionsHandlers } from './extensions'

export const GUI_HANDLED_CHANNELS = [
  RPC_CHANNELS.power.SET_KEEP_AWAKE,
  RPC_CHANNELS.settings.SET_NETWORK_PROXY,
  RPC_CHANNELS.privacy.GET_CRASH_REPORTING,
  RPC_CHANNELS.privacy.SET_CRASH_REPORTING,
  RPC_CHANNELS.privacy.GET_CREDENTIAL_STORAGE,
  RPC_CHANNELS.sandbox.GET_SETTINGS,
  RPC_CHANNELS.sandbox.SET_SETTINGS,
  RPC_CHANNELS.sandbox.GET_STATUS,
  RPC_CHANNELS.tools.GET_ALLOW_REMOTE_EVALUATE,
  RPC_CHANNELS.tools.SET_ALLOW_REMOTE_EVALUATE,
  RPC_CHANNELS.background.GET_SETTINGS,
  RPC_CHANNELS.background.SET_SETTINGS,
  RPC_CHANNELS.settings.SET_BROWSER_SITE_POLICY,
  RPC_CHANNELS.keybindings.GET,
  RPC_CHANNELS.keybindings.UPDATE,
  RPC_CHANNELS.keybindings.RESET_ALL,
  RPC_CHANNELS.keybindings.OPEN_FILE,
  ...EDITOR_SETTINGS_CHANNELS,
  ...EXTENSIONS_CHANNELS,
] as const

function parseKeybindingChange(change: unknown): KeybindingChange {
  const value = change as Partial<{ kind: string; key: unknown; defaultKey: unknown }> | null
  if (value?.kind === 'set' && typeof value.key === 'string') return { kind: 'set', key: value.key }
  if (value?.kind === 'unbind') {
    return { kind: 'unbind', defaultKey: typeof value.defaultKey === 'string' ? value.defaultKey : null }
  }
  if (value?.kind === 'reset') return { kind: 'reset' }
  throw new Error('Invalid keybinding change')
}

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

  // Sandbox for agent commands (issue #11). Commands read the settings from config.json before each run.
  server.handle(RPC_CHANNELS.sandbox.GET_SETTINGS, async () => {
    const { getSandboxSettings } = await import('@nexgile/shared/config/storage')
    return getSandboxSettings()
  })

  server.handle(RPC_CHANNELS.sandbox.SET_SETTINGS, async (_ctx, patch: unknown) => {
    if (!patch || typeof patch !== 'object') throw new Error('Invalid sandbox settings')
    const { setSandboxSettings } = await import('@nexgile/shared/config/storage')
    return setSandboxSettings(patch as Record<string, unknown>)
  })

  server.handle(RPC_CHANNELS.sandbox.GET_STATUS, async (_ctx, options?: { recheck?: boolean }) => {
    const { getSandboxSettings } = await import('@nexgile/shared/config/storage')
    const { getSandboxBackend, resetSandboxBackendDetection, statusFor } = await import('@nexgile/shared/sandbox')
    if (options?.recheck) resetSandboxBackendDetection()
    return statusFor(getSandboxSettings(), await getSandboxBackend())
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

  registerKeybindingsHandlers(server)
  registerEditorSettingsHandlers(server, deps)
  registerExtensionsHandlers(server, deps)
}

// ============================================================
// Keybindings (KR-17): keybindings.json in the local config dir
// ============================================================

function registerKeybindingsHandlers(server: RpcServer): void {
  // Every window re-renders its shortcuts, and the macOS menu shows the new accelerators
  onKeybindingsChanged((state) => {
    server.push(RPC_CHANNELS.keybindings.CHANGED, { to: 'all' }, state)
    void import('../menu').then(({ rebuildMenu }) => rebuildMenu()).catch(() => {})
  })

  server.handle(RPC_CHANNELS.keybindings.GET, async () => {
    // Watch from the first read, so edits made by hand in an editor apply live
    startKeybindingsWatcher()
    return getKeybindingsState()
  })

  server.handle(RPC_CHANNELS.keybindings.UPDATE, async (_ctx, command: unknown, change: unknown) => {
    if (typeof command !== 'string' || !command.trim()) throw new Error('Invalid keybinding command')
    const { updateKeybinding } = await import('@nexgile/shared/keybindings/storage')
    return refreshKeybindings(updateKeybinding(command.trim(), parseKeybindingChange(change)))
  })

  server.handle(RPC_CHANNELS.keybindings.RESET_ALL, async () => {
    const { resetAllKeybindings } = await import('@nexgile/shared/keybindings/storage')
    return refreshKeybindings(resetAllKeybindings())
  })

  server.handle(RPC_CHANNELS.keybindings.OPEN_FILE, async () => {
    const { ensureKeybindingsFile } = await import('@nexgile/shared/keybindings/storage')
    const { shell } = await import('electron')
    const path = ensureKeybindingsFile()
    const error = await shell.openPath(path)
    if (error) throw new Error(error)
    return path
  })
}
