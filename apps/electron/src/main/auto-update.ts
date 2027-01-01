/**
 * Auto-update module using electron-updater
 *
 * Handles checking for updates, downloading, and installing via the standard
 * electron-updater library. Updates come only from the Nexgile release area
 * (https://code.nexgile.com/releases, see @nexgile/shared/nexgile-services) using the
 * generic provider: /releases/latest/ holds the newest release's latest*.yml manifests
 * and installers, /releases/<version>/ the same for each published version (used to
 * install an earlier version), and /releases/versions.json lists them.
 * NEXGILE_SITE_URL / NEXGILE_UPDATE_URL point the app at another host (tests, staging).
 *
 * Platform behavior:
 * - macOS: Downloads zip, extracts and swaps app bundle atomically
 * - Windows: Downloads the NSIS installer for this architecture (x64 or arm64), runs it
 *   silently on quit in the same install mode (per-user or per-machine, elevating for the latter)
 * - Linux: Updates in the format that was installed (issue #88): AppImage replaces the file;
 *   .deb / .rpm / .pacman installs (resources/package-type) download the new package and
 *   install it with dpkg / dnf|zypper|rpm / pacman through pkexec or sudo. The feed is
 *   latest-linux.yml on x64 and latest-linux-arm64.yml on arm64.
 *
 * All platforms support download-progress events (electron-updater v6.8.0+).
 * quitAndInstall() handles restart natively — no external scripts.
 *
 * Every download is checked against its release's signed SHA256SUMS before it can be installed
 * (DSK-15, packages/shared version/update-verify.ts): "Restart to Update" appears only after the check passed. On Linux,
 * where the package is installed as root, quitting installs an update only once it passed
 * (autoInstallOnAppQuit stays off until then); on macOS and Windows the OS's own signing check
 * protects the install and a failed check also turns install-on-quit off. A download that fails
 * the check is deleted, reported (stage `verify`) and shown in Settings > App > About.
 *
 * An organization that installs each version itself switches all of this off with the managed setting
 * `appUpdates: off`: the app then asks the release area for nothing, downloads nothing and installs nothing, also not
 * when asked. It is read before each step, and a policy that arrives later takes back what was downloaded.
 */

import { autoUpdater } from 'electron-updater'
import { app, BrowserWindow } from 'electron'
import * as electron from 'electron'
import { platform } from 'os'
import * as path from 'path'
import * as fs from 'fs'
import { mainLog, autoUpdateLog } from './logger'
import { getAppVersion, listPublishedVersions, compareVersions, type PublishedVersion } from '@nexgile/shared/version'
import { getNexgileReleasesUrl, getNexgileUpdateFeedUrl, getNexgileVersionFeedUrl, ignoredServiceUrlOverrides } from '@nexgile/shared/nexgile-services'
import {
  getDismissedUpdateVersion,
  clearDismissedUpdateVersion,
  getLastLaunchedVersion,
  setLastLaunchedVersion,
  getUpdateHoldVersion,
  setUpdateHoldVersion,
  clearUpdateHoldVersion,
  getUpdateChannel,
  getUpdateChannelState,
  setUpdateChannel,
  type UpdateChannelState,
} from '@nexgile/shared/config'
import type { UpdateChannel } from '@nexgile/shared/managed-settings/types'
// Registers the managed settings loader, so the update channel an organization sets applies (issue #79)
import { onManagedSettingsChanged } from '@nexgile/shared/managed-settings'
import { readJsonFileSync } from '@nexgile/shared/utils/files'
import { reportUpdateError, reportUpdateVerifyFailure, updateErrorStage, type UpdateErrorReporter } from './update-error-report'
import { verifyDownloadedUpdate, type VerifyResult } from '@nexgile/shared/version/update-verify'
import { verifyUpdatePublisher } from './update-publisher'
import type { NsisUpdater } from 'electron-updater'
import { RPC_CHANNELS, type UpdateInfo } from '@nexgile/app-ui/shared/types'
import type { EventSink } from '@nexgile/server-core/transport'

/** Files electron-updater leaves in its cache when an update has been downloaded. */
export const DOWNLOADED_UPDATE_EXTENSIONS = ['.zip', '.exe', '.AppImage', '.deb', '.rpm', '.pacman', '.dmg', '.nupkg']

// Platform detection
const PLATFORM = platform()
const IS_MAC = PLATFORM === 'darwin'
const IS_WINDOWS = PLATFORM === 'win32'
const IS_LINUX = PLATFORM === 'linux'

/**
 * What Settings shows (in the user's language, key settings.about.updateNotVerified) when a download
 * fails the check; this English copy is the state's `error` for logs and older windows.
 */
export const UPDATE_NOT_VERIFIED_TEXT = 'This update could not be verified, so it was not installed. Try again later or download it from code.nexgile.com.'

/** Thrown where a caller waits for an update that failed the check (installVersion, installUpdate). */
export class UpdateNotVerifiedError extends Error {
  constructor() {
    super(UPDATE_NOT_VERIFIED_TEXT)
    this.name = 'UpdateNotVerifiedError'
  }
}

/** What a caller hears that asks for a version although the organization installs them; the app's own controls are gone then. */
export const UPDATES_OFF_TEXT = 'Your organisation installs new versions of Nexgile Code on this computer, so the app does not update itself.'

/** Thrown by everything that would look for, download or install a version while the organization does that itself. */
export class UpdatesOffError extends Error {
  constructor() {
    super(UPDATES_OFF_TEXT)
    this.name = 'UpdatesOffError'
  }
}

// Get the update cache directory path (for file watcher fallback on macOS)
// electron-updater uses these paths:
// - Windows: %LOCALAPPDATA%/{appName}-updater/pending
// - macOS: ~/Library/Caches/{appName}-updater/pending
// - Linux: ~/.cache/{appName}-updater/pending
function getUpdateCacheDir(): string {
  const appName = app.getName()
  if (IS_MAC) {
    return path.join(app.getPath('home'), 'Library', 'Caches', `${appName}-updater`, 'pending')
  } else if (IS_WINDOWS) {
    // Windows uses LOCALAPPDATA, not APPDATA (roaming)
    const localAppData = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local')
    return path.join(localAppData, `${appName}-updater`, 'pending')
  } else {
    // Linux
    return path.join(app.getPath('home'), '.cache', `${appName}-updater`, 'pending')
  }
}

// Module state — keeps track of update info for IPC queries
let updateInfo: UpdateInfo = {
  available: false,
  currentVersion: getAppVersion(),
  latestVersion: null,
  downloadState: 'idle',
  downloadProgress: 0,
}

let eventSink: EventSink | null = null

// Where update failures are reported (DSK-05): index.ts installs Sentry's captureException
let updateErrorReporter: UpdateErrorReporter | null = null

// The version electron-updater is fetching (from update-available), for the error report's update.version tag
let fetchingVersion: string | null = null

// The download that passed the check against the signed SHA256SUMS (DSK-15): only it can be installed
let verifiedUpdate: { version: string; file: string } | null = null

// Bumped by each update-available and each download, so the result of a check that a newer one overtook is dropped
let verifyGeneration = 0

// The check of the latest download (installVersion waits for it)
let pendingVerification: Promise<boolean> | null = null

// Flag to indicate update is in progress — used to prevent force exit during quitAndInstall
let __isUpdating = false

// Hook fired immediately before quitAndInstall, while BrowserWindows still exist.
// electron-updater destroys windows between quitAndInstall and before-quit firing,
// so the regular before-quit save site would see an empty array.
let beforeUpdateQuitHook: (() => void) | null = null

// Hook fired (awaited) immediately before quitAndInstall, AFTER the window
// snapshot. index.ts uses it to flush sessions + release resources BEFORE the
// installer quit, so before-quit no longer needs to preventDefault (which
// cancelled Squirrel.Mac's quit and left the update downloaded-but-not-installed).
let beforeUpdateInstallHook: (() => Promise<void>) | null = null

// Hook fired when quitAndInstall throws AFTER beforeUpdateInstallHook already tore
// the app down (sessions flushed, services disposed, lock released, isQuitting set).
// The process cannot safely keep running at that point — index.ts uses this to
// inform the user and relaunch into a fresh process instead of leaving a zombie
// app whose next quit would skip the flush entirely (#891).
let installQuitFailedHook: (() => void) | null = null

/**
 * Register a callback to run inside installUpdate() before quitAndInstall.
 * Used by index.ts to snapshot multi-window state while windows are still alive.
 */
export function setBeforeUpdateQuitHook(fn: () => void): void {
  beforeUpdateQuitHook = fn
}

/**
 * Register an async callback run (awaited) inside installUpdate() right before
 * quitAndInstall. index.ts uses it to run the full quit cleanup so the installer
 * handoff isn't interrupted by the before-quit handler's preventDefault (#891).
 */
export function setBeforeUpdateInstallHook(fn: () => Promise<void>): void {
  beforeUpdateInstallHook = fn
}

/**
 * Register the recovery callback for a quitAndInstall failure that happens after
 * the install cleanup hook already ran. index.ts relaunches the app from it.
 */
export function setInstallQuitFailedHook(fn: () => void): void {
  installQuitFailedHook = fn
}

/**
 * Check if an update installation is in progress.
 * Used by main process to avoid force-quitting during update.
 */
export function isUpdating(): boolean {
  return __isUpdating
}

/**
 * Report updater errors (check, download, checksum or signature, install) to the team. index.ts passes Sentry's
 * captureException; the error is scrubbed first (update-error-report.ts).
 */
export function setUpdateErrorReporter(reporter: UpdateErrorReporter | null): void {
  updateErrorReporter = reporter
}

/**
 * Set the event sink for broadcasting update events to renderer windows
 */
export function setAutoUpdateEventSink(sink: EventSink): void {
  eventSink = sink
}

// ─── First launch after an update ("Setting up workspace") ───────────────────

/**
 * Compare the running version with the one recorded at the previous launch.
 * On the first launch after an update, `postUpdate` goes to `setting-up` until
 * finishPostUpdateSetup() runs at the end of startup. Returns the status (or
 * undefined when this is not a post-update launch).
 *
 * `previousVersion` / `currentVersion` are injectable for tests.
 */
export function beginPostUpdateSetup(
  currentVersion: string = getAppVersion(),
  previousVersion: string | null = getLastLaunchedVersion(),
): UpdateInfo['postUpdate'] {
  if (previousVersion && previousVersion !== currentVersion) {
    updateInfo.postUpdate = { fromVersion: previousVersion, toVersion: currentVersion, state: 'setting-up' }
    autoUpdateLog.info(`First launch after update ${previousVersion} → ${currentVersion}: setting up`)
    broadcastUpdateInfo()
  }
  return updateInfo.postUpdate ? { ...updateInfo.postUpdate } : undefined
}

/** End of startup: record this version and mark the post-update setup done. */
export function finishPostUpdateSetup(currentVersion: string = getAppVersion()): void {
  try {
    setLastLaunchedVersion(currentVersion)
  } catch (error) {
    mainLog.warn('[auto-update] could not record the launched version', error)
  }
  if (updateInfo.postUpdate?.state === 'setting-up') {
    updateInfo.postUpdate = { ...updateInfo.postUpdate, state: 'done' }
    autoUpdateLog.info(`Post-update setup for ${currentVersion} done`)
    broadcastUpdateInfo()
  }
}

/**
 * Get current update info (called by IPC handler)
 */
export function getUpdateInfo(): UpdateInfo {
  return { ...updateInfo }
}

/**
 * Broadcast update info to all renderer windows.
 * Creates a snapshot to avoid race conditions during broadcast.
 */
function broadcastUpdateInfo(): void {
  if (!eventSink) return

  const snapshot = { ...updateInfo }
  eventSink(RPC_CHANNELS.update.AVAILABLE, { to: 'all' }, snapshot)
}

/**
 * Broadcast download progress to all renderer windows.
 */
function broadcastDownloadProgress(progress: number): void {
  if (!eventSink) return

  eventSink(RPC_CHANNELS.update.DOWNLOAD_PROGRESS, { to: 'all' }, progress)
}

// ─── Configure electron-updater ───────────────────────────────────────────────

// Auto-download updates in the background after detection
autoUpdater.autoDownload = true

// Install on app quit (if update is downloaded but user hasn't clicked "Restart"). On Linux only
// once the download passed the check against the signed SHA256SUMS (DSK-15): see update-downloaded.
autoUpdater.autoInstallOnAppQuit = !IS_LINUX

/**
 * Point electron-updater at the newest Nexgile release of the update channel
 * (the normal state). The channel is the organization's managed setting, else
 * the user's choice in Settings, else stable (issue #79). Read on every check,
 * so a channel change applies to the next one. Leaving beta never downgrades.
 */
function applyLatestReleaseFeed(): void {
  const channel = getUpdateChannel()
  autoUpdater.allowDowngrade = false
  autoUpdater.allowPrerelease = channel === 'beta'
  autoUpdater.setFeedURL({ provider: 'generic', url: getNexgileUpdateFeedUrl(channel) })
}

/** The update channel in force and whether the organization manages it. */
export function getUpdateChannelInfo(): UpdateChannelState {
  return getUpdateChannelState()
}

/** Save the user's update channel (refused while managed) and point the updater at it. */
export function setUpdateChannelPreference(channel: UpdateChannel): UpdateChannelState {
  setUpdateChannel(channel)
  applyLatestReleaseFeed()
  autoUpdateLog.info(`Update channel set to ${channel}`)
  return getUpdateChannelState()
}

applyLatestReleaseFeed()

/** Whether the organization installs the versions itself (managed setting `appUpdates: off`). */
function updatesOff(): boolean {
  return getUpdateChannelState().updatesOff
}

/** Every way to a version stops here while the organization installs them. */
function refuseWhenUpdatesOff(): void {
  if (updatesOff()) throw new UpdatesOffError()
}

/**
 * Follow the policy in force. Off: quitting installs nothing, and a version found or downloaded before the policy
 * arrived is no longer offered. On again: as at launch. (On macOS a download that finished before the policy arrived is
 * already with the system's installer, which puts it in place at the next quit; nothing after it is fetched.)
 */
async function applyUpdatePolicy(): Promise<void> {
  const off = updatesOff()
  autoUpdater.autoInstallOnAppQuit = !off && (!IS_LINUX || isVerifiedDownload(updateInfo.latestVersion))
  if (off && (updateInfo.available || updateInfo.downloadState !== 'idle')) {
    autoUpdateLog.info('The organisation installs the versions of this app: the update found before is taken back')
    verifyGeneration++
    const file = verifiedUpdate?.file
    verifiedUpdate = null
    updateInfo = { available: false, currentVersion: updateInfo.currentVersion, latestVersion: null, downloadState: 'idle', downloadProgress: 0 }
    broadcastUpdateInfo()
    await discardDownloadedUpdate(file)
  }
  // macOS: the app menu offers "Check for Updates" or not
  const { rebuildMenu } = await import('./menu')
  await rebuildMenu()
}

{
  let wasOff = updatesOff()
  if (wasOff) autoUpdateLog.info('The organisation installs the versions of this app (managed setting appUpdates): it does not update itself')
  if (wasOff) autoUpdater.autoInstallOnAppQuit = false
  onManagedSettingsChanged(() => {
    const off = updatesOff()
    if (off === wasOff) return
    wasOff = off
    applyUpdatePolicy().catch(error => autoUpdateLog.error('Applying the update policy failed', error))
  })
}

// Which host updates come from, and any override the app ignored (DSK-15): an override must be https:,
// or http: to this computer (tests). Names only: a value may hold a query string.
{
  const feed = getNexgileUpdateFeedUrl(getUpdateChannel())
  mainLog.info(`[auto-update] Update feed: ${feed}`)
  autoUpdateLog.info(`Update feed: ${feed}`)
  for (const name of ignoredServiceUrlOverrides()) {
    autoUpdateLog.warn(`${name} is ignored: a service URL override must be https:, or http: to 127.0.0.1, localhost or [::1]`)
  }
}

// ─── The check of each download (DSK-15) ─────────────────────────────────────

/**
 * The public keys updates are checked with: resources/update-keys, which build:copy puts next to the main
 * bundle (dist/resources, in the installed app's own folder when packaged); never a folder found through the working directory.
 * An unpackaged run (end-to-end tests) may name another folder with NEXGILE_UPDATE_KEYS_DIR; a packaged app
 * never reads that variable.
 */
export function updateKeysDir(): string {
  const override = process.env.NEXGILE_UPDATE_KEYS_DIR
  if (!app.isPackaged && override) return override
  return path.join(__dirname, 'resources', 'update-keys')
}

/** electron-updater's own session (system proxy, no cache), so the list comes the way the download came. */
function updaterFetch(): typeof fetch {
  try {
    const updaterSession = electron.session?.fromPartition('electron-updater', { cache: false })
    if (updaterSession?.fetch) return updaterSession.fetch.bind(updaterSession) as unknown as typeof fetch
  } catch (error) {
    mainLog.warn('[auto-update] electron-updater session unavailable, checking with fetch', error)
  }
  return fetch
}

/** electron-updater's record of the downloaded file (internal API; undefined before the first download). */
function downloadedUpdateHelper(): { file: string | null; clear(): Promise<void> } | undefined {
  return (autoUpdater as unknown as { downloadedUpdateHelper?: { file: string | null; clear(): Promise<void> } | null }).downloadedUpdateHelper ?? undefined
}

/** True when the download electron-updater holds for `version` is the one that passed the check. */
function isVerifiedDownload(version: string | null | undefined): boolean {
  if (!version || !verifiedUpdate || verifiedUpdate.version !== version) return false
  const helper = downloadedUpdateHelper()
  return helper === undefined || helper.file === verifiedUpdate.file
}

/** Delete a download that failed the check: electron-updater's pending folder and the file itself. */
async function discardDownloadedUpdate(file: string | undefined): Promise<void> {
  try {
    await downloadedUpdateHelper()?.clear()
  } catch (error) {
    autoUpdateLog.warn('Could not clear the updater cache', error)
  }
  if (file) {
    try {
      await fs.promises.rm(file, { force: true })
    } catch (error) {
      autoUpdateLog.warn('Could not delete the download that failed the check', error)
    }
  }
}

/**
 * Check a finished download against its release's signed SHA256SUMS. Passed: the update may be installed
 * (on Linux, install-on-quit is turned on now). Failed: the file is deleted, install-on-quit turned off, the
 * failure logged, reported and shown. False also when a newer download overtook this check.
 */
async function checkDownloadedUpdate(info: { version: string; downloadedFile?: string }): Promise<boolean> {
  const generation = ++verifyGeneration
  const file = info.downloadedFile
  const started = Date.now()
  const result: VerifyResult = file
    ? await verifyDownloadedUpdate({
        downloadedFile: file,
        fileName: path.basename(file),
        version: info.version,
        releasesUrl: getNexgileReleasesUrl(),
        keysDir: updateKeysDir(),
        fetch: updaterFetch(),
      })
    : { ok: false, reason: 'hash-mismatch', detail: 'electron-updater named no downloaded file' }
  if (generation !== verifyGeneration) {
    autoUpdateLog.info(`The check of ${info.version} was overtaken by a newer download; its result is not used`)
    return false
  }
  if (result.ok) {
    verifiedUpdate = { version: info.version, file: file! }
    const line = `Update ${info.version} verified: ${path.basename(file!)} matches the signed SHA256SUMS (key ${result.keyId}, ${Date.now() - started} ms)`
    mainLog.info(`[auto-update] ${line}`)
    autoUpdateLog.info(line)
    if (IS_LINUX) {
      autoUpdater.autoInstallOnAppQuit = true
      // electron-updater adds its quit handler only when install-on-quit is on as a download finishes, which on
      // Linux it was not; it reads the flag again at quit, so the handler installs only while it stays on.
      ;(autoUpdater as unknown as { addQuitHandler?: () => void }).addQuitHandler?.()
    }
    return true
  }

  verifiedUpdate = null
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdateLog.warn(`Update ${info.version} was not verified (${result.reason}): ${result.detail}. The download was deleted and will not be installed.`)
  await discardDownloadedUpdate(file)
  reportUpdateVerifyFailure(updateErrorReporter, { version: info.version, reason: result.reason })
  updateInfo = {
    ...updateInfo,
    available: true,
    latestVersion: info.version,
    downloadState: 'error',
    downloadProgress: 0,
    error: UPDATE_NOT_VERIFIED_TEXT,
    errorCode: 'not-verified',
  }
  broadcastUpdateInfo()
  return false
}

// Unpackaged runs (dev, end-to-end tests) skip updates unless NEXGILE_FORCE_DEV_UPDATES=1.
// A packaged app reads its updater cache settings from app-update.yml (written by
// electron-builder from `publish`); an unpackaged one gets the same file written here.
if (process.env.NEXGILE_FORCE_DEV_UPDATES === '1') {
  autoUpdater.forceDevUpdateConfig = true
  const devConfigPath = path.join(app.getPath('userData'), 'dev-app-update.yml')
  try {
    fs.mkdirSync(path.dirname(devConfigPath), { recursive: true })
    fs.writeFileSync(devConfigPath, `provider: generic\nurl: ${getNexgileUpdateFeedUrl(getUpdateChannel())}\nupdaterCacheDirName: nexgile-code-updater\n`)
    autoUpdater.updateConfigPath = devConfigPath
  } catch (error) {
    mainLog.warn('[auto-update] Could not write dev update config:', error)
  }
}

// Use the logger for electron-updater internal logging
autoUpdater.logger = {
  info: (msg: unknown) => mainLog.info('[electron-updater]', msg),
  warn: (msg: unknown) => mainLog.warn('[electron-updater]', msg),
  error: (msg: unknown) => mainLog.error('[electron-updater]', msg),
  debug: (msg: unknown) => mainLog.info('[electron-updater:debug]', msg),
}

// Windows: the publisher of a downloaded installer is checked by update-publisher.ts, which refuses the update when it
// cannot check, instead of electron-updater's check, which accepts it unchecked when PowerShell is slow (DSK-05).
if (IS_WINDOWS && 'verifyUpdateCodeSignature' in autoUpdater) {
  ;(autoUpdater as NsisUpdater).verifyUpdateCodeSignature = (publisherNames, file) =>
    verifyUpdatePublisher(publisherNames, file, {
      logger: {
        info: (msg) => mainLog.info('[auto-update]', msg),
        warn: (msg) => mainLog.warn('[auto-update]', msg),
      },
    })
}

// ─── Event handlers ───────────────────────────────────────────────────────────

autoUpdater.on('checking-for-update', () => {
  mainLog.info('[auto-update] Checking for updates...')
  // A new check starts clean: an earlier failure is no longer what the user should see
  if (updateInfo.downloadState === 'error' || updateInfo.error) {
    updateInfo = { ...updateInfo, downloadState: 'idle', error: undefined, errorCode: undefined }
    broadcastUpdateInfo()
  }
})

autoUpdater.on('update-available', (info) => {
  // The policy arrived during this check: the version is not offered, and its download is not kept (update-downloaded)
  if (updatesOff()) return
  autoUpdateLog.info(`Update available: ${updateInfo.currentVersion} → ${info.version}`)
  fetchingVersion = info.version
  // A check still running is about an earlier download (DSK-15). Until this version's download passed the
  // check, quitting installs nothing on Linux; on macOS and Windows install-on-quit is on again after a failure.
  verifyGeneration++
  autoUpdater.autoInstallOnAppQuit = !IS_LINUX || isVerifiedDownload(info.version)

  // First, check electron-updater's internal state (most reliable); ready only once it passed the check
  const internalState = checkElectronUpdaterState()
  if (internalState.ready && isVerifiedDownload(info.version)) {
    mainLog.info(`[auto-update] electron-updater reports download ready`)
    updateInfo = {
      ...updateInfo,
      available: true,
      latestVersion: info.version,
      downloadState: 'ready',
      downloadProgress: 100,
    }
    broadcastUpdateInfo()
    return
  }

  // Fallback: check if file exists in cache directory (a download from an earlier launch is checked
  // again when electron-updater reports it downloaded)
  const existing = checkForExistingDownload()
  if (existing.exists && isVerifiedDownload(info.version)) {
    mainLog.info(`[auto-update] Update already downloaded (file check), setting state to ready`)
    updateInfo = {
      ...updateInfo,
      available: true,
      latestVersion: info.version,
      downloadState: 'ready',
      downloadProgress: 100,
    }
    broadcastUpdateInfo()
    return
  }

  updateInfo = {
    ...updateInfo,
    available: true,
    latestVersion: info.version,
    // A check without auto-download (launch check while an update is held) only reports it
    downloadState: autoUpdater.autoDownload ? 'downloading' : 'idle',
    downloadProgress: 0,
  }
  broadcastUpdateInfo()
})

autoUpdater.on('update-not-available', (info) => {
  mainLog.info(`[auto-update] Already up to date (${info.version})`)
  fetchingVersion = null

  updateInfo = {
    ...updateInfo,
    available: false,
    latestVersion: info.version,
    downloadState: 'idle',
  }
  broadcastUpdateInfo()
})

autoUpdater.on('download-progress', (progress) => {
  const percent = Math.round(progress.percent)
  updateInfo = { ...updateInfo, downloadProgress: percent }
  broadcastDownloadProgress(percent)
})

autoUpdater.on('update-downloaded', async (info) => {
  // The policy arrived while this was coming in: it is not kept
  if (updatesOff()) {
    autoUpdater.autoInstallOnAppQuit = false
    autoUpdateLog.info(`Update ${info.version} is not kept: the organisation installs the versions of this app`)
    await discardDownloadedUpdate(info.downloadedFile)
    return
  }
  // Until the check passes, quitting installs nothing on Linux (DSK-15)
  if (IS_LINUX) autoUpdater.autoInstallOnAppQuit = false
  autoUpdateLog.info(`Update downloaded: v${info.version}`)

  const check = checkDownloadedUpdate(info)
  pendingVerification = check
  if (!(await check)) return

  updateInfo = {
    ...updateInfo,
    available: true,
    latestVersion: info.version,
    downloadState: 'ready',
    downloadProgress: 100,
    error: undefined,
    errorCode: undefined,
  }
  broadcastUpdateInfo()

  // Rebuild menu to show "Install Update..." option
  const { rebuildMenu } = await import('./menu')
  rebuildMenu()
})

autoUpdater.on('error', (error) => {
  autoUpdateLog.error('electron-updater error', error)
  // electron-updater emits every failure here once: a check, a download, its checksum or signature, an install
  const stage = updateErrorStage(error, updateInfo.downloadState)
  reportUpdateError(updateErrorReporter, error, { stage, version: stage === 'check' ? null : fetchingVersion ?? updateInfo.latestVersion })

  updateInfo = {
    ...updateInfo,
    downloadState: 'error',
    error: error.message,
    errorCode: undefined,
  }
  broadcastUpdateInfo()
})

// ─── Exported API ─────────────────────────────────────────────────────────────

/**
 * Check if electron-updater already has a validated download ready.
 * This uses electron-updater's internal state which is more reliable than file checks.
 */
function checkElectronUpdaterState(): { ready: boolean; version?: string } {
  try {
    // Access electron-updater's internal downloadedUpdateHelper
    // @ts-expect-error - accessing internal API for reliability
    const helper = autoUpdater.downloadedUpdateHelper
    if (helper) {
      mainLog.info(`[auto-update] downloadedUpdateHelper exists, cacheDir: ${helper.cacheDir}`)
      // @ts-expect-error - accessing internal API
      const versionInfo = helper.versionInfo
      if (versionInfo) {
        mainLog.info(`[auto-update] electron-updater has validated download: ${JSON.stringify(versionInfo)}`)
        return { ready: true, version: versionInfo.version }
      }
    }
  } catch (error) {
    mainLog.warn('[auto-update] Error checking electron-updater state:', error)
  }
  return { ready: false }
}

/**
 * Options for checkForUpdates
 */
interface CheckOptions {
  /** If true, automatically start download when update is found (default: true) */
  autoDownload?: boolean
  /** The user asked (Settings > Check Now): lifts the hold set after installing an earlier version */
  manual?: boolean
}

/**
 * Check if a downloaded update already exists in the cache directory.
 * This helps detect updates that were downloaded in a previous session.
 */
function checkForExistingDownload(): { exists: boolean; version?: string } {
  try {
    const cacheDir = getUpdateCacheDir()
    mainLog.info(`[auto-update] Checking cache directory: ${cacheDir}`)

    if (!fs.existsSync(cacheDir)) {
      mainLog.info(`[auto-update] Cache directory does not exist`)
      return { exists: false }
    }

    const files = fs.readdirSync(cacheDir)
    mainLog.info(`[auto-update] Files in cache: ${JSON.stringify(files)}`)

    // Look for update info file that electron-updater creates
    const updateInfoFile = files.find(f => f === 'update-info.json')
    if (updateInfoFile) {
      const infoPath = path.join(cacheDir, updateInfoFile)
      const info = readJsonFileSync(infoPath) as Record<string, unknown> | null
      mainLog.info(`[auto-update] update-info.json contents: ${JSON.stringify(info)}`)

      // electron-updater uses 'fileName' (not 'path') in update-info.json
      const fileName = (info?.fileName || info?.path) as string | undefined
      if (fileName && fs.existsSync(path.join(cacheDir, fileName))) {
        mainLog.info(`[auto-update] Found existing download via update-info.json: ${fileName}`)
        return { exists: true, version: info?.version as string }
      }
    }

    // Fallback: check for any installer/zip/dmg file
    const downloadFile = files.find(f => DOWNLOADED_UPDATE_EXTENSIONS.some(ext => f.endsWith(ext)))
    if (downloadFile) {
      mainLog.info(`[auto-update] Found existing download file: ${downloadFile}`)
      return { exists: true }
    }

    mainLog.info(`[auto-update] No existing download found in cache`)
    return { exists: false }
  } catch (error) {
    mainLog.warn('[auto-update] Error checking for existing download:', error)
    return { exists: false }
  }
}

/**
 * Check for available updates.
 * Returns the current UpdateInfo state after check completes.
 *
 * @param options.autoDownload - If false, only checks without downloading (for manual "Check Now")
 */
export async function checkForUpdates(options: CheckOptions = {}): Promise<UpdateInfo> {
  const { autoDownload = true, manual = false } = options

  refuseWhenUpdatesOff()
  if (manual) clearUpdateHoldVersion()
  applyLatestReleaseFeed()

  // Temporarily override autoDownload for this check if needed
  // (e.g., manual check from settings shouldn't auto-download on metered connections)
  const previousAutoDownload = autoUpdater.autoDownload
  autoUpdater.autoDownload = autoDownload

  try {
    // Check for updates - this returns a promise that resolves with the check result
    const result = await autoUpdater.checkForUpdates()

    // electron-updater returns null when updates are disabled (including unpackaged
    // development builds). No release was checked, so this is not "up to date".
    if (!result) {
      throw new Error(app.isPackaged
        ? 'The updater could not check for releases. Please try again.'
        : 'Updates are unavailable in this development build. Install a packaged Nexgile Code release to check for updates.')
    }

    // If update is available and was already downloaded, the update-downloaded event
    // should fire. Wait a moment for events to settle before returning.
    if (result?.updateInfo) {
      // Give electron-updater time to fire update-downloaded if file exists
      await new Promise(resolve => setTimeout(resolve, 500))

      // Double-check: if we're still showing 'downloading' but the download is there and passed the check
      if (updateInfo.downloadState === 'downloading') {
        const existing = checkForExistingDownload()
        if (existing.exists && isVerifiedDownload(updateInfo.latestVersion)) {
          mainLog.info('[auto-update] Update already downloaded, updating state to ready')
          updateInfo = {
            ...updateInfo,
            downloadState: 'ready',
            downloadProgress: 100,
          }
          broadcastUpdateInfo()
        }
      }
    }
  } catch (error) {
    autoUpdateLog.error('Update check failed', error)
    updateInfo = {
      ...updateInfo,
      downloadState: 'error',
      error: error instanceof Error ? error.message : 'Check failed',
      errorCode: undefined,
    }
    broadcastUpdateInfo()
  } finally {
    // Restore previous autoDownload setting
    autoUpdater.autoDownload = previousAutoDownload
  }

  return getUpdateInfo()
}

/**
 * Install the downloaded update and restart the app.
 * Calls electron-updater's quitAndInstall which handles:
 * - macOS: Extracts zip and swaps app bundle
 * - Windows: Runs NSIS installer silently
 * - Linux: Replaces the AppImage, or installs the new .deb / .rpm / .pacman
 * Then relaunches the app automatically.
 */
export async function installUpdate(): Promise<void> {
  refuseWhenUpdatesOff()
  if (updateInfo.downloadState !== 'ready') {
    throw new Error('No update ready to install')
  }
  // Only a download that passed the check against the signed SHA256SUMS (DSK-15)
  if (!isVerifiedDownload(updateInfo.latestVersion)) {
    autoUpdateLog.warn(`Not installing ${updateInfo.latestVersion}: its download has not passed the check`)
    throw new UpdateNotVerifiedError()
  }

  autoUpdateLog.info('Installing update and restarting...')

  updateInfo = { ...updateInfo, downloadState: 'installing' }
  broadcastUpdateInfo()

  // Clear dismissed version since user is explicitly updating
  clearDismissedUpdateVersion()

  // Set flag to prevent force exit from breaking electron-updater's shutdown sequence
  __isUpdating = true

  // Diagnostic correlation with before-quit's [update-flow] log. If these
  // window counts diverge, electron-updater is destroying windows between
  // here and before-quit firing — confirms the multi-window restore bug.
  autoUpdateLog.info('installUpdate pre-quit', {
    electronWindowCount: BrowserWindow.getAllWindows().length,
    downloadState: updateInfo.downloadState,
    latestVersion: updateInfo.latestVersion,
  })

  // Snapshot window state BEFORE quitAndInstall — electron-updater destroys
  // BrowserWindows between this call and before-quit firing, so the regular
  // before-quit save would clobber window-state.json with an empty array.
  try {
    beforeUpdateQuitHook?.()
  } catch (err) {
    autoUpdateLog.error('beforeUpdateQuit hook failed', err)
  }

  // Run the app's quit cleanup (session flush, timers, lock release) BEFORE the
  // installer hands off. This lets the before-quit handler skip its own
  // preventDefault-based cleanup, so Squirrel.Mac's quit runs to a real exit and
  // the update actually installs (#891).
  try {
    await beforeUpdateInstallHook?.()
  } catch (err) {
    autoUpdateLog.error('beforeUpdateInstall cleanup hook failed', err)
  }

  try {
    // isSilent=true: on Windows the NSIS installer runs without its wizard, as it does when the update is installed
    // on quit. The installer is the assisted one (oneClick: false), whose wizard, run for an update, waited for the
    // person with the old version still installed (windows-signing run 48700138759); a per-machine install still asks
    // for elevation. macOS and Linux ignore it.
    // isForceRunAfter=true ensures the app relaunches after install
    autoUpdater.quitAndInstall(true, true)
  } catch (error) {
    __isUpdating = false
    autoUpdateLog.error('quitAndInstall failed', error)
    reportUpdateError(updateErrorReporter, error, { stage: 'install', version: updateInfo.latestVersion })
    updateInfo = { ...updateInfo, downloadState: 'error' }
    broadcastUpdateInfo()
    // beforeUpdateInstallHook already tore the app down — recover via the
    // registered relaunch hook instead of leaving a zombie process (#891).
    try {
      installQuitFailedHook?.()
    } catch (hookErr) {
      autoUpdateLog.error('installQuitFailed hook failed', hookErr)
    }
    throw error
  }
}

/**
 * Result of update check on launch
 */
export interface UpdateOnLaunchResult {
  action: 'none' | 'skipped' | 'ready' | 'downloading'
  reason?: string
  version?: string | null
}

/**
 * Check for updates on app launch.
 * - Checks immediately (no delay)
 * - Respects dismissed version (skips notification but allows manual check)
 * - Auto-downloads if update available
 * - Does nothing where the organization installs the versions itself
 */
export async function checkForUpdatesOnLaunch(): Promise<UpdateOnLaunchResult> {
  if (updatesOff()) return { action: 'skipped', reason: 'managed' }
  autoUpdateLog.info('Checking for updates on launch...')

  // After the user installed an earlier version, don't update straight back to the
  // release they left; a newer one than that updates as usual.
  const heldVersion = getUpdateHoldVersion()
  const info = await checkForUpdates({ autoDownload: heldVersion === null })

  if (!info.available) {
    return { action: 'none' }
  }

  if (heldVersion !== null && info.latestVersion) {
    if (compareVersions(info.latestVersion, heldVersion) <= 0) {
      mainLog.info(`[auto-update] ${info.latestVersion} is held after a downgrade, not downloading`)
      return { action: 'skipped', reason: 'held', version: info.latestVersion }
    }
    clearUpdateHoldVersion()
    autoUpdater.downloadUpdate().catch(error => autoUpdateLog.error('Download after hold failed', error))
    updateInfo = { ...updateInfo, downloadState: 'downloading', downloadProgress: 0 }
    broadcastUpdateInfo()
  }

  // Check if this version was dismissed by user
  const dismissedVersion = getDismissedUpdateVersion()
  if (dismissedVersion === info.latestVersion) {
    mainLog.info(`[auto-update] Update ${info.latestVersion} was dismissed, skipping notification`)
    return { action: 'skipped', reason: 'dismissed', version: info.latestVersion }
  }

  if (info.downloadState === 'ready') {
    return { action: 'ready', version: info.latestVersion }
  }

  // Download in progress — will notify when ready via update-downloaded event
  return { action: 'downloading', version: info.latestVersion }
}

// ─── Earlier versions (downgrade) ─────────────────────────────────────────────

export interface AvailableVersions {
  currentVersion: string
  /** Published Nexgile releases, newest first */
  versions: PublishedVersion[]
}

/** Every published Nexgile release (from /releases/versions.json), newest first. */
export async function listAvailableVersions(): Promise<AvailableVersions> {
  refuseWhenUpdatesOff()
  // Beta releases are offered only on the beta channel (issue #79)
  const channel = getUpdateChannel()
  const versions = (await listPublishedVersions()).filter(v => channel === 'beta' || v.channel !== 'beta')
  return { currentVersion: getAppVersion(), versions }
}

/**
 * Download a specific published release (usually an earlier one) from
 * /releases/<version>/ so "Restart to update" installs it. Installing an earlier
 * version holds the newest release so the launch check doesn't undo the downgrade.
 */
export async function installVersion(version: string): Promise<UpdateInfo> {
  const target = version.replace(/^v/, '')
  const current = getAppVersion()
  if (target === current) {
    throw new Error(`Nexgile Code ${current} is already installed`)
  }
  const { versions } = await listAvailableVersions()
  if (!versions.some(v => v.version === target)) {
    throw new Error(`${target} is not a published Nexgile Code release`)
  }
  const newest = versions[0]!.version

  autoUpdateLog.info(`Installing Nexgile Code ${target} (current ${current}, newest ${newest})`)
  const previousAutoDownload = autoUpdater.autoDownload
  autoUpdater.autoDownload = true
  autoUpdater.allowDowngrade = true
  autoUpdater.setFeedURL({ provider: 'generic', url: getNexgileVersionFeedUrl(target) })
  pendingVerification = null
  try {
    const result = await autoUpdater.checkForUpdates()
    if (!result?.isUpdateAvailable || result.updateInfo.version !== target) {
      throw new Error(`The ${target} release could not be found on the update server`)
    }
    await result.downloadPromise
    // The same check as every update (DSK-15), against that version's own signed list
    if (!(await (pendingVerification ?? Promise.resolve(false))) || !isVerifiedDownload(target)) {
      throw new UpdateNotVerifiedError()
    }
    if (compareVersions(target, newest) < 0) {
      setUpdateHoldVersion(newest)
    } else {
      clearUpdateHoldVersion()
    }
  } catch (error) {
    updateInfo = {
      ...updateInfo,
      downloadState: 'error',
      error: error instanceof Error ? error.message : String(error),
      errorCode: error instanceof UpdateNotVerifiedError ? 'not-verified' : undefined,
    }
    broadcastUpdateInfo()
    throw error
  } finally {
    autoUpdater.autoDownload = previousAutoDownload
    applyLatestReleaseFeed()
  }
  return getUpdateInfo()
}
