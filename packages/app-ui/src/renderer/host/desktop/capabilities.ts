/**
 * The desktop host's capabilities (FND-03): the desktop app offers everything, so every flag is
 * true and no settings page is hidden. A flag added to `HostCapabilities` gets its desktop value
 * here. The one kind of method it leaves out is the live view of a cloud browser (WEB-08): its
 * Browser panel is a real browser view (`browserPageView: 'native'`), and its main process answers
 * none of RUN-14's live view channels.
 *
 * HND-05 (#470): while the window shows a cloud workspace (`getActiveCloudWorkspace()`), a method is offered only
 * when its channel stays on this computer (LOCAL_ONLY but the terminal's) or RUN-10's table offers it on the runner, the same rule the
 * routed client sends calls by; the flags about this computer's files, editors and sign-in callbacks are off, and the
 * agent runs in the cloud (`providerHost: 'cloud'`). The list is derived from the table, never written here.
 */
import type { CloudWorkspaceTarget } from '@nexgile/core/types'
import { isAvailableOnRunner } from '@nexgile/shared/protocol/cloud-availability'
import { CHANNEL_MAP } from '../../../transport/channel-map'
import { staysLocal } from '../../../transport/routed-client'
import type { FilesPlatform, HostCapabilities, HostMethodName } from '../types'

/**
 * The client methods of RUN-14's live view, which the web app's Browser panel draws a runner's
 * browser with (`LiveBrowserView`), of a cloud workspace's screen (MCH-7, `ScreenPanel`), of its phones (MCH-8, `PhonePanel`), and of its Docker and system packages (MCH-5); unavailable on the desktop.
 */
export const CLOUD_LIVE_VIEW_METHODS: ReadonlySet<HostMethodName> = new Set<HostMethodName>([
  'browserPane.watch',
  'browserPane.unwatch',
  'browserPane.frameAck',
  'browserPane.input',
  'browserPane.setViewSize',
  'browserPane.onFrame',
  'phone.state',
  'phone.start',
  'phone.stop',
  'phone.takeover',
  'phone.do',
  'phone.watch',
  'phone.unwatch',
  'phone.frameAck',
  'phone.input',
  'phone.onStateChanged',
  'phone.onFrame',
  'screen.state',
  'screen.start',
  'screen.stop',
  'screen.takeover',
  'screen.setSize',
  'screen.copy',
  'screen.watch',
  'screen.unwatch',
  'screen.frameAck',
  'screen.input',
  'screen.onStateChanged',
  'screen.onThreadStateChanged',
  'screen.onFrame',
  'containers.state',
  'containers.setOn',
  'containers.reset',
  'containers.addPackages',
  'containers.removePackages',
  'containers.resetPackages',
  'containers.onStateChanged',
])

export const DESKTOP_CAPABILITIES: HostCapabilities = Object.freeze({
  kind: 'desktop',
  localFolders: true,
  nativeDialogs: true,
  browserPane: true,
  terminal: true,
  languageServers: true,
  debugger: true,
  editorExtensions: true,
  officeAddins: true,
  windowControls: true,
  appUpdates: true,
  osNotifications: true,
  computerUse: true,
  localOAuthCallback: true,
  localSpeechModel: true,
  providerHost: 'desktop',
  browserPageView: 'native',
  isMethodAvailable: (name: HostMethodName) => !CLOUD_LIVE_VIEW_METHODS.has(name),
  isSettingsPageAvailable: () => true,
})

/**
 * Whether a cloud workspace offers a client method (HND-05): its channel stays local or the runner offers it. A method
 * the preload answers itself (no channel in CHANNEL_MAP) is offered.
 */
export function isMethodOfferedInCloud(name: HostMethodName): boolean {
  const entry = (CHANNEL_MAP as Record<string, { channel: string } | undefined>)[name]
  if (!entry) return true
  return staysLocal(entry.channel) || isAvailableOnRunner(entry.channel)
}

/** The desktop's capabilities, which follow the window's workspace: every one for a local workspace (HND-05). */
export function createDesktopCapabilities(activeCloud: () => CloudWorkspaceTarget | null | undefined): HostCapabilities {
  const local = (flag: boolean) => (activeCloud() ? false : flag)
  return Object.freeze({
    kind: 'desktop',
    get localFolders() { return local(true) },
    get nativeDialogs() { return local(true) },
    browserPane: true,
    get terminal() { return activeCloud() ? isAvailableOnRunner('terminal:open') : true },
    get languageServers() { return local(true) },
    get debugger() { return local(true) },
    get editorExtensions() { return local(true) },
    get officeAddins() { return local(true) },
    windowControls: true,
    appUpdates: true,
    osNotifications: true,
    get computerUse() { return local(true) },
    get localOAuthCallback() { return local(true) },
    localSpeechModel: true,
    get providerHost() { return activeCloud() ? 'cloud' as const : 'desktop' as const },
    browserPageView: 'native',
    isMethodAvailable: (name: HostMethodName) => !CLOUD_LIVE_VIEW_METHODS.has(name) && (!activeCloud() || isMethodOfferedInCloud(name)),
    isSettingsPageAvailable: () => true,
  } satisfies HostCapabilities)
}

/**
 * Where the desktop app's files live: the computer it runs on. `navigator.platform` read the way
 * `isWindows` in lib/platform.ts reads it ("Win32" → win32; "MacIntel", "Linux x86_64" → posix).
 */
export function desktopFilesPlatform(
  // Read when the host is created, not once when lib/platform.ts loads, so a test can set it
  // eslint-disable-next-line craft-platform/no-direct-platform-check -- the same check as isWindows, read later
  platform: string | undefined = typeof navigator !== 'undefined' ? navigator.platform : undefined,
): FilesPlatform {
  return platform?.toLowerCase().includes('win') ? 'win32' : 'posix'
}
