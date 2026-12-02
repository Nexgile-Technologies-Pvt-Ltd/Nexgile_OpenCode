/**
 * What the web host offers the shared screens (FND-03's `HostCapabilities`), from WEB-02's
 * dispositions and the runner's channels:
 *
 * - `isMethodAvailable(name)`: `availability.ts` (browser methods always, runner methods when the
 *   runner registered their channel, hidden methods once their channel came back);
 * - `isSettingsPageAvailable(id)`: a page is offered while the method it is built on is; the
 *   pages of `HIDDEN_PAGE_METHODS` therefore come back by themselves with their channels;
 * - the flags take their web values: `osNotifications` when the browser has `Notification`, every
 *   other one off, and `providerHost` is `'cloud'` (WEB-06: the provider screens hide what a hosted runner cannot use);
 * - `browserPageView` is `'stream'` (WEB-08): the Browser panel shows the runner's browser as RUN-14's live view.
 */
import type { SettingsSubpage } from '@nexgile/app-ui/shared/settings-registry'
import type { HostCapabilities } from '@/host/types'
import type { WebHostAvailability } from './availability'
import type { WebNotificationState } from './methods/notifications'

/**
 * The settings pages the web host leaves out, each with the method its page is built on. Every
 * other page stays; Keyboard shortcuts stays read-only.
 */
export const HIDDEN_PAGE_METHODS = {
  // VS Code extensions run in the desktop app
  extensions: 'getExtensionsState',
  // The editor's settings file is the desktop editor's (RUN-13 brings language servers to the runner)
  editor: 'updateEditorSetting',
  // The browser panel's settings are the runner's browser's (WEB-08 with RUN-18)
  browser: 'browserSettings.get',
  // Office add-ins pair with the desktop app on the computer
  office: 'getOfficeState',
  // The Nexgile licence account; the cloud's sign-in is WEB-03's
  account: 'getNexgileAccountStatus',
  // The runner's logs are RUN-12's
  output: 'listOutputLogs',
  // The organisation's policies the runner applied (WEB-17); the page leaves out audit export (PLT-10's) and shows
  // OpenTelemetry only while the runner offers it
  enterprise: 'getManagedSettings',
} as const satisfies Partial<Record<SettingsSubpage, string>>

export interface WebHostCapabilityOptions {
  notificationState?: () => WebNotificationState
}

export function createWebHostCapabilities(availability: WebHostAvailability, options: WebHostCapabilityOptions = {}): HostCapabilities {
  const notificationState = options.notificationState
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
    osNotifications: notificationState ? notificationState() !== 'unsupported' : false,
    computerUse: false,
    localOAuthCallback: false,
    // Its model would come from huggingface.co: the web app requests no third-party host (WEB-10)
    localSpeechModel: false,
    // The agent runs on the workspace's runner, which cannot reach the person's computer (WEB-06)
    providerHost: 'cloud',
    // The Browser panel draws the runner's browser from RUN-14's pictures (WEB-08)
    browserPageView: 'stream',
    isMethodAvailable: name => availability.isMethodAvailable(name),
    isSettingsPageAvailable: id => {
      const method = (HIDDEN_PAGE_METHODS as Partial<Record<SettingsSubpage, string>>)[id]
      return method ? availability.isMethodAvailable(method) : true
    },
    ...(notificationState ? { notificationState } : {}),
  }
}
