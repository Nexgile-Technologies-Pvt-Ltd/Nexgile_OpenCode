import { describe, it, expect } from 'bun:test'
import type { ElectronAPI } from '../../shared/types'
import { CHANNEL_MAP } from '../channel-map'

type AnyFn = (...args: any[]) => any

type FunctionKeys<T> = {
  [K in keyof T]-?: Extract<T[K], AnyFn> extends never ? never : K
}[keyof T] & string

type BrowserPaneKeys = `browserPane.${FunctionKeys<ElectronAPI['browserPane']>}`
type BrowserCookiesKeys = `browserCookies.${FunctionKeys<ElectronAPI['browserCookies']>}`
type ChromeBrowserKeys = `chromeBrowser.${FunctionKeys<ElectronAPI['chromeBrowser']>}`
type BrowserWorkflowKeys = `browserWorkflow.${FunctionKeys<ElectronAPI['browserWorkflow']>}`
type TerminalKeys = `terminal.${FunctionKeys<ElectronAPI['terminal']>}`
type DebugKeys = `debug.${FunctionKeys<ElectronAPI['debug']>}`
type LspKeys = `lsp.${FunctionKeys<ElectronAPI['lsp']>}`
type ScreenKeys = `screen.${FunctionKeys<ElectronAPI['screen']>}`
type PhoneKeys = `phone.${FunctionKeys<ElectronAPI['phone']>}`
type ContainersKeys = `containers.${FunctionKeys<ElectronAPI['containers']>}`
type SideServicesKeys = `sideServices.${FunctionKeys<ElectronAPI['sideServices']>}`
type BrowserSettingsKeys = `browserSettings.${FunctionKeys<ElectronAPI['browserSettings']>}`
type ThreadsKeys = `threads.${FunctionKeys<ElectronAPI['threads']>}`

// Methods excluded from CHANNEL_MAP because they are implemented directly in the preload
// (no IPC round-trip to the main process). Each reads local state or orchestrates client-side.
type ApiToChannelMapKeys = Exclude<
  FunctionKeys<ElectronAPI>,
  | 'performOAuth'
  | 'submitOAuthCode' // hands a pasted code to performOAuth's running sign-in in the preload
  | 'getTransportConnectionState'
  | 'getRuntimeEnvironment'
  | 'revealSessionPopup' // direct IPC from the preload to the native popup window
  | 'showBrowserPanelMenu' // direct IPC to the native menu in this app window
  | 'setConfirmDialogHandler' // the page's own confirmation dialog, kept in the preload
  | 'setFolderDialogHandler' // the browser host's folder dialog, kept in the page
  | 'onTransportConnectionStateChanged'
  | 'reconnectTransport'
  | 'getActiveCloudWorkspace' // HND-05: the routed client's own state, no IPC
  | 'getActiveCloudMember' // HND-05: the person of the routed client's connection, no IPC
  | 'onActiveCloudWorkspaceChanged' // HND-05: the routed client's own listener, no IPC
  | 'isChannelAvailable'
  | 'getSystemWarnings' // reads env var set at startup — no IPC needed
  | 'getWindowVibrancy' // reads a launch argument set by window-manager — no IPC needed
  | 'removeWorkspace' // direct IPC to main process — modifies local config
  | 'getDefaultZoomLevel' // direct IPC to main process — per-device zoom preference
  | 'setDefaultZoomLevel' // direct IPC to main process — saves and applies the default zoom
  | 'transferSessionToWorkspace' // direct IPC to main process — orchestrated local transfer
  | 'onTransferProgress' // direct IPC listener — transfer progress
  | 'changeLanguage' // direct IPC to main process — syncs i18n language
  | 'getFilePath' // renderer-local — webUtils.getPathForFile, no IPC round-trip
> | BrowserPaneKeys | BrowserCookiesKeys | ChromeBrowserKeys | BrowserWorkflowKeys | TerminalKeys | DebugKeys | LspKeys | ScreenKeys | PhoneKeys | ContainersKeys | SideServicesKeys | BrowserSettingsKeys | ThreadsKeys
type ChannelMapKeys = keyof typeof CHANNEL_MAP & string

type AssertNever<T extends never> = true

// Compile-time guardrails: if these fail, CHANNEL_MAP and ElectronAPI drifted.
const _missingFromMap: AssertNever<Exclude<ApiToChannelMapKeys, ChannelMapKeys>> = true
const _extraInMap: AssertNever<Exclude<ChannelMapKeys, ApiToChannelMapKeys>> = true

void _missingFromMap
void _extraInMap

describe('CHANNEL_MAP runtime contract', () => {
  it('has valid entry kinds and channels', () => {
    for (const [method, entry] of Object.entries(CHANNEL_MAP)) {
      expect(typeof method).toBe('string')
      expect(entry.type === 'invoke' || entry.type === 'listener').toBe(true)
      expect(typeof entry.channel).toBe('string')
      expect(entry.channel.length).toBeGreaterThan(0)

      if (entry.type === 'listener') {
        expect((entry as any).transform).toBeUndefined()
      }
    }
  })

  it('contains at least one listener and one invoke entry', () => {
    const values = Object.values(CHANNEL_MAP)
    expect(values.some((entry) => entry.type === 'listener')).toBe(true)
    expect(values.some((entry) => entry.type === 'invoke')).toBe(true)
  })
})
