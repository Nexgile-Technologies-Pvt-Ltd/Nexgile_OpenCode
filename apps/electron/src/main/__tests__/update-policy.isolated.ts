/**
 * The managed setting `appUpdates: off`: an organization installs each version itself, so the app asks for nothing,
 * downloads nothing and installs nothing, also not when asked, and takes back what it had before the policy arrived.
 * The policy is a real policy file, read by the real loader.
 */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test'
import * as realOs from 'os'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'

// Isolated: replaces os (platform linux), electron, electron-updater, the config module and the check for this file only.
mock.module('os', () => ({ ...realOs, default: { ...realOs, platform: () => 'linux' }, platform: () => 'linux' }))

const dir = mkdtempSync(join(realOs.tmpdir(), 'nexgile-update-policy-'))
const policyFile = join(dir, 'managed-settings.json')
const policyBefore = process.env.NEXGILE_MANAGED_SETTINGS_FILE
process.env.NEXGILE_MANAGED_SETTINGS_FILE = policyFile
delete process.env.NEXGILE_UPDATE_URL
delete process.env.NEXGILE_SITE_URL
delete process.env.NEXGILE_UPDATE_KEYS_DIR
afterAll(() => {
  if (policyBefore === undefined) delete process.env.NEXGILE_MANAGED_SETTINGS_FILE
  else process.env.NEXGILE_MANAGED_SETTINGS_FILE = policyBefore
  rmSync(dir, { recursive: true, force: true })
})

const events = new Map<string, (...args: any[]) => any>()
const calls = { checks: 0, quitAndInstall: 0, cleared: 0, menus: 0, lists: 0 }
const helper = { file: null as string | null, clear: async () => { calls.cleared++; helper.file = null } }
const updater = {
  on: (event: string, fn: (...args: any[]) => any) => events.set(event, fn),
  autoDownload: true,
  autoInstallOnAppQuit: true,
  logger: null,
  setFeedURL: () => {},
  downloadedUpdateHelper: helper,
  addQuitHandler: () => {},
  checkForUpdates: async (): Promise<any> => {
    calls.checks++
    events.get('checking-for-update')!()
    events.get('update-not-available')!({ version: '0.16.0' })
    return { updateInfo: { version: '0.16.0' }, isUpdateAvailable: false }
  },
  quitAndInstall: () => { calls.quitAndInstall++ },
}
mock.module('electron', () => ({
  app: { getName: () => 'Nexgile Code', getPath: () => dir, isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
}))
mock.module('electron-updater', () => ({ autoUpdater: updater }))
mock.module('../menu', () => ({ rebuildMenu: async () => { calls.menus++ } }))
mock.module('@nexgile/shared/version/update-verify', () => ({
  verifyDownloadedUpdate: async () => ({ ok: true, keyId: '0123456789abcdef', sha256: 'a'.repeat(64) }),
}))
const realVersion = await import('@nexgile/shared/version')
mock.module('@nexgile/shared/version', () => ({
  ...realVersion,
  getAppVersion: () => '0.16.0',
  listPublishedVersions: async () => { calls.lists++; return [{ version: '0.16.1' }, { version: '0.16.0' }] },
}))
const { getManagedSettings, refreshManagedSettings } = await import('@nexgile/shared/managed-settings')
mock.module('@nexgile/shared/config', () => ({
  getDismissedUpdateVersion: () => null,
  clearDismissedUpdateVersion: () => {},
  getLastLaunchedVersion: () => null,
  setLastLaunchedVersion: () => {},
  getUpdateHoldVersion: () => null,
  setUpdateHoldVersion: () => {},
  clearUpdateHoldVersion: () => {},
  getUpdateChannel: () => 'stable',
  getUpdateChannelState: () => ({ channel: 'stable', managed: false, updatesOff: getManagedSettings().appUpdates === 'off' }),
  setUpdateChannel: () => {},
}))

/** Write the policy file and read it again, as the app does every 15 minutes. */
async function policy(settings: Record<string, unknown>): Promise<void> {
  writeFileSync(policyFile, JSON.stringify(settings))
  refreshManagedSettings()
  await new Promise(resolve => setTimeout(resolve, 20))
}

writeFileSync(policyFile, JSON.stringify({ appUpdates: 'off' }))
const autoUpdate = await import('../auto-update')
const infos: Array<{ available: boolean; downloadState: string; latestVersion: string | null }> = []
autoUpdate.setAutoUpdateEventSink(((_channel: string, _target: unknown, payload: any) => { infos.push(payload) }) as never)

/** electron-updater's events for one finished download of `version` (a real file the app may delete). */
async function download(version: string): Promise<string> {
  const file = join(dir, `Nexgile-Code-${version}-x64.AppImage`)
  writeFileSync(file, `package ${version}`)
  events.get('update-available')!({ version })
  helper.file = file
  await events.get('update-downloaded')!({ version, downloadedFile: file })
  return file
}

beforeEach(() => {
  Object.assign(calls, { checks: 0, quitAndInstall: 0, cleared: 0, menus: 0, lists: 0 })
  infos.length = 0
})

describe('appUpdates: off', () => {
  it('the app starts, asks for nothing and leaves quitting alone', async () => {
    expect(await autoUpdate.checkForUpdatesOnLaunch()).toEqual({ action: 'skipped', reason: 'managed' })
    expect(updater.autoInstallOnAppQuit).toBe(false)
    expect(calls).toMatchObject({ checks: 0, lists: 0 })
  })

  it('refuses each way to a version, in words that say who installs them', async () => {
    for (const attempt of [
      () => autoUpdate.checkForUpdates({ manual: true }),
      () => autoUpdate.installUpdate(),
      () => autoUpdate.listAvailableVersions(),
      () => autoUpdate.installVersion('0.16.1'),
    ]) {
      const error = await attempt().then(() => null, (e: unknown) => e)
      expect(error).toBeInstanceOf(autoUpdate.UpdatesOffError)
      expect((error as Error).message).toContain('Your organisation installs new versions')
    }
    expect(calls).toMatchObject({ checks: 0, quitAndInstall: 0, lists: 0 })
  })

  it('a download that ends after the policy arrived is deleted and never offered', async () => {
    const file = await download('0.16.1')
    expect(existsSync(file)).toBe(false)
    expect(autoUpdate.getUpdateInfo()).toMatchObject({ available: false, downloadState: 'idle' })
    expect(updater.autoInstallOnAppQuit).toBe(false)
    expect(infos).toEqual([])
  })
})

describe('a policy that changes while the app runs', () => {
  it('without the setting the app updates itself again', async () => {
    await policy({ updateChannel: 'stable' })
    expect(calls.menus).toBe(1)
    await autoUpdate.checkForUpdates({ manual: true })
    expect(calls.checks).toBe(1)
    const file = await download('0.16.1')
    expect(existsSync(file)).toBe(true)
    expect(autoUpdate.getUpdateInfo()).toMatchObject({ available: true, downloadState: 'ready', latestVersion: '0.16.1' })
    expect(updater.autoInstallOnAppQuit).toBe(true)
  })

  it('an update that is ready is taken back when the organization takes over', async () => {
    const file = helper.file!
    await policy({ updateChannel: 'stable', appUpdates: false })
    expect(updater.autoInstallOnAppQuit).toBe(false)
    expect(autoUpdate.getUpdateInfo()).toMatchObject({ available: false, downloadState: 'idle', latestVersion: null })
    expect(infos.at(-1)).toMatchObject({ available: false, downloadState: 'idle' })
    expect(existsSync(file)).toBe(false)
    expect(calls).toMatchObject({ menus: 1, cleared: 1 })
    await expect(autoUpdate.installUpdate()).rejects.toBeInstanceOf(autoUpdate.UpdatesOffError)
    expect(calls.quitAndInstall).toBe(0)
  })

  it('a change of another setting leaves the updates as they are', async () => {
    await policy({ updateChannel: 'beta', appUpdates: 'off' })
    expect(calls.menus).toBe(0)
  })
})
