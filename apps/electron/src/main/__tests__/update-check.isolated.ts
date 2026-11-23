import { describe, expect, it, mock } from 'bun:test'

// Isolated: replaces electron, electron-updater and the config module for this file only.
let lastLaunched: string | null = null
const broadcasts: unknown[] = []
const events = new Map<string, (...args: any[]) => void>()
const updater = {
  on: (event: string, fn: (...args: any[]) => void) => events.set(event, fn),
  autoDownload: true, autoInstallOnAppQuit: true, logger: null, setFeedURL: () => {},
  checkForUpdates: async (): Promise<any> => null,
}

mock.module('electron', () => ({
  app: { getName: () => 'Nexgile Code', getPath: () => '/tmp', isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
}))
mock.module('electron-updater', () => ({
  autoUpdater: updater,
}))
mock.module('@nexgile/shared/config', () => ({
  getDismissedUpdateVersion: () => null,
  clearDismissedUpdateVersion: () => {},
  getLastLaunchedVersion: () => lastLaunched,
  setLastLaunchedVersion: (v: string) => { lastLaunched = v },
  getUpdateHoldVersion: () => null,
  setUpdateHoldVersion: () => {},
  clearUpdateHoldVersion: () => {},
  getUpdateChannel: () => 'stable',
  getUpdateChannelState: () => ({ channel: 'stable', managed: false }),
  setUpdateChannel: () => {},
}))

const autoUpdate = await import('../auto-update')
autoUpdate.setAutoUpdateEventSink(((channel: string, _target: unknown, payload: unknown) => {
  broadcasts.push({ channel, payload })
}) as never)

describe('update check results', () => {
  it('reports a skipped development check as an error and broadcasts it', async () => {
    const info = await autoUpdate.checkForUpdates({ autoDownload: false, manual: true })
    expect(info.downloadState).toBe('error')
    expect(info.error).toContain('development build')
    expect(updater.autoDownload).toBe(true)
    expect(broadcasts.at(-1)).toMatchObject({ payload: { downloadState: 'error' } })
  })
  it('allows a real successful check after a skipped check', async () => {
    updater.checkForUpdates = async () => {
      events.get('checking-for-update')!()
      events.get('update-not-available')!({ version: '0.15.9' })
      return { updateInfo: { version: '0.15.9' }, isUpdateAvailable: false }
    }
    const info = await autoUpdate.checkForUpdates({ autoDownload: false })
    expect(info.downloadState).toBe('idle')
    expect(info.available).toBe(false)
    expect(info.error).toBeUndefined()
    expect(updater.autoDownload).toBe(true)
  })
  it('retains network failure details and restores auto-download', async () => {
    updater.autoDownload = false
    updater.checkForUpdates = async () => { throw new Error('getaddrinfo ENOTFOUND code.nexgile.com') }
    const info = await autoUpdate.checkForUpdates({ autoDownload: true })
    expect(info.downloadState).toBe('error')
    expect(info.error).toContain('ENOTFOUND')
    expect(updater.autoDownload).toBe(false)
    expect(broadcasts.at(-1)).toMatchObject({ payload: { error: info.error } })
  })
})
