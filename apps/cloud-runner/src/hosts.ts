/**
 * The runner's host hooks (RUN-10 step 7): what the desktop main process installs into server-core
 * (`apps/electron/src/main/index.ts`), and what the runner does instead. Every hook is either installed
 * here or named with the issue that installs it (`RUNNER_HOSTS`, also the table in README.md).
 */
import type { PlatformServices } from '@nexgile/server-core/runtime'
import type { setSessionRuntimeHooks } from '@nexgile/server-core/sessions'

export interface RunnerHost {
  /** The desktop's hook or setter. */
  hook: string
  /** `installed` here, or the issue that installs it, or `not installed` (the feature is not offered). */
  runner: 'installed' | 'not installed' | `RUN-${string}`
  note: string
}

export const RUNNER_HOSTS: readonly RunnerHost[] = [
  { hook: 'updateBadgeCount', runner: 'installed', note: 'No-op: a runner has no dock badge.' },
  { hook: 'threadsFocus', runner: 'installed', note: 'Returns `{ focused: false, clientId: null }`, so no notice is dropped; WEB-15 avoids double alerts in the browser.' },
  { hook: 'captureException', runner: 'installed', note: 'The platform\'s `captureError` (a log line) until RUN-12.' },
  { hook: 'keepThreadsAwake', runner: 'installed', note: '`null`: the setting says "Not available on this computer"; RUN-08 keeps a working runner awake.' },
  { hook: 'onSessionStarted, onSessionStopped', runner: 'RUN-08', note: 'The activity tracker for idle stop.' },
  { hook: 'notifyThreads', runner: 'RUN-08', note: 'Runner events to PLT-15, turned into notifications by PLT-12 and shown by WEB-15.' },
  { hook: 'setBrowserPaneManager, setProjectFolderResolver', runner: 'installed', note: 'The agent\'s browser on headless Chromium (RUN-06): `browser.ts`, set up by index.ts, with the project folder from the session\'s workspace.' },
  { hook: 'setChromeBrowserBridge, setBrowserPaneFnsOverride, setComputerUseHost, setArtifactWebHost', runner: 'not installed', note: 'The person\'s Chrome, computer use and the desktop\'s artifact web host are not offered.' },
  { hook: 'setPageThumbnailer, setArtifactThumbnailer, setArtifactVisualExporter, setArtifactRenderChecker', runner: 'RUN-15', note: 'Until then thumbnails are missing and the render check and visual exports answer unavailable.' },
  { hook: 'setOsSecretProtector', runner: 'installed', note: 'The cloud secret protector (RUN-04), registered by index.ts before the engine reads the store.' },
]

type HookSetter = typeof setSessionRuntimeHooks

/**
 * Installs the hooks marked `installed`. `setHooks` is server-core's `setSessionRuntimeHooks` (passed
 * in, so this module loads nothing of the engine before the runner's config folder is set).
 */
export function installRunnerHosts(_sessionManager: unknown, platform: PlatformServices, setHooks: HookSetter): void {
  setHooks({
    updateBadgeCount: () => {},
    threadsFocus: () => ({ focused: false, clientId: null }),
    keepThreadsAwake: null,
    captureException: (error) => {
      const err = error instanceof Error ? error : new Error(String(error))
      platform.captureError?.(err)
    },
  })
}
