/**
 * Every value the main process imports from `electron`, as inert stand-ins, for tests that mock `electron`.
 *
 * `bun test` runs all files in one process, and a `mock.module('electron', …)` lasts for the rest of
 * that run. The first mock of a module also fixes the names it exports: a later mock can change their
 * values but cannot add a name. So a file whose mock had no `shell` made every later
 * `import { shell } from 'electron'` fail to link, in whichever file ran next (DSK-13). Spread this
 * stub into every mock of `electron` and override only what the test needs:
 *
 *   mock.module('electron', () => ({ ...electronStub, ipcMain: { handle: () => {}, on: () => {} } }))
 *
 * `scripts/__tests__/mock-module-hygiene.test.ts` checks that each shared-process mock of `electron`
 * spreads this stub, and that the stub names every value the main process and the packages import from
 * `electron`. A value here does nothing: functions return undefined (or an empty list, a resolved
 * promise or false where callers expect one), and classes construct objects whose methods do nothing.
 *
 * The renderer's values (`ipcRenderer`, `contextBridge`, `webUtils`) are left out, as Electron leaves them
 * out of the main process: libraries tell a preload script by them (electron-log, once it sees
 * `ipcRenderer`, sets itself up as a preload and throws outside a page).
 */
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const noop = () => {}
const emitter = { on: noop, once: noop, off: noop, removeListener: noop, removeAllListeners: noop, emit: () => false }

class StubWindow {
  static getAllWindows = () => []
  static getFocusedWindow = () => null
  static fromWebContents = () => null
  static fromId = () => null
  webContents = { ...emitter, send: noop, id: 0, isDestroyed: () => false }
  on = noop
  once = noop
  isDestroyed = () => false
  loadURL = async () => {}
  close = noop
  destroy = noop
}

class StubView {
  webContents = { ...emitter, send: noop, id: 0, isDestroyed: () => false }
  setBounds = noop
}

class StubMenu {
  static buildFromTemplate = () => new StubMenu()
  static setApplicationMenu = noop
  static getApplicationMenu = () => null
  items: unknown[] = []
  popup = noop
  append = noop
}

class StubTray {
  on = noop
  setToolTip = noop
  setContextMenu = noop
  setImage = noop
  destroy = noop
}

class StubNotification {
  static isSupported = () => false
  on = noop
  show = noop
  close = noop
}

const emptyImage = { isEmpty: () => true, toPNG: () => Buffer.alloc(0), toDataURL: () => '', getSize: () => ({ width: 0, height: 0 }), resize: () => emptyImage }

export const electronStub = {
  app: {
    ...emitter,
    isPackaged: false,
    getPath: (name: string) => join(tmpdir(), `electron-stub-${name}`),
    getAppPath: () => process.cwd(),
    getName: () => 'electron-stub',
    getVersion: () => '0.0.0',
    getLocale: () => 'en-US',
    whenReady: () => Promise.resolve(),
    isReady: () => true,
    quit: noop,
    exit: noop,
    relaunch: noop,
    focus: noop,
    setAsDefaultProtocolClient: () => false,
    requestSingleInstanceLock: () => true,
    commandLine: { appendSwitch: noop, hasSwitch: () => false, getSwitchValue: () => '' },
    dock: { setIcon: noop, setBadge: noop, show: () => Promise.resolve(), hide: noop },
  },
  BrowserView: StubView,
  BrowserWindow: StubWindow,
  clipboard: { readText: () => '', writeText: noop, readImage: () => emptyImage, writeImage: noop },
  desktopCapturer: { getSources: async () => [] },
  dialog: {
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 0, checkboxChecked: false }),
    showMessageBoxSync: () => 0,
    showErrorBox: noop,
  },
  globalShortcut: { register: () => false, unregister: noop, unregisterAll: noop, isRegistered: () => false },
  ipcMain: { ...emitter, handle: noop, handleOnce: noop, removeHandler: noop },
  Menu: StubMenu,
  nativeImage: { createEmpty: () => emptyImage, createFromPath: () => emptyImage, createFromDataURL: () => emptyImage, createFromBuffer: () => emptyImage },
  nativeTheme: { ...emitter, shouldUseDarkColors: false, themeSource: 'system' },
  net: { fetch: async () => new Response(null, { status: 404 }), isOnline: () => false },
  Notification: StubNotification,
  powerMonitor: { ...emitter, getSystemIdleTime: () => 0 },
  powerSaveBlocker: { start: () => 0, stop: noop, isStarted: () => false },
  protocol: { handle: noop, unhandle: noop, isProtocolHandled: () => false, registerSchemesAsPrivileged: noop },
  safeStorage: { isEncryptionAvailable: () => false, encryptString: () => Buffer.alloc(0), decryptString: () => '' },
  screen: {
    ...emitter,
    getPrimaryDisplay: () => ({ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 }),
    getAllDisplays: () => [],
    getDisplayMatching: () => ({ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 }),
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  },
  session: { defaultSession: undefined, fromPartition: () => undefined },
  shell: { openExternal: async () => {}, openPath: async () => '', showItemInFolder: noop, trashItem: async () => {} },
  systemPreferences: { getMediaAccessStatus: () => 'not-determined', isTrustedAccessibilityClient: () => false },
  Tray: StubTray,
  utilityProcess: { fork: () => undefined },
  webContents: { fromId: () => undefined, getAllWebContents: () => [], getFocusedWebContents: () => null },
}
