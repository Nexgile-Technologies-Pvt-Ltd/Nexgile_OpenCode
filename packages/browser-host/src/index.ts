/**
 * @nexgile/browser-host: the agent's browser tools on headless Chromium, for cloud runners (RUN-06).
 *
 * `HeadlessBrowserPaneManager` implements server-core's `IBrowserPaneManager`, so the runner gives
 * sessions the same `browser_tool` the desktop's browser panel gives them. The page work itself is
 * server-core's `BrowserCDP` (shared with the desktop) on Playwright's CDP session. See README.md.
 */

export {
  BROWSER_LIMITS,
  BROWSER_SWITCHED_OFF,
  type BrowserLimits,
  HeadlessBrowserPaneManager,
  type HeadlessBrowserPaneManagerOptions,
  normalizeNavigationUrl,
  NAVIGATION_TIMEOUT_MS,
  NO_WINDOW_MESSAGE,
  PAGE_PARK_AFTER_MS,
  RESIZE_LIMITS,
  SWEEP_INTERVAL_MS,
  SWITCH_CHECK_INTERVAL_MS,
} from './manager'
export {
  type BrowserSecretStore,
  notInCloudError,
  NOTHING_TYPED,
  projectEnvMissingError,
  redactingLog,
  secretNotSetError,
  secretsLockedError,
  slashKeyError,
  type SecretTypedEvent,
  type SecretTypeResult,
  STORED_BROWSER_SECRETS,
  TestAccounts,
  TYPED_VALUES_KEPT,
} from './secrets'
export {
  BrowserRecordings,
  type BrowserRecordingEvent,
  type BrowserRecordingResultCode,
  describeRecording,
  GIF_MAX,
  openRecorderPage,
  type RecorderPage,
  recordingClock,
  recordingFileName,
  RECORDING_LIMITS,
  recordingRunningError,
  type RecordingHost,
  stoppedOnItsOwn,
  VIDEO_MAX,
} from './recording'
export { BrowserFilms, type FilmHost } from './film/film'
export { openFilmPage, type FilmPage } from './film/page'
export { BrowserTracing, type BrowserTraceLog, type SavedTrace, TRACE_KEPT, TRACE_SHOT_MAX, type TracingHost } from './tracing'
export {
  type BrowserSignInAction,
  exportSignIn,
  FILE_NOT_APPROVED,
  NOT_ON_ENVIRONMENT,
  nothingToSave,
  productionNeverSaved,
  RESTORED_STORAGE_MARK,
  restoreStorageScript,
  type SavedSignInState,
  SignIns,
  type SignInStore,
  STORED_SIGN_INS,
} from './sign-ins'
export { SharedSignIns, type HeldSignIn, type SharedAnswer, type SharedPlace, type SharedSignInsHost, type SharedSignInsPlatform, type SharedTestAccount } from './shared-sign-ins'
export {
  type BrowserLocalAnswer,
  type BrowserNetwork,
  type BrowserNetworkDecision,
  type BrowserRefusalReason,
  type BrowserRequestFacts,
  type BrowserRequestScreen,
  gatewayRefusal,
  LOOPBACK_ONLY_CHROMIUM_ARGS,
  loopbackOnlyNetwork,
  NO_GATEWAY_MESSAGE,
  noNetwork,
  proxiedNetwork,
  type ProxiedNetworkOptions,
  schemeRefusal,
} from './network'
export { BrowserSitePolicyCheck, NO_SITE_RULES, type SitePolicySource, storedSitePolicySource } from './site-policy'
export {
  BrowserMetrics,
  type BrowserMetricsSnapshot,
  CALL_SECONDS_BUCKETS,
  instrumentBrowserManager,
  percentile,
} from './metrics'
export { bundledChromiumVersion, CHROMIUM_IDLE_CLOSE_MS, ChromiumHost, type ChromiumHostOptions, type ChromiumLauncher, CRASH_LOOP, CrashLoopError, keepBunChildPipes } from './chromium'
export { checkUploadPaths, RUNNER_FILE_DIRS, type UploadRules } from './uploads'
export { DEFAULT_VIEWPORT, mainProfileFile, PROFILE_SAVE_INTERVAL_MS, profilesRoot, WORKSPACE_PROFILE } from './profiles'
export { SCREENSHOT_MAX } from './screenshots'
export { type BrowserHostLog, hostForLog, SILENT_LOG } from './log'
export { BrowserLiveView, type BrowserLiveViewOptions, type FrameShape, jpegSize, type LiveViewClock, type LiveViewMetrics, type LiveViewSource } from './live-view'
export { applyInput, cdpCommandFor, checkInput, type CheckedInput, InputQueue, InputRate, type InputGeometry, type InputTarget } from './panel-input'
export {
  type SealedJob,
  type SealedJobKind,
  type SealedLimits,
  type SealedLoad,
  SEALED_BROWSER_DID_NOT_START,
  SEALED_CHROMIUM_ARGS,
  SEALED_DEAD_PROXY,
  SEALED_LIMITS,
  SEALED_ORIGIN,
  SEALED_PAGE_POLICY,
  SealedBusyError,
  SealedPage,
  type SealedPageOptions,
  SealedPageLost,
  SealedPages,
  type SealedPagesOptions,
  type SealedPagesStats,
} from './sealed'
export { type BrowserRenderCheckRequest, createBrowserRenderChecker, RENDER_CHECK_BUSY, runBrowserRenderCheck } from './render-check'
export {
  captureHtmlToJpeg,
  createBrowserThumbnailCapture,
  THUMBNAIL_CAPTURE_TIMEOUT_MS,
  THUMBNAIL_SETTLE_MS,
  type ThumbnailCaptureHostOptions,
} from './thumbnail-capture'
export {
  type BrowserExportHostOptions,
  canvasSize,
  createBrowserExportHost,
  createBrowserVisualExporter,
  EXPORT_DRAW_TIMEOUT_MS,
  EXPORT_MAX_CANVAS_SIDE,
  EXPORT_PRINT_TIMEOUT_MS,
  EXPORT_PRINT_VIEWPORT,
  notPrintedText,
  printHtmlToPdf,
  type VisualExportHost,
} from './export-host'
export { pageWorkflowContents, type PageWorkflowContents, WORKFLOW_WORLD_PREFIX } from './workflow-contents'
