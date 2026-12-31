/**
 * DSK-15: on Linux an update installs (Restart to Update, or on quit) only after its download passed the check against
 * the release's signed SHA256SUMS (update-verify.ts). The check itself is mocked here; update-verify.test.ts tests it.
 */
import { afterAll, describe, expect, it, mock } from 'bun:test'
import * as realOs from 'os'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'

// Isolated: replaces os (platform linux), electron, electron-updater, the config module, the version list and the
// check for this file only.
mock.module('os', () => ({ ...realOs, default: { ...realOs, platform: () => 'linux' }, platform: () => 'linux' }))

const dir = mkdtempSync(join(realOs.tmpdir(), 'nexgile-update-gating-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const events = new Map<string, (...args: any[]) => any>()
const calls = { quitHandlers: 0, quitAndInstall: 0, cleared: 0, holds: [] as string[] }
const helper = {
  file: null as string | null,
  clear: async () => { calls.cleared++; helper.file = null },
}
let checkResult: (() => Promise<any>) | null = null
const updater = {
  on: (event: string, fn: (...args: any[]) => any) => events.set(event, fn),
  autoDownload: true,
  autoInstallOnAppQuit: true,
  allowDowngrade: false,
  allowPrerelease: false,
  logger: null,
  setFeedURL: () => {},
  downloadedUpdateHelper: helper as typeof helper | null,
  addQuitHandler: () => { calls.quitHandlers++ },
  checkForUpdates: async (): Promise<any> => (checkResult ? checkResult() : null),
  downloadUpdate: async () => {},
  quitAndInstall: () => { calls.quitAndInstall++ },
}

mock.module('electron', () => ({
  app: { getName: () => 'Nexgile Code', getPath: () => dir, isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
}))
mock.module('electron-updater', () => ({ autoUpdater: updater }))
mock.module('../menu', () => ({ rebuildMenu: () => {} }))
mock.module('@nexgile/shared/config', () => ({
  getDismissedUpdateVersion: () => null,
  clearDismissedUpdateVersion: () => {},
  getLastLaunchedVersion: () => null,
  setLastLaunchedVersion: () => {},
  getUpdateHoldVersion: () => null,
  setUpdateHoldVersion: (version: string) => { calls.holds.push(version) },
  clearUpdateHoldVersion: () => {},
  getUpdateChannel: () => 'stable',
  getUpdateChannelState: () => ({ channel: 'stable', managed: false }),
  setUpdateChannel: () => {},
}))
const realVersion = await import('@nexgile/shared/version')
mock.module('@nexgile/shared/version', () => ({
  ...realVersion,
  getAppVersion: () => '0.16.0',
  listPublishedVersions: async () => [{ version: '0.16.9' }, { version: '0.16.0' }, { version: '0.15.0' }],
}))

type Verify = { ok: true; keyId: string; sha256: string } | { ok: false; reason: string; detail: string }
const verifyCalls: Array<Record<string, unknown>> = []
let nextVerify: () => Promise<Verify> = async () => ({ ok: true, keyId: '0123456789abcdef', sha256: 'a'.repeat(64) })
mock.module('@nexgile/shared/version/update-verify', () => ({
  verifyDownloadedUpdate: (options: Record<string, unknown>) => { verifyCalls.push(options); return nextVerify() },
}))

delete process.env.NEXGILE_UPDATE_URL
delete process.env.NEXGILE_SITE_URL
delete process.env.NEXGILE_UPDATE_KEYS_DIR

const autoUpdate = await import('../auto-update')
autoUpdate.setAutoUpdateEventSink((() => {}) as never)
const reports: Array<{ message: string; context: unknown }> = []
autoUpdate.setUpdateErrorReporter((error, context) => { reports.push({ message: error.message, context }) })

const passed = async (): Promise<Verify> => ({ ok: true, keyId: '0123456789abcdef', sha256: 'a'.repeat(64) })
const failed = (reason: string) => async (): Promise<Verify> => ({ ok: false, reason, detail: `${reason} in the test` })
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

/** electron-updater's events for one finished download of `version` at `file` (a real file the check may delete). */
async function download(version: string, name = `Nexgile-Code-${version}-x64.AppImage`): Promise<string> {
  const file = join(dir, name)
  writeFileSync(file, `package ${version}`)
  events.get('checking-for-update')!()
  events.get('update-available')!({ version })
  helper.file = file
  await events.get('update-downloaded')!({ version, downloadedFile: file })
  await tick()
  return file
}

describe('install gating on Linux (DSK-15)', () => {
  it('starts with install-on-quit off', () => {
    expect(updater.autoInstallOnAppQuit).toBe(false)
  })

  it('a download that passes: ready, install-on-quit on with its quit handler, Restart installs it', async () => {
    nextVerify = passed
    const file = await download('0.16.1')
    expect(verifyCalls.at(-1)).toMatchObject({
      downloadedFile: file,
      fileName: 'Nexgile-Code-0.16.1-x64.AppImage',
      version: '0.16.1',
      releasesUrl: 'https://code.nexgile.com/releases',
    })
    expect(String(verifyCalls.at(-1)!.keysDir).replace(/\\/g, '/')).toEndWith('/resources/update-keys')
    expect(autoUpdate.getUpdateInfo()).toMatchObject({ downloadState: 'ready', latestVersion: '0.16.1', errorCode: undefined })
    expect(updater.autoInstallOnAppQuit).toBe(true)
    expect(calls.quitHandlers).toBe(1)
    await autoUpdate.installUpdate()
    expect(calls.quitAndInstall).toBe(1)
  })

  it('a newer version found while one is ready: install-on-quit off until its own download passed', async () => {
    events.get('update-available')!({ version: '0.16.2' })
    expect(updater.autoInstallOnAppQuit).toBe(false)
  })

  it('Restart refuses a download electron-updater replaced after the check', async () => {
    nextVerify = passed
    await download('0.16.2')
    expect(autoUpdate.getUpdateInfo().downloadState).toBe('ready')
    helper.file = join(dir, 'another-file.AppImage')
    await expect(autoUpdate.installUpdate()).rejects.toBeInstanceOf(autoUpdate.UpdateNotVerifiedError)
    expect(calls.quitAndInstall).toBe(1)
    helper.file = join(dir, 'Nexgile-Code-0.16.2-x64.AppImage')
  })

  it('a download that fails: deleted, not installed, reported as a warning and shown in Settings', async () => {
    nextVerify = failed('signature-invalid')
    const handlersBefore = calls.quitHandlers
    const clearedBefore = calls.cleared
    const file = await download('0.16.3')
    expect(existsSync(file)).toBe(false)
    expect(calls.cleared).toBe(clearedBefore + 1)
    expect(updater.autoInstallOnAppQuit).toBe(false)
    expect(calls.quitHandlers).toBe(handlersBefore)
    expect(autoUpdate.getUpdateInfo()).toMatchObject({
      downloadState: 'error',
      latestVersion: '0.16.3',
      errorCode: 'not-verified',
      error: autoUpdate.UPDATE_NOT_VERIFIED_TEXT,
    })
    expect(reports.at(-1)).toEqual({
      message: 'update verification failed',
      context: { tags: { 'update.stage': 'verify', 'update.version': '0.16.3', 'update.reason': 'signature-invalid' }, level: 'warning' },
    })
    await expect(autoUpdate.installUpdate()).rejects.toThrow('No update ready to install')
    expect(calls.quitAndInstall).toBe(1)
  })

  it('the next check starts clean: the not-verified notice goes', () => {
    events.get('checking-for-update')!()
    expect(autoUpdate.getUpdateInfo()).toMatchObject({ downloadState: 'idle', error: undefined, errorCode: undefined })
  })

  it('a download electron-updater names no file for is not installed', async () => {
    nextVerify = passed
    const callsBefore = verifyCalls.length
    events.get('update-available')!({ version: '0.16.4' })
    await events.get('update-downloaded')!({ version: '0.16.4' })
    expect(verifyCalls.length).toBe(callsBefore)
    expect(autoUpdate.getUpdateInfo()).toMatchObject({ downloadState: 'error', errorCode: 'not-verified' })
    expect(reports.at(-1)!.context).toMatchObject({ tags: { 'update.reason': 'hash-mismatch', 'update.version': '0.16.4' } })
    expect(updater.autoInstallOnAppQuit).toBe(false)
  })

  it('a check overtaken by a newer download is not used', async () => {
    let finish: (result: Verify) => void = () => {}
    nextVerify = () => new Promise<Verify>(resolve => { finish = resolve })
    const file = join(dir, 'slow.AppImage')
    writeFileSync(file, 'slow')
    events.get('update-available')!({ version: '0.16.5' })
    helper.file = file
    const handled = events.get('update-downloaded')!({ version: '0.16.5', downloadedFile: file })
    events.get('update-available')!({ version: '0.16.6' })
    finish({ ok: true, keyId: '0123456789abcdef', sha256: 'a'.repeat(64) })
    await handled
    expect(autoUpdate.getUpdateInfo().downloadState).not.toBe('ready')
    expect(autoUpdate.getUpdateInfo().latestVersion).toBe('0.16.6')
    expect(updater.autoInstallOnAppQuit).toBe(false)
    expect(existsSync(file)).toBe(true)
  })

  it('installing an earlier version waits for its check: a failure keeps the newest release unheld', async () => {
    nextVerify = failed('hash-mismatch')
    checkResult = async () => {
      const file = join(dir, 'Nexgile-Code-0.15.0-x64.AppImage')
      writeFileSync(file, 'old package')
      helper.file = file
      const handled = events.get('update-downloaded')!({ version: '0.15.0', downloadedFile: file })
      return { isUpdateAvailable: true, updateInfo: { version: '0.15.0' }, downloadPromise: Promise.resolve([file]).then(async r => { await tick(); void handled; return r }) }
    }
    await expect(autoUpdate.installVersion('0.15.0')).rejects.toBeInstanceOf(autoUpdate.UpdateNotVerifiedError)
    expect(calls.holds).toEqual([])
    expect(autoUpdate.getUpdateInfo()).toMatchObject({ downloadState: 'error', errorCode: 'not-verified' })
  })

  it('installing an earlier version whose download passes holds the newest release and is ready', async () => {
    nextVerify = passed
    checkResult = async () => {
      const file = join(dir, 'Nexgile-Code-0.15.0-x64.AppImage')
      writeFileSync(file, 'old package')
      helper.file = file
      const handled = events.get('update-downloaded')!({ version: '0.15.0', downloadedFile: file })
      return { isUpdateAvailable: true, updateInfo: { version: '0.15.0' }, downloadPromise: Promise.resolve(handled).then(() => [file]) }
    }
    const info = await autoUpdate.installVersion('0.15.0')
    expect(info).toMatchObject({ downloadState: 'ready', latestVersion: '0.15.0' })
    expect(calls.holds).toEqual(['0.16.9'])
    expect(updater.autoInstallOnAppQuit).toBe(true)
    checkResult = null
  })
})
