/**
 * #87 (CW-22): the first launch after an update reports "setting up" in
 * UpdateInfo.postUpdate (shown inside the task), then "done", and records the
 * launched version.
 */
import { describe, expect, it, mock } from 'bun:test'

// Isolated: replaces electron, electron-updater and the config module for this file only.
let lastLaunched: string | null = null
const broadcasts: unknown[] = []

mock.module('electron', () => ({
  app: { getName: () => 'Nexgile Code', getPath: () => '/tmp', isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
}))
mock.module('electron-updater', () => ({
  autoUpdater: { on: () => {}, autoDownload: true, autoInstallOnAppQuit: true, logger: null, setFeedURL: () => {} },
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

describe('post-update setup', () => {
  it('is not a post-update launch on a first launch or the same version', () => {
    expect(autoUpdate.beginPostUpdateSetup('0.16.0', null)).toBeUndefined()
    expect(autoUpdate.beginPostUpdateSetup('0.16.0', '0.16.0')).toBeUndefined()
    expect(autoUpdate.getUpdateInfo().postUpdate).toBeUndefined()
  })

  it('goes setting-up → done, broadcasts both and records the version', () => {
    expect(autoUpdate.beginPostUpdateSetup('0.16.0', '0.15.8')).toEqual({ fromVersion: '0.15.8', toVersion: '0.16.0', state: 'setting-up' })
    expect(autoUpdate.getUpdateInfo().postUpdate?.state).toBe('setting-up')
    autoUpdate.finishPostUpdateSetup('0.16.0')
    expect(autoUpdate.getUpdateInfo().postUpdate).toEqual({ fromVersion: '0.15.8', toVersion: '0.16.0', state: 'done' })
    expect(lastLaunched).toBe('0.16.0')
    const states = broadcasts
      .filter((b): b is { channel: string; payload: { postUpdate?: { state: string } } } => (b as { channel: string }).channel === 'update:available')
      .map(b => b.payload.postUpdate?.state)
    expect(states).toEqual(['setting-up', 'done'])
  })
})
