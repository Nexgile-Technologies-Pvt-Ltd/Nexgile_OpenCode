/**
 * DSK-05 step 9: an electron-updater `error` event reaches the reporter index.ts installs (Sentry's captureException)
 * once, with the tags update.stage and update.version, and without the URL's query string or the home folder.
 */
import { describe, expect, it, mock } from 'bun:test'
import { homedir } from 'os'

// Isolated: replaces electron, electron-updater and the config module for this file only.
const events = new Map<string, (...args: any[]) => void>()
const updater = {
  on: (event: string, fn: (...args: any[]) => void) => events.set(event, fn),
  autoDownload: true, autoInstallOnAppQuit: true, logger: null, setFeedURL: () => {},
  checkForUpdates: async (): Promise<any> => null,
  quitAndInstall: () => { throw new Error(`EACCES: permission denied, rename '${homedir()}/Applications/Nexgile Code.app'`) },
}

mock.module('electron', () => ({
  app: { getName: () => 'Nexgile Code', getPath: () => '/tmp/nexgile-update-error-test', isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
}))
mock.module('electron-updater', () => ({ autoUpdater: updater }))
mock.module('@nexgile/shared/config', () => ({
  getDismissedUpdateVersion: () => null,
  clearDismissedUpdateVersion: () => {},
  getLastLaunchedVersion: () => null,
  setLastLaunchedVersion: () => {},
  getUpdateHoldVersion: () => null,
  setUpdateHoldVersion: () => {},
  clearUpdateHoldVersion: () => {},
  getUpdateChannel: () => 'stable',
  getUpdateChannelState: () => ({ channel: 'stable', managed: false }),
  setUpdateChannel: () => {},
}))
// The path is the test file's: '../menu' is auto-update.ts's './menu'. './menu' replaced nothing, so the real menu
// loaded after 'update-downloaded', and its zoom.ts asked the config stand-in above for an export it lacks: an
// unhandled SyntaxError that failed the macOS unit job (DSK-12, main run 46630779818)
mock.module('../menu', () => ({ rebuildMenu: () => {} }))

const autoUpdate = await import('../auto-update')
autoUpdate.setAutoUpdateEventSink((() => {}) as never)

const captured: Array<{ error: Error; context: { tags: Record<string, string> } }> = []
autoUpdate.setUpdateErrorReporter((error, context) => { captured.push({ error, context }) })

describe('update errors reach the reporter (Sentry)', () => {
  it('a failed check: once, stage check, version unknown, no query string and no home folder', () => {
    events.get('checking-for-update')!()
    events.get('error')!(new Error(`net::ERR_CONNECTION_REFUSED at http://127.0.0.1:9/releases/latest/latest.yml?noCache=1abcdef (${homedir()}/.config)`))
    expect(captured).toHaveLength(1)
    expect(captured[0]!.context).toEqual({ tags: { 'update.stage': 'check', 'update.version': 'unknown' } })
    expect(captured[0]!.error.message).toBe('net::ERR_CONNECTION_REFUSED at http://127.0.0.1:9/releases/latest/latest.yml (~/.config)')
    expect(captured[0]!.error.message).not.toContain('?')
    expect(captured[0]!.error.message).not.toContain(homedir())
    expect(autoUpdate.getUpdateInfo().downloadState).toBe('error')
  })

  it('a download whose checksum fails: stage download, the version being fetched', () => {
    events.get('checking-for-update')!()
    events.get('update-available')!({ version: '0.16.1' })
    expect(autoUpdate.getUpdateInfo().downloadState).toBe('downloading')
    events.get('error')!(Object.assign(new Error('sha512 checksum mismatch, expected abc, got def'), { code: 'ERR_CHECKSUM_MISMATCH' }))
    expect(captured).toHaveLength(2)
    expect(captured[1]!.context.tags).toEqual({ 'update.stage': 'download', 'update.version': '0.16.1' })
    expect((captured[1]!.error as Error & { code?: string }).code).toBe('ERR_CHECKSUM_MISMATCH')
  })

  it('an install that cannot start: stage install', async () => {
    events.get('checking-for-update')!()
    events.get('update-available')!({ version: '0.16.1' })
    events.get('update-downloaded')!({ version: '0.16.1' })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(autoUpdate.getUpdateInfo().downloadState).toBe('ready')
    await expect(autoUpdate.installUpdate()).rejects.toThrow('EACCES')
    expect(captured).toHaveLength(3)
    expect(captured[2]!.context.tags).toEqual({ 'update.stage': 'install', 'update.version': '0.16.1' })
    expect(captured[2]!.error.message).toBe("EACCES: permission denied, rename '~/Applications/Nexgile Code.app'")
  })

  it('a newer check that finds nothing forgets the version', () => {
    events.get('checking-for-update')!()
    events.get('update-not-available')!({ version: '0.16.0' })
    events.get('error')!(new Error('timeout'))
    expect(captured.at(-1)!.context.tags).toEqual({ 'update.stage': 'check', 'update.version': 'unknown' })
  })
})
