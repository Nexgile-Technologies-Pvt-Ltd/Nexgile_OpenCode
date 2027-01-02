// Copy the earlier config dir (~/.nexgile or ~/.craft-agent -> ~/.nexgile-opencode) and Electron
// userData dir (@craft-agent/electron -> @nexgile/electron) before any other
// module reads or creates them. Must stay the first import.
import { legacyConfigMigrationResult, legacyUserDataMigrationResult } from './legacy-config-migration'
// Before the library of the Claude program, which changes how Windows finds a program: a person's terminal is as it was
import '@nexgile/shared/sandbox/own-system'

// Load user's shell environment first (before other imports that may use env)
// This ensures tools like Homebrew, nvm, etc. are available to the agent
import { loadShellEnv } from './shell-env'
loadShellEnv()

import { app, BrowserWindow, dialog, ipcMain, nativeImage, nativeTheme, powerMonitor, session, shell } from 'electron'
import { applyAppChromiumFeatures } from './chromium-features'
import { limitPermissionsOfFrames } from './frame-permissions'
import { randomUUID } from 'crypto'
import { homedir, userInfo } from 'os'
import * as Sentry from '@sentry/electron/main'
import { redactEventInPlace, redactSensitiveHeadersInPlace, redactSensitiveKeysInPlace, type EventRedactionContext } from '@nexgile/shared/utils'

import {
  buildCrashReportTags,
  consentGatedTransport,
  dropBreadcrumbsBeforeConsent,
  endCrashReportingSession,
  getCrashReportingDsn,
  readLinuxPackageType,
  refreshCrashReportTags,
  setCrashReportUserSink,
} from './crash-reporting'
import { rememberPick, withStartFolder } from './dialog-start-folder'

// Initialize Sentry error tracking as early as possible after app import.
// Crash reports go to Nexgile's own Sentry project (NEXGILE_SENTRY_DSN, baked in at
// build time via esbuild --define) and are opt-in: the transport drops every envelope
// until the user agrees in the consent prompt or Settings > App (issue #8, crash-reporting.ts).
// Release builds upload the source maps of main.cjs, the preloads and the renderer with debug IDs
// (scripts/build/sentry-sourcemaps.ts, DSK-08), so stack traces show the original files.
const sentryDsn = getCrashReportingDsn()
// DSK-08: who the app runs as, removed from every report (redactEventInPlace)
const crashRedaction: EventRedactionContext = {
  home: homedir(),
  userName: (() => { try { return userInfo().username } catch { return undefined } })(),
  caseInsensitive: process.platform !== 'linux',
}
// DSK-08: reads the tags again for each report, once config can be read (set where the tags are first set below)
let currentCrashReportTags: (() => Record<string, string>) | null = null
Sentry.init({
  dsn: sentryDsn,
  environment: app.isPackaged ? 'production' : 'development',
  release: app.getVersion(),
  // No DSN in this build: the SDK stays off entirely.
  enabled: !!sentryDsn,
  // Every envelope (events, renderer errors, minidumps, sessions) passes this gate.
  transport: consentGatedTransport(Sentry.makeElectronOfflineTransport()),

  // Scrub sensitive data before sending to Sentry.
  // Shared logic in @nexgile/shared/utils redaction.ts (also used by the
  // renderer hook and the Pages action audit log) — keep semantics there.
  beforeSend(event) {
    // Scrub request headers (authorization, cookies)
    if (event.request?.headers) {
      redactSensitiveHeadersInPlace(event.request.headers)
    }

    // Activity from before the user opted in is not sent
    dropBreadcrumbsBeforeConsent(event)

    // Scrub breadcrumb data that may contain sensitive values
    if (event.breadcrumbs) {
      for (const breadcrumb of event.breadcrumbs) {
        if (breadcrumb.data) {
          redactSensitiveKeysInPlace(breadcrumb.data)
        }
      }
    }

    // DSK-08: the connection as it is now; onboarding and Settings change it after the tags were set
    refreshCrashReportTags(event, currentCrashReportTags)

    // DSK-08: the home folder, the user name, credentials in text and the person's words, everywhere
    // in the event (renderer events pass here too, after the renderer's own redaction)
    return redactEventInPlace(event, crashRedaction)
  },
})

// Initialize i18n for main process (menus, dialogs, etc.)
//
// The main-process i18n instance has no detection plugin (no localStorage in Node)
// — it always starts at `fallbackLng: 'en'`. We hydrate it here from the persisted
// `uiLanguage` preference, which is maintained by the `i18n:changeLanguage` IPC
// handler whenever the user changes Appearance → Language. Without this, the
// renderer would restore its language from localStorage on every restart while
// the main process silently stayed at English — breaking session title language,
// the system prompt's "Preferred language" line, and the native menu.
import { setupI18n, i18n, SUPPORTED_LANGUAGE_CODES, type LanguageCode } from '@nexgile/shared/i18n'
import { bestLanguage } from '@nexgile/shared/i18n/app-languages'
import { getPersistedUiLanguage, setPersistedUiLanguage } from '@nexgile/shared/config'
import { editionSentinel, NEXGILE_EDITION } from '@nexgile/shared/config/taa'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { ChromeBrowserBridge, defaultExtensionInstallDir } from './chrome-extension'
import { setChromeBrowserBridge } from './chrome-extension/instance'
import { registerDefaultZoomIpc } from './zoom'
setupI18n()
const persistedUiLanguage = getPersistedUiLanguage()
if (persistedUiLanguage) {
  void i18n.changeLanguage(persistedUiLanguage)
}
// Note: deferred startup log lives below where mainLog is available (after log.initialize()).

// DSK-08: the Sentry user is the install's random crash report ID, made when the user agrees and
// shown in Settings > App > Privacy (crash-reporting.ts); nothing derived from the machine.
setCrashReportUserSink(id => Sentry.setUser(id ? { id } : null))
// Tags known before config is read: a crash at startup still says which build it was
const crashReportPlatform = { edition: NEXGILE_EDITION, arch: process.arch, platform: process.platform, packageType: process.platform === 'linux' ? readLinuxPackageType(process.resourcesPath) : undefined }
Sentry.setTags(buildCrashReportTags(crashReportPlatform))

import { join } from 'path'
import { existsSync } from 'fs'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { SessionManager, setSessionPlatform, setSessionRuntimeHooks, watchRestingAgents } from '@nexgile/server-core/sessions'
import { PageThumbnailer } from './page-thumbnailer'
import { ArtifactThumbnailer } from './artifact-thumbnailer'
import { ThumbnailQueue } from './thumbnail-queue'
import { captureHtmlToJpeg } from './thumbnail-capture'
import { stopLookBack } from '@nexgile/server-core/handlers/rpc/look-back'
import { stopMemoryTidy } from '@nexgile/server-core/handlers/rpc/memory-tidy'
import { notifyArtifactThumbnail, notifyPagePoster, setArtifactRenderChecker, setArtifactThumbnailer, setArtifactVisualExporter } from '@nexgile/server-core/handlers/rpc/artifacts'
import { registerAllRpcHandlers } from './handlers/index'
import { closeAllTerminals, withTerminalCleanup } from './terminal'
import { withWindowlessNotifications } from './windowless-notifications'
import { cleanupRpcClientResources } from '@nexgile/server-core/handlers/rpc'
import { stopAllDebugSessions } from './debug'
import { startCodeGraphs, stopCodeGraphs } from './code-graph'
import { releaseLanguageClient, stopAllLanguageServers } from './lsp'
import type { PlatformServices } from '../runtime/platform'
import { createElectronPlatform } from './platform'
import type { HandlerDeps } from './handlers/handler-deps'
import { bootstrapServer, publishEndpoint, releaseServerLock, withdrawEndpoint } from '@nexgile/server-core/bootstrap'
import { startInPlaceOfTerminalEngine } from './terminal-engine'
import { getCredentialManager } from '@nexgile/shared/credentials'
import { initModelRefreshService, getModelRefreshService, setFetcherPlatform } from '@nexgile/server-core/model-fetchers'
import { setSearchPlatform, setImageProcessor } from '@nexgile/server-core/services'
import { createApplicationMenu, registerBrowserPanelMenu } from './menu'
import { powerShellModuleAnalysisCachePath } from './terminal/shell'
import { WindowManager } from './window-manager'
import { keepWindowStateSaved, loadWindowState, saveWindowState, type WindowState } from './window-state'
import { getWorkspaces, getWorkspaceByNameOrId, loadStoredConfig, addWorkspace, saveConfig } from '@nexgile/shared/config'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import { getDefaultWorkspacesDir } from '@nexgile/shared/workspaces'
import { initializeDocs } from '@nexgile/shared/docs'
import { initializeReleaseNotes } from '@nexgile/shared/release-notes'
import { ensureDefaultPermissions } from '@nexgile/shared/agent/permissions-config'
import { ensureToolIcons, ensurePresetThemes } from '@nexgile/shared/config'
import { setBundledAssetsRoot } from '@nexgile/shared/utils'
import { noteLeftBehind } from '@nexgile/shared/utils/broken-files'
import { initializeBackendHostRuntime } from '@nexgile/shared/agent/backend'
import { setPowerShellValidatorRoot } from '@nexgile/shared/agent'
import { handleDeepLink, isSharedArtifactPath, openSharedArtifactFile } from './deep-link'
import { initBackgroundMode, onBackgroundSettingsChanged, setBackgroundSettings, shouldKeepRunningInBackground, wasLaunchedAtLogin } from './background'
import { createAppTray, destroyAppTray, refreshAppTray } from './tray'
import { FoldersForTheCloud } from './local-folders'
import { getSchedulesPaused } from '@nexgile/shared/config/storage'
import { initCrafty, type CraftyController } from './crafty'
import { BrowserPaneManager } from './browser-pane-manager'
import { OAuthFlowStore } from '@nexgile/shared/auth'
import { registerThumbnailScheme, registerThumbnailHandler } from './thumbnail-protocol'
import { registerArtifactKitHandler } from './artifact-kit-protocol'
import { registerHtmlPreviewHandler } from './html-preview-protocol'
import { createComputerUseHost } from './computer-use'
import log, { isDebugMode, mainLog, getLogFilePath, autoUpdateLog } from './logger'
import { setPerfEnabled, enableDebug, mirrorDebugTo } from '@nexgile/shared/utils'
import { registerPiModelImageInputResolver, registerPiModelResolver } from '@nexgile/shared/config'
import { getPiModelsForAuthProvider, getAllPiModels, piModelAcceptsImages } from '@nexgile/shared/config'
import { closeShownNotifications, initNotificationService, initBadgeIcon, initInstanceBadge, showFolderQuestion, showNotification, showProjectNotification, showTaskNotification, updateBadgeCount } from './notifications'
import { checkForUpdatesOnLaunch, setAutoUpdateEventSink, isUpdating, setBeforeUpdateQuitHook, setBeforeUpdateInstallHook, setInstallQuitFailedHook, setUpdateErrorReporter, beginPostUpdateSetup, finishPostUpdateSetup } from './auto-update'
import { startOutputLogBroadcast } from './diagnostics'
import { getOutputLogStore } from '@nexgile/shared/output-logs'
import type { EventSink } from '@nexgile/server-core/transport'
import { offerShippedTools } from '@nexgile/server-core/runtime/shipped-tools'
import { stripMarkdown } from '@nexgile/app-ui/shared/plain-text'
import { validateGitBashPath, checkVCRedistInstalled } from '@nexgile/server-core/services'

// Initialize electron-log for renderer process support
log.initialize()
// The debug lines of the shared packages stand in main.log too
mirrorDebugTo((line) => log.info(line))

// Report the result of the pre-rename config dir migration (it runs before the
// logger exists, see ./legacy-config-migration).
if (legacyConfigMigrationResult.status === 'failed') {
  mainLog.error('[config] legacy config dir migration failed; the old directory is untouched', legacyConfigMigrationResult)
} else if (legacyConfigMigrationResult.status === 'migrated') {
  mainLog.info('[config] migrated legacy config dir', legacyConfigMigrationResult)
  noteLeftBehind((legacyConfigMigrationResult.leftBehind ?? []).map(place => join(legacyConfigMigrationResult.from, place)))
} else {
  mainLog.info('[config] legacy config dir migration skipped', legacyConfigMigrationResult)
}
if (legacyUserDataMigrationResult.status === 'failed') {
  mainLog.error('[config] legacy userData migration failed; the old directory is untouched', legacyUserDataMigrationResult)
} else {
  mainLog.info(`[config] legacy userData migration ${legacyUserDataMigrationResult.status}`, legacyUserDataMigrationResult)
}

// PRV-07: which edition this build is (baked in at build time, never read from the environment)
mainLog.info(`[edition] ${editionSentinel}`)

// Diagnostic: report main-process i18n hydration result. We log here (not inline
// at the hydration site above) because mainLog is only available after this point.
mainLog.info('[i18n] startup hydration', {
  persistedUiLanguage: persistedUiLanguage ?? null,
  resolvedLanguageAfterHydration: i18n.resolvedLanguage ?? null,
})

// Enable debug/perf in dev mode (running from source)
if (isDebugMode) {
  process.env.NEXGILE_DEBUG = '1'
  enableDebug()
  setPerfEnabled(true)
}

// Bundle CLI tools: resolve platform-specific uv binary and wrapper scripts.
// These are available to all agent Bash sessions via NEXGILE_UV, NEXGILE_SCRIPTS env vars
// and PATH prepend. uv auto-downloads Python 3.12 on first use (~5s, then cached).
{
  // In packaged app: resources are at process.resourcesPath/app/resources/
  // In dev: resources are at __dirname/../resources/ (sibling of dist/)
  const resourcesBase = app.isPackaged
    ? join(process.resourcesPath, 'app')
    : join(__dirname, '..')
  // The document tools are in dist/resources/scripts (copied from packages/agent-resources, FND-05),
  // the same in development and in packaged builds.
  const scriptsDir = join(__dirname, 'resources', 'scripts')

  // Runtime resolver hints for shared session tools
  process.env.NEXGILE_IS_PACKAGED = app.isPackaged ? '1' : '0'
  process.env.NEXGILE_APP_ROOT = app.isPackaged ? app.getAppPath() : process.cwd()

  // The commands for documents (pdf-tool, docx-tool, …), uv and, in a packaged app, the Bun that ships with it
  const hasUv = offerShippedTools({ base: resourcesBase, scripts: scriptsDir })

  // PowerShell started by the agent or a terminal must not write its module analysis cache into
  // the project when Windows can't resolve LocalApplicationData (QA 2026-11-10 item 17).
  if (process.platform === 'win32') {
    const psCache = powerShellModuleAnalysisCachePath(process.env)
    if (psCache) process.env.PSModuleAnalysisCachePath = psCache
  }

  process.env.NEXGILE_COMMANDS_ENTRY = app.isPackaged
    ? join(app.getAppPath(), 'packages', 'craft-agents-commands', 'src', 'main.ts')
    : join(process.cwd(), 'packages', 'craft-agents-commands', 'src', 'main.ts')
  process.env.NEXGILE_CLI_ENTRY = app.isPackaged
    ? join(app.getAppPath(), 'packages', 'craft-cli', 'src', 'cli.ts')
    : join(process.cwd(), 'packages', 'craft-cli', 'src', 'cli.ts')
  process.env.NEXGILE_COMMANDS_DOC_PATH = app.isPackaged
    ? join(resourcesBase, 'resources', 'docs', 'craft-cli.md')
    : join(process.cwd(), 'packages', 'agent-resources', 'resources', 'docs', 'craft-cli.md')
  process.env.NEXGILE_CLI_DOC_PATH = process.env.NEXGILE_COMMANDS_DOC_PATH
  process.env.NEXGILE_AGENT_VERSION = app.getVersion()

  if (!hasUv) mainLog.warn('Bundled uv binary missing, CLI document tools may fail unless uv is available on PATH.', { expectedBelow: resourcesBase })

  if (isDebugMode) {
    mainLog.info('CLI tools configured:', { uvBinary: process.env.NEXGILE_UV, path: process.env.NEXGILE_TOOLS_PATH, scriptsDir })
  }
}

// Register Pi model resolver so llm-connections.ts can resolve Pi models
// without importing @earendil-works/pi-ai (which breaks the Vite renderer build)
registerPiModelResolver((piAuthProvider) =>
  piAuthProvider ? getPiModelsForAuthProvider(piAuthProvider) : getAllPiModels()
)
// Image input per the Pi catalog: computer use refuses a text-only model instead of letting it work blind
registerPiModelImageInputResolver(piModelAcceptsImages)

// Custom URL scheme for deeplinks (e.g., nexgilecode://auth-complete)
// Supports multi-instance dev: NEXGILE_DEEPLINK_SCHEME env var (nexgilecode1, nexgilecode2, etc.)
const DEEPLINK_SCHEME = process.env.NEXGILE_DEEPLINK_SCHEME || 'nexgilecode'

let windowManager: WindowManager | null = null
let sessionManager: SessionManager | null = null
let browserPaneManager: BrowserPaneManager | null = null
let oauthFlowStore: OAuthFlowStore | null = null
let moduleSink: EventSink | null = null
let moduleClientResolver: ((webContentsId: number) => string | undefined) | null = null
let craftyController: CraftyController | null = null

// Store pending deep link if app not ready yet (cold start). On Windows and Linux a link
// that launches the app arrives in argv (macOS delivers it through open-url instead).
let pendingDeepLink: string | null = process.platform === 'darwin'
  ? null
  : process.argv.find(arg => arg.startsWith(`${DEEPLINK_SCHEME}://`)) ?? null

// Set app name early (before app.whenReady) to ensure correct macOS menu bar title
// Supports multi-instance dev: NEXGILE_APP_NAME env var (e.g., "Craft Agents [1]")
app.setName(process.env.NEXGILE_APP_NAME || 'Nexgile Code')

// Chromium features, before ready: on macOS and Windows a closed app frame's process is not kept
// for the next frame, so an app opened after a hung app is not put in the hung process (#555)
applyAppChromiumFeatures(app.commandLine)

// Register as default protocol client for nexgilecode:// URLs
// This must be done before app.whenReady() on some platforms
if (process.defaultApp) {
  // Development mode: need to pass the app path
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(DEEPLINK_SCHEME, process.execPath, [process.argv[1]])
  }
} else {
  // Production mode
  app.setAsDefaultProtocolClient(DEEPLINK_SCHEME)
}

// Apply network proxy settings early (Node-level only — Electron sessions require app.whenReady)
import { applyConfiguredProxySettings } from './network-proxy'
void applyConfiguredProxySettings()

// Nexgile Code is desktop-only (issue #7): it never connects to a remote server,
// so certificate errors are always rejected (Electron's default).

// Register thumbnail:// custom protocol for file preview thumbnails in the sidebar.
// Must happen before app.whenReady() — Electron requires early scheme registration.
registerThumbnailScheme()

// ART-41: shared artifact files the system opened the app with (double-click, Open With). On Windows
// and Linux a cold start has the path in argv; macOS delivers it through open-file instead.
const pendingSharedArtifactFiles: string[] = process.platform === 'darwin' ? [] : process.argv.slice(1).filter(isSharedArtifactPath)

function openSharedArtifact(path: string): void {
  if (!windowManager || !openSharedArtifactFile(path, windowManager, moduleSink ?? undefined, moduleClientResolver ?? undefined)) {
    pendingSharedArtifactFiles.push(path)
  }
}

app.on('open-file', (event, path) => {
  if (!isSharedArtifactPath(path)) return
  event.preventDefault()
  mainLog.info('Opening shared artifact file:', path)
  openSharedArtifact(path)
})

// Handle deeplink on macOS (when app is already running)
app.on('open-url', (event, url) => {
  event.preventDefault()
  mainLog.info('Received deeplink:', url)

  if (windowManager) {
    handleDeepLink(url, windowManager, moduleSink ?? undefined, moduleClientResolver ?? undefined).catch(err => {
      mainLog.error('Failed to handle deep link:', err)
    })
  } else {
    // App not ready - store for later
    pendingDeepLink = url
  }
})

// Handle deeplink on Windows/Linux (single instance check)
const gotTheLock = app.requestSingleInstanceLock()
if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', (_event, commandLine, _workingDirectory) => {
    // Someone tried to run a second instance, we should focus our window.
    // On Windows/Linux, the deeplink is in commandLine
    const url = commandLine.find(arg => arg.startsWith(`${DEEPLINK_SCHEME}://`))
    const sharedFiles = commandLine.slice(1).filter(isSharedArtifactPath)
    if (sharedFiles.length > 0 && windowManager) {
      sharedFiles.forEach(openSharedArtifact)
    } else if (url && windowManager) {
      mainLog.info('Received deeplink from second instance:', url)
      handleDeepLink(url, windowManager, moduleSink ?? undefined, moduleClientResolver ?? undefined).catch(err => {
        mainLog.error('Failed to handle deep link:', err)
      })
    } else if (windowManager) {
      // No deep link - focus the window, or open one when the app runs in the
      // background with every window closed (tray / menu bar, launch at login).
      void showOrCreateMainWindow()
    }
  })
}

/**
 * Bring the app's window to the front, or open one when none is open (the app
 * keeps running in the tray / menu bar after its last window closes). Used by
 * the tray menu, the macOS dock icon and a second launch of the app.
 */
async function showOrCreateMainWindow(): Promise<BrowserWindow | null> {
  if (!windowManager) return null

  const existing = windowManager.getLastActiveWindow()
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore()
    existing.show()
    existing.focus()
    return existing
  }

  const workspaces = getWorkspaces()
  if (workspaces.length === 0) {
    // Started in the tray on the very first run: create the default workspace too.
    await createInitialWindows()
    return windowManager.getLastActiveWindow()
  }
  // Reopen the workspace the user had last focused, if it still exists.
  const savedState = loadWindowState()
  const wsId = savedState?.lastFocusedWorkspaceId
  const workspaceId = wsId && workspaces.some(ws => ws.id === wsId) ? wsId : workspaces[0].id
  return windowManager.createWindow({ workspaceId })
}

/** Tray menu "New Session": open the window and start a new chat in it. */
async function newSessionFromTray(): Promise<void> {
  if (!windowManager) return
  const newChatLink = `${DEEPLINK_SCHEME}://action/new-chat`
  if (windowManager.getAllWindows().length === 0) {
    const workspaces = getWorkspaces()
    if (workspaces.length === 0) {
      await showOrCreateMainWindow()
    } else {
      const savedState = loadWindowState()
      const wsId = savedState?.lastFocusedWorkspaceId
      const workspaceId = wsId && workspaces.some(ws => ws.id === wsId) ? wsId : workspaces[0].id
      windowManager.createWindow({ workspaceId, initialDeepLink: newChatLink })
      return
    }
  }
  await showOrCreateMainWindow()
  await handleDeepLink(newChatLink, windowManager, moduleSink ?? undefined, moduleClientResolver ?? undefined)
}

/** CLI-7: folders of this computer that the person's chats in the cloud may use, in the bar of the system, as a message, and when the lid closes. */
const foldersForTheCloud = new FoldersForTheCloud({
  refreshTray: refreshAppTray,
  isInFront: () => BrowserWindow.getFocusedWindow() !== null,
  show: () => { void showOrCreateMainWindow().catch(err => mainLog.error('[local-folders] open window failed:', err)) },
  notify: showFolderQuestion,
  translate: (key, values) => i18n.t(key, values) as string,
  log: mainLog,
})

/** Tray (Windows, Linux) or menu-bar (macOS) icon with the background-running menu. */
function setupAppTray(): void {
  createAppTray({
    getStatus: () => {
      const schedule = sessionManager?.getScheduleSummary() ?? { scheduledCount: 0, nextRunAt: null }
      return {
        runningSessions: sessionManager?.getActiveSessionCount() ?? 0,
        scheduledCount: schedule.scheduledCount,
        nextRunAt: schedule.nextRunAt,
        schedulesPaused: getSchedulesPaused(),
        localFolders: foldersForTheCloud.inTheBar(),
      }
    },
    openWindow: () => {
      void showOrCreateMainWindow().catch(err => mainLog.error('[tray] open window failed:', err))
    },
    newSession: () => {
      void newSessionFromTray().catch(err => mainLog.error('[tray] new session failed:', err))
    },
    setSchedulesPaused: (paused) => {
      setBackgroundSettings({ schedulesPaused: paused })
    },
    stopLocalFolders: () => foldersForTheCloud.stop(),
    quit: () => app.quit(),
  })
  onBackgroundSettingsChanged(() => refreshAppTray())
}

// Helper to create initial windows on startup
async function createInitialWindows(): Promise<void> {
  if (!windowManager) return

  // Load saved window state
  const savedState = loadWindowState()
  lastFocusedWorkspaceId = savedState?.lastFocusedWorkspaceId
  let workspaces = getWorkspaces()

  // If no workspaces exist, create default "My Workspace" on first run
  if (workspaces.length === 0) {
    // Ensure config file exists (addWorkspace requires it)
    if (!loadStoredConfig()) {
      saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null })
    }
    const defaultPath = join(getDefaultWorkspacesDir(), 'my-workspace')
    addWorkspace({ rootPath: defaultPath, name: 'My Workspace' })
    workspaces = getWorkspaces() // Refresh after creation
    mainLog.info('Created default workspace on first run')
  }

  const validWorkspaceIds = workspaces.map(ws => ws.id)

  if (savedState?.windows.length) {
    // Restore windows from saved state
    let restoredCount = 0

    for (const saved of savedState.windows) {
      // Skip invalid workspaces
      if (!validWorkspaceIds.includes(saved.workspaceId)) continue

      // Restore main window with focused mode if it was saved
      mainLog.info(`Restoring window: workspaceId=${saved.workspaceId}, focused=${saved.focused ?? false}, url=${saved.url ?? 'none'}`)
      const win = windowManager.createWindow({
        workspaceId: saved.workspaceId,
        focused: saved.focused,
        restoreUrl: saved.url,
      })
      win.setBounds(saved.bounds)

      restoredCount++
    }

    if (restoredCount > 0) {
      mainLog.info(`Restored ${restoredCount} window(s) from saved state`)
      return
    }
  }

  // Default: open window for first workspace
  windowManager.createWindow({ workspaceId: workspaces[0].id })
  mainLog.info(`Created window for first workspace: ${workspaces[0].name}`)
}

/**
 * The chats of an earlier version could not be copied: no start with an empty app. Its folder would count as used from then on, and the old chats would never come.
 * The language is that of the computer, because the one that was chosen stands in what could not be copied.
 */
async function endWithoutEarlierData({ from, error }: typeof legacyConfigMigrationResult): Promise<void> {
  await i18n.changeLanguage(bestLanguage(app.getPreferredSystemLanguages()) ?? 'en')
  dialog.showErrorBox(i18n.t('dialog.earlierData.title'), i18n.t('dialog.earlierData.text', { folder: from, reason: error }))
  app.exit(1)
}

app.whenReady().then(async () => {
  if (legacyConfigMigrationResult.status === 'failed') return endWithoutEarlierData(legacyConfigMigrationResult)
  limitPermissionsOfFrames(session.defaultSession)
  // Credentials: encrypt with the OS keychain (safeStorage) before anything reads them,
  // and migrate a machine-key credentials file on first launch (issue #10).
  try {
    const { osKeySaved, registerOsCredentialProtection } = await import('./credential-keychain')
    const registration = registerOsCredentialProtection(undefined, () => osKeySaved(app.getPath('userData')))
    const status = await getCredentialManager().getProtectionStatus()
    mainLog.info('[credentials] protection', { ...status, linuxBackend: registration.linuxBackend, waitingForKey: registration.waitingForKey })
  } catch (error) {
    mainLog.error('[credentials] could not set up OS keychain protection', error)
  }

  // Export packaged state as env var so logger.ts (and headless Bun) don't need 'electron'
  process.env.NEXGILE_IS_PACKAGED = app.isPackaged ? 'true' : 'false'

  // Register bundled assets root so all seeding functions can find their files
  // (docs, permissions, themes, tool-icons resolve via getBundledAssetsDir)
  setBundledAssetsRoot(__dirname)

  // Initialize backend runtime bootstrapping (Codex vendor root, Claude SDK runtime paths).
  initializeBackendHostRuntime({
    hostRuntime: {
      appRootPath: app.getAppPath(),
      resourcesPath: process.resourcesPath,
      isPackaged: app.isPackaged,
    },
  })

  // Register PowerShell validator root so it can find the bundled parser script
  // (Windows only: validates PowerShell commands in Explore mode using AST analysis)
  setPowerShellValidatorRoot(join(__dirname, 'resources'))

  // Initialize bundled docs
  initializeDocs()

  // Initialize bundled release notes
  initializeReleaseNotes()

  // Ensure default permissions file exists (copies bundled default.json on first run)
  ensureDefaultPermissions()

  // Seed tool icons to ~/.nexgile-opencode/tool-icons/ (copies bundled SVGs on first run)
  ensureToolIcons()

  // Seed preset themes to ~/.nexgile-opencode/themes/ (copies bundled theme JSONs on first run)
  ensurePresetThemes()

  // Register thumbnail:// protocol handler (scheme was registered earlier, before app.whenReady)
  registerThumbnailHandler()

  // Register the read-only kit: protocol: artifact frames load the bundled kit by name (ART-09)
  registerArtifactKitHandler()

  // Register the read-only nexgile-preview: protocol: a previewed page's files from its own folder (ART-05)
  registerHtmlPreviewHandler()

  // Re-apply proxy settings now that Electron sessions are available
  // (first call before app.whenReady only configured Node-level proxy)
  await applyConfiguredProxySettings()

  // Note: electron-updater handles pending updates internally via autoInstallOnAppQuit

  // Application menu is created after windowManager initialization (see below)

  // Set dock icon on macOS (required for dev mode, bundled apps use Info.plist)
  if (process.platform === 'darwin' && app.dock) {
    // In packaged app, resources are at dist/resources/ (same level as __dirname)
    // In dev, resources are at ../resources/ (sibling of dist/)
    const dockIconPath = [
      join(__dirname, 'resources/icon.png'),
      join(__dirname, '../resources/icon.png'),
    ].find(p => existsSync(p))

    if (dockIconPath) {
      app.dock.setIcon(dockIconPath)
      // Initialize badge icon for canvas-based badge overlay
      initBadgeIcon(dockIconPath)
    }

    // Multi-instance dev: show instance number badge on dock icon
    // NEXGILE_INSTANCE_NUMBER is set by detect-instance.sh for numbered folders
    const instanceNum = process.env.NEXGILE_INSTANCE_NUMBER
    if (instanceNum) {
      const num = parseInt(instanceNum, 10)
      if (!isNaN(num) && num > 0) {
        initInstanceBadge(num)
      }
    }
  }

  try {
    // Initialize window manager
    windowManager = new WindowManager()
    windowManager.setOnLastWindowClosed(() => {
      if (process.platform !== 'darwin' && !shouldKeepRunningInBackground()) app.quit()
    })
    const windows = windowManager
    registerDefaultZoomIpc(() => windows.getAllWindows().map(managed => managed.window))

    // Create the application menu (needs windowManager for New Window action)
    createApplicationMenu(windowManager)
    registerBrowserPanelMenu(windowManager)

    // Apply the persisted "Pause schedules" before any workspace scheduler ticks.
    try {
      initBackgroundMode()
    } catch (err) {
      mainLog.warn('[background] init failed (non-critical):', err instanceof Error ? err.message : err)
    }

    // Initialize notification service (always — triggered by server push events)
    initNotificationService(windowManager)

    // Initialize browser pane manager (always — even in headless, for deps wiring)
    browserPaneManager = new BrowserPaneManager()
    browserPaneManager.setWindowManager(windowManager)
    browserPaneManager.registerToolbarIpc()
    browserPaneManager.registerCapabilityIpc()

    // Build real PlatformServices from Electron APIs
    const platform: PlatformServices = createElectronPlatform({
      app,
      nativeImage,
      shell,
      nativeTheme,
      logger: log,
      isDebugMode,
      getLogFilePath,
      captureError: (err) => Sentry.captureException(err),
    })

    // Bootstrap IPC handlers — preload uses sendSync for window-local details
    ipcMain.on('__get-web-contents-id', (e) => {
      e.returnValue = e.sender.id
    })
    ipcMain.on('__get-workspace-id', (e) => {
      // The Nexgile Assist window isn't a managed window; its controller names its target workspace.
      e.returnValue = windowManager?.getWorkspaceForWindow(e.sender.id)
        ?? craftyController?.workspaceForWebContents(e.sender.id)
        ?? ''
    })
    // HND-05: the window's workspace when it is a cloud workspace (its target, no token), else null
    ipcMain.on('__get-workspace-cloud', (e) => {
      const id = windowManager?.getWorkspaceForWindow(e.sender.id)
      e.returnValue = (id ? getWorkspaceByNameOrId(id)?.cloud : null) ?? null
    })

    // Sandboxed-preload bridge (issue #9): shell actions and the OAuth callback
    // server run here because the main window's preload is sandboxed.
    const { registerPreloadBridge } = await import('./preload-bridge')
    registerPreloadBridge({
      isTrustedSender: (event) => !!windowManager?.getWindowByWebContentsId(event.sender.id),
    })

    // Dialog bridge — preload capability handlers use ipcRenderer.invoke to
    // call main-process-only dialog APIs (dialog, BrowserWindow).
    ipcMain.handle('__dialog:showMessageBox', async (event, spec) => {
      const win = BrowserWindow.fromWebContents(event.sender)
        || BrowserWindow.getFocusedWindow()
        || BrowserWindow.getAllWindows()[0]
      const result = await dialog.showMessageBox(win, spec)
      return { response: result.response }
    })
    ipcMain.handle('__dialog:showOpenDialog', async (event, spec) => {
      const win = BrowserWindow.fromWebContents(event.sender)
        || BrowserWindow.getFocusedWindow()
        || BrowserWindow.getAllWindows()[0]
      const result = await dialog.showOpenDialog(win, withStartFolder(spec ?? {}))
      if (!result.canceled) rememberPick(result.filePaths)
      return { canceled: result.canceled, filePaths: result.filePaths }
    })

    // The app always runs its own embedded server: there is no thin-client,
    // headless or "server mode" in the desktop-only product (issue #7).
    {
      // Restore persisted Git Bash path on Windows (must happen before any SDK subprocess spawn)
      if (process.platform === 'win32') {
        const { getGitBashPath, clearGitBashPath } = await import('@nexgile/shared/config')
        const gitBashPath = getGitBashPath()
        if (gitBashPath) {
          const validation = await validateGitBashPath(gitBashPath)
          if (validation.valid) {
            process.env.CLAUDE_CODE_GIT_BASH_PATH = validation.path
          } else {
            clearGitBashPath()
            delete process.env.CLAUDE_CODE_GIT_BASH_PATH
            mainLog.warn(`Cleared invalid persisted Git Bash path: ${gitBashPath}`)
          }
        }
      }

      // Check for VC++ Redistributable on Windows (required by onnxruntime / markitdown).
      // Without it, document conversion tools (PDF, PPTX, DOCX, XLSX) crash with DLL errors.
      // Sets env var so renderer can show an actionable toast with install button.
      if (process.platform === 'win32') {
        const vcCheck = checkVCRedistInstalled()
        if (!vcCheck.installed) {
          mainLog.warn('[vcredist]', vcCheck.message)
          process.env.NEXGILE_VCREDIST_MISSING = '1'
          if (vcCheck.downloadUrl) {
            process.env.NEXGILE_VCREDIST_URL = vcCheck.downloadUrl
          }
        } else if (isDebugMode) {
          mainLog.info('[vcredist]', vcCheck.message)
        }
      }

      // Pre-import power manager (async import needed for applyPlatformToSubsystems)
      const { onSessionStarted, onSessionStopped, setThreadsKeepAwake } = await import('./power-manager')

      // Client ID tracking for Electron IPC bridge (webContentsId → clientId)
      const clientMap = new Map<number, string>()
      const resolveClientId = (wcId: number) => clientMap.get(wcId)

      // Clear settings left over from the removed remote-server and messaging
      // features (issue #7) before the session manager loads the workspaces.
      const { cleanUpRemovedSurfaces } = await import('./removed-surfaces')
      await cleanUpRemovedSurfaces(mainLog)

      // The embedded server only listens on loopback with a fresh random token,
      // reachable by this app's own windows and nothing else (issue #7: no
      // remote server mode). NEXGILE_RPC_PORT pins the port for local debugging.
      const serverToken = randomUUID()
      const rpcHost = '127.0.0.1'
      const rpcPort = process.env.NEXGILE_RPC_PORT
        ? parseInt(process.env.NEXGILE_RPC_PORT, 10)
        : 0

      // Bootstrap the WS RPC server via shared bootstrap function.
      const instance = await startInPlaceOfTerminalEngine(() => bootstrapServer<SessionManager, HandlerDeps>({
        serverToken,
        rpcHost,
        rpcPort,
        bundledAssetsRoot: __dirname,
        serverId: 'local',
        serverVersion: app.getVersion(),
        platformFactory: () => platform,
        applyPlatformToSubsystems: (p) => {
          setFetcherPlatform(p)
          setSessionPlatform(p)
          setSessionRuntimeHooks({
            updateBadgeCount,
            // Power manager (keep awake while running) + tray "N sessions running" status
            onSessionStarted: () => {
              onSessionStarted()
              refreshAppTray()
            },
            onSessionStopped: () => {
              onSessionStopped()
              refreshAppTray()
            },
            // THR-21: Keep the computer awake while threads work
            keepThreadsAwake: (on) => {
              try {
                setThreadsKeepAwake(on)
              } catch (err) {
                mainLog.warn('[power] Could not keep the computer awake for threads:', err instanceof Error ? err.message : err)
              }
            },
            // THR-23: a project's notifications, and which window has the focus (a project on
            // screen there sends none).
            notifyThreads: (notification) => {
              try {
                showProjectNotification(notification.title, notification.body, notification.workspaceId, notification.projectSlug)
              } catch (err) {
                mainLog.warn('[notifications] Could not show a project notification:', err instanceof Error ? err.message : err)
              }
            },
            // AUT-5: a task that a limit holds back, or that switched itself off
            taskLimitReached: (notice) => {
              try {
                showTaskNotification(notice)
              } catch (err) {
                mainLog.warn('[notifications] Could not show the notification of a task:', err instanceof Error ? err.message : err)
              }
            },
            threadsFocus: () => {
              const focused = BrowserWindow.getFocusedWindow()
              if (!focused || focused.isDestroyed()) return { focused: false, clientId: null }
              return { focused: true, clientId: resolveClientId(focused.webContents.id) ?? null }
            },
            captureException: (error, context) => {
              Sentry.captureException(error instanceof Error ? error : new Error(String(error)), {
                tags: {
                  ...(context?.errorSource ? { errorSource: context.errorSource } : {}),
                  ...(context?.sessionId ? { sessionId: context.sessionId } : {}),
                },
              })
            },
          })
          setSearchPlatform(p)
          setImageProcessor(p.imageProcessor)
        },
        createSessionManager: () => {
          const sm = new SessionManager()
          sm.setBrowserPaneManager(browserPaneManager!)
          // A project's .nexgile/browser.json applies to the browser of its sessions (BRW-01)
          browserPaneManager!.setProjectFolderResolver((sessionId, workspaceId) => {
            const managed = sessionId ? sm.sessions.get(sessionId) : undefined
            const workspace = managed?.workspace ?? (workspaceId ? getWorkspaceByNameOrId(workspaceId) : null)
            if (!workspace) return null
            return resolveNexgileProjectRoot({
              workspaceRootPath: workspace.rootPath,
              workingDirectory: sessionId ? sm.getSessionWorkingDirectory(sessionId) : undefined,
            })
          })
          // "Your Chrome" (issue #75): when chosen in Settings › Browser, browser_tool runs in the
          // user's Chrome through the Nexgile Code extension instead of the built-in browser
          const chromeBrowser = new ChromeBrowserBridge({
            extensionSourceDir: join(__dirname, 'resources', 'chrome-extension'),
            extensionInstallDir: defaultExtensionInstallDir(CONFIG_DIR),
            workspaceForSession: (sessionId) => sm.sessions.get(sessionId)?.workspace.id ?? null,
          })
          setChromeBrowserBridge(chromeBrowser)
          sm.setBrowserPaneFnsOverride((sessionId) => chromeBrowser.paneFnsFor(sessionId))
          void chromeBrowser.apply()
          // Computer use (desktop apps by screen): screen capture + input for the computer_use tool.
          const computerUseHost = createComputerUseHost(process.platform, {
            // The OS draws this app's notifications outside its windows: close them before a screenshot
            beforeCapture: async () => {
              if (closeShownNotifications() > 0) await new Promise(resolve => setTimeout(resolve, 400))
            },
          })
          if (computerUseHost) sm.setComputerUseHost(computerUseHost)
          // Page preview posters: offscreen capture is Electron-main-only. On
          // capture, nudge the watcher so the pages:changed push carries the
          // fresh thumbnail pointer to open grids.
          // One capture queue for page and artifact posters (ART-28): one capture at a time
          const thumbnailQueue = new ThumbnailQueue((m) => mainLog.info(m))
          const pageThumbnailer = new PageThumbnailer({
            queue: thumbnailQueue,
            capture: (html, options) => captureHtmlToJpeg(html, options),
            log: (m) => mainLog.info(m),
            onCaptured: (req) => {
              sm.notifyConfigFileChange(req.workspaceRootPath, `artifacts/${req.slug}/page.json`)
              void notifyPagePoster(req)
            },
          })
          sm.setPageThumbnailer((req) => pageThumbnailer.enqueue(req))
          // Artifact gallery posters: after each version of a visual artifact, light and dark (ART-28)
          const artifactThumbnailer = new ArtifactThumbnailer({
            queue: thumbnailQueue,
            capture: (html, options) => captureHtmlToJpeg(html, options),
            log: (m) => mainLog.info(m),
            onCaptured: ({ workspaceId, id }, version) => notifyArtifactThumbnail(workspaceId, id, version),
          })
          setArtifactThumbnailer((req) => artifactThumbnailer.enqueue(req))
          // Drawn exports (ART-36): PDF, PNG, SVG and PPTX from the viewer's own renderers
          setArtifactVisualExporter(async (req) => (await import('./artifact-export-host')).exportArtifactVisual(req))
          // ART-20: the agent's one look at each visual artifact it makes, in sealed hidden windows
          setArtifactRenderChecker(async (req) => (await import('./artifact-render-check')).runArtifactRenderCheck(req))
          return sm
        },
        bindRpcServer: (sm, server) => sm.setRpcServer(server),
        createHandlerDeps: ({ sessionManager: sm, platform: p, oauthFlowStore: ofs }) => {
          return {
            sessionManager: sm,
            platform: p,
            windowManager: windowManager ?? undefined,
            browserPaneManager: browserPaneManager ?? undefined,
            oauthFlowStore: ofs,
            coworkSpecs: 'account',
            companyMap: 'account',
            chatsToCloud: 'account',
            localFolders: foldersForTheCloud,
          }
        },
        registerAllRpcHandlers,
        setSessionEventSink: (sm, sink) => sm.setEventSink(withTerminalCleanup(withWindowlessNotifications(sink, {
          hasWindow: workspaceId => windowManager?.getWindowByWorkspace(workspaceId) != null,
          getSession: sessionId => sm.getSession(sessionId),
          plainText: stripMarkdown,
          translate: (key, values) => i18n.t(key, values) as string,
          show: showNotification,
          onError: err => mainLog.warn('[notifications] Could not show a notification of a chat without a window:', err instanceof Error ? err.message : err),
        }))),
        initializeSessionManager: async (sm) => {
          startCodeGraphs()
          await sm.initialize()
          // The app stays open for days: what runs for chats that nobody came back to ends
          watchRestingAgents(sm)
        },
        initModelRefreshService: () => initModelRefreshService(async (slug: string) => {
          const { getCredentialManager } = await import('@nexgile/shared/credentials')
          const manager = getCredentialManager()
          const [apiKey, oauth] = await Promise.all([
            manager.getLlmApiKey(slug).catch(() => null),
            manager.getLlmOAuth(slug).catch(() => null),
          ])
          return {
            apiKey: apiKey ?? undefined,
            oauthAccessToken: oauth?.accessToken,
            oauthRefreshToken: oauth?.refreshToken,
            oauthIdToken: oauth?.idToken,
          }
        }),
        onClientConnected: ({ clientId, webContentsId }) => {
          if (webContentsId != null) clientMap.set(webContentsId, clientId)
        },
        cleanupClientResources: (clientId) => {
          for (const [wcId, cId] of clientMap) {
            if (cId === clientId) { clientMap.delete(wcId); break }
          }
          cleanupRpcClientResources(clientId)
          releaseLanguageClient(clientId)
        },
      }))

      // Capture module-level references for before-quit cleanup and deep-link handlers
      sessionManager = instance.sessionManager
      oauthFlowStore = instance.oauthFlowStore
      moduleSink = instance.wsServer.push.bind(instance.wsServer)
      // Open in browser: the browser view's own server calls this server's handlers (artifact-web-server.ts)
      {
        const { setArtifactWebHost } = await import('./artifact-web-server')
        setArtifactWebHost({ server: instance.wsServer, windowManager })
      }
      moduleClientResolver = resolveClientId

      // The program for the terminal works with this engine while the app runs (CLI-1)
      try {
        publishEndpoint({ kind: 'desktop', url: `ws://${instance.host}:${instance.port}`, token: instance.token, version: app.getVersion() })
      } catch (error) {
        mainLog.warn('[bootstrap] The program for the terminal will not find this app:', error instanceof Error ? error.message : error)
      }

      // IPC handlers — preload uses sendSync to get WS connection details

      // Remove workspace from config (cleanup stale entries)
      ipcMain.handle('workspace:remove', async (_event, workspaceId: string) => {
        const { removeWorkspace: remove } = await import('@nexgile/shared/config')
        return remove(workspaceId)
      })

      // Transfer a session to another workspace. Both workspaces are local
      // (issue #7: no remote workspaces), so the bundle is exported and
      // imported in-process on the embedded server.
      ipcMain.handle('session:transferToWorkspace', async (_event, sessionId: string, targetWorkspaceId: string, sessionIndex?: number, sessionCount?: number) => {
        const idx = sessionIndex ?? 0
        const count = sessionCount ?? 1
        const targetWorkspace = getWorkspaceByNameOrId(targetWorkspaceId)
        if (!targetWorkspace) throw new Error(`Workspace ${targetWorkspaceId} not found`)
        if (!sessionManager) throw new Error('Session manager not initialized')

        const sourceWorkspaceLocalId = windowManager?.getWorkspaceForWindow(_event.sender.id)
        if (!sourceWorkspaceLocalId) throw new Error('Unable to resolve source workspace for transfer')

        const sourceWorkspace = getWorkspaceByNameOrId(sourceWorkspaceLocalId)
        if (!sourceWorkspace) throw new Error(`Source workspace ${sourceWorkspaceLocalId} not found`)

        console.log(`[Transfer] Exporting session ${sessionId} from workspace ${sourceWorkspace.id}...`)
        const bundle = await sessionManager.exportSession(sessionId, sourceWorkspace.id)
        if (!bundle) throw new Error(`Failed to export session ${sessionId}`)

        try {
          console.log('[Transfer] Generating conversation summary...')
          const transferPayload = await sessionManager.exportRemoteSessionTransfer(sessionId, sourceWorkspace.id)
          if (transferPayload?.summary && bundle.session?.header) {
            ;(bundle.session.header as any).transferredSessionSummary = transferPayload.summary
            ;(bundle.session.header as any).transferredSessionSummaryApplied = false
            console.log(`[Transfer] Summary generated: ${transferPayload.summary.length} chars`)
          }
        } catch (err) {
          console.warn('[Transfer] Summary generation failed:', err)
        }

        console.log(`[Transfer] Export complete: ${bundle.session?.messages?.length ?? 0} messages, ${bundle.files?.length ?? 0} files`)

        const emitProgress = (chunkSent: number, chunkTotal: number) => {
          try { _event.sender.send('transfer:progress', { sessionIndex: idx, sessionCount: count, chunkSent, chunkTotal }) } catch { /* renderer may be gone */ }
        }

        console.log(`[Transfer] Importing into workspace ${targetWorkspace.id}`)
        emitProgress(0, 1)
        const result = await sessionManager.importSession(targetWorkspace.id, bundle, 'fork')
        emitProgress(1, 1)
        return result
      })

      // Language change: sync from renderer to main process, persist, and rebuild native menu.
      // Persistence here is what lets the next app launch hydrate main's i18n correctly —
      // see the `getPersistedUiLanguage()` block at the top of this file.
      ipcMain.handle('i18n:changeLanguage', async (_event, lang: unknown) => {
        const previousResolved = i18n.resolvedLanguage ?? null
        if (typeof lang !== 'string' || !SUPPORTED_LANGUAGE_CODES.includes(lang as LanguageCode)) {
          // Defense-in-depth: renderer guarantees a supported code, but if a renegade
          // caller hands us garbage we drop it silently rather than poison i18n state.
          mainLog.warn('[i18n] changeLanguage IPC rejected — unsupported code', {
            incoming: lang,
            previousResolved,
          })
          return
        }
        const code = lang as LanguageCode
        await i18n.changeLanguage(code)
        setPersistedUiLanguage(code)
        mainLog.info('[i18n] changeLanguage IPC applied', {
          incoming: code,
          previousResolved,
          newResolved: i18n.resolvedLanguage ?? null,
        })
        const { rebuildMenu } = await import('./menu')
        await rebuildMenu()
        refreshAppTray()
      })

      ipcMain.on('__get-ws-port', (e) => {
        e.returnValue = instance.port
      })
      ipcMain.on('__get-ws-token', (e) => {
        e.returnValue = instance.token
      })
      // Wire EventSink to Electron-specific services
      // Must happen BEFORE createInitialWindows() so event handlers use WS from the start
      windowManager.setRpcEventSink(moduleSink!, resolveClientId)
      const { setMenuEventSink } = await import('./menu')
      setMenuEventSink(moduleSink!, resolveClientId)
      const { setNotificationEventSink } = await import('./notifications')
      setNotificationEventSink(moduleSink!, resolveClientId)

    }

    // Output panel (Settings → Output): push new MCP / hook log lines to every window
    if (moduleSink) startOutputLogBroadcast(moduleSink)

    // First launch after an update: the task shows "Setting up workspace" until
    // startup finishes (finishPostUpdateSetup below)
    if (moduleSink) setAutoUpdateEventSink(moduleSink)
    beginPostUpdateSetup()

    // Create initial windows (restores from saved state or opens first workspace)
    {
      // Started by the OS at login with background running on: stay in the
      // tray / menu bar without a window until the user opens one.
      const startInTray = wasLaunchedAtLogin() && shouldKeepRunningInBackground()
      if (startInTray) {
        mainLog.info('[background] Launched at login: starting in the tray without a window')
      } else {
        await createInitialWindows()
      }
      // A crash never reaches before-quit: the open windows are remembered while the app runs, too
      const manager = windowManager
      keepWindowStateSaved(() => (isQuitting || isUpdating() ? null : currentWindowState(manager)))
      // Tray / menu-bar icon (open window, new session, status, pause schedules, quit)
      setupAppTray()
      foldersForTheCloud.watchPower(powerMonitor)
    }

    // Nexgile Assist (internally Crafty, upstream v0.16): the system-wide helper, macOS only.
    // Registers its IPC either way so Settings can show why it's unavailable; starts only when its
    // setting is on.
    if (process.platform === 'darwin') {
      craftyController = initCrafty({
        windowManager: windows,
        sessionManager,
        openSession: async (workspaceId, sessionId) => {
          // A click in Nexgile Assist, whose window never activates the app: bring it in front of the app you were in
          app.focus({ steal: true })
          const url = `${DEEPLINK_SCHEME}://workspace/${workspaceId}/allSessions/session/${sessionId}`
          const result = await handleDeepLink(url, windows, moduleSink ?? undefined, moduleClientResolver ?? undefined)
          if (!result.success) mainLog.warn('[crafty] could not open the session', { sessionId, error: result.error })
        },
        openCraft: async (workspaceId) => {
          const window = workspaceId ? windows.focusOrCreateWindow(workspaceId) : windows.getLastActiveWindow()
          if (!window || window.isDestroyed()) {
            mainLog.warn('[crafty] no app window to open', { workspaceId })
            return
          }
          if (window.isMinimized()) window.restore()
          app.focus({ steal: true })
          window.show()
          window.focus()
        },
      })
    }

    // Run credential health check at startup to detect issues early
    // (corruption, machine migration, missing credentials for default connection)
    {
      try {
        const { getCredentialManager } = await import('@nexgile/shared/credentials')
        const credentialManager = getCredentialManager()
        const health = await credentialManager.checkHealth()
        if (!health.healthy) {
          mainLog.warn('Credential health check failed:', health.issues)
          // Issues will be displayed in Settings → AI when user navigates there
        }
      } catch (err) {
        mainLog.error('Credential health check error:', err)
      }
    }

    // Initialize power manager (loads setting, must happen after config is available)
    // Non-critical — powerSaveBlocker may not work on headless/xvfb setups
    try {
      const { initPowerManager } = await import('./power-manager')
      await initPowerManager()
    } catch (err) {
      mainLog.warn('[power] Power manager init failed (non-critical):', err instanceof Error ? err.message : err)
    }

    // Set Sentry context tags for error grouping (no PII — just config classification, DSK-08:
    // crash-reporting.ts buildCrashReportTags). Runs after init so config and auth state are available.
    // Derives values from the default LLM connection instead of legacy config fields.
    try {
      const { getLlmConnection, getDefaultLlmConnection, getUpdateChannel } = await import('@nexgile/shared/config')
      const tagsNow = () => {
        const defaultConnSlug = getDefaultLlmConnection()
        return buildCrashReportTags({
          ...crashReportPlatform,
          updateChannel: getUpdateChannel(),
          connection: defaultConnSlug ? getLlmConnection(defaultConnSlug) : null,
          workspaceCount: getWorkspaces().length,
        })
      }
      Sentry.setTags(tagsNow())
      currentCrashReportTags = tagsNow
    } catch (err) {
      mainLog.warn('Failed to set Sentry context tags:', err)
    }

    // Initialize auto-update (check immediately on launch)
    // Skip in dev mode to avoid replacing /Applications app and launching it instead
    // Snapshot multi-window state BEFORE quitAndInstall. electron-updater
    // (Squirrel.Mac) destroys BrowserWindows between quitAndInstall and
    // before-quit firing; saving from before-quit alone would overwrite
    // window-state.json with an empty array.
    setBeforeUpdateQuitHook(() => captureAndSaveWindowState('pre-update'))
    // Before the installer hands off, run the full quit cleanup and mark the app
    // as quitting so before-quit's guard returns early instead of cancelling
    // Squirrel.Mac's quit with preventDefault (#891).
    setBeforeUpdateInstallHook(async () => {
      isQuitting = true
      windowManager?.setAppQuitting(true)
      await performQuitCleanup()
    })
    // If quitAndInstall throws after the cleanup above already ran, the process
    // is a zombie: sessions flushed but no watchers/lock, and isQuitting
    // makes the next quit skip the flush. The only honest recovery is a controlled
    // relaunch into a fresh process (#891).
    setInstallQuitFailedHook(() => {
      mainLog.error('[auto-update] quitAndInstall failed after cleanup — relaunching')
      dialog.showMessageBoxSync({
        type: 'error',
        title: 'Update failed',
        message: 'The update could not be installed.',
        detail: 'Nexgile Code will restart now. The update will be retried on the next launch.',
      })
      app.relaunch()
      app.exit(0)
    })
    // Update failures reach the team (DSK-05): scrubbed, tagged update.stage / update.version, and
    // sent only with the user's consent (the consent-gated transport above). A download that fails the
    // app's own check (DSK-15) is a warning message tagged update.reason.
    setUpdateErrorReporter((error, context) => {
      if (context.level === 'warning') Sentry.captureMessage(error.message, { level: 'warning', tags: context.tags })
      else Sentry.captureException(error, { tags: context.tags })
    })
    // NEXGILE_FORCE_DEV_UPDATES=1 runs the update flow unpackaged (end-to-end tests)
    if (app.isPackaged || process.env.NEXGILE_FORCE_DEV_UPDATES === '1') {
      checkForUpdatesOnLaunch().catch(err => {
        mainLog.error('[auto-update] Launch check failed:', err)
      })
    } else {
      mainLog.info('[auto-update] Skipping auto-update in dev mode')
    }

    // Shared artifact files the app was opened with
    for (const path of pendingSharedArtifactFiles.splice(0)) openSharedArtifact(path)

    // Process pending deep link from cold start
    if (pendingDeepLink) {
      mainLog.info('Processing pending deep link:', pendingDeepLink)
      await handleDeepLink(pendingDeepLink, windowManager, moduleSink ?? undefined, moduleClientResolver ?? undefined)
      pendingDeepLink = null
    }

    mainLog.info('App initialized successfully')
    if (isDebugMode) {
      mainLog.info('Debug mode enabled - logs at:', getLogFilePath())
    }
  } catch (error) {
    mainLog.error('Failed to initialize app:', error instanceof Error ? error.message : error, (error as any)?.stack)
    // Continue anyway - the app will show errors in the UI
  }

  // Startup is over (even when it failed): record this version, end "Setting up workspace"
  finishPostUpdateSetup()

  // macOS: Re-create window when dock icon is clicked
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && windowManager) {
      // Open last focused workspace (or the first one)
      void showOrCreateMainWindow()
    }
  })
})

app.on('window-all-closed', () => {
  // On macOS, apps typically stay active until explicitly quit
  if (process.platform === 'darwin') return
  // Background running (default on): stay in the tray so scheduled automations
  // keep firing; Quit in the tray menu ends the app.
  if (shouldKeepRunningInBackground()) {
    mainLog.info('[background] Last window closed: still running in the tray')
    return
  }
  app.quit()
})

// Track if we're in the process of quitting (to avoid re-entry)
let isQuitting = false

// The workspace whose window had the focus last: while another program is in front, no window of ours has it.
let lastFocusedWorkspaceId: string | undefined

/** The open windows, as they are remembered for the next start. */
function currentWindowState(manager: WindowManager): WindowState {
  const focusedWindow = BrowserWindow.getFocusedWindow()
  if (focusedWindow) lastFocusedWorkspaceId = manager.getWorkspaceForWindow(focusedWindow.webContents.id) ?? lastFocusedWorkspaceId
  return { windows: manager.getWindowStates(), lastFocusedWorkspaceId }
}

/**
 * Capture the current multi-window state and persist it to disk.
 * While the app runs, `keepWindowStateSaved` keeps the file up to date (a crash never gets here).
 * Called from two sites:
 *   - before-quit (normal quit path, reason='before-quit')
 *   - installUpdate hook (auto-update path, reason='pre-update'), because
 *     electron-updater destroys BrowserWindows between quitAndInstall and
 *     before-quit firing — by the time before-quit runs, getWindowStates()
 *     returns an empty array and would clobber the on-disk state.
 * Returns the number of windows saved, or -1 if windowManager isn't ready.
 */
function captureAndSaveWindowState(reason: 'before-quit' | 'pre-update'): number {
  if (!windowManager) return -1
  const state = currentWindowState(windowManager)
  saveWindowState(state)
  mainLog.info('[window-state] saved', { windowCount: state.windows.length, reason })
  return state.windows.length
}

// Flush sessions and release all quit-time resources. Shared by the normal quit
// path (before-quit) and the update-install handoff (beforeUpdateInstallHook), so
// the two cleanup sequences can't drift (#891).
let quitCleanupRan = false
async function performQuitCleanup(): Promise<void> {
  // Idempotent: a failed update install may retry, and the update path plus a
  // subsequent quit must not dispose already-disposed services.
  if (quitCleanupRan) {
    mainLog.info('Quit cleanup already ran, skipping')
    return
  }
  quitCleanupRan = true

  // Write Output panel lines still waiting in the batch
  try {
    getOutputLogStore().flush()
  } catch {
    // Best effort
  }

  if (sessionManager) {
    // SessionEnd hooks of the chats still open (reason app_quit), at most 5 seconds in all
    await sessionManager.endSessionsForQuit()
    try {
      await sessionManager.flushAllSessions()
      mainLog.info('Flushed all pending session writes')
    } catch (error) {
      mainLog.error('Failed to flush sessions:', error)
    }
    // Clean up SessionManager resources (file watchers, timers, etc.)
    sessionManager.cleanup()
  }

  // Send what OpenTelemetry export still has queued (#80), at most 3 seconds
  try {
    const { shutdownAgentTelemetry } = await import('@nexgile/server-core/telemetry')
    await Promise.race([shutdownAgentTelemetry(), new Promise(resolve => setTimeout(resolve, 3000))])
  } catch (error) {
    mainLog.error('Failed to flush OpenTelemetry export:', error)
  }

  // Stop the Office add-ins bridge (#71)
  try {
    const { shutdownOfficeAddins } = await import('@nexgile/server-core/office')
    await shutdownOfficeAddins()
  } catch (error) {
    mainLog.error('Failed to stop the Office add-ins bridge:', error)
  }

  // The cloud's way to folders of this computer: what is under way ends, what is shared goes on at the next start (CLI-7)
  await Promise.race([foldersForTheCloud.close(), new Promise(resolve => setTimeout(resolve, 2500))])

  // Release Nexgile Assist's global shortcut, window and native host
  craftyController?.dispose()

  // Clean up browser pane instances
  if (browserPaneManager) {
    browserPaneManager.destroyAll()
  }

  // End the session terminals' shells
  closeAllTerminals()
  // End debug sessions (their programs and debug adapters)
  stopAllDebugSessions()
  // Stop the editor's language servers (shutdown request, then kill), at most 2.5 seconds
  await Promise.race([stopAllLanguageServers().catch(() => {}), new Promise(resolve => setTimeout(resolve, 2500))])
  // End a code graph that is being built (its work folder in the repository goes with it), at most 2.5 seconds
  await Promise.race([stopCodeGraphs().catch(() => {}), new Promise(resolve => setTimeout(resolve, 2500))])

  // A look through the notes of a memory, a look back at a chat, and their questions to a model
  await Promise.race([Promise.allSettled([stopMemoryTidy(), stopLookBack()]), new Promise(resolve => setTimeout(resolve, 2500))])

  // Clean up OAuth flow store (stop periodic cleanup timer)
  if (oauthFlowStore) {
    oauthFlowStore.dispose()
  }

  // Stop all model refresh timers
  getModelRefreshService().stopAll()

  // Clean up power manager (release power blocker)
  const { cleanup: cleanupPowerManager } = await import('./power-manager')
  cleanupPowerManager()

  // Stop serving creations to the browser (Open in browser)
  const { stopArtifactWebServer } = await import('./artifact-web-server')
  await stopArtifactWebServer()

  // Remove the tray / menu-bar icon
  destroyAppTray()

  // Release the server lock file so the next launch doesn't see a stale PID.
  withdrawEndpoint()
  releaseServerLock()
}

// Save window state and clean up resources before quitting
app.on('before-quit', async (event) => {
  // Avoid re-entry when we call app.exit()
  if (isQuitting) return
  isQuitting = true

  // Ensure Cmd+Q/app quit bypasses layered window close interception (Cmd+W behavior).
  windowManager?.setAppQuitting(true)

  // The windows keep layout choices in localStorage, which Chromium writes to disk seconds after a
  // change; app.exit() below does not wait for that, so a change made just before quitting was lost.
  try {
    session.defaultSession.flushStorageData()
  } catch (error) {
    mainLog.warn('[quit] Could not write localStorage to disk:', error)
  }

  if (windowManager) {
    const windows = windowManager.getWindowStates()
    // Empty-snapshot guard: during update-quit, electron-updater has already
    // destroyed all BrowserWindows by the time before-quit fires. The pre-update
    // hook already saved the real state — don't let this late save overwrite it.
    if (windows.length === 0 && isUpdating()) {
      mainLog.warn('[window-state] skip save: empty snapshot during update-quit (pre-update snapshot wins)')
    } else if (windows.length === 0) {
      // Quit from the tray / menu bar after closing every window: keep the last
      // saved windows so the next launch reopens the workspace the user had open.
      mainLog.info('[window-state] skip save: no open windows (quit while running in the background)')
    } else {
      captureAndSaveWindowState('before-quit')
    }
    // Diagnostic correlation with installUpdate's [update-flow] log. During an
    // update-quit, record it to the dedicated always-on auto-update log (#891)
    // so the install/quit handoff is diagnosable in production; normal quits
    // stay on the debug-only main log.
    const isUpdateQuit = isUpdating()
    const beforeQuitSave = {
      windowCount: windows.length,
      electronWindowCount: BrowserWindow.getAllWindows().length,
      isUpdating: isUpdateQuit,
      reason: isUpdateQuit ? 'update-quit' : 'user-quit',
    }
    if (isUpdateQuit) {
      autoUpdateLog.info('before-quit save', beforeQuitSave)
    } else {
      mainLog.info('[update-flow] before-quit save', beforeQuitSave)
    }
  }

  // Normal quit: flush + clean up, then exit. The update-install path does NOT
  // reach here — installUpdate's beforeUpdateInstallHook already ran
  // performQuitCleanup and set isQuitting, so the guard at the top returns early
  // and Squirrel.Mac's quit proceeds uninterrupted so the update installs (#891).
  if (sessionManager) {
    event.preventDefault()
    await performQuitCleanup()
    // app.exit() skips will-quit, where Sentry ends this run's release-health session (DSK-16): end it first, or
    // every quit is reported as abnormal on the next start
    await endCrashReportingSession(app)
    app.exit(0)
  }
})

// Handle uncaught exceptions — forward to Sentry explicitly since registering
// a custom handler can interfere with @sentry/electron's automatic capture.
process.on('uncaughtException', (error) => {
  mainLog.error('Uncaught exception:', error)
  Sentry.captureException(error)
})

process.on('unhandledRejection', (reason, promise) => {
  mainLog.error('Unhandled rejection at:', promise, 'reason:', reason)
  Sentry.captureException(reason instanceof Error ? reason : new Error(String(reason)))
})
