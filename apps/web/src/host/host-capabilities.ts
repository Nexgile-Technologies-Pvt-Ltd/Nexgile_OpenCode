/**
 * What the web host offers the shared screens (FND-03's `HostCapabilities`), as a boot
 * placeholder (WEB-01): every flag off, every method and settings page offered. WEB-02 replaces
 * the body with values from its disposition table and keeps this function's name; WEB-05, WEB-06
 * and WEB-08 add the fields they add to `HostCapabilities`.
 */
import type { HostCapabilities } from '@/host/types'
import type { WsRpcClient } from '@nexgile/app-ui/transport/client'

export function createWebHostCapabilities(_client: WsRpcClient): HostCapabilities {
  return {
    kind: 'web',
    localFolders: false,
    nativeDialogs: false,
    browserPane: false,
    terminal: false,
    languageServers: false,
    debugger: false,
    editorExtensions: false,
    officeAddins: false,
    windowControls: false,
    appUpdates: false,
    osNotifications: false,
    computerUse: false,
    localOAuthCallback: false,
    isMethodAvailable: () => true,
    isSettingsPageAvailable: () => true,
  }
}
