/**
 * @nexgile/browser-host: the agent's browser tools on headless Chromium, for cloud runners (RUN-06).
 *
 * `HeadlessBrowserPaneManager` implements server-core's `IBrowserPaneManager`, so the runner gives
 * sessions the same `browser_tool` the desktop's browser panel gives them. The page work itself is
 * server-core's `BrowserCDP` (shared with the desktop) on Playwright's CDP session. See README.md.
 */

export {
  HeadlessBrowserPaneManager,
  type HeadlessBrowserPaneManagerOptions,
  normalizeNavigationUrl,
  NAVIGATION_TIMEOUT_MS,
  NO_WINDOW_MESSAGE,
  PAGE_PARK_AFTER_MS,
  RECORDING_NOT_AVAILABLE,
  RESIZE_LIMITS,
  SWEEP_INTERVAL_MS,
  TAKEOVER_NOT_AVAILABLE,
  TEST_ACCOUNTS_NOT_AVAILABLE,
} from './manager'
export {
  type BrowserNetwork,
  type BrowserNetworkDecision,
  type BrowserRefusalReason,
  LOOPBACK_ONLY_CHROMIUM_ARGS,
  loopbackOnlyNetwork,
  NO_GATEWAY_MESSAGE,
  noNetwork,
  schemeRefusal,
} from './network'
export { CHROMIUM_IDLE_CLOSE_MS, ChromiumHost, type ChromiumHostOptions, type ChromiumLauncher, CRASH_LOOP, CrashLoopError } from './chromium'
export { checkUploadPaths, RUNNER_FILE_DIRS, type UploadRules } from './uploads'
export { DEFAULT_VIEWPORT, mainProfileFile, PROFILE_SAVE_INTERVAL_MS, profilesRoot, WORKSPACE_PROFILE } from './profiles'
export { SCREENSHOT_MAX } from './screenshots'
export { type BrowserHostLog, hostForLog, SILENT_LOG } from './log'
