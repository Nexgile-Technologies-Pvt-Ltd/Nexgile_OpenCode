/**
 * Tests for BrowserPaneManager.
 *
 * Mocks Electron BrowserWindow and session modules to validate lifecycle,
 * session binding, and navigation behavior.
 */

import { describe, it, expect, beforeEach, afterAll, mock, spyOn } from 'bun:test'
import { electronStub } from './support/electron-stub'

const createdWindows: any[] = []
/**
 * How many toolbar loads fail, for the windows made since the last `beforeEach`. Each window keeps the
 * count it was made with: an instance an earlier test left retrying (every 500 ms) must not use up the
 * failures the next test sets, whatever order the tests run in.
 */
let toolbarLoadFailures = { remaining: 0 }
const mockShellOpenExternal = mock(async () => {})
const mockShellOpenPath = mock(async (_path: string) => '')
const mockIpcMainHandle = mock(() => {})
/** `ipcMain.on` listeners by channel: the page preload's requests (BRW-11) are sent through these. */
const ipcMainListeners = new Map<string, Function>()
const mockIpcMainOn = mock((channel: string, listener: Function) => { ipcMainListeners.set(channel, listener) })
const mockShowOpenDialog = mock(async (..._args: any[]) => ({ canceled: true, filePaths: [] as string[] }))
const mockShowMessageBoxSync = mock((..._args: any[]) => 1)

// Electron assigns every webContents a unique numeric id; the manager keys popup
// and page lookups on it, so the mock must too.
let nextMockWebContentsId = 1

function createMockWebContents() {
  const listeners: Record<string, Function[]> = {}
  const failures = toolbarLoadFailures
  let currentUrl = 'about:blank'
  return {
    id: nextMockWebContentsId++,
    userAgent: 'Mock Chrome Electron/99.0.0',
    session: {},
    isDestroyed: mock(() => false),
    on: (event: string, cb: Function) => {
      if (!listeners[event]) listeners[event] = []
      listeners[event].push(cb)
    },
    loadURL: mock(async (url: string) => {
      currentUrl = url
      const isToolbarUrl = typeof url === 'string' && url.includes('browser-toolbar.html')
      if (isToolbarUrl && failures.remaining > 0) {
        failures.remaining--
        throw new Error('mock toolbar load failure')
      }
    }),
    loadFile: mock(async (path: string, _opts?: unknown) => {
      // Only the toolbar document fails; the page view also loads files (the empty-state page).
      const isToolbarFile = typeof path === 'string' && path.includes('browser-toolbar.html')
      if (isToolbarFile && failures.remaining > 0) {
        failures.remaining--
        throw new Error('mock toolbar load failure')
      }
    }),
    getTitle: mock(() => 'Test Page'),
    getURL: mock(() => currentUrl),
    canGoBack: mock(() => false),
    canGoForward: mock(() => false),
    goBack: mock(() => {}),
    goForward: mock(() => {}),
    reload: mock(() => {}),
    stop: mock(() => {}),
    setUserAgent: mock(() => {}),
    setBackgroundColor: mock(() => {}),
    capturePage: mock(async () => {
      const img = {
        isEmpty: () => false,
        getSize: () => ({ width: 2400, height: 1800 }),
        resize: (_opts: any) => img,
        toPNG: () => Buffer.from('fake-png'),
        toJPEG: (_quality: number) => Buffer.from('fake-jpeg'),
      }
      return img
    }),
    // The paint probe (two animation frames) resolves at once; tests that need a page that isn't
    // painting override it.
    executeJavaScript: mock(async (expr: string) => (expr.includes('requestAnimationFrame') ? true : eval(expr))),
    setBackgroundThrottling: mock((_allowed: boolean) => {}),
    focus: mock(() => {}),
    setWindowOpenHandler: mock((_handler: any) => {}),
    send: mock((_channel: string, _payload?: unknown) => {}),
    debugger: {
      attach: mock(() => {}),
      detach: mock(() => {}),
      sendCommand: mock(async () => ({ nodes: [] })),
      on: mock(() => {}),
    },
    _listeners: listeners,
    _emit: (event: string, ...args: any[]) => {
      for (const cb of listeners[event] || []) cb({}, ...args)
    },
    // What the app itself emits on a tab (the answer to a page's question, for a recording)
    emit: mock((_event: string, ..._args: any[]) => true),
  }
}

/**
 * Electron's `did-create-window` handler signature is `(window, details)` with no
 * leading event object, unlike most webContents events, so it cannot go through
 * the mock's `_emit` (which prepends one).
 */
function emitDidCreateWindow(webContents: any, popupWindow: any, details: { url?: string }): void {
  for (const cb of webContents._listeners['did-create-window'] || []) cb(popupWindow, details)
}

function createMockBrowserView() {
  const webContents = createMockWebContents()
  return {
    webContents,
    setBounds: mock(() => {}),
    setAutoResize: mock(() => {}),
  }
}

function createMockWindow(opts?: { width?: number; height?: number; minWidth?: number; minHeight?: number }) {
  const listeners: Record<string, Function[]> = {}
  const webContents = createMockWebContents()
  let contentWidth = opts?.width ?? 1200
  let contentHeight = opts?.height ?? 900
  const minWidth = opts?.minWidth ?? 0
  const minHeight = opts?.minHeight ?? 0
  let visible = false
  let maximized = false

  const win = {
    webContents,
    on: (event: string, cb: Function) => {
      if (!listeners[event]) listeners[event] = []
      listeners[event].push(cb)
    },
    once: (event: string, cb: Function) => {
      const wrapped = (...args: any[]) => {
        listeners[event] = (listeners[event] || []).filter(fn => fn !== wrapped)
        cb(...args)
      }
      if (!listeners[event]) listeners[event] = []
      listeners[event].push(wrapped)
    },
    _emit: (event: string, ...args: any[]) => {
      for (const cb of listeners[event] || []) cb(...args)
    },
    isDestroyed: mock(() => false),
    isMinimized: mock(() => false),
    restore: mock(() => {}),
    show: mock(() => { visible = true }),
    showInactive: mock(() => { visible = true }),
    isVisible: mock(() => visible),
    maximize: mock(() => { visible = true; maximized = true }),
    isMaximized: mock(() => maximized),
    moveTop: mock(() => {}),
    getOpacity: mock(() => 1),
    setOpacity: mock((_opacity: number) => {}),
    getBounds: mock(() => ({ x: 40, y: 60, width: contentWidth, height: contentHeight })),
    setBounds: mock((_bounds: { x: number; y: number; width: number; height: number }) => {}),
    setPosition: mock((_x: number, _y: number) => {}),
    setSkipTaskbar: mock((_skip: boolean) => {}),
    setIgnoreMouseEvents: mock((_ignore: boolean) => {}),
    setAlwaysOnTop: mock((_flag: boolean, _level?: string) => {}),
    setWindowButtonVisibility: mock((_visible: boolean) => {}),
    hide: mock(() => {
      visible = false
      win._emit('hide')
    }),
    focus: mock(() => {}),
    destroy: mock(() => {
      win._emit('closed')
    }),
    setBrowserView: mock((_view: any) => {}),
    addBrowserView: mock((_view: any) => {}),
    setTopBrowserView: mock((_view: any) => {}),
    getContentSize: mock(() => [contentWidth, contentHeight]),
    setContentSize: mock((width: number, height: number) => {
      contentWidth = Math.max(minWidth, Math.floor(width))
      contentHeight = Math.max(minHeight, Math.floor(height))
    }),
    loadURL: mock(async (_url: string) => {}),
  }
  createdWindows.push(win)
  return win
}

mock.module('electron', () => ({
  ...electronStub,
  app: {
    getPath: mock((name: string) => name === 'downloads' ? '/tmp/mock-downloads' : `/tmp/mock-${name}`),
  },
  BrowserWindow: class MockBrowserWindow {
    static getFocusedWindow = mock((): any => null)
    webContents: any
    constructor(opts?: any) {
      const win = createMockWindow(opts)
      this.webContents = win.webContents
      Object.assign(this, win)
    }
  },
  BrowserView: class MockBrowserView {
    webContents: any
    constructor(_opts?: any) {
      const view = createMockBrowserView()
      this.webContents = view.webContents
      Object.assign(this, view)
    }
  },
  ipcMain: {
    handle: mockIpcMainHandle,
    on: mockIpcMainOn,
  },
  dialog: {
    showOpenDialog: mockShowOpenDialog,
    showSaveDialog: mock(async () => ({ canceled: true })),
    showMessageBoxSync: mockShowMessageBoxSync,
  },
  Menu: {
    buildFromTemplate: mock(() => ({
      popup: mock(() => {}),
    })),
  },
  nativeTheme: {
    shouldUseDarkColors: false,
  },
  screen: {
    getDisplayMatching: mock(() => ({ id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } })),
    getAllDisplays: mock(() => [
      { bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
      { bounds: { x: 1920, y: 0, width: 2560, height: 1440 } },
    ]),
  },
  shell: {
    openExternal: mockShellOpenExternal,
    openPath: mockShellOpenPath,
  },
  session: {
    fromPartition: mock(() => ({
      setPermissionCheckHandler: mock(() => {}),
      setPermissionRequestHandler: mock(() => {}),
      webRequest: {
        onBeforeRequest: mock((_cb: any) => {}),
        onCompleted: mock((_cb: any) => {}),
        onErrorOccurred: mock((_cb: any) => {}),
        onSendHeaders: mock((_cb: any) => {}),
      },
      protocol: {
        handle: mock((_scheme: string, _handler: any) => {}),
        isProtocolHandled: mock(() => false),
      },
      on: mock((_event: string, _cb: any) => {}),
    })),
  },
}))
// Put the stub back for the files that run after this one in the same `bun test` (DSK-13)
afterAll(() => {
  mock.module('electron', () => electronStub)
})

// Over the real logger, so its other exports stay for the files that run after this one (DSK-13)
const actualLogger = { ...(await import('../logger')) }
mock.module('../logger', () => {
  const stubLog = { info: () => {}, error: () => {}, warn: () => {}, debug: () => {} }
  return {
    ...actualLogger,
    mainLog: stubLog,
    sessionLog: stubLog,
    handlerLog: stubLog,
    windowLog: stubLog,
    agentLog: stubLog,
    searchLog: stubLog,
    isDebugMode: false,
    getLogFilePath: () => '/tmp/main.log',
  }
})
// Put the real module back for the files that run after this one in the same `bun test` (DSK-13)
afterAll(() => {
  mock.module('../logger', () => actualLogger)
})

// Stub BrowserCDP through prototype spies, not mock.module(): Bun module mocks
// leak across files in the same test process, and a module mock here replaced
// the real class for browser-cdp.test.ts whenever both ran in one `bun test`.
// Tests that need different behavior assign their own mock on `instance.cdp`.
const { BrowserCDP } = await import('../browser-cdp')
const geometry = (ref: string, x = 0, size = 10) => ({
  ref,
  box: { x, y: x, width: size, height: size },
  clickPoint: { x: x + size / 2, y: x + size / 2 },
})
const browserCdpSpies = [
  spyOn(BrowserCDP.prototype, 'detach').mockImplementation(() => {}),
  spyOn(BrowserCDP.prototype, 'getAccessibilitySnapshot').mockImplementation(async () => ({
    url: 'https://example.com',
    title: 'Example',
    nodes: [],
  })),
  spyOn(BrowserCDP.prototype, 'clickElement').mockImplementation(async () => geometry('@e1') as any),
  spyOn(BrowserCDP.prototype, 'fillElement').mockImplementation(async () => geometry('@e1') as any),
  spyOn(BrowserCDP.prototype, 'selectOption').mockImplementation(async () => geometry('@e1')),
  spyOn(BrowserCDP.prototype, 'renderTemporaryOverlay').mockImplementation(async () => {}),
  spyOn(BrowserCDP.prototype, 'clearTemporaryOverlay').mockImplementation(async () => {}),
  spyOn(BrowserCDP.prototype, 'getViewportMetrics').mockImplementation(async () => ({ width: 1200, height: 900, dpr: 2, scrollX: 0, scrollY: 0 })),
  spyOn(BrowserCDP.prototype, 'getElementGeometry').mockImplementation(async () => geometry('@e1')),
  spyOn(BrowserCDP.prototype, 'getElementGeometryBySelector').mockImplementation(async () => geometry('selector:div.card', 5, 20)),
]
afterAll(() => {
  for (const spy of browserCdpSpies) spy.mockRestore()
})

const { BrowserPaneManager, isSignInPopupUrl } = await import('../browser-pane-manager')
const { PICKER_WORLD_ID, CANCEL_PICKER_SCRIPT, visibleCrop } = await import('../browser-pane-manager/picker')

/**
 * The toolbar is a BrowserView inside a chromeless window. The manager treats the
 * window as ready once the toolbar document finishes loading (not on the window's
 * `ready-to-show`), so tests simulate that event on the toolbar's webContents.
 */
function emitToolbarDocumentLoaded(instance: any): void {
  instance.toolbarView.webContents.getURL = mock(() => `file:///app/renderer/browser-toolbar.html?instanceId=${instance.id}`)
  instance.toolbarView.webContents._emit('did-finish-load')
}

/** Runs `fn` with `process.platform` reporting `platform`, then restores it. */
async function withPlatform<T>(platform: NodeJS.Platform, fn: () => Promise<T>): Promise<T> {
  const original = Object.getOwnPropertyDescriptor(process, 'platform')!
  Object.defineProperty(process, 'platform', { ...original, value: platform })
  try {
    return await fn()
  } finally {
    Object.defineProperty(process, 'platform', original)
  }
}

describe('BrowserPaneManager', () => {
  let manager: InstanceType<typeof BrowserPaneManager>

  beforeEach(() => {
    createdWindows.length = 0
    toolbarLoadFailures = { remaining: 0 }
    mockShellOpenExternal.mockClear()
    mockIpcMainHandle.mockClear()
    manager = new BrowserPaneManager()
  })

  it('creates and lists instances', () => {
    const id = manager.createInstance('test-1')
    const list = manager.listInstances()
    expect(id).toBe('test-1')
    expect(list).toHaveLength(1)
    expect(list[0].id).toBe('test-1')
    expect(list[0].agentControlActive).toBe(false)
  })

  it('is idempotent when explicit ID already exists', () => {
    const first = manager.createInstance('same-id')
    const second = manager.createInstance('same-id')
    expect(first).toBe('same-id')
    expect(second).toBe('same-id')
    expect(manager.listInstances()).toHaveLength(1)
  })

  it('allows http(s) popups with shared browser partition', () => {
    manager.createInstance('popup-allow')
    const instance = (manager as any).instances.get('popup-allow')
    const openHandler = instance.pageView.webContents.setWindowOpenHandler.mock.calls[0][0]

    const result = openHandler({
      url: 'https://accounts.google.com/o/oauth2/v2/auth',
      disposition: 'new-popup',
      frameName: 'oauth-popup',
    })

    expect(result.action).toBe('allow')
    expect(result.overrideBrowserWindowOptions?.webPreferences?.partition).toBe('persist:browser-pane')
    expect(result.overrideBrowserWindowOptions?.webPreferences?.nodeIntegration).toBe(false)
    expect(result.overrideBrowserWindowOptions?.webPreferences?.contextIsolation).toBe(true)
  })

  it('denies app deep-link popups and forwards to deep-link handler', async () => {
    manager.createInstance('popup-deeplink')
    const instance = (manager as any).instances.get('popup-deeplink')
    const openHandler = instance.pageView.webContents.setWindowOpenHandler.mock.calls[0][0]

    const result = openHandler({
      url: 'nexgilecode://settings',
      disposition: 'new-popup',
      frameName: '',
    })

    expect(result).toEqual({ action: 'deny' })
    await Bun.sleep(0)
    expect(mockShellOpenExternal).toHaveBeenCalledWith('nexgilecode://settings')
  })

  it('destroys child popups when parent instance is destroyed', () => {
    manager.createInstance('popup-parent')
    const instance = (manager as any).instances.get('popup-parent')

    const popupWindow = createMockWindow({ width: 520, height: 720 })
    emitDidCreateWindow(instance.pageView.webContents, popupWindow, { url: 'https://accounts.google.com/signin' })

    expect((manager as any).popupWindowsByParentInstanceId.get('popup-parent')?.size).toBe(1)

    manager.destroyInstance('popup-parent')

    expect(popupWindow.destroy).toHaveBeenCalledTimes(1)
    expect((manager as any).popupWindowsByParentInstanceId.has('popup-parent')).toBe(false)
  })

  it('keeps browser windows and their popups out of the macOS Window menu', () => {
    manager.createInstance('window-menu')
    const instance = (manager as any).instances.get('window-menu')
    const popupWindow = createMockWindow({ width: 520, height: 720 })
    emitDidCreateWindow(instance.pageView.webContents, popupWindow, { url: 'https://accounts.google.com/signin' })

    // The property is macOS-only; elsewhere it is left unset.
    const expected = process.platform === 'darwin' ? true : undefined
    expect(instance.window.excludedFromShownWindowsMenu).toBe(expected)
    expect((popupWindow as any).excludedFromShownWindowsMenu).toBe(expected)
  })

  it('destroys instances', () => {
    manager.createInstance('d1')
    manager.destroyInstance('d1')
    expect(manager.listInstances()).toHaveLength(0)
  })

  it('destroys instance via toolbar destroy IPC handler', async () => {
    manager.createInstance('d-ipc-destroy')
    manager.registerToolbarIpc()

    const destroyRegistration = (
      mockIpcMainHandle.mock.calls as unknown as Array<[
        string,
        (_event: unknown, instanceId: string) => Promise<void>,
      ]>
    ).find(([channel]) => channel === 'browser-toolbar:destroy')

    expect(destroyRegistration).toBeTruthy()
    if (!destroyRegistration) throw new Error('Expected browser-toolbar:destroy IPC registration')

    const [, destroyHandler] = destroyRegistration
    await destroyHandler({}, 'd-ipc-destroy')

    expect(manager.listInstances()).toHaveLength(0)
  })

  it('emits removed callback exactly once when destroy triggers closed', () => {
    const removed: string[] = []
    manager.onRemoved((id) => removed.push(id))

    manager.createInstance('d-removed-once')
    manager.destroyInstance('d-removed-once')

    expect(removed).toEqual(['d-removed-once'])
    expect(manager.listInstances()).toHaveLength(0)
  })

  it('ignores late state events after instance was removed', () => {
    const states: string[] = []
    manager.onStateChange((info) => states.push(info.id))

    manager.createInstance('d-late-state')
    const instance = (manager as any).instances.get('d-late-state')
    states.length = 0

    manager.destroyInstance('d-late-state')
    const countAfterDestroy = states.length

    instance.window._emit('hide')
    instance.window._emit('show')

    expect(states.length).toBe(countAfterDestroy)
  })

  it('binds and unbinds sessions', () => {
    manager.createInstance('b1')
    manager.bindSession('b1', 'session-abc')
    expect(manager.listInstances()[0].boundSessionId).toBe('session-abc')
    expect(manager.listInstances()[0].ownerType).toBe('session')

    manager.unbindSession('b1')
    expect(manager.listInstances()[0].boundSessionId).toBeNull()
    expect(manager.listInstances()[0].ownerType).toBe('manual')
  })

  it('createForSession returns canonical bound instance', () => {
    const id1 = manager.createForSession('sess-1')
    const id2 = manager.createForSession('sess-1')
    const info = manager.listInstances()[0]

    expect(id1).toBe(id2)
    expect(info.ownerType).toBe('session')
    expect(info.ownerSessionId).toBe('sess-1')
    expect(manager.listInstances()).toHaveLength(1)
  })

  it('getOrCreateForSession reuses existing instance', () => {
    const id1 = manager.getOrCreateForSession('sess-1')
    const id2 = manager.getOrCreateForSession('sess-1')
    expect(id1).toBe(id2)
    expect(manager.listInstances()).toHaveLength(1)
  })

  it('createForSession reuses an unbound manual window before creating new', () => {
    manager.createInstance('manual-1')

    const id = manager.createForSession('sess-reuse')

    expect(id).toBe('manual-1')
    const info = manager.listInstances()[0]
    expect(info.ownerType).toBe('session')
    expect(info.ownerSessionId).toBe('sess-reuse')
    expect(info.boundSessionId).toBe('sess-reuse')
    expect(manager.listInstances()).toHaveLength(1)
  })

  describe('workspaceId stamping', () => {
    it('createForSession with workspaceId stamps the field on a new instance', () => {
      const id = manager.createForSession('sess-ws', { workspaceId: 'ws-alpha' })
      const info = manager.listInstances().find((i) => i.id === id)
      expect(info?.workspaceId).toBe('ws-alpha')
    })

    it('createForSession without workspaceId defaults to null', () => {
      const id = manager.createForSession('sess-plain')
      const info = manager.listInstances().find((i) => i.id === id)
      expect(info?.workspaceId).toBeNull()
    })

    it('manual createInstance with no options leaves workspaceId null (unbound window)', () => {
      manager.createInstance('manual-ws')
      const info = manager.listInstances().find((i) => i.id === 'manual-ws')
      expect(info?.workspaceId).toBeNull()
    })

    it('manual createInstance accepts workspaceId option (TopBar manual open)', () => {
      // The browser-pane CREATE handler passes ctx.workspaceId so TopBar-
      // opened windows stay scoped to the workspace the user clicked from,
      // rather than being broadcast to every workspace.
      manager.createInstance('manual-scoped', { workspaceId: 'ws-toolbar' })
      const info = manager.listInstances().find((i) => i.id === 'manual-scoped')
      expect(info?.workspaceId).toBe('ws-toolbar')
    })

    it('reusing an unbound manual window adopts the new binder workspace', () => {
      manager.createInstance('manual-reuse')
      expect(manager.listInstances().find((i) => i.id === 'manual-reuse')?.workspaceId).toBeNull()

      const id = manager.createForSession('sess-reuse-ws', { workspaceId: 'ws-beta' })
      expect(id).toBe('manual-reuse')

      const info = manager.listInstances().find((i) => i.id === 'manual-reuse')
      expect(info?.workspaceId).toBe('ws-beta')
      expect(info?.ownerSessionId).toBe('sess-reuse-ws')
    })

    it('bindSession with workspaceId overwrites the instance workspaceId', () => {
      manager.createInstance('bind-ws')
      manager.bindSession('bind-ws', 'sess-bound', { workspaceId: 'ws-gamma' })
      const info = manager.listInstances().find((i) => i.id === 'bind-ws')
      expect(info?.workspaceId).toBe('ws-gamma')
      expect(info?.boundSessionId).toBe('sess-bound')
    })

    it('setAgentControl backfills workspaceId when previously null', () => {
      // Legacy path: instance was created without a workspace, then the overlay
      // path supplies it. Backfill should stamp it.
      manager.createInstance('legacy-overlay')
      manager.bindSession('legacy-overlay', 'sess-legacy')
      manager.setAgentControl('sess-legacy', { displayName: 'browser_navigate' }, { workspaceId: 'ws-delta' })

      const info = manager.listInstances().find((i) => i.id === 'legacy-overlay')
      expect(info?.workspaceId).toBe('ws-delta')
    })

    it('toInfo emits workspaceId on the DTO', () => {
      manager.createForSession('sess-dto', { workspaceId: 'ws-epsilon' })
      const dto = manager.listInstances().find((i) => i.ownerSessionId === 'sess-dto')
      expect(dto).toBeDefined()
      expect(dto).toHaveProperty('workspaceId', 'ws-epsilon')
    })

    describe('cross-workspace reuse', () => {
      it('does NOT reuse an unbound session window from another workspace', () => {
        // Session in workspace A opens a window, then its turn ends — the
        // unbind path sets ownerType='manual' and clears boundSessionId, but
        // workspaceId stays = A. A session in workspace B asking for a window
        // must NOT pick it up; that would "move" the window across workspaces.
        const wsA = manager.createForSession('sess-a', { workspaceId: 'ws-a' })
        manager.unbindAllForSession('sess-a')

        // Sanity: instance is now unbound + manual but retains workspaceId=A.
        const after = manager.listInstances().find((i) => i.id === wsA)
        expect(after?.boundSessionId).toBeNull()
        expect(after?.ownerType).toBe('manual')
        expect(after?.workspaceId).toBe('ws-a')

        const wsB = manager.createForSession('sess-b', { workspaceId: 'ws-b' })
        expect(wsB).not.toBe(wsA)
        expect(manager.listInstances()).toHaveLength(2)

        // Workspace-A's window still belongs to A.
        const stillA = manager.listInstances().find((i) => i.id === wsA)
        expect(stillA?.workspaceId).toBe('ws-a')
      })

      it('DOES reuse an unbound window within the same workspace (next-turn case)', () => {
        // The legitimate same-workspace reuse: session-A ends a turn, leaves
        // an unbound window behind; the same workspace's session-A (or any
        // session in workspace A) should grab it on the next turn.
        const original = manager.createForSession('sess-a1', { workspaceId: 'ws-a' })
        manager.unbindAllForSession('sess-a1')

        const reused = manager.createForSession('sess-a2', { workspaceId: 'ws-a' })
        expect(reused).toBe(original)
        expect(manager.listInstances()).toHaveLength(1)
      })

      it('lets any workspace adopt a truly unbound (workspaceId=null) manual window', () => {
        manager.createInstance('manual-anyworkspace')
        expect(manager.listInstances().find((i) => i.id === 'manual-anyworkspace')?.workspaceId).toBeNull()

        const adopted = manager.createForSession('sess-c', { workspaceId: 'ws-c' })
        expect(adopted).toBe('manual-anyworkspace')
        expect(manager.listInstances().find((i) => i.id === 'manual-anyworkspace')?.workspaceId).toBe('ws-c')
      })

      it('does NOT reuse a workspaceId=null unbound window when allowReuseManual=false', () => {
        // Remote-bridge dispatcher path: every lifecycle call passes
        // allowReuseManual=false so a stale window from before workspace
        // stamping (workspaceId=null) cannot get hijacked by a remote agent
        // for an unrelated workspace.
        manager.createInstance('legacy-unstamped')
        expect(manager.listInstances().find((i) => i.id === 'legacy-unstamped')?.workspaceId).toBeNull()

        const fresh = manager.createForSession('sess-d', {
          workspaceId: 'ws-d',
          allowReuseManual: false,
        })
        expect(fresh).not.toBe('legacy-unstamped')
        // Legacy window is left untouched.
        expect(manager.listInstances().find((i) => i.id === 'legacy-unstamped')?.workspaceId).toBeNull()
        // A new instance was created for the remote session.
        expect(manager.listInstances().find((i) => i.id === fresh)?.ownerSessionId).toBe('sess-d')
      })
    })
  })

  describe('named browser sessions (BRW-02)', () => {
    const partitionOf = (id: string) => (manager as any).instances.get(id).partition as string

    it('"main" shares the persistent partition; each named session gets an in-memory one of its own', () => {
      const main = manager.createForSession('sess-n')
      const admin = manager.createForSession('sess-n', { browserSession: 'admin' })
      const guest = manager.createForSession('sess-n', { browserSession: 'guest' })

      expect(new Set([main, admin, guest]).size).toBe(3)
      expect(partitionOf(main)).toBe('persist:browser-pane')
      expect(partitionOf(admin)).toBe(`nexgile-browser-session-${admin}`)
      expect(partitionOf(guest)).toBe(`nexgile-browser-session-${guest}`)
      // Every view of the instance (and so every cookie the page sets) uses that partition
      const electron = require('electron') as any
      expect(electron.session.fromPartition).toHaveBeenCalledWith(`nexgile-browser-session-${admin}`)
      const byId = Object.fromEntries(manager.listInstances().map(i => [i.id, i]))
      expect(byId[main].browserSession).toBe('main')
      expect(byId[admin].browserSession).toBe('admin')
      expect(byId[admin].ownerSessionId).toBe('sess-n')
    })

    it('a named session keeps its browser across calls and turns, and never adopts the user\'s window', () => {
      manager.createInstance('manual-user')
      const admin = manager.createForSession('sess-n2', { browserSession: 'admin' })
      expect(admin).not.toBe('manual-user')
      expect(manager.createForSession('sess-n2', { browserSession: 'admin' })).toBe(admin)

      // The turn ends: windows are unbound. The next turn's "admin" is the same browser again,
      // and "main" takes the user's window, never the named session's.
      manager.unbindAllForSession('sess-n2')
      expect(manager.createForSession('sess-n2', { browserSession: 'admin' })).toBe(admin)
      manager.unbindAllForSession('sess-n2')
      expect(manager.createForSession('sess-other')).toBe('manual-user')
      expect(manager.createForSession('sess-n2')).not.toBe(admin)
    })

    it('"main" goes back to its own browser from an earlier turn before any other unbound window', () => {
      const own = manager.createForSession('sess-own')
      manager.unbindAllForSession('sess-own')
      manager.createInstance('manual-later', { show: true })
      ;(manager as any).instances.get('manual-later').isVisible = true
      expect(manager.createForSession('sess-own')).toBe(own)
    })

    it('agent control goes to the browser of the session the call names', () => {
      const main = manager.createForSession('sess-ctl')
      const admin = manager.createForSession('sess-ctl', { browserSession: 'admin' })
      manager.setAgentControl('sess-ctl', { displayName: 'Browser' }, { browserSession: 'admin' })
      const byId = Object.fromEntries(manager.listInstances().map(i => [i.id, i]))
      expect(byId[admin].agentControlActive).toBe(true)
      expect(byId[main].agentControlActive).toBe(false)
    })

    // While the agent worked, a calculator's Backspace, Escape and "-" never reached the page
    it('the interaction lock stops the person\'s keys, never the keys the agent sends', async () => {
      const id = manager.createForSession('sess-keys')
      const instance = (manager as any).instances.get(id)
      instance.lockState.active = true
      const keyReachesPage = () => {
        let prevented = false
        for (const cb of instance.pageView.webContents._listeners['before-input-event'] || []) {
          cb({ preventDefault: () => { prevented = true } }, { type: 'keyDown', key: 'Backspace' })
        }
        return !prevented
      }
      expect(keyReachesPage()).toBe(false)

      const reached: boolean[] = []
      instance.cdp.pressKey = async () => { reached.push(keyReachesPage()); return true }
      await manager.sendKey(id, { key: 'Backspace' })
      // A key CDP leaves to the native way
      instance.cdp.pressKey = async () => false
      instance.pageView.webContents.sendInputEvent = mock(() => { reached.push(keyReachesPage()) })
      await manager.sendKey(id, { key: 'MediaPlayPause' })

      expect(reached).toEqual([true, true, true])
      expect(keyReachesPage()).toBe(false)
    })

    it('Close this session ends the session, and the next call is told once', () => {
      const admin = manager.createForSession('sess-close', { browserSession: 'admin' })
      const removed: string[] = []
      manager.onRemoved(id => removed.push(id))

      manager.closeBrowserSession(admin)
      expect(removed).toEqual([admin])
      expect(manager.listInstances().some(i => i.id === admin)).toBe(false)
      expect(manager.takeBrowserSessionEnd('sess-close', 'admin', { consume: false })).toEqual({ reason: 'closed' })
      expect(manager.takeBrowserSessionEnd('sess-close', 'main')).toBeNull()
      expect(manager.takeBrowserSessionEnd('sess-close', 'admin')).toEqual({ reason: 'closed' })
      expect(manager.takeBrowserSessionEnd('sess-close', 'admin')).toBeNull()

      // The next call starts a new, empty session
      const again = manager.createForSession('sess-close', { browserSession: 'admin' })
      expect(again).not.toBe(admin)
      expect(partitionOf(again)).not.toBe(`nexgile-browser-session-${admin}`)
    })

    it('a page process that goes away loses the session; a clean exit or a user\'s own window does not', () => {
      const shop = manager.createForSession('sess-lost', { browserSession: 'shop' })
      const instance = (manager as any).instances.get(shop)
      instance.pageView.webContents._emit('render-process-gone', { reason: 'clean-exit' })
      expect(manager.listInstances().some(i => i.id === shop)).toBe(true)

      instance.pageView.webContents._emit('render-process-gone', { reason: 'crashed' })
      expect(manager.listInstances().some(i => i.id === shop)).toBe(false)
      expect(manager.takeBrowserSessionEnd('sess-lost', 'shop')).toEqual({ reason: 'lost', detail: 'the page process crashed' })

      manager.createInstance('manual-crash')
      ;(manager as any).instances.get('manual-crash').pageView.webContents._emit('render-process-gone', { reason: 'crashed' })
      expect(manager.listInstances().some(i => i.id === 'manual-crash')).toBe(true)
    })

    it('the remote capability path carries the session name', async () => {
      const id = await manager.dispatchCapability({ v: 1, method: 'createForSession', args: ['s', { browserSession: 'admin' }], sessionId: 'remote-s', workspaceId: 'ws-r' } as any) as string
      expect((manager as any).instances.get(id).browserSession).toBe('admin')
      manager.closeBrowserSession(id)
      const ended = await manager.dispatchCapability({ v: 1, method: 'takeBrowserSessionEnd', args: ['s', 'admin'], sessionId: 'remote-s', workspaceId: 'ws-r' } as any)
      expect(ended).toEqual({ reason: 'closed' })
    })
  })

  it('navigate normalizes hostnames to https', async () => {
    manager.createInstance('nav-1')
    await manager.navigate('nav-1', 'example.com')
    const instance = (manager as any).instances.get('nav-1')
    expect(instance.pageView.webContents.loadURL).toHaveBeenCalledWith('https://example.com')
  })

  it('navigate opens this machine without https, and says in words why a page did not load', async () => {
    manager.createInstance('nav-local')
    const contents = (manager as any).instances.get('nav-local').pageView.webContents
    contents.loadURL.mockImplementationOnce(async () => { throw new Error("ERR_CONNECTION_REFUSED (-102) loading 'http://localhost:3000/'") })
    await expect(manager.navigate('nav-local', 'localhost:3000')).rejects.toThrow('localhost:3000 refused the connection: nothing answers at this address now')
    expect(contents.loadURL).toHaveBeenCalledWith('http://localhost:3000')
  })

  it('navigate answers a load that was given up with a note, not an error', async () => {
    manager.createInstance('nav-stopped')
    const contents = (manager as any).instances.get('nav-stopped').pageView.webContents
    contents.loadURL.mockImplementationOnce(async () => { throw new Error("ERR_ABORTED (-3) loading 'http://localhost:3000/'") })
    expect(await manager.navigate('nav-stopped', 'localhost:3000')).toMatchObject({
      notes: ['The page of localhost:3000 is not shown: it was stopped, another address was opened before it had loaded, or its answer was no page.'],
    })
  })

  it('navigate treats plain text as search query', async () => {
    manager.createInstance('nav-2')
    await manager.navigate('nav-2', 'craft agents browser tools')
    const instance = (manager as any).instances.get('nav-2')
    expect(instance.pageView.webContents.loadURL).toHaveBeenCalledWith(
      'https://duckduckgo.com/?q=craft%20agents%20browser%20tools'
    )
  })

  it('clears navigation timeout timer on success', async () => {
    manager.createInstance('nav-timeout')

    const originalClearTimeout = globalThis.clearTimeout
    const clearTimeoutSpy = mock((handle: Parameters<typeof clearTimeout>[0]) => originalClearTimeout(handle))
    ;(globalThis as any).clearTimeout = clearTimeoutSpy

    try {
      await manager.navigate('nav-timeout', 'https://example.com')
      expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThan(0)
    } finally {
      ;(globalThis as any).clearTimeout = originalClearTimeout
    }
  })

  it('waits for the new tab startup page before loading an image', async () => {
    const startup = Promise.withResolvers<void>()
    const loadStartup = spyOn(manager, 'loadEmptyStatePage').mockReturnValue(startup.promise)
    try {
      manager.createInstance('image-startup')
      const instance = manager.instances.get('image-startup')!
      const navigation = manager.navigate('image-startup', 'file:///C:/images/photo.png')
      await Bun.sleep(0)
      expect(instance.pageView.webContents.loadURL).not.toHaveBeenCalled()
      startup.resolve()
      await navigation
      expect(instance.pageView.webContents.loadURL).toHaveBeenCalledTimes(1)
      expect(instance.pageView.webContents.loadURL).toHaveBeenCalledWith('file:///C:/images/photo.png')
    } finally {
      startup.resolve()
      loadStartup.mockRestore()
    }
  })

  it('waits for a failed startup page fallback before loading an image', async () => {
    const startup = Promise.withResolvers<void>()
    const fallback = Promise.withResolvers<void>()
    const loadStartup = spyOn(manager, 'loadEmptyStatePage').mockReturnValue(startup.promise)
    try {
      manager.createInstance('image-startup-fallback')
      const instance = manager.instances.get('image-startup-fallback')!
      const load = spyOn(instance.pageView.webContents, 'loadURL').mockImplementation(async (url: string) => {
        if (url === 'about:blank') await fallback.promise
      })
      const navigation = manager.navigate('image-startup-fallback', 'file:///C:/images/photo.png')
      startup.reject(new Error('Startup page failed'))
      await Bun.sleep(0)
      expect(load.mock.calls.map(call => call[0])).toEqual(['about:blank'])
      fallback.resolve()
      await navigation
      expect(load.mock.calls.map(call => call[0])).toEqual(['about:blank', 'file:///C:/images/photo.png'])
    } finally {
      startup.resolve()
      fallback.resolve()
      loadStartup.mockRestore()
    }
  })

  it('does not load a startup fallback or image into a closed tab', async () => {
    const startup = Promise.withResolvers<void>()
    const loadStartup = spyOn(manager, 'loadEmptyStatePage').mockReturnValue(startup.promise)
    try {
      manager.createInstance('image-startup-closed')
      const instance = manager.instances.get('image-startup-closed')!
      const page = instance.pageView.webContents
      const navigation = manager.navigate('image-startup-closed', 'file:///C:/images/photo.png').catch(error => error)
      manager.destroyInstance('image-startup-closed')
      startup.reject(new Error('Tab closed'))
      expect(await navigation).toBeInstanceOf(Error)
      expect(page.loadURL).not.toHaveBeenCalled()
    } finally {
      startup.resolve()
      loadStartup.mockRestore()
    }
  })

  it('focus brings the instance window to front', () => {
    manager.createInstance('f1')
    manager.focus('f1')

    const instance = (manager as any).instances.get('f1')
    expect(instance.window.show).not.toHaveBeenCalled()
    emitToolbarDocumentLoaded(instance)

    expect(instance.window.show).toHaveBeenCalled()
    expect(instance.window.focus).toHaveBeenCalled()
  })

  it('dedupes repeated focus calls before the toolbar is ready', () => {
    manager.createInstance('f2')

    manager.focus('f2')
    manager.focus('f2')
    manager.focus('f2')

    const instance = (manager as any).instances.get('f2')
    emitToolbarDocumentLoaded(instance)

    expect(instance.window.show.mock.calls.length).toBe(1)
    expect(instance.window.focus.mock.calls.length).toBe(1)
  })

  it('cancels deferred pre-ready focus when hide happens first', () => {
    manager.createInstance('f-hide-race')

    manager.focus('f-hide-race')
    manager.hide('f-hide-race')

    const instance = (manager as any).instances.get('f-hide-race')
    const showCallsBeforeReady = instance.window.show.mock.calls.length
    const focusCallsBeforeReady = instance.window.focus.mock.calls.length

    emitToolbarDocumentLoaded(instance)

    expect(instance.toolbarReady).toBe(true)
    expect(instance.window.show.mock.calls.length).toBe(showCallsBeforeReady)
    expect(instance.window.focus.mock.calls.length).toBe(focusCallsBeforeReady)
  })

  it('user close hides window and keeps instance alive', () => {
    manager.createInstance('h1')
    const instance = (manager as any).instances.get('h1')

    const closeEvent = { preventDefault: mock(() => {}) }
    instance.window._emit('close', closeEvent)

    expect(closeEvent.preventDefault).toHaveBeenCalled()
    expect(instance.window.hide).toHaveBeenCalled()
    expect(manager.listInstances()).toHaveLength(1)
    expect(manager.listInstances()[0].isVisible).toBe(false)
  })

  it('does not intercept close when destroy is explicit', () => {
    manager.createInstance('h-explicit-destroy')
    const instance = (manager as any).instances.get('h-explicit-destroy')

    ;(manager as any).destroyingIds.add('h-explicit-destroy')

    const closeEvent = { preventDefault: mock(() => {}) }
    instance.window._emit('close', closeEvent)

    expect(closeEvent.preventDefault).not.toHaveBeenCalled()
    expect(instance.window.hide).not.toHaveBeenCalled()
  })

  it('still destroys instance when cleanup throws', () => {
    manager.createInstance('destroy-cleanup-throw')
    const instance = (manager as any).instances.get('destroy-cleanup-throw')

    ;(manager as any).updateNativeOverlayState = () => {
      throw new Error('mock overlay cleanup failure')
    }

    expect(() => manager.destroyInstance('destroy-cleanup-throw')).not.toThrow()
    expect(instance.window.destroy).toHaveBeenCalledTimes(1)
    expect(manager.listInstances()).toHaveLength(0)
  })

  it('emits removed callback when window closes', () => {
    const removed: string[] = []
    manager.onRemoved((id) => removed.push(id))
    manager.createInstance('r1')

    const instance = (manager as any).instances.get('r1')
    instance.window._emit('closed')

    expect(removed).toEqual(['r1'])
    expect(manager.listInstances()).toHaveLength(0)
  })

  it('retries toolbar load and recovers', async () => {
    toolbarLoadFailures.remaining = 2
    manager.createInstance('retry-toolbar')

    await Bun.sleep(1400)

    const toolbarWindow = (manager as any).instances.get('retry-toolbar').toolbarView
    const fileAttempts = toolbarWindow.webContents.loadFile.mock.calls
      .filter((args: [string]) => args[0]?.includes('browser-toolbar.html')).length
    const toolbarUrlAttempts = toolbarWindow.webContents.loadURL.mock.calls
      .filter((args: [string]) => args[0]?.includes('browser-toolbar.html')).length
    const totalAttempts = fileAttempts + toolbarUrlAttempts

    expect(totalAttempts).toBe(3)
    expect(toolbarWindow.webContents.loadURL).not.toHaveBeenCalledWith(expect.stringContaining('data:text/html'))
  })

  it('loads toolbar fallback page after retry exhaustion', async () => {
    toolbarLoadFailures.remaining = 20
    manager.createInstance('fallback-toolbar')

    await Bun.sleep(3200)

    const toolbarWindow = (manager as any).instances.get('fallback-toolbar').toolbarView
    const fileAttempts = toolbarWindow.webContents.loadFile.mock.calls
      .filter((args: [string]) => args[0]?.includes('browser-toolbar.html')).length
    const toolbarUrlAttempts = toolbarWindow.webContents.loadURL.mock.calls
      .filter((args: [string]) => args[0]?.includes('browser-toolbar.html')).length
    const totalAttempts = fileAttempts + toolbarUrlAttempts

    expect(totalAttempts).toBe(5)
    expect(toolbarWindow.webContents.loadURL).toHaveBeenCalledWith(expect.stringContaining('data:text/html'))
  })

  it('captures and filters console entries', () => {
    manager.createInstance('console-1')
    const instance = (manager as any).instances.get('console-1')
    // Off the app's empty-state page, whose console output is never logged
    instance.pageView.webContents._emit('did-start-navigation', 'https://example.com/', false, true)

    instance.pageView.webContents._emit('console-message', 2, 'warn message')
    instance.pageView.webContents._emit('console-message', 3, 'error message')

    const allEntries = manager.getConsoleLogs('console-1', { level: 'all', limit: 10 })
    expect(allEntries).toHaveLength(2)

    const warnEntries = manager.getConsoleLogs('console-1', { level: 'warn', limit: 10 })
    expect(warnEntries).toHaveLength(1)
    expect(warnEntries[0].message).toBe('warn message')
  })

  it('applies observer theme signal and skips regular console logging for it', () => {
    manager.createInstance('theme-signal')
    const instance = (manager as any).instances.get('theme-signal')
    instance.themeObserverToken = 'tok-1'

    instance.pageView.webContents._emit('console-message', 1, '__craft_theme_color__:tok-1:#123456')

    expect(manager.listInstances().find(i => i.id === 'theme-signal')?.themeColor).toBe('#123456')
    expect(manager.getConsoleLogs('theme-signal', { level: 'all', limit: 10 })).toHaveLength(0)
  })

  it('dedupes repeated observer theme signals', () => {
    manager.createInstance('theme-dedupe')
    const instance = (manager as any).instances.get('theme-dedupe')
    instance.themeObserverToken = 'tok-2'

    const sendCallsBefore = instance.toolbarView.webContents.send.mock.calls.length
    instance.pageView.webContents._emit('console-message', 1, '__craft_theme_color__:tok-2:#445566')
    const sendCallsAfterFirst = instance.toolbarView.webContents.send.mock.calls.length
    expect(sendCallsAfterFirst).toBeGreaterThan(sendCallsBefore)

    instance.pageView.webContents._emit('console-message', 1, '__craft_theme_color__:tok-2:#445566')
    const sendCallsAfterSecond = instance.toolbarView.webContents.send.mock.calls.length

    expect(sendCallsAfterSecond).toBe(sendCallsAfterFirst)
  })

  it('ignores observer theme signals from stale token', () => {
    manager.createInstance('theme-stale-token')
    const instance = (manager as any).instances.get('theme-stale-token')
    instance.themeObserverToken = 'tok-current'
    instance.themeColor = '#aaaaaa'

    instance.pageView.webContents._emit('console-message', 1, '__craft_theme_color__:tok-old:#bbccdd')

    expect(manager.listInstances().find(i => i.id === 'theme-stale-token')?.themeColor).toBe('#aaaaaa')
  })

  it('clears theme on explicit null sentinel signal', () => {
    manager.createInstance('theme-null')
    const instance = (manager as any).instances.get('theme-null')
    instance.themeObserverToken = 'tok-null'

    instance.pageView.webContents._emit('console-message', 1, '__craft_theme_color__:tok-null:#223344')
    expect(manager.listInstances().find(i => i.id === 'theme-null')?.themeColor).toBe('#223344')

    instance.pageView.webContents._emit('console-message', 1, '__craft_theme_color__:tok-null:__NULL__')
    expect(manager.listInstances().find(i => i.id === 'theme-null')?.themeColor).toBeNull()
  })

  it('replays toolbar state with theme color when window is shown', () => {
    manager.createInstance('theme-show-replay')
    const instance = (manager as any).instances.get('theme-show-replay')

    instance.currentUrl = 'https://example.com'
    instance.title = 'Example'
    instance.canGoBack = true
    instance.canGoForward = false
    instance.themeColor = '#123456'

    const sendsBeforeShow = instance.toolbarView.webContents.send.mock.calls.length
    instance.window._emit('show')

    const sendCallsAfterShow = instance.toolbarView.webContents.send.mock.calls.slice(sendsBeforeShow)
    expect(sendCallsAfterShow).toContainEqual([
      'browser-toolbar:state-update',
      {
        url: 'https://example.com',
        title: 'Example',
        isLoading: false,
        canGoBack: true,
        canGoForward: false,
        themeColor: '#123456',
        docked: false,
        canBringBack: false,
      },
    ])
  })

  it('replays full toolbar state when toolbar renderer finishes loading', () => {
    toolbarLoadFailures.remaining = 20
    manager.createInstance('toolbar-finish-load-replay')
    const instance = (manager as any).instances.get('toolbar-finish-load-replay')

    instance.currentUrl = 'https://craft.do'
    instance.title = 'Craft'
    instance.isLoading = true
    instance.canGoBack = true
    instance.canGoForward = true
    instance.themeColor = '#654321'

    instance.toolbarView.webContents.getURL = mock(() => 'http://localhost:5173/browser-toolbar.html?instanceId=toolbar-finish-load-replay')

    const sendsBeforeFinishLoad = instance.toolbarView.webContents.send.mock.calls.length
    instance.toolbarView.webContents._emit('did-finish-load')

    const sendCallsAfterFinishLoad = instance.toolbarView.webContents.send.mock.calls.slice(sendsBeforeFinishLoad)
    expect(sendCallsAfterFinishLoad).toContainEqual([
      'browser-toolbar:state-update',
      {
        url: 'https://craft.do',
        title: 'Craft',
        isLoading: true,
        canGoBack: true,
        canGoForward: true,
        themeColor: '#654321',
        docked: false,
        canBringBack: false,
      },
    ])
  })

  it('does not mark toolbar ready for about:blank did-finish-load', () => {
    toolbarLoadFailures.remaining = 20
    manager.createInstance('toolbar-ignore-about-blank')
    const instance = (manager as any).instances.get('toolbar-ignore-about-blank')

    instance.toolbarView.webContents.getURL = mock(() => 'about:blank')
    instance.toolbarView.webContents._emit('did-finish-load')

    expect(instance.toolbarReady).toBe(false)
  })

  it('marks toolbar ready for fallback data page did-finish-load', () => {
    toolbarLoadFailures.remaining = 20
    manager.createInstance('toolbar-fallback-ready')
    const instance = (manager as any).instances.get('toolbar-fallback-ready')

    instance.toolbarView.webContents.getURL = mock(() => 'data:text/html;charset=UTF-8,%3Chtml%3E%3C%2Fhtml%3E')
    instance.toolbarView.webContents._emit('did-finish-load')

    expect(instance.toolbarReady).toBe(true)
  })

  it('keeps focus deferred until a valid toolbar document loads', () => {
    toolbarLoadFailures.remaining = 20
    manager.createInstance('toolbar-focus-guard')
    const instance = (manager as any).instances.get('toolbar-focus-guard')

    manager.focus('toolbar-focus-guard')
    expect(instance.pendingShowOnReady).toBe(true)
    expect(instance.window.show).toHaveBeenCalledTimes(0)

    instance.toolbarView.webContents.getURL = mock(() => 'about:blank')
    instance.toolbarView.webContents._emit('did-finish-load')
    expect(instance.window.show).toHaveBeenCalledTimes(0)

    instance.toolbarView.webContents.getURL = mock(() => 'file:///mock/renderer/browser-toolbar.html')
    instance.toolbarView.webContents._emit('did-finish-load')

    expect(instance.toolbarReady).toBe(true)
    expect(instance.window.show).toHaveBeenCalledTimes(1)
    expect(instance.window.focus).toHaveBeenCalledTimes(1)
  })

  it('runs early theme extraction shortly after navigation', async () => {
    manager.createInstance('theme-early')
    const instance = (manager as any).instances.get('theme-early')
    instance.pageView.webContents.executeJavaScript = mock(async () => '#0f1e2d')

    instance.pageView.webContents._emit('did-navigate', 'https://example.com')

    await Bun.sleep(140)

    expect(manager.listInstances().find(i => i.id === 'theme-early')?.themeColor).toBe('#0f1e2d')
  })

  it('clears pending in-page theme timer on full navigation', async () => {
    manager.createInstance('theme-timer-clear')
    const instance = (manager as any).instances.get('theme-timer-clear')

    instance.pageView.webContents._emit('did-navigate-in-page', 'https://example.com/route-a')
    await Bun.sleep(0)
    expect(instance.inPageThemeTimer).not.toBeNull()

    instance.pageView.webContents._emit('did-navigate', 'https://example.com/full-nav')
    expect(instance.inPageThemeTimer).toBeNull()
  })

  it('throws when screenshot capture returns empty NativeImage', async () => {
    manager.createInstance('screenshot-empty-image')
    const instance = (manager as any).instances.get('screenshot-empty-image')
    instance.pageView.webContents.capturePage = mock(async () => ({
      isEmpty: () => true,
      getSize: () => ({ width: 0, height: 0 }),
      resize: function() { return this },
      toPNG: () => Buffer.from('ignored'),
      toJPEG: () => Buffer.from('ignored'),
    }))

    await expect(manager.screenshot('screenshot-empty-image')).rejects.toThrow('Failed to capture screenshot: empty image buffer')
  })

  it('throws when screenshot capture returns empty PNG buffer', async () => {
    manager.createInstance('screenshot-empty-png')
    const instance = (manager as any).instances.get('screenshot-empty-png')
    instance.pageView.webContents.capturePage = mock(async () => ({
      isEmpty: () => false,
      getSize: () => ({ width: 2400, height: 1800 }),
      resize: function() { return this },
      toPNG: () => Buffer.alloc(0),
      toJPEG: () => Buffer.alloc(0),
    }))

    await expect(manager.screenshot('screenshot-empty-png')).rejects.toThrow('Failed to capture screenshot: empty image buffer')
  })

  /** A page whose first three captures come back empty, then succeed (needs the invisible reveal). */
  function setupRescuableScreenshot(id: string): any {
    manager.createInstance(id)
    const instance = (manager as any).instances.get(id)

    let captureCalls = 0
    instance.pageView.webContents.capturePage = mock(async () => {
      captureCalls += 1
      if (captureCalls <= 3) {
        return {
          isEmpty: () => true,
          getSize: () => ({ width: 0, height: 0 }),
          resize: function() { return this },
          toPNG: () => Buffer.alloc(0),
          toJPEG: () => Buffer.alloc(0),
        }
      }

      const img = {
        isEmpty: () => false,
        getSize: () => ({ width: 2400, height: 1800 }),
        resize: () => img,
        toPNG: () => Buffer.from('rescued-png'),
        toJPEG: (_q: number) => Buffer.from('rescued-jpeg'),
      }
      return img
    })
    return instance
  }

  for (const platform of ['darwin', 'win32'] as const) {
    it(`recovers screenshot via transparent inactive reveal and restores hidden state (${platform})`, async () => {
      await withPlatform(platform, async () => {
        const instance = setupRescuableScreenshot(`screenshot-rescue-${platform}`)

        const result = await manager.screenshot(`screenshot-rescue-${platform}`, { includeMetadata: true })

        expect(result.imageBuffer.toString()).toBe('rescued-png')
        expect(instance.window.showInactive).toHaveBeenCalledTimes(1)
        expect(instance.window.focus).not.toHaveBeenCalled()
        expect(instance.window.hide).toHaveBeenCalled()
        expect(result.metadata?.warnings?.some((w: string) => w.includes('shown invisibly'))).toBe(true)
        // Invisible and click-through while shown, then restored
        expect(instance.window.setOpacity.mock.calls).toEqual([[0], [1]])
        expect(instance.window.setIgnoreMouseEvents.mock.calls).toEqual([[true], [false]])
        expect(instance.window.setAlwaysOnTop.mock.calls).toEqual([[true, 'floating'], [false]])
        expect(instance.window.setPosition).not.toHaveBeenCalled()
      })
    })
  }

  it('recovers screenshot by parking the window beyond every display and restores it (linux)', async () => {
    await withPlatform('linux', async () => {
      const instance = setupRescuableScreenshot('screenshot-rescue-linux')

      const result = await manager.screenshot('screenshot-rescue-linux', { includeMetadata: true })

      expect(result.imageBuffer.toString()).toBe('rescued-png')
      expect(instance.window.showInactive).toHaveBeenCalledTimes(1)
      expect(instance.window.focus).not.toHaveBeenCalled()
      expect(instance.window.hide).toHaveBeenCalled()
      expect(result.metadata?.warnings?.some((w: string) => w.includes('shown invisibly'))).toBe(true)
      // Linux has no window opacity: the window is moved past the right edge of the widest
      // display layout (1920 + 2560 + 100 margin), kept off the taskbar, then put back.
      expect(instance.window.setOpacity).not.toHaveBeenCalled()
      expect(instance.window.setPosition.mock.calls).toEqual([[4580, 60]])
      expect(instance.window.setSkipTaskbar.mock.calls).toEqual([[true], [false]])
      expect(instance.window.setBounds.mock.calls).toEqual([[{ x: 40, y: 60, width: 1200, height: 900 }]])
      expect(instance.window.setIgnoreMouseEvents.mock.calls).toEqual([[true], [false]])
    })
  })

  it('throws when region screenshot capture returns empty NativeImage', async () => {
    manager.createInstance('region-empty-image')
    const instance = (manager as any).instances.get('region-empty-image')
    instance.pageView.webContents.capturePage = mock(async () => ({
      isEmpty: () => true,
      getSize: () => ({ width: 0, height: 0 }),
      resize: function() { return this },
      toPNG: () => Buffer.from('ignored'),
      toJPEG: () => Buffer.from('ignored'),
    }))

    await expect(manager.screenshotRegion('region-empty-image', { x: 10, y: 20, width: 120, height: 80 })).rejects.toThrow(
      'Failed to capture region screenshot: empty image buffer'
    )
  })

  it('throws when region screenshot capture returns empty PNG buffer', async () => {
    manager.createInstance('region-empty-png')
    const instance = (manager as any).instances.get('region-empty-png')
    instance.pageView.webContents.capturePage = mock(async () => ({
      isEmpty: () => false,
      getSize: () => ({ width: 2400, height: 1800 }),
      resize: function() { return this },
      toPNG: () => Buffer.alloc(0),
      toJPEG: () => Buffer.alloc(0),
    }))

    await expect(manager.screenshotRegion('region-empty-png', { x: 10, y: 20, width: 120, height: 80 })).rejects.toThrow(
      'Failed to capture region screenshot: empty image buffer'
    )
  })

  it('captures screenshot region from ref target', async () => {
    manager.createInstance('region-ref')
    const result = await manager.screenshotRegion('region-ref', { ref: '@e1' })

    expect(result.imageBuffer).toBeInstanceOf(Buffer)
    expect(result.metadata?.targetMode).toBe('ref')
  })

  it('captures screenshot region from selector target', async () => {
    manager.createInstance('region-selector')
    const result = await manager.screenshotRegion('region-selector', { selector: 'div.card', padding: 4 })

    expect(result.imageBuffer).toBeInstanceOf(Buffer)
    expect(result.metadata?.targetMode).toBe('selector')
  })

  it('throws for ambiguous screenshot region target modes', async () => {
    manager.createInstance('region-ambiguous')

    await expect(
      manager.screenshotRegion('region-ambiguous', { ref: '@e1', selector: 'div.card' })
    ).rejects.toThrow('Region screenshot target is ambiguous')
  })

  it('throws when selector target cannot be resolved', async () => {
    manager.createInstance('region-selector-missing')
    const instance = (manager as any).instances.get('region-selector-missing')
    instance.cdp.getElementGeometryBySelector = mock(async () => {
      throw new Error('No element found for selector "div.missing"')
    })

    await expect(
      manager.screenshotRegion('region-selector-missing', { selector: 'div.missing' })
    ).rejects.toThrow('No element found for selector "div.missing"')
  })

  it('throws when resolved region is outside viewport', async () => {
    manager.createInstance('region-oob')

    await expect(
      manager.screenshotRegion('region-oob', { x: 5000, y: 5000, width: 100, height: 100 })
    ).rejects.toThrow('Resolved screenshot region is outside the current viewport')
  })

  it('resizes browser window viewport and returns effective applied size', () => {
    manager.createInstance('resize-1')
    const resized = manager.windowResize('resize-1', 1280, 720)

    const instance = (manager as any).instances.get('resize-1')
    expect(instance.window.setContentSize).toHaveBeenCalledWith(1280, 768)
    expect(resized).toEqual({ width: 1280, height: 720 })
  })

  it('returns effective viewport size when min window constraints apply', () => {
    manager.createInstance('resize-min')
    const resized = manager.windowResize('resize-min', 200, 200)

    // BrowserWindow minHeight is 500, toolbar is 48, so effective viewport height is 452.
    expect(resized).toEqual({ width: 700, height: 452 })
  })

  // Found 2026-10-11: parallel sessions each opened their own Google sign-in popup, though all
  // browser windows share one cookie partition.
  describe('sign-in popups across browser windows', () => {
    const HANDLER = 'https://liza.firebaseapp.com/__/auth/handler?providerId=google.com'
    const openHandlerOf = (instance: any) => instance.pageView.webContents.setWindowOpenHandler.mock.calls[0][0]

    it('lets one open sign-in popup serve every window', () => {
      manager.createInstance('signin-a')
      manager.createInstance('signin-b')
      const a = (manager as any).instances.get('signin-a')
      const b = (manager as any).instances.get('signin-b')
      const popupWindow = createMockWindow({ width: 520, height: 720 })
      emitDidCreateWindow(a.pageView.webContents, popupWindow, { url: HANDLER })

      expect(openHandlerOf(b)({ url: HANDLER, disposition: 'new-popup' })).toEqual({ action: 'deny' })
      expect(popupWindow.moveTop).toHaveBeenCalledTimes(1)
      // Other popups, and the owner's own retries, still open.
      expect(openHandlerOf(b)({ url: 'https://example.com/share', disposition: 'new-popup' }).action).toBe('allow')
      expect(openHandlerOf(a)({ url: HANDLER, disposition: 'new-popup' }).action).toBe('allow')

      popupWindow.destroy() // closed: the next window may sign in itself
      expect(openHandlerOf(b)({ url: HANDLER, disposition: 'new-popup' }).action).toBe('allow')
    })

    it('tells the agent what a click did with popups', async () => {
      manager.createInstance('signin-owner')
      manager.createInstance('signin-click')
      const owner = (manager as any).instances.get('signin-owner')
      const clicker = (manager as any).instances.get('signin-click')
      const geometry = { ref: '@e1', box: { x: 0, y: 0, width: 10, height: 10 }, clickPoint: { x: 5, y: 5 }, via: 'mouse' }

      owner.cdp.clickElement = mock(async () => {
        emitDidCreateWindow(owner.pageView.webContents, createMockWindow(), { url: HANDLER })
        return geometry
      })
      const opened = await manager.clickElement('signin-owner', '@e1')
      expect(opened.popup).toContain(`The page opened a popup window (${HANDLER})`)

      clicker.cdp.clickElement = mock(async () => {
        openHandlerOf(clicker)({ url: HANDLER, disposition: 'new-popup' })
        return geometry
      })
      const joined = await manager.clickElement('signin-click', '@e1')
      expect(joined.popup).toContain('already open from another browser window (signin-owner)')

      clicker.cdp.clickElement = mock(async () => geometry)
      expect((await manager.clickElement('signin-click', '@e1')).popup).toBeUndefined()
    })

    it('recognizes sign-in popup URLs', () => {
      expect(isSignInPopupUrl(HANDLER)).toBe(true)
      expect(isSignInPopupUrl('https://accounts.google.com/o/oauth2/v2/auth?x=1')).toBe(true)
      expect(isSignInPopupUrl('https://github.com/login/oauth/authorize')).toBe(true)
      expect(isSignInPopupUrl('https://app.example.com/login')).toBe(true)
      expect(isSignInPopupUrl('https://example.com/share?u=1')).toBe(false)
      expect(isSignInPopupUrl('https://example.com/authors')).toBe(false)
    })
  })

  // Found 2026-10-11: the network log of a site's window also held the app's own localhost:5173
  // requests (its empty-state page), and console entries from the previous site.
  describe('console and network logs', () => {
    const electron = () => require('electron') as any
    const observers = () => {
      const results = electron().session.fromPartition.mock.results
      for (let i = results.length - 1; i >= 0; i--) {
        const ses = results[i].value
        const before = ses.webRequest.onBeforeRequest.mock.calls[0]?.[0]
        if (before) return { before, completed: ses.webRequest.onCompleted.mock.calls[0][0] }
      }
      throw new Error('no partition observers registered')
    }

    it('skips the empty-state page and keeps only the current site', async () => {
      manager.createInstance('logs')
      const instance = (manager as any).instances.get('logs')
      const wc = instance.pageView.webContents
      const { before, completed } = observers()
      let id = 0
      const request = (url: string) => {
        const details = { id: ++id, url, webContentsId: wc.id, method: 'GET', statusCode: 200, resourceType: 'script' }
        before(details, () => {})
        completed(details)
      }
      const navigate = async (url: string) => {
        await Bun.sleep(2) // distinct millisecond timestamps
        wc._emit('did-start-navigation', url, false, true)
        await Bun.sleep(1)
        request(url)
        await wc.loadURL(url)
        wc._emit('did-navigate', url)
      }
      const urls = () => manager.getNetworkLogs('logs').map((entry: any) => entry.url)

      // The empty-state page (the Vite dev server in development) is loaded first.
      request('http://localhost:5173/@vite/client')
      wc._emit('console-message', 1, '[vite] connected.')
      expect(urls()).toEqual([])
      expect(manager.getConsoleLogs('logs')).toEqual([])

      await navigate('https://slack.com/invite')
      wc._emit('console-message', 2, 'slack warning')
      await navigate('https://slack.com/welcome') // same site: history kept
      expect(urls()).toEqual(['https://slack.com/invite', 'https://slack.com/welcome'])

      await navigate('https://platform.example.com/')
      request('https://platform.example.com/app.js')
      expect(urls()).toEqual(['https://platform.example.com/', 'https://platform.example.com/app.js'])
      expect(manager.getConsoleLogs('logs')).toEqual([])
    })
  })

  describe('browser issues and page health (BRW-06)', () => {
    const electron = () => require('electron') as any
    const network = () => {
      const results = electron().session.fromPartition.mock.results
      for (let i = results.length - 1; i >= 0; i--) {
        const ses = results[i].value
        const before = ses.webRequest.onBeforeRequest.mock.calls[0]?.[0]
        if (before) return { before, completed: ses.webRequest.onCompleted.mock.calls[0][0], failed: ses.webRequest.onErrorOccurred.mock.calls[0][0] }
      }
      throw new Error('no partition observers registered')
    }
    /** A session's browser, on a site (past the app's empty page). */
    const onSite = async (sessionId: string, url = 'http://127.0.0.1:4780/broken') => {
      const id = manager.createForSession(sessionId)
      const instance = (manager as any).instances.get(id)
      const wc = instance.pageView.webContents
      wc._emit('did-start-navigation', url, false, true)
      await wc.loadURL(url)
      wc._emit('did-navigate', url)
      instance.onInternalPage = false
      instance.currentUrl = url
      return { id, instance, wc }
    }
    let requestId = 1000
    const request = (wc: any, url: string, outcome: { statusCode?: number; error?: string }, method = 'GET') => {
      const { before, completed, failed } = network()
      const details = { id: ++requestId, url, webContentsId: wc.id, method, resourceType: 'script', ...outcome }
      before(details, () => {})
      if (outcome.error) failed(details)
      else completed(details)
    }

    it('lists a 404, a page exception and a console error, and the next result\'s line counts them once', async () => {
      const { id, wc } = await onSite('sess-health')
      wc._emit('console-message', 3, 'Fixture: console error on load', 4, 'http://127.0.0.1:4780/app.js')
      wc._emit('console-message', 3, 'Uncaught Error: Fixture: uncaught error on load', 12, 'http://127.0.0.1:4780/broken')
      // Chrome's own line for the 404 is that request: never a console error as well
      wc._emit('console-message', 3, 'Failed to load resource: the server responded with a status of 404 (Not Found)', 0, 'http://127.0.0.1:4780/missing.js')
      wc._emit('console-message', 2, 'deprecated API', 1, 'http://127.0.0.1:4780/app.js')
      wc._emit('console-message', 1, 'just info', 1, '')
      wc._emit('console-message', 2, '%cElectron Security Warning (Insecure Content-Security-Policy) font-weight: bold;', 1, '')
      // As Electron gives it on Windows and macOS: the %c style applied
      wc._emit('console-message', 2, 'Electron Security Warning (Insecure Content-Security-Policy) This renderer process has either no Content Security\n    Policy set or a policy with "unsafe-eval" enabled.', 1, 'node:electron/js2c/sandbox_bundle')
      request(wc, 'http://127.0.0.1:4780/missing.js', { statusCode: 404 })
      request(wc, 'http://127.0.0.1:4780/api/items?fail=1', { statusCode: 500 })
      request(wc, 'http://127.0.0.1:4780/ok.js', { statusCode: 200 })

      const issues = manager.getDiagnostics(id)
      expect(issues.map(i => [i.kind, i.level, i.kind === 'request' ? `${i.method} ${i.url} ${i.status}` : i.text])).toEqual([
        ['console', 'error', 'Fixture: console error on load'],
        ['page-error', 'error', 'Uncaught Error: Fixture: uncaught error on load'],
        ['console', 'warning', 'deprecated API'],
        ['request', 'error', 'GET http://127.0.0.1:4780/missing.js 404'],
        ['request', 'error', 'GET http://127.0.0.1:4780/api/items?fail=1 500'],
      ])
      expect(issues[1]!.source).toEqual({ url: 'http://127.0.0.1:4780/broken', line: 12 })
      expect(issues.every(i => typeof i.id === 'number' && typeof i.at === 'number' && i.pageUrl === 'http://127.0.0.1:4780/broken')).toBe(true)

      expect(manager.takePageHealth('sess-health')).toBe(
        'Page health since the last step: 1 console error, 1 page error, 2 failed requests (GET /missing.js 404, GET /api/items?fail=1 500).',
      )
      // Each line starts the count again; the panel's list keeps them
      expect(manager.takePageHealth('sess-health')).toBe('Page health since the last step: no errors.')
      expect(manager.getDiagnostics(id)).toHaveLength(5)
      expect(manager.takePageHealth('sess-no-browser')).toBeNull()
    })

    it('a request that got no response counts, an aborted one does not, and the favicon is listed but never counted', async () => {
      const { id, wc } = await onSite('sess-net')
      request(wc, 'http://127.0.0.1:9/api', { error: 'net::ERR_CONNECTION_REFUSED' }, 'POST')
      request(wc, 'http://127.0.0.1:4780/cancelled', { error: 'net::ERR_ABORTED' })
      request(wc, 'http://127.0.0.1:4780/favicon.ico', { statusCode: 404 })
      expect(manager.getDiagnostics(id).map(i => i.url)).toEqual(['http://127.0.0.1:9/api', 'http://127.0.0.1:4780/favicon.ico'])
      expect(manager.takePageHealth('sess-net')).toBe('Page health since the last step: 1 failed request (POST http://127.0.0.1:9/api net::ERR_CONNECTION_REFUSED).')
    })

    it('the page\'s speed ends the line when it is poor, and its reports are not console lines', async () => {
      const { id, instance, wc } = await onSite('sess-speed', 'http://127.0.0.1:4780/slow')
      const report = (name: string, value: number) => wc._emit('console-message', 0, `__nexgile_page_speed__:${JSON.stringify({ load: 'l1', url: 'http://127.0.0.1:4780/slow', name, value })}`, 1, '')
      report('LCP', 900)
      expect(manager.takePageHealth('sess-speed')).toBe('Page health since the last step: no errors.')
      report('LCP', 4540)
      report('CLS', 0.2667)
      expect(manager.takePageHealth('sess-speed')).toBe(
        'Page health since the last step: no errors. Page speed of /slow (measured in this browser, not a real device or network): LCP 4.5 s (poor), CLS 0.27 (poor).',
      )
      expect(manager.getConsoleLogs(id)).toEqual([])
      expect(manager.getDiagnostics(id)).toEqual([])
      expect(instance.pageSpeed).toBeDefined()
    })

    it('Clear all empties the list and tells the panel; the remote path takes the line', async () => {
      const { id, wc } = await onSite('sess-clear')
      const events: any[] = []
      manager.onStateChange(info => events.push(info))
      wc._emit('console-message', 3, 'boom', 1, '')
      await Bun.sleep(300)
      const revision = events.filter(e => e.id === id).at(-1)?.diagnosticsRevision
      expect(revision).toBeGreaterThan(0)
      expect(events.filter(e => e.id === id).at(-1)?.issueCount).toBe(1)

      manager.clearDiagnostics(id)
      expect(manager.getDiagnostics(id)).toEqual([])
      await Bun.sleep(300)
      expect(events.filter(e => e.id === id).at(-1)?.diagnosticsRevision).toBeGreaterThan(revision)

      const remoteId = await manager.dispatchCapability({ v: 1, method: 'createForSession', args: ['s', {}], sessionId: 'remote-h', workspaceId: 'ws-r' } as any) as string
      expect(typeof remoteId).toBe('string')
      const line = await manager.dispatchCapability({ v: 1, method: 'takePageHealth', args: ['s', undefined], sessionId: 'remote-h', workspaceId: 'ws-r' } as any)
      expect(line).toBe('Page health since the last step: no errors.')
    })

    it('finds the file of the session\'s folder a dev server serves as is', () => {
      const { locateSourceFile } = require('../browser-pane-manager/diagnostics') as typeof import('../browser-pane-manager/diagnostics')
      const nodeFs = require('fs') as typeof import('fs')
      const nodePath = require('path') as typeof import('path')
      const folder = nodeFs.mkdtempSync(nodePath.join(require('os').tmpdir(), 'brw06-'))
      nodeFs.mkdirSync(nodePath.join(folder, 'src'))
      nodeFs.writeFileSync(nodePath.join(folder, 'src', 'App.tsx'), 'x')
      expect(locateSourceFile('http://localhost:5173/src/App.tsx?t=1', folder)).toBe(nodePath.join(folder, 'src', 'App.tsx'))
      expect(locateSourceFile('http://localhost:5173/src/Missing.tsx', folder)).toBeUndefined()
      expect(locateSourceFile('https://cdn.example.com/src/App.tsx', folder)).toBeUndefined()
      expect(locateSourceFile('http://localhost:5173/../etc/passwd', folder)).toBeUndefined()
      expect(locateSourceFile('http://localhost:5173/src/App.tsx', null)).toBeUndefined()
    })

    // Chromium asks the cache first for a font in `font-display: swap` from another site, gets
    // net::ERR_CACHE_MISS and fetches the same address right after (Google Fonts on every page).
    // Listed as failed, it told the agent "Google Fonts aren't loading" while they loaded.
    describe('a cache-only lookup', () => {
      const FONT = 'http://localhost:4780/fonts/body.woff2'
      const begin = (wc: any, url: string, resourceType = 'font') => {
        const details = { id: ++requestId, url, webContentsId: wc.id, method: 'GET', resourceType }
        network().before(details, () => {})
        return details
      }
      const miss = (details: any) => network().failed({ ...details, error: 'net::ERR_CACHE_MISS' })
      const load = (details: any, statusCode = 200) => network().completed({ ...details, statusCode })
      const failedUrls = (id: string) => manager.getNetworkLogs(id).filter((entry: any) => !entry.ok).map((entry: any) => entry.url)

      it('followed by the fetch of the same address is no failure, and the fetch is listed', async () => {
        const { id, wc } = await onSite('sess-cache-font')
        miss(begin(wc, FONT))
        load(begin(wc, FONT))
        await Bun.sleep(60)
        expect(manager.getDiagnostics(id)).toEqual([])
        expect(failedUrls(id)).toEqual([])
        expect(manager.getNetworkLogs(id).map((entry: any) => [entry.url, entry.status])).toEqual([[FONT, 200]])
        expect(manager.takePageHealth('sess-cache-font')).toBe('Page health since the last step: no errors.')
        expect((manager as any).heldCacheMisses.size).toBe(0)
      })

      it('is dropped too when the fetch was already on its way', async () => {
        const { id, wc } = await onSite('sess-cache-early')
        const lookup = begin(wc, FONT)
        const fetch = begin(wc, FONT)
        miss(lookup)
        load(fetch)
        expect(manager.getDiagnostics(id)).toEqual([])
        expect(failedUrls(id)).toEqual([])
        expect((manager as any).heldCacheMisses.size).toBe(0)
      })

      it('when the fetch fails, only the fetch is listed', async () => {
        const { id, wc } = await onSite('sess-cache-404')
        miss(begin(wc, FONT))
        load(begin(wc, FONT), 404)
        expect(manager.getDiagnostics(id).map(i => `${i.url} ${i.status}`)).toEqual([`${FONT} 404`])
        expect(manager.getNetworkLogs(id).map((entry: any) => entry.status)).toEqual([404])
      })

      it('nothing fetching it, it is listed as before once the wait is over', async () => {
        ;(manager as any).cacheMissFollowUpMs = 40
        const { id, wc } = await onSite('sess-cache-alone')
        miss(begin(wc, FONT))
        expect(manager.getDiagnostics(id)).toEqual([])
        await Bun.sleep(120)
        expect(manager.getDiagnostics(id).map(i => [i.url, i.failure])).toEqual([[FONT, 'net::ERR_CACHE_MISS']])
        expect(failedUrls(id)).toEqual([FONT])
        expect(manager.takePageHealth('sess-cache-alone')).toBe(`Page health since the last step: 1 failed request (GET ${FONT} net::ERR_CACHE_MISS).`)
      })

      it('a page or frame that is a cache miss is the page\'s own failure, listed at once', async () => {
        const { id, wc } = await onSite('sess-cache-page')
        miss(begin(wc, 'http://127.0.0.1:4780/form-result', 'mainFrame'))
        miss(begin(wc, 'http://127.0.0.1:4780/frame', 'subFrame'))
        expect(manager.getDiagnostics(id).map(i => i.url)).toEqual(['http://127.0.0.1:4780/form-result', 'http://127.0.0.1:4780/frame'])
        expect((manager as any).heldCacheMisses.size).toBe(0)
      })

      it('other failures are listed at once, as before', async () => {
        const { id, wc } = await onSite('sess-cache-other')
        network().failed({ ...begin(wc, FONT), error: 'net::ERR_CONNECTION_REFUSED' })
        expect(manager.getDiagnostics(id).map(i => [i.url, i.failure])).toEqual([[FONT, 'net::ERR_CONNECTION_REFUSED']])
        expect((manager as any).requestKeys.size).toBe(0)
      })
    })
  })

  it('annotates the elements on screen, not the first ones in the document', async () => {
    manager.createInstance('annotate-viewport')
    const instance = (manager as any).instances.get('annotate-viewport')
    const box = (y: number, height = 20) => ({ x: 10, y, width: 100, height })
    const boxes: Record<string, { x: number; y: number; width: number; height: number }> = {
      '@e1': box(-200), // scrolled past
      '@e2': box(100),
      '@e3': box(2000), // below the fold
      '@e4': box(300, 0), // collapsed
    }
    instance.cdp.getAccessibilitySnapshot = mock(async () => ({ url: 'https://example.com', title: 'Example', nodes: Object.keys(boxes).map((ref) => ({ ref, role: 'button', name: ref })) }))
    instance.cdp.getElementGeometry = mock(async (ref: string) => ({ ref, box: boxes[ref], clickPoint: { x: 60, y: boxes[ref]!.y + 10 } }))
    instance.cdp.getViewportMetrics = mock(async () => ({ width: 1000, height: 800, dpr: 1, scrollX: 0, scrollY: 0 }))

    const result = await manager.screenshot('annotate-viewport', { annotate: true })

    expect((result.metadata?.targets as Array<{ ref: string }>).map((t) => t.ref)).toEqual(['@e2'])
  })

  // Found 2026-10-11: screenshots of a hidden window showed an old frame. A throttled background
  // page stops painting and capturePage copies its last composited frame.
  describe('step rail (BRW-05)', () => {
    const onSite = (sessionId: string, browserSession?: string, url = 'http://127.0.0.1:4780/form') => {
      const id = manager.createForSession(sessionId, browserSession ? { browserSession } : undefined)
      const instance = (manager as any).instances.get(id)
      instance.onInternalPage = false
      instance.currentUrl = url
      return { id, instance, wc: instance.pageView.webContents }
    }

    it('lists each command with its words, status, page and a thumbnail; a failed one says why', async () => {
      const { id, instance } = onSite('sess-steps')
      instance.cdp.describeRef = (ref: string) => (ref === '@e3' ? { role: 'button', name: 'Sign in' } : undefined)
      const events: any[] = []
      manager.onStateChange(info => events.push(info))

      const click = manager.browserStep('sess-steps', undefined, { op: 'start', command: ['click', '@e3'] })!
      expect(manager.getSteps(id)).toEqual([expect.objectContaining({ index: 1, label: 'Click “Sign in”', status: 'running', command: 'click' })])
      manager.browserStep('sess-steps', undefined, { op: 'finish', id: click.id, command: ['click', '@e3'], startedAt: Date.now(), ok: true })
      const fill = manager.browserStep('sess-steps', undefined, { op: 'start', command: ['fill', '@e9', 'hunter2'] })!
      manager.browserStep('sess-steps', undefined, { op: 'finish', id: fill.id, command: ['fill', '@e9', 'hunter2'], startedAt: Date.now(), ok: false, error: 'Error: Element @e9 not found. Run browser_snapshot first to get current element refs.' })
      const read = manager.browserStep('sess-steps', undefined, { op: 'start', command: ['snapshot'] })!
      manager.browserStep('sess-steps', undefined, { op: 'finish', id: read.id, command: ['snapshot'], startedAt: Date.now(), ok: true })
      await Bun.sleep(250)

      const steps = manager.getSteps(id)
      expect(steps.map(s => [s.index, s.label, s.status])).toEqual([
        [1, 'Click “Sign in”', 'ok'],
        [2, 'Fill in @e9', 'error'],
        [3, 'Read the page', 'ok'],
      ])
      // A typed value is never part of a step
      expect(JSON.stringify(steps)).not.toContain('hunter2')
      expect(steps[0]!.url).toBe('http://127.0.0.1:4780/form')
      expect(steps[1]!.summary).toBe('Element @e9 not found. Run browser_snapshot first to get current element refs.')
      // A command that changes the page gets a picture of it; reading the page does not
      expect(steps[0]!.thumbnail).toMatchObject({ data: Buffer.from('fake-jpeg').toString('base64'), width: 200, height: 150 })
      expect(steps[2]!.thumbnail).toBeUndefined()
      const last = events.filter(e => e.id === id).at(-1)
      expect(last?.stepCount).toBe(3)
      expect(last?.stepsRevision).toBeGreaterThan(0)
    })

    it('a command with no browser when it started is listed when it ends, and a screenshot links its file', async () => {
      expect(manager.browserStep('sess-open', undefined, { op: 'start', command: ['open'] })).toBeNull()
      const { id } = onSite('sess-open')
      manager.browserStep('sess-open', undefined, { op: 'finish', command: ['open'], startedAt: Date.now() - 50, ok: true })
      await manager.screenshot(id)
      const shot = manager.browserStep('sess-open', undefined, { op: 'start', command: ['screenshot'] })!
      // The picture of the command is the one taken while it ran
      await manager.screenshot(id)
      manager.browserStep('sess-open', undefined, { op: 'finish', id: shot.id, command: ['screenshot'], startedAt: Date.now(), ok: true })

      const steps = manager.getSteps(id)
      expect(steps.map(s => s.label)).toEqual(['Open the browser', 'Take a screenshot'])
      expect(steps[0]!.durationMs).toBeGreaterThanOrEqual(50)
      const artifact = steps[1]!.artifact!
      expect(artifact.kind).toBe('screenshot')
      expect(require('fs').readFileSync(artifact.path).toString()).toBe('fake-png')
      expect(artifact.path).toContain(require('path').join('browser', 'artifacts', 'sess-open', 'screenshots'))

      // Only a file one of the browser's steps lists opens
      await manager.openStepArtifact(id, artifact.path)
      expect(mockShellOpenPath).toHaveBeenCalledWith(artifact.path)
      await expect(manager.openStepArtifact(id, '/etc/passwd')).rejects.toThrow('not one of the browser’s steps')
    })

    it('a named session keeps its own steps; take over and give back are notes; the remote path records steps', async () => {
      writeAppConfig()
      const main = onSite('sess-named')
      const admin = onSite('sess-named', 'admin')
      const step = manager.browserStep('sess-named', 'admin', { op: 'start', command: ['navigate', 'https://user:pw@example.com/a?q=1'] })!
      manager.browserStep('sess-named', 'admin', { op: 'finish', id: step.id, command: ['navigate', 'https://user:pw@example.com/a?q=1'], startedAt: Date.now(), ok: true })
      expect(manager.getSteps(main.id)).toEqual([])
      expect(manager.getSteps(admin.id).map(s => s.label)).toEqual(['Open example.com/a'])

      manager.takeoverPanelAction(admin.id, 'take-over')
      manager.takeoverPanelAction(admin.id, 'give-back')
      manager.browserTakeover('sess-named', 'admin', { op: 'request', reason: 'Sign in with your account', expiresAt: Date.now() + 60_000 })
      manager.takeoverPanelAction(admin.id, 'skip')
      expect(manager.getSteps(admin.id).filter(s => s.status === 'note').map(s => s.label)).toEqual([
        'You took over the session',
        'You gave the session back',
        'The agent asked you to take over: Sign in with your account',
        "You skipped the agent's request: the session is the agent's again",
      ])

      const remoteId = await manager.dispatchCapability({ v: 1, method: 'createForSession', args: ['s', {}], sessionId: 'remote-st', workspaceId: 'ws-r' } as any) as string
      const remote = await manager.dispatchCapability({ v: 1, method: 'browserStep', args: ['s', undefined, { op: 'start', command: ['key', 'Enter'] }], sessionId: 'remote-st', workspaceId: 'ws-r' } as any) as { id: string }
      expect(typeof remote.id).toBe('string')
      expect(manager.getSteps(remoteId).map(s => s.label)).toEqual(['Press Enter'])
    })
  })

  describe('recording and tracing (BRW-08)', () => {
    const nodeFs = require('fs') as typeof import('fs')
    const nodePath = require('path') as typeof import('path')
    const onSite = (sessionId: string, url = 'http://127.0.0.1:4780/form') => {
      const id = manager.createForSession(sessionId)
      const instance = (manager as any).instances.get(id)
      instance.onInternalPage = false
      instance.currentUrl = url
      instance.title = 'Checkout <test>'
      return { id, instance }
    }
    const step = (sessionId: string, command: string[], ok = true) => {
      const started = manager.browserStep(sessionId, undefined, { op: 'start', command })!
      manager.browserStep(sessionId, undefined, { op: 'finish', id: started.id, command, startedAt: Date.now(), ok, ...(ok ? {} : { error: 'Element @e9 not found.' }) })
    }

    it('a trace keeps each step with a picture, the requests as HAR and the console, and the stop step links its viewer', async () => {
      const { id, instance } = onSite('sess-trace')
      instance.networkLogs.push({ timestamp: Date.now() - 60_000, method: 'GET', url: 'http://127.0.0.1:4780/before', status: 200, resourceType: 'document', ok: true })
      const started = await manager.browserRecording('sess-trace', undefined, { op: 'start-trace' })
      expect(started.text).toContain('Tracing started')
      await expect(manager.browserRecording('sess-trace', undefined, { op: 'start-trace' })).rejects.toThrow('already on')

      step('sess-trace', ['click', '@e3'])
      step('sess-trace', ['fill', '@e9', 'x'], false)
      manager.noteStep(instance, 'You took over the session')
      instance.networkLogs.push({ timestamp: Date.now(), method: 'POST', url: 'http://127.0.0.1:4780/api/pay?card=test', status: 500, resourceType: 'xhr', ok: false })
      instance.consoleLogs.push({ timestamp: Date.now(), level: 'error', message: 'Payment <failed>' })

      const stopStep = manager.browserStep('sess-trace', undefined, { op: 'start', command: ['stop-tracing'] })!
      const saved = await manager.browserRecording('sess-trace', undefined, { op: 'stop-trace' })
      manager.browserStep('sess-trace', undefined, { op: 'finish', id: stopStep.id, command: ['stop-tracing'], startedAt: Date.now(), ok: true })
      expect(saved.artifact?.kind).toBe('trace')
      expect(saved.text).toContain('3 steps, 1 requests, 1 console messages')
      const viewer = saved.artifact!.path
      const dir = nodePath.dirname(viewer)
      expect(dir).toContain(nodePath.join('browser', 'artifacts', 'sess-trace', 'traces'))

      const har = JSON.parse(nodeFs.readFileSync(nodePath.join(dir, 'trace.har'), 'utf8'))
      expect(har.log.version).toBe('1.2')
      expect(har.log.entries).toHaveLength(1)
      expect(har.log.entries[0]).toMatchObject({ request: { method: 'POST', url: 'http://127.0.0.1:4780/api/pay?card=test', queryString: [{ name: 'card', value: 'test' }] }, response: { status: 500 } })
      const steps = JSON.parse(nodeFs.readFileSync(nodePath.join(dir, 'steps.json'), 'utf8')).steps
      expect(steps.map((s: any) => [s.label, s.status])).toEqual([['Click @e3', 'ok'], ['Fill in @e9', 'error'], ['You took over the session', 'note']])
      expect(steps[0].screenshot).toBe('screenshots/0001.jpg')
      expect(nodeFs.readFileSync(nodePath.join(dir, steps[0].screenshot)).toString()).toBe('fake-jpeg')
      expect(steps[2].screenshot).toBeUndefined()
      expect(JSON.parse(nodeFs.readFileSync(nodePath.join(dir, 'console.json'), 'utf8'))).toEqual([expect.objectContaining({ message: 'Payment <failed>' })])
      const html = nodeFs.readFileSync(viewer, 'utf8')
      expect(html).toContain('Payment &lt;failed&gt;')
      expect(html).toContain('Checkout &lt;test&gt;')
      expect(html).not.toContain('<failed>')
      expect(html).toContain('src="screenshots/0001.jpg"')

      // "Replay the trace" on the stop-tracing step
      const last = manager.getSteps(id).at(-1)!
      expect(last.label).toBe('Save the trace')
      expect(last.artifact).toEqual({ kind: 'trace', path: viewer })
      expect(instance.trace).toBeNull()
      expect((await manager.browserRecording('sess-trace', undefined, { op: 'stop-trace' })).text).toContain('Tracing is not on')
    })

  it('names the file by time and the page, safe for every file system', async () => {
    const { recordingFileName, describeRecording } = await import('../browser-pane-manager/recording')
    const at = Date.UTC(2026, 10, 10, 9, 30, 5, 123)
    expect(recordingFileName(at, 'Checkout: pay / "now"', 'gif')).toBe('2026-11-10T09-30-05-123Z-Checkout-pay-now.gif')
    expect(recordingFileName(at, 'demo.webm', 'webm')).toBe('2026-11-10T09-30-05-123Z-demo.webm')
    expect(recordingFileName(at, 'Über die Bücher', 'gif')).toBe('2026-11-10T09-30-05-123Z-Uber-die-Bucher.gif')
    expect(recordingFileName(at, undefined, 'gif')).toBe('2026-11-10T09-30-05-123Z.gif')
    expect(describeRecording({ path: '/a.gif', sidecarPath: '/a.gif.json', format: 'gif', bytes: 10, durationMs: 4_250, frames: 9, width: 800, height: 600, chapters: 0 })).toBe('animated GIF, 4.3 s, 800×600')
    expect(describeRecording({ path: '/a.webm', sidecarPath: '/a.webm.json', format: 'webm', bytes: 10, durationMs: 12_000, frames: 120, width: 1280, height: 720, chapters: 2 })).toBe('WebM video, 12.0 s, 1280×720, 2 chapters')
  })

    it('without a recording: stop says nothing was saved and a chapter is refused', async () => {
      onSite('sess-norec')
      expect((await manager.browserRecording('sess-norec', undefined, { op: 'stop' })).text).toContain('No recording is running in session "main"')
      await expect(manager.browserRecording('sess-norec', undefined, { op: 'chapter', title: 'Pay' })).rejects.toThrow('Call start-video first')
      await expect(manager.browserRecording('sess-norec', undefined, { op: 'chapter', title: '  ' })).rejects.toThrow('needs a title')
    })

    it('a recording pauses while the user has the browser and its time leaves the pause out; the panel sees it', async () => {
      const { id, instance } = onSite('sess-pause')
      const fakeWindow = { isDestroyed: () => false, webContents: { executeJavaScript: mock(async () => true) } }
      instance.recording = {
        format: 'webm', by: 'agent', startedAt: Date.now() - 5_000, pausedAt: null, pausedTotal: 0, file: '/tmp/x.webm', fps: 10,
        window: fakeWindow, latestFrame: null, sentFrame: 'old', sentCaption: null, pumpTimer: null, sending: null, chapters: [], captions: [], stopping: null,
      }
      const events: any[] = []
      manager.onStateChange(info => events.push(info))

      manager.takeoverPanelAction(id, 'take-over')
      expect(instance.recording.pausedAt).not.toBeNull()
      expect(fakeWindow.webContents.executeJavaScript).toHaveBeenCalledWith('window.__nexgileRecorder.pause()', true)
      expect(events.filter(e => e.id === id).at(-1)?.recording).toMatchObject({ format: 'webm', by: 'agent', paused: true })
      await Bun.sleep(60)
      manager.takeoverPanelAction(id, 'give-back')
      expect(instance.recording.pausedAt).toBeNull()
      expect(instance.recording.pausedTotal).toBeGreaterThanOrEqual(50)
      expect(instance.recording.sentFrame).toBeNull()
      expect(fakeWindow.webContents.executeJavaScript).toHaveBeenCalledWith('window.__nexgileRecorder.resume()', true)
      const info = events.filter(e => e.id === id).at(-1)?.recording
      expect(info.paused).toBe(false)
      expect(info.elapsedMs).toBeGreaterThanOrEqual(4_900)
      expect(info.elapsedMs).toBeLessThan(5_000 + 60)
      instance.recording = null
    })
  })

  describe('devices, media and offline (BRW-10)', () => {
    const onSite = (sessionId: string) => {
      const id = manager.createForSession(sessionId)
      const instance = (manager as any).instances.get(id)
      instance.onInternalPage = false
      instance.currentUrl = 'http://127.0.0.1:4780/app'
      const emulations: any[] = []
      instance.cdp.setEmulation = mock(async (emulation: any) => { emulations.push(emulation) })
      const wc = instance.pageView.webContents
      wc.removeListener = mock(() => {})
      wc.reload = mock(() => wc._emit('did-stop-loading'))
      return { id, instance, wc, emulations }
    }

    it('fits a device’s screen in the panel, centred, never larger than the device', async () => {
      const { deviceFrame } = await import('../browser-pane-manager/emulation')
      expect(deviceFrame({ x: 0, y: 48, width: 1200, height: 900 }, { width: 412, height: 839 })).toEqual({ bounds: { x: 394, y: 60, width: 412, height: 839 }, scale: 1 })
      const small = deviceFrame({ x: 100, y: 48, width: 500, height: 600 }, { width: 640, height: 1024 })
      expect(small.scale).toBeCloseTo(576 / 1024, 3)
      expect(small.bounds.height).toBe(Math.floor(1024 * (576 / 1024)))
      expect(small.bounds.x).toBe(100 + Math.floor((500 - small.bounds.width) / 2))
    })

    it('a phone keeps the page, its cookies and sign-ins: same page, Android user agent, touch, then a tablet and back', async () => {
      const { id, instance, wc, emulations } = onSite('sess-phone')
      const events: any[] = []
      manager.onStateChange(info => events.push(info))
      const partition = instance.browserSessionPartition ?? instance.partition

      const phone = await manager.browserEmulation('sess-phone', undefined, { op: 'device', device: 'phone', reload: true })
      expect(phone.text).toBe('This session is a phone (Pixel 7, 412×839, touch). Its cookies, storage and sign-ins are kept. The page was reloaded as the device.')
      expect(wc.setUserAgent).toHaveBeenLastCalledWith(expect.stringMatching(/^Mozilla\/5\.0 \(Linux; Android 14; Pixel 7\) .* Mobile Safari\/537\.36$/))
      expect(wc.reload).toHaveBeenCalledTimes(1)
      expect(emulations.at(-1).device).toMatchObject({ width: 412, height: 839, deviceScaleFactor: 2.625, mobile: true, touch: true, screenWidth: 412, screenHeight: 915 })
      expect(emulations.at(-1).device.userAgentMetadata).toMatchObject({ platform: 'Android', mobile: true, model: 'Pixel 7' })
      // The page view is the phone's screen, not the whole panel
      const bounds = instance.pageView.setBounds.mock.calls.at(-1)[0]
      expect(bounds.width / bounds.height).toBeCloseTo(412 / 839, 2)
      expect(events.filter(e => e.id === id).at(-1)?.device).toBe('phone')

      // The same page and partition throughout: nothing that holds a sign-in is replaced
      const tablet = await manager.browserEmulation('sess-phone', undefined, { op: 'device', device: 'tablet', reload: true })
      expect(tablet.text).toContain('This session is a tablet (Galaxy Tab S9, 640×1024, touch).')
      expect((manager as any).instances.get(id).pageView.webContents).toBe(wc)
      expect(instance.browserSessionPartition ?? instance.partition).toBe(partition)
      expect(wc.setUserAgent).toHaveBeenLastCalledWith(expect.stringContaining('Android 14; SM-X710'))
      expect(emulations.at(-1).device.userAgentMetadata.mobile).toBe(false)

      expect(() => manager.windowResize(id, 800, 600)).toThrow('Run "device desktop" first')
      expect((await manager.browserEmulation('sess-phone', undefined, { op: 'device', device: 'tablet' })).text).toContain('Nothing changed.')

      await manager.browserEmulation('sess-phone', undefined, { op: 'device', device: 'desktop', reload: true })
      expect(wc.setUserAgent).toHaveBeenLastCalledWith('Mock Chrome')
      expect(emulations.at(-1)).toBeNull()
      expect(manager.getSteps(id).filter(s => s.status === 'note').map(s => s.label)).toEqual([
        'The session is now a phone (Pixel 7)',
        'The session is now a tablet (Galaxy Tab S9)',
        'The session is now a desktop',
      ])
    })

    it('emulates media features and offline, and the panel sees them', async () => {
      const { id, emulations } = onSite('sess-media')
      const events: any[] = []
      manager.onStateChange(info => events.push(info))
      expect((await manager.browserEmulation('sess-media', undefined, { op: 'media', changes: { colorScheme: 'dark', media: 'print' } })).text)
        .toBe('Session "main" now emulates prefers-color-scheme: dark, media type: print.')
      expect(emulations.at(-1)).toEqual({ media: { type: 'print', features: [{ name: 'prefers-color-scheme', value: 'dark' }] } })
      expect((await manager.browserEmulation('sess-media', undefined, { op: 'network', state: 'offline' })).text).toContain('is offline')
      expect(emulations.at(-1).offline).toBe(true)
      expect(events.filter(e => e.id === id).at(-1)).toMatchObject({ media: { colorScheme: 'dark', media: 'print' }, offline: true })
      expect(manager.getSteps(id).map(s => s.label)).toContain('The session is offline')

      await manager.browserEmulation('sess-media', undefined, { op: 'network', state: 'online' })
      expect((await manager.browserEmulation('sess-media', undefined, { op: 'media', changes: 'reset' })).text).toContain('emulates no media features')
      expect(emulations.at(-1)).toBeNull()
      const last = events.filter(e => e.id === id).at(-1)
      expect(last.media).toBeUndefined()
      expect(last.offline).toBeUndefined()
    })

    // Found 2026-11-23: a chat that took over the browser another chat used got its phone (412 px
    // pages, `window-resize` refused) and the Browser panel listed that chat's failures as its own.
    describe('a browser another chat used', () => {
      /** Chat `from` sets up its browser as a phone, dark, offline, with a route, an issue and logs. */
      const setUp = async (from: string) => {
        const site = onSite(from)
        await manager.browserEmulation(from, undefined, { op: 'device', device: 'phone' })
        await manager.browserEmulation(from, undefined, { op: 'media', changes: { colorScheme: 'dark' } })
        await manager.browserEmulation(from, undefined, { op: 'network', state: 'offline' })
        site.instance.mocks = [{ pattern: '**/api/**', origin: 'http://127.0.0.1:4780', status: 500 }]
        site.wc._emit('console-message', 3, 'Uncaught Error: the earlier chat broke it', 1, 'http://127.0.0.1:4780/app')
        site.instance.networkLogs.push({ timestamp: Date.now(), method: 'GET', url: 'http://127.0.0.1:4780/gone', status: 404, resourceType: 'fetch', ok: false })
        expect(manager.getDiagnostics(site.id)).toHaveLength(1)
        expect(manager.getConsoleLogs(site.id)).toHaveLength(1)
        return site
      }

      it('starts as a desktop with no routes, offline state, media, issues or logs of that chat', async () => {
        const { id, instance, wc, emulations } = await setUp('chat-a')
        manager.unbindAllForSession('chat-a')

        const events: any[] = []
        manager.onStateChange(info => events.push(info))
        expect(await manager.createForSessionAsync('chat-b')).toBe(id)
        expect(instance.boundSessionId).toBe('chat-b')
        // As a new browser: no device named, so the panel shows no device
        expect(instance.device).toBeNull()
        expect(events.filter(e => e.id === id).at(-1)?.device).toBeUndefined()
        expect(wc.setUserAgent).toHaveBeenLastCalledWith('Mock Chrome')
        expect(emulations.at(-1)).toBeNull()
        expect(instance.mocks).toEqual([])
        expect(instance.offline).toBe(false)
        expect(instance.media).toEqual({})
        expect(manager.getDiagnostics(id)).toEqual([])
        expect(manager.getConsoleLogs(id)).toEqual([])
        expect(manager.getNetworkLogs(id)).toEqual([])
        expect(manager.takePageHealth('chat-b')).toBe('Page health since the last step: no errors.')
        // The page stays: the chat usually opens its own next
        expect(wc.reload).not.toHaveBeenCalled()
        expect(instance.currentUrl).toBe('http://127.0.0.1:4780/app')
        expect(() => manager.windowResize(id, 800, 600)).not.toThrow()
      })

      it('its commands wait until the earlier chat\'s emulation is off', async () => {
        const { id, instance } = await setUp('chat-c')
        let release!: () => void
        instance.cdp.setEmulation = mock(() => new Promise<void>(resolve => { release = resolve }))
        manager.unbindAllForSession('chat-c')

        let handedOver = false
        const handing = manager.createForSessionAsync('chat-d').then((reused) => { handedOver = true; return reused })
        await Bun.sleep(40)
        expect(handedOver).toBe(false)
        release()
        expect(await handing).toBe(id)
        expect(instance.cleanStart).toBeNull()
      })

      it('the chat that used it keeps what it set up when it takes it back', async () => {
        const { id, instance } = await setUp('chat-e')
        manager.unbindAllForSession('chat-e')
        expect(await manager.createForSessionAsync('chat-e')).toBe(id)
        expect(instance.device).toBe('phone')
        expect(instance.offline).toBe(true)
        expect(manager.getDiagnostics(id)).toHaveLength(1)
        expect(manager.getConsoleLogs(id)).toHaveLength(1)
      })

      it('a window the person opened keeps its issues when a chat takes it', async () => {
        manager.createInstance('person-window')
        const instance = (manager as any).instances.get('person-window')
        instance.onInternalPage = false
        instance.currentUrl = 'http://127.0.0.1:4780/mine'
        instance.pageView.webContents._emit('console-message', 3, 'Uncaught Error: on the person\'s page', 1, 'http://127.0.0.1:4780/mine')
        expect(manager.getDiagnostics('person-window')).toHaveLength(1)

        expect(await manager.createForSessionAsync('chat-f')).toBe('person-window')
        expect(manager.getDiagnostics('person-window')).toHaveLength(1)
      })
    })
  })

  describe('evaluate: what a failed script failed with', () => {
    const SCRIPT_FAILED = 'Script failed to execute, this normally means an error was thrown. Check the renderer console for the error.'
    const page = (sessionId: string) => {
      const id = manager.createForSession(sessionId)
      const wc = (manager as any).instances.get(id).pageView.webContents
      wc.removeListener = mock((event: string, cb: Function) => {
        wc._listeners[event] = (wc._listeners[event] || []).filter((fn: Function) => fn !== cb)
      })
      /** The page reports `uncaught` on its console, then Electron rejects with its own words. */
      const fails = (uncaught?: string) => {
        wc.executeJavaScript = mock(async () => {
          if (uncaught) wc._emit('console-message', 3, uncaught, 1, 'http://127.0.0.1:4780/')
          throw new Error(SCRIPT_FAILED)
        })
      }
      return { id, wc, fails }
    }

    it('a script that does not compile names its syntax error: nothing ran', async () => {
      const { id, fails } = page('sess-eval-syntax')
      fails("Uncaught SyntaxError: Unexpected token '|'")
      // The wording is the engine's: V8 in the app, JavaScriptCore under bun test
      await expect(manager.evaluate(id, 'document.title +  |  + location.href')).rejects.toThrow(/^The script did not run: SyntaxError: \S/)
    })

    it('a script that throws names what the page reported as uncaught', async () => {
      const { id, fails } = page('sess-eval-throw')
      fails("Uncaught TypeError: Cannot read properties of null (reading 'textContent')")
      await expect(manager.evaluate(id, "document.querySelector('#none').textContent"))
        .rejects.toThrow("The script threw: TypeError: Cannot read properties of null (reading 'textContent')")
    })

    it('with nothing reported, Electron\'s words stay; a rejected promise keeps its own error', async () => {
      const { id, wc, fails } = page('sess-eval-other')
      fails()
      await expect(manager.evaluate(id, 'window.thing()')).rejects.toThrow(SCRIPT_FAILED)
      wc.executeJavaScript = mock(async () => { throw new Error('async boom') })
      await expect(manager.evaluate(id, 'Promise.reject(new Error("async boom"))')).rejects.toThrow('async boom')
    })

    it('a script that runs gives its value, and the console listener goes each time', async () => {
      const { id, wc, fails } = page('sess-eval-ok')
      const listeners = (wc._listeners['console-message'] || []).length
      wc.executeJavaScript = mock(async () => 42)
      expect(await manager.evaluate(id, '6 * 7')).toBe(42)
      fails('Uncaught Error: x')
      await manager.evaluate(id, 'x()').catch(() => {})
      expect((wc._listeners['console-message'] || []).length).toBe(listeners)
    })
  })

  describe('captures of a hidden page', () => {
    const image = (label: string) => {
      const img = {
        isEmpty: () => false,
        getSize: () => ({ width: 2400, height: 1800 }),
        resize: () => img,
        toPNG: () => Buffer.from(label),
        toJPEG: (_q: number) => Buffer.from(label),
      }
      return img
    }
    /** The paint probe never resolves until `paints()` is called (a hidden, throttled page). */
    const paintProbe = (instance: any) => {
      let painting = false
      const original = instance.pageView.webContents.executeJavaScript
      instance.pageView.webContents.executeJavaScript = mock(async (expr: string) => {
        if (!expr.includes('requestAnimationFrame')) return original(expr)
        return painting ? true : new Promise(() => {})
      })
      return { paints: () => { painting = true } }
    }

    it('lets the page render for the capture and throttles it again afterwards', async () => {
      manager.createInstance('cap-throttle')
      const instance = (manager as any).instances.get('cap-throttle')

      await manager.screenshot('cap-throttle')

      expect(instance.pageView.webContents.setBackgroundThrottling.mock.calls).toEqual([[false], [true]])
      expect(instance.rendersWhileHidden).toBe(false)
    })

    it('keeps the page rendering while an agent controls the window', () => {
      manager.createInstance('cap-agent')
      manager.bindSession('cap-agent', 'sess-cap')
      const instance = (manager as any).instances.get('cap-agent')

      manager.setAgentControl('sess-cap', { displayName: 'Browser' })
      expect(instance.pageView.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(false)

      manager.clearAgentControl('sess-cap')
      expect(instance.pageView.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(true)
    })

    it('skips hidden captures of a page that is not painting and reveals it briefly instead', async () => {
      manager.createInstance('cap-stale')
      const instance = (manager as any).instances.get('cap-stale')
      const probe = paintProbe(instance)
      instance.window.showInactive = mock(() => { probe.paints() })
      instance.pageView.webContents.capturePage = mock(async (_rect: unknown, opts: unknown) => image(opts ? 'stale-hidden' : 'fresh'))

      const result = await manager.screenshot('cap-stale')

      expect(result.imageBuffer.toString()).toBe('fresh')
      expect(instance.pageView.webContents.capturePage).toHaveBeenCalledTimes(1)
      expect(instance.window.showInactive).toHaveBeenCalledTimes(1)
      expect(instance.window.hide).toHaveBeenCalled()
      // Raw screenshots report warnings without includeMetadata.
      expect(result.metadata?.warnings?.some((w: string) => w.includes('shown invisibly'))).toBe(true)
    })

    // Found 2026-11-23: a page stopped drawing and one screenshot call waited 8 min 49 s (Electron's
    // capture never answered) until the person reloaded the page.
    it('a capture that never answers fails with its own error within the limit, and is not tried again', async () => {
      ;(manager as any).screenshotCaptureTimeoutMs = 200
      manager.createInstance('cap-hangs')
      const instance = (manager as any).instances.get('cap-hangs')
      instance.pageView.webContents.capturePage = mock(() => new Promise(() => {}))

      const started = Date.now()
      await expect(manager.screenshot('cap-hangs')).rejects.toThrow(
        'The screenshot timed out after 0.2 s: the page is not drawing new frames, so there is no picture of it. Reload the page and try again.',
      )
      expect(Date.now() - started).toBeLessThan(3_000)
      expect(instance.pageView.webContents.capturePage).toHaveBeenCalledTimes(1)
    })

    it('a hidden page revealed for the capture is hidden again when the capture never answers', async () => {
      ;(manager as any).screenshotCaptureTimeoutMs = 200
      manager.createInstance('cap-hangs-hidden')
      const instance = (manager as any).instances.get('cap-hangs-hidden')
      paintProbe(instance) // never paints: the capture goes the reveal way
      instance.window.showInactive = mock(() => {})
      instance.pageView.webContents.capturePage = mock(() => new Promise(() => {}))

      await expect(manager.screenshot('cap-hangs-hidden')).rejects.toThrow('The screenshot timed out after 0.2 s')
      expect(instance.window.showInactive).toHaveBeenCalledTimes(1)
      expect(instance.window.hide).toHaveBeenCalled()
      expect(instance.isVisible).toBe(false)
    })

    it('the limit leaves a capture that answers in time alone', async () => {
      ;(manager as any).screenshotCaptureTimeoutMs = 2_000
      manager.createInstance('cap-in-time')
      const instance = (manager as any).instances.get('cap-in-time')
      instance.pageView.webContents.capturePage = mock(async () => {
        await Bun.sleep(50)
        return image('in-time')
      })
      const result = await manager.screenshot('cap-in-time')
      expect(result.imageBuffer.toString()).toBe('in-time')
    })

    // setOpacity does nothing on Linux, so a transparent reveal would flash the window there.
    it('parks the window beyond every display on Linux instead of making it transparent', async () => {
      const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
      Object.defineProperty(process, 'platform', { value: 'linux' })
      try {
        manager.createInstance('cap-linux')
        const instance = (manager as any).instances.get('cap-linux')
        const probe = paintProbe(instance)
        instance.window.showInactive = mock(() => { probe.paints() })

        await manager.screenshot('cap-linux')

        expect(instance.window.setOpacity).not.toHaveBeenCalled()
        expect(instance.window.setPosition).toHaveBeenCalledWith(4580, 60) // right of both displays
        expect(instance.window.setSkipTaskbar.mock.calls).toEqual([[true], [false]])
        expect(instance.window.setBounds).toHaveBeenCalledWith({ x: 40, y: 60, width: 1200, height: 900 })
        expect(instance.window.hide).toHaveBeenCalled()
      } finally {
        Object.defineProperty(process, 'platform', platform)
      }
    })

    it('warns when even a reveal produced no new frame', async () => {
      manager.createInstance('cap-never')
      const instance = (manager as any).instances.get('cap-never')
      paintProbe(instance)

      const result = await manager.screenshot('cap-never')

      expect(result.metadata?.warnings).toContain('The page did not paint a new frame, so this capture may show an older one.')
    })
  })

  describe('agent control overlay', () => {
    it('setAgentControl activates native overlay on bound instance', async () => {
      manager.createInstance('ac-1')
      manager.bindSession('ac-1', 'sess-1')

      manager.setAgentControl('sess-1', { displayName: 'Navigate Page', intent: 'Loading example.com' })
      await Promise.resolve()

      const instance = (manager as any).instances.get('ac-1')
      expect(instance.agentControl).toEqual({
        active: true,
        sessionId: 'sess-1',
        displayName: 'Navigate Page',
        intent: 'Loading example.com',
      })
      expect(instance.nativeOverlayView.webContents.executeJavaScript).toHaveBeenCalled()
      expect(instance.nativeOverlayView.webContents.focus).not.toHaveBeenCalled()
      expect(manager.listInstances().find(i => i.id === 'ac-1')?.agentControlActive).toBe(true)
    })

    it('keeps native overlay visible for active session control', async () => {
      manager.createInstance('ac-idle')
      manager.bindSession('ac-idle', 'sess-idle')

      manager.setAgentControl('sess-idle', {
        displayName: 'Browser',
        intent: 'Session controls this window',
      })
      await Promise.resolve()

      const instance = (manager as any).instances.get('ac-idle')
      expect(instance.nativeOverlayView.setBounds).toHaveBeenCalledWith({ x: 0, y: 48, width: 1200, height: 852 })
      expect(instance.nativeOverlayView.webContents.focus).not.toHaveBeenCalled()
      expect(manager.listInstances().find(i => i.id === 'ac-idle')?.agentControlActive).toBe(true)
    })

    it('emits state change when agent control is set and cleared', () => {
      const stateEvents: any[] = []
      manager.onStateChange((info) => stateEvents.push(info))

      manager.createInstance('ac-state')
      manager.bindSession('ac-state', 'sess-state')

      manager.setAgentControl('sess-state', { displayName: 'Browser Snapshot' })
      manager.clearAgentControl('sess-state')

      const acStateEvents = stateEvents.filter((event) => event.id === 'ac-state')
      expect(acStateEvents.some((event) => event.agentControlActive === true)).toBe(true)
      expect(acStateEvents.some((event) => event.agentControlActive === false)).toBe(true)
    })

    it('reapplies native overlay after did-stop-loading while control is active', async () => {
      manager.createInstance('ac-reapply')
      manager.bindSession('ac-reapply', 'sess-reapply')

      manager.setAgentControl('sess-reapply', { displayName: 'Navigate Page', intent: 'Loading example.com' })
      await Promise.resolve()

      const instance = (manager as any).instances.get('ac-reapply')
      const callCountAfterSet = instance.nativeOverlayView.webContents.executeJavaScript.mock.calls.length

      instance.pageView.webContents._emit('did-stop-loading')
      await Promise.resolve()

      expect(instance.nativeOverlayView.webContents.executeJavaScript.mock.calls.length).toBeGreaterThan(callCountAfterSet)
    })

    it('reapplies native overlay after hide/show while control is active', async () => {
      manager.createInstance('ac-show-reapply')
      manager.bindSession('ac-show-reapply', 'sess-show-reapply')

      manager.setAgentControl('sess-show-reapply', { displayName: 'Click Button', intent: 'Clicking submit' })
      await Promise.resolve()

      const instance = (manager as any).instances.get('ac-show-reapply')
      const callCountAfterSet = instance.nativeOverlayView.webContents.executeJavaScript.mock.calls.length

      instance.window._emit('hide')
      instance.window._emit('show')
      await Promise.resolve()

      expect(instance.nativeOverlayView.webContents.executeJavaScript.mock.calls.length).toBeGreaterThan(callCountAfterSet)
    })

    it('setAgentControl uses fallback label when no intent', async () => {
      manager.createInstance('ac-2')
      manager.bindSession('ac-2', 'sess-2')

      manager.setAgentControl('sess-2', { displayName: 'Browser Snapshot' })
      await Promise.resolve()

      const instance = (manager as any).instances.get('ac-2')
      const calls = instance.nativeOverlayView.webContents.executeJavaScript.mock.calls
      expect(calls.length).toBeGreaterThan(0)
      expect(String(calls[calls.length - 1][0])).toContain('Browser Snapshot')
    })

    it('setAgentControl uses default label when no metadata', async () => {
      manager.createInstance('ac-3')
      manager.bindSession('ac-3', 'sess-3')

      manager.setAgentControl('sess-3', {})
      await Promise.resolve()

      const instance = (manager as any).instances.get('ac-3')
      const calls = instance.nativeOverlayView.webContents.executeJavaScript.mock.calls
      expect(calls.length).toBeGreaterThan(0)
      expect(String(calls[calls.length - 1][0])).toContain('Agent is working…')
    })

    it('clearAgentControl dismisses native overlay', () => {
      manager.createInstance('ac-4')
      manager.bindSession('ac-4', 'sess-4')

      manager.setAgentControl('sess-4', { displayName: 'Click Button', intent: 'Clicking submit' })
      manager.clearAgentControl('sess-4')

      const instance = (manager as any).instances.get('ac-4')
      expect(instance.agentControl).toBeNull()
      expect(instance.nativeOverlayView.setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 0, height: 0 })
    })

    it('clearAgentControl is a no-op when not active', () => {
      manager.createInstance('ac-5')
      manager.bindSession('ac-5', 'sess-5')

      manager.clearAgentControl('sess-5')

      const instance = (manager as any).instances.get('ac-5')
      expect(instance.nativeOverlayView.webContents.executeJavaScript).not.toHaveBeenCalled()
    })

    it('clearVisualsForSession resets agent control state', async () => {
      manager.createInstance('ac-6')
      manager.bindSession('ac-6', 'sess-6')

      manager.setAgentControl('sess-6', { displayName: 'Fill Input', intent: 'Typing email' })
      await manager.clearVisualsForSession('sess-6')

      const instance = (manager as any).instances.get('ac-6')
      expect(instance.agentControl).toBeNull()
      expect(instance.nativeOverlayView.setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 0, height: 0 })
    })

    it('setAgentControl ignores unbound sessions', () => {
      manager.createInstance('ac-7')

      manager.setAgentControl('nonexistent-session', { displayName: 'Test' })

      const instance = (manager as any).instances.get('ac-7')
      expect(instance.agentControl).toBeNull()
      expect(instance.nativeOverlayView.webContents.executeJavaScript).not.toHaveBeenCalled()
    })

    it('navigate does not trigger overlay by itself', async () => {
      manager.createInstance('ac-8')
      manager.bindSession('ac-8', 'sess-8')

      await manager.navigate('ac-8', 'https://example.com')

      const instance = (manager as any).instances.get('ac-8')
      expect(instance.agentControl).toBeNull()
      expect(instance.nativeOverlayView.webContents.executeJavaScript).not.toHaveBeenCalled()
    })
  })

  describe('security challenge detection', () => {
    const NONE = { detected: false, provider: 'none', signals: [], suspected: false }
    const ordinaryPage = {
      readyState: 'complete',
      title: 'Example',
      cfChallengeOptions: false,
      challengeForm: false,
      challengeStage: false,
      text: 'Welcome',
      frames: [],
      turnstile: [],
      pxCaptcha: null,
      overlayOpen: false,
    }
    const interstitial = { ...ordinaryPage, title: 'Just a moment...', cfChallengeOptions: true }

    /** A settled page whose page script returns `pages` in turn; the confirm delay is stubbed out. */
    function setUpPage(id: string, pages: unknown[], options: { loading?: boolean } = {}) {
      manager.createInstance(id)
      const instance = (manager as any).instances.get(id)
      instance.currentUrl = 'https://example.com/'
      instance.pageView.webContents.isLoading = mock(() => options.loading ?? false)
      let call = 0
      instance.pageView.webContents.executeJavaScript = mock(async () => pages[Math.min(call++, pages.length - 1)])
      const sleep = mock(async (_ms: number) => {})
      ;(manager as any).sleep = sleep
      return { instance, sleep }
    }

    it('gives no verdict while the page is loading', async () => {
      const { instance, sleep } = setUpPage('sc-loading', [interstitial], { loading: true })

      expect(await manager.detectSecurityChallenge('sc-loading')).toEqual(NONE)
      expect(instance.pageView.webContents.executeJavaScript).not.toHaveBeenCalled()
      expect(sleep).not.toHaveBeenCalled()
    })

    it('does not flag a sparse page that shows no challenge', async () => {
      const { instance, sleep } = setUpPage('sc-sparse', [{ ...ordinaryPage, text: 'Invalid connect link' }])
      instance.cdp.getAccessibilitySnapshot = mock(async () => ({
        url: 'https://example.com/',
        title: 'Example',
        nodes: [
          { ref: '@e1', role: 'heading', name: 'Invalid connect link' },
          { ref: '@e2', role: 'paragraph', name: 'Ask for a new one.' },
          { ref: '@e3', role: 'link', name: 'Home' },
        ],
      }))

      expect(await manager.detectSecurityChallenge('sc-sparse')).toEqual({ ...NONE, signals: ['ax:near-empty(1/3)'] })
      expect(sleep).not.toHaveBeenCalled()
    })

    it('reports a challenge only after a second look confirms it', async () => {
      const { SECURITY_CHALLENGE_CONFIRM_DELAY_MS } = await import('../security-challenge')
      const { instance, sleep } = setUpPage('sc-confirmed', [interstitial, interstitial])

      const verdict = await manager.detectSecurityChallenge('sc-confirmed')

      expect(verdict).toEqual({ detected: true, provider: 'cloudflare', signals: ['js:cf-chl-opt', 'title:just-a-moment'], suspected: false })
      expect(sleep).toHaveBeenCalledTimes(1)
      expect(sleep).toHaveBeenCalledWith(SECURITY_CHALLENGE_CONFIRM_DELAY_MS)
      expect(instance.pageView.webContents.executeJavaScript).toHaveBeenCalledTimes(2)
    })

    it('drops a verdict that does not hold on the second look', async () => {
      const { sleep } = setUpPage('sc-passed', [interstitial, ordinaryPage])

      expect(await manager.detectSecurityChallenge('sc-passed')).toEqual(NONE)
      expect(sleep).toHaveBeenCalledTimes(1)
    })

    it('gives no verdict when the URL changes while facts are collected', async () => {
      const { instance } = setUpPage('sc-moved', [])
      instance.pageView.webContents.executeJavaScript = mock(async () => {
        instance.currentUrl = 'https://example.com/next'
        return interstitial
      })

      expect(await manager.detectSecurityChallenge('sc-moved')).toEqual(NONE)
    })

    it('gives no verdict when the page script fails or the instance is gone', async () => {
      const { instance } = setUpPage('sc-script-error', [])
      instance.pageView.webContents.executeJavaScript = mock(async () => { throw new Error('Script failed to execute') })

      expect(await manager.detectSecurityChallenge('sc-script-error')).toEqual(NONE)
      expect(await manager.detectSecurityChallenge('sc-missing')).toEqual(NONE)
    })
  })

  describe('failed interaction tracking', () => {
    it('clickElement records failed lastAction on error', async () => {
      manager.createInstance('fail-click')
      const instance = (manager as any).instances.get('fail-click')
      instance.cdp.clickElement = mock(async () => { throw new Error('click failed') })

      await expect(manager.clickElement('fail-click', '@e1')).rejects.toThrow('click failed')

      expect(instance.lastAction).toMatchObject({
        tool: 'browser_click',
        ref: '@e1',
        status: 'failed',
      })
    })

    it('fillElement records failed lastAction on error', async () => {
      manager.createInstance('fail-fill')
      const instance = (manager as any).instances.get('fail-fill')
      instance.cdp.fillElement = mock(async () => { throw new Error('fill failed') })

      await expect(manager.fillElement('fail-fill', '@e2', 'hello')).rejects.toThrow('fill failed')

      expect(instance.lastAction).toMatchObject({
        tool: 'browser_fill',
        ref: '@e2',
        status: 'failed',
      })
    })

    it('selectOption records failed lastAction on error', async () => {
      manager.createInstance('fail-select')
      const instance = (manager as any).instances.get('fail-select')
      instance.cdp.selectOption = mock(async () => { throw new Error('select failed') })

      await expect(manager.selectOption('fail-select', '@e3', 'opt-1')).rejects.toThrow('select failed')

      expect(instance.lastAction).toMatchObject({
        tool: 'browser_select',
        ref: '@e3',
        status: 'failed',
      })
    })
  })
})

// Regression for OSS #1059: closing a popup destroys its BrowserWindow, after
// which reading `webContents` throws "Object has been destroyed". Cleanup used
// to read it, so the popup stayed registered, the parent's teardown threw before
// removing the instance, and every later browser_tool call hit the dead window.
describe('BrowserPaneManager popup teardown after the popup window was destroyed', () => {
  let manager: InstanceType<typeof BrowserPaneManager>

  beforeEach(() => {
    createdWindows.length = 0
    toolbarLoadFailures = { remaining: 0 }
    manager = new BrowserPaneManager()
  })

  /** Make a mock window behave like a destroyed Electron BrowserWindow. */
  function markDestroyed(win: any): void {
    win.isDestroyed = mock(() => true)
    Object.defineProperty(win, 'webContents', {
      configurable: true,
      get() {
        throw new Error('Object has been destroyed')
      },
    })
  }

  function openPopup(parentId: string) {
    const instance = (manager as any).instances.get(parentId)
    const popupWindow = createMockWindow({ width: 520, height: 720 })
    emitDidCreateWindow(instance.pageView.webContents, popupWindow, { url: 'https://accounts.google.com/signin' })
    return popupWindow
  }

  it('unregisters a popup whose window is already destroyed when closed fires', () => {
    manager.createInstance('popup-closed')
    const popupWindow = openPopup('popup-closed')
    const popupWcId = popupWindow.webContents.id
    expect((manager as any).popupParentByWebContentsId.get(popupWcId)).toBe('popup-closed')

    markDestroyed(popupWindow)
    expect(() => popupWindow._emit('closed')).not.toThrow()

    expect((manager as any).popupParentByWebContentsId.has(popupWcId)).toBe(false)
    expect((manager as any).popupWindowsByParentInstanceId.has('popup-closed')).toBe(false)
  })

  it('terminating the parent after closing a popup removes the instance and allows a fresh one', () => {
    const removed: string[] = []
    manager.onRemoved((id) => removed.push(id))
    manager.createInstance('popup-then-terminate')
    const popupWindow = openPopup('popup-then-terminate')

    markDestroyed(popupWindow)
    popupWindow._emit('closed')

    expect(() => manager.destroyInstance('popup-then-terminate')).not.toThrow()
    expect(manager.listInstances()).toHaveLength(0)
    expect(removed).toEqual(['popup-then-terminate'])

    // The next browser_tool open must get a working window.
    manager.createInstance('popup-then-terminate')
    expect(manager.listInstances()).toHaveLength(1)
  })

  it('tears down a parent whose still-registered popup was destroyed out of band', () => {
    manager.createInstance('popup-stale')
    const popupWindow = openPopup('popup-stale')
    // Destroyed without `closed` reaching us (e.g. crash of the popup renderer).
    markDestroyed(popupWindow)

    expect(() => manager.destroyInstance('popup-stale')).not.toThrow()
    expect(manager.listInstances()).toHaveLength(0)
    expect(popupWindow.destroy).not.toHaveBeenCalled()
    expect((manager as any).popupWindowsByParentInstanceId.has('popup-stale')).toBe(false)
  })

  it('removes the instance even when a teardown step throws', () => {
    const removed: string[] = []
    manager.onRemoved((id) => removed.push(id))
    manager.createInstance('teardown-throws')
    const instance = (manager as any).instances.get('teardown-throws')
    instance.cdp.detach = mock(() => {
      throw new Error('Object has been destroyed')
    })

    expect(() => manager.destroyInstance('teardown-throws')).not.toThrow()
    expect(manager.listInstances()).toHaveLength(0)
    expect(removed).toEqual(['teardown-throws'])
  })

  it('resolves instances by page webContents id without touching destroyed webContents', () => {
    manager.createInstance('lookup-safe')
    const instance = (manager as any).instances.get('lookup-safe')
    const wcId = instance.pageWebContentsId
    Object.defineProperty(instance.pageView, 'webContents', {
      configurable: true,
      get() {
        throw new Error('Object has been destroyed')
      },
    })
    expect((manager as any).findInstanceByPageWebContentsId(wcId)).toBe(instance)
    expect((manager as any).findInstanceByPageWebContentsId(wcId + 1000)).toBeUndefined()
  })
})

// Issue #16 (CW-54): the site allow-list / block-list refuses navigation for the user and the agent.
const { SitePolicyBlockedError, ERR_BLOCKED_BY_CLIENT } = await import('../browser-pane-manager/site-policy')
const electronMock: any = await import('electron')

describe('BrowserPaneManager site allow-list and block-list', () => {
  let manager: InstanceType<typeof BrowserPaneManager>

  beforeEach(() => {
    createdWindows.length = 0
    toolbarLoadFailures = { remaining: 0 }
    manager = new BrowserPaneManager()
  })

  /** The onBeforeRequest listener the manager registered on the browser session. */
  function runBeforeRequest(details: any): any {
    const results = electronMock.session.fromPartition.mock.results as Array<{ value: any }>
    const withListener = results.filter((r) => r.value.webRequest.onBeforeRequest.mock.calls.length > 0)
    const listener = withListener.at(-1)!.value.webRequest.onBeforeRequest.mock.calls[0][0]
    let response: any
    listener(details, (r: any) => { response = r })
    return response
  }

  /** What the session does with a refused load: cancel it, then Chromium fails it with ERR_BLOCKED_BY_CLIENT. */
  function failLikeChromium(wc: any, url: string): void {
    expect(runBeforeRequest({ id: 7, url, resourceType: 'mainFrame', webContentsId: wc.id })).toEqual({ cancel: true })
    wc._emit('did-fail-load', ERR_BLOCKED_BY_CLIENT, 'ERR_BLOCKED_BY_CLIENT', url, true)
  }

  const injectedHtml = (wc: any): string => {
    const call = wc.executeJavaScript.mock.calls.map((c: any[]) => c[0] as string).find((js: string) => js.startsWith('document.open()'))
    return call ? JSON.parse(call.slice(call.indexOf('document.write(') + 'document.write('.length, call.indexOf('); document.close()'))) : ''
  }

  it('navigate refuses a blocked site with a clear error, and the refused load explains why', async () => {
    manager.setSitePolicy({ allowList: [], blockList: ['blocked.example'] })
    manager.createInstance('sp-1')
    const instance = (manager as any).instances.get('sp-1')
    const wc = instance.pageView.webContents
    wc.executeJavaScript = mock(async () => true)

    let error: unknown
    try {
      await manager.navigate('sp-1', 'https://www.blocked.example/path')
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(SitePolicyBlockedError)
    expect((error as Error).message).toBe(
      'Navigation to https://www.blocked.example/path was refused: www.blocked.example is blocked by the browser\'s site block-list (entry "blocked.example"). Change the list in Settings > Browser > Sites.',
    )
    // The load is attempted so the session cancels it and Chromium commits an error entry for it.
    expect(wc.loadURL).toHaveBeenCalledWith('https://www.blocked.example/path')

    failLikeChromium(wc, 'https://www.blocked.example/path')
    await new Promise((resolve) => setTimeout(resolve, 0))
    const html = injectedHtml(wc)
    expect(html).toContain('<title>Site blocked</title>')
    expect(html).toContain('www.blocked.example is blocked')
    expect(html).toContain('Settings &gt; Browser &gt; Sites')
    expect(manager.listInstances().find((i) => i.id === 'sp-1')).toMatchObject({
      url: 'https://www.blocked.example/path',
      title: 'Site blocked',
    })
  })

  it('an allow-list limits navigation to the listed sites, and the block-list wins over it', async () => {
    manager.setSitePolicy({ allowList: ['example.com', 'https://docs.other.org/guide'], blockList: ['secret.example.com'] })
    manager.createInstance('sp-2')

    await expect(manager.navigate('sp-2', 'https://example.com')).resolves.toBeDefined()
    await expect(manager.navigate('sp-2', 'https://app.example.com/x')).resolves.toBeDefined()
    await expect(manager.navigate('sp-2', 'https://docs.other.org/guide/intro')).resolves.toBeDefined()
    await expect(manager.navigate('sp-2', 'https://docs.other.org/blog')).rejects.toThrow(/not on the browser's site allow-list/)
    await expect(manager.navigate('sp-2', 'https://elsewhere.net')).rejects.toThrow(/not on the browser's site allow-list/)
    await expect(manager.navigate('sp-2', 'https://secret.example.com')).rejects.toThrow(/block-list/)
    // A search typed in the address bar goes to DuckDuckGo, which is not on the allow-list.
    await expect(manager.navigate('sp-2', 'some search words')).rejects.toThrow(/duckduckgo\.com is not on/)
  })

  it('an allowed address that redirects to a refused site fails with the policy error', async () => {
    manager.setSitePolicy({ allowList: [], blockList: ['blocked.example'] })
    manager.createInstance('sp-redirect')
    const instance = (manager as any).instances.get('sp-redirect')
    instance.pageView.webContents.loadURL = mock(async () => {
      throw Object.assign(new Error("ERR_BLOCKED_BY_CLIENT (-20) loading 'https://blocked.example/landing'"), { errno: -20, code: 'ERR_BLOCKED_BY_CLIENT', url: 'https://blocked.example/landing' })
    })
    await expect(manager.navigate('sp-redirect', 'https://fine.example/go')).rejects.toThrow(
      /^Navigation to https:\/\/blocked\.example\/landing was refused: blocked\.example is blocked/,
    )
  })

  it('cancels page and frame requests to refused sites in the browser session (links, redirects, popups, CDP)', () => {
    manager.setSitePolicy({ allowList: [], blockList: ['blocked.example'] })
    manager.createInstance('sp-3')

    expect(runBeforeRequest({ id: 1, url: 'https://blocked.example/', resourceType: 'mainFrame', webContentsId: 999 })).toEqual({ cancel: true })
    expect(runBeforeRequest({ id: 2, url: 'https://a.blocked.example/frame', resourceType: 'subFrame', webContentsId: 999 })).toEqual({ cancel: true })
    // Allowed pages, and sub-resources, pass.
    expect(runBeforeRequest({ id: 3, url: 'https://fine.example/', resourceType: 'mainFrame', webContentsId: 999 })).toEqual({})
    expect(runBeforeRequest({ id: 4, url: 'https://blocked.example/pixel.png', resourceType: 'image', webContentsId: 999 })).toEqual({})
  })

  it('explains a refused link or redirect in the page, and leaves other load failures alone', async () => {
    manager.setSitePolicy({ allowList: [], blockList: ['blocked.example'] })
    manager.createInstance('sp-link')
    const wc = (manager as any).instances.get('sp-link').pageView.webContents
    wc.executeJavaScript = mock(async () => true)

    wc._emit('did-fail-load', -105, 'ERR_NAME_NOT_RESOLVED', 'https://nowhere.example/', true)
    expect(injectedHtml(wc)).toBe('')

    failLikeChromium(wc, 'https://blocked.example/r')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(injectedHtml(wc)).toContain('blocked.example is blocked')
  })

  it('a new policy reloads a page that is already open on a now-refused site', () => {
    manager.createInstance('sp-4')
    const wc = (manager as any).instances.get('sp-4').pageView.webContents
    wc.getURL = mock(() => 'https://news.example/today')
    wc.loadURL.mockClear()
    manager.setSitePolicy({ allowList: [], blockList: ['news.example'] })
    expect(wc.loadURL).toHaveBeenCalledWith('https://news.example/today')
    manager.setSitePolicy({ allowList: [], blockList: ['other.example'] })
    expect(wc.loadURL).toHaveBeenCalledTimes(1)
  })

  it("only the app's own new-tab page may start a chat, not a site's page of the same name", async () => {
    manager.createInstance('launch')
    const instance = (manager as any).instances.get('launch')
    const followed: unknown[][] = []
    ;(manager as any).handleDeepLinkUrl = async (...args: unknown[]) => { followed.push(args) }
    const launch = '#launch=' + new URLSearchParams({ route: 'action/new-session?input=hi&send=true', ts: '1' })
    expect(await manager.maybeHandleEmptyStateLaunch(instance, `https://evil.example/browser-empty-state.html${launch}`)).toBe(false)
    expect(await manager.maybeHandleEmptyStateLaunch(instance, `file:///tmp/browser-empty-state.html${launch}`)).toBe(false)
    expect(manager.normalizePageState('https://evil.example/browser-empty-state.html', 'Bank').url).toBe('https://evil.example/browser-empty-state.html')
    expect(followed).toEqual([])
    expect(await manager.maybeHandleEmptyStateLaunch(instance, manager.browserEmptyStateUrl() + launch)).toBe(true)
    expect(followed).toEqual([[expect.stringContaining('action/new-session?input=hi&send=true'), true]])
  })

  it("never refuses the app's own pages", () => {
    manager.setSitePolicy({ allowList: ['example.com'], blockList: ['*'] })
    expect(manager.checkSitePolicy('about:blank').allowed).toBe(true)
    expect(manager.checkSitePolicy(manager.browserEmptyStateUrl()).allowed).toBe(true)
    // A page of the web, or a file the agent wrote, that only has the new-tab page's name
    expect(manager.checkSitePolicy('https://news.example/browser-empty-state.html').allowed).toBe(false)
    expect(manager.checkSitePolicy('data:text/html,hi').allowed).toBe(true)
  })
})


// ---------------------------------------------------------------------------
// Settings > Browser (BRW-01, #127)
// ---------------------------------------------------------------------------

const nodeFs = await import('node:fs')
const nodePath = await import('node:path')
const nodeOs = await import('node:os')

/** The run's config.json: `bun test` from the repository root gives the run a throwaway config dir. */
const throwawayConfigDir = process.env.NEXGILE_CONFIG_DIR
function writeAppConfig(extra: Record<string, unknown> = {}): void {
  const dir = throwawayConfigDir
  if (!dir) return
  nodeFs.writeFileSync(nodePath.join(dir, 'config.json'), JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null, ...extra }))
}

// Never written into a real ~/.nexgile-opencode: these run only with the test preload's config dir.
describe.skipIf(!throwawayConfigDir)('BrowserPaneManager and the project .nexgile/browser.json', () => {
  let manager: InstanceType<typeof BrowserPaneManager>
  let folder: string

  beforeEach(() => {
    createdWindows.length = 0
    writeAppConfig()
    folder = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'nexgile-browser-project-'))
    nodeFs.mkdirSync(nodePath.join(folder, '.nexgile'))
    nodeFs.writeFileSync(nodePath.join(folder, '.nexgile', 'browser.json'), JSON.stringify({
      sites: ['docs.project.example'],
      block: ['tracker.project.example'],
    }))
    manager = new BrowserPaneManager()
    manager.setProjectFolderResolver((sessionId) => (sessionId === 'sess-project' ? folder : null))
  })

  afterAll(() => writeAppConfig())

  it('applies the file\'s blocks before approval, and its sites only once approved', async () => {
    const { addTrustedFolder } = await import('@nexgile/shared/config/trusted-folders')
    const { approveBrowserProjectFile, describeBrowserProjectFile } = await import('@nexgile/shared/config/browser-project-approval')
    // The user's own allow-list has the tracker: the project's block still wins in its sessions
    manager.setSitePolicy({ allowList: ['example.com', 'tracker.project.example'], blockList: [] })
    manager.createInstance('proj-1')
    manager.bindSession('proj-1', 'sess-project')
    manager.createInstance('proj-other')
    const instance = (manager as any).instances.get('proj-1')
    const other = (manager as any).instances.get('proj-other')

    // Not approved: its block applies to the project's sessions, its sites do not
    expect(manager.checkSitePolicy('https://tracker.project.example/x', instance).allowed).toBe(false)
    expect(manager.checkSitePolicy('https://docs.project.example/', instance).allowed).toBe(false)
    expect(manager.checkSitePolicy('https://tracker.project.example/x', other).allowed).toBe(true)
    expect(manager.checkSitePolicy('https://example.com/', instance).allowed).toBe(true)

    addTrustedFolder(folder)
    approveBrowserProjectFile(folder, describeBrowserProjectFile(folder).digest)
    expect(manager.checkSitePolicy('https://docs.project.example/', instance).allowed).toBe(true)
    expect(manager.checkSitePolicy('https://docs.project.example/', other).allowed).toBe(false)

    // Edited after approval: back to blocks only until approved again
    nodeFs.writeFileSync(nodePath.join(folder, '.nexgile', 'browser.json'), JSON.stringify({
      sites: ['docs.project.example', 'more.project.example'],
      block: ['tracker.project.example'],
    }))
    expect(describeBrowserProjectFile(folder).state).toBe('stale')
    expect(manager.checkSitePolicy('https://docs.project.example/', instance).allowed).toBe(false)
    expect(manager.checkSitePolicy('https://tracker.project.example/x', instance).allowed).toBe(false)
  })

  describe('the files of this computer', () => {
    const { pathToFileURL } = require('node:url') as typeof import('node:url')
    let outside: string
    const at = (path: string) => pathToFileURL(path).href

    beforeEach(() => {
      outside = nodeFs.realpathSync(nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'nexgile-browser-outside-')))
      for (const path of [nodePath.join(folder, 'index.html'), nodePath.join(folder, 'data.json'), nodePath.join(outside, 'key.txt'), nodePath.join(outside, 'page.html'), nodePath.join(outside, 'page.png')]) {
        nodeFs.writeFileSync(path, 'x')
      }
      if (process.platform !== 'win32') nodeFs.symlinkSync(outside, nodePath.join(folder, 'link'))
    })

    const pageOf = (sessionId: string | null) => {
      const id = `files-${sessionId ?? 'person'}`
      manager.createInstance(id)
      if (sessionId) manager.bindSession(id, sessionId)
      const instance = (manager as any).instances.get(id)
      const may = (path: string, resourceType: string, from?: string) => manager.decisionForRequest({
        url: path.startsWith('file:') ? path : at(path), resourceType, webContentsId: instance.pageWebContentsId, ...(from ? { frame: { url: at(from) } } : {}),
      }).allowed
      return { id, instance, may }
    }
    const DOCUMENTS = ['mainFrame', 'subFrame', 'object']
    const PARTS = ['image', 'stylesheet', 'script', 'font', 'media']

    it('a browser of a chat opens those of its project, and another one only after it was sent there', async () => {
      const { id, may } = pageOf('sess-project')
      const [key, page] = [nodePath.join(outside, 'key.txt'), nodePath.join(outside, 'page.html')]
      for (const type of [...DOCUMENTS, ...PARTS]) {
        expect([type, may(nodePath.join(folder, 'index.html'), type)]).toEqual([type, true])
        expect([type, may(key, type)]).toEqual([type, false])
        if (process.platform !== 'win32') expect([type, may(nodePath.join(folder, 'link', 'key.txt'), type)]).toEqual([type, false])
        expect([type, may(`${at(folder)}/..%2fkey.txt`, type)]).toEqual([type, false])
      }
      await manager.navigate(id, `${at(page)}?a=1#top`)
      for (const type of DOCUMENTS) {
        expect([type, may(page, type), may(key, type)]).toEqual([type, true, false])
      }
      // What the page shows lies beside it
      for (const type of PARTS) expect([type, may(nodePath.join(outside, 'page.png'), type), may(nodePath.join(nodePath.dirname(outside), 'other.png'), type)]).toEqual([type, true, false])
      expect(may(key, 'xhr', page)).toBe(false)
    })

    it('a script reads files only for a page of the project, and only those of the project', () => {
      const [index, data, key, page] = [nodePath.join(folder, 'index.html'), nodePath.join(folder, 'data.json'), nodePath.join(outside, 'key.txt'), nodePath.join(outside, 'page.html')]
      const chat = pageOf('sess-project')
      for (const type of ['xhr', 'other', 'ping']) {
        expect([type, chat.may(data, type, index)]).toEqual([type, true])
        expect([type, chat.may(key, type, index)]).toEqual([type, false])
        expect([type, chat.may(data, type, page)]).toEqual([type, false])
        expect([type, chat.may(data, type)]).toEqual([type, false]) // the page that is open is no file of the project
      }
      // Also in the browser of a person, whom nobody asks: as in every other browser
      const person = pageOf(null)
      expect(person.may(key, 'xhr', page)).toBe(false)
      expect(person.may(data, 'xhr', index)).toBe(false)
      for (const type of [...DOCUMENTS, ...PARTS]) expect([type, person.may(key, type)]).toEqual([type, true])
    })

    it('says so on the page, leaves the app\'s own pages and all other addresses, and forgets what another chat opened', async () => {
      const { id, instance, may } = pageOf('sess-project')
      const key = nodePath.join(outside, 'key.txt')
      const refused = manager.decisionForRequest({ url: at(key), resourceType: 'mainFrame', webContentsId: instance.pageWebContentsId })
      const { buildBlockedPageHtml } = await import('@nexgile/server-core/browser/site-blocked')
      const html = buildBlockedPageHtml(at(key), refused as any)
      expect(refused).toMatchObject({ allowed: false, reason: 'file', message: expect.stringContaining('key.txt') })
      expect(html).toContain('A page may not open this file')
      expect(html).not.toContain('Settings')
      expect(manager.decisionForRequest({ url: manager.browserEmptyStateUrl(), resourceType: 'mainFrame', webContentsId: instance.pageWebContentsId }).allowed).toBe(true)
      for (const url of ['https://example.com/', 'data:text/html,x', 'about:blank']) expect(may.length && manager.decisionForRequest({ url, resourceType: 'xhr', webContentsId: instance.pageWebContentsId }).allowed).toBe(true)
      await manager.navigate(id, at(key))
      expect(may(key, 'mainFrame')).toBe(true)
      manager.bindSession(id, 'sess-other')
      expect(may(key, 'mainFrame')).toBe(false)
    })

    it('an agent on another computer opens none of them, and gives none to a page', async () => {
      const ask = (method: string, ...args: unknown[]) => manager.dispatchCapability({ v: 1, workspaceId: 'ws', sessionId: 'far', method, args } as any)
      const id = await ask('createForSession', 'far') as string
      for (const url of [at(nodePath.join(folder, 'index.html')), ' FILE:///etc/hosts', 'file://server/share']) await expect(ask('navigate', id, url)).rejects.toThrow('cannot open the files of this one')
      const key = nodePath.join(outside, 'key.txt')
      for (const [method, ...args] of [['uploadFile', id, '@e1', [key]], ['pageCards', 'far', undefined, { op: 'upload', paths: [key] }], ['browserPageTool', 'far', undefined, { op: 'drop', ref: '@e1', paths: [key] }]] as const) {
        await expect(ask(method, ...args)).rejects.toThrow('not supported')
      }
      // To say no to a page that asks for a file stays possible
      await expect(ask('pageCards', 'far', undefined, { op: 'upload', paths: [] })).rejects.toThrow('No file chooser')
    })
  })

  it('a sign-in forgotten in Settings > Browser is no longer named as saved by the open session', async () => {
    const { addTrustedFolder } = await import('@nexgile/shared/config/trusted-folders')
    const { approveBrowserProjectFile, describeBrowserProjectFile } = await import('@nexgile/shared/config/browser-project-approval')
    const { saveBrowserSignIn } = await import('@nexgile/shared/config/browser-credentials')
    const signIns = await import('../browser-pane-manager/sign-ins')
    nodeFs.writeFileSync(nodePath.join(folder, '.nexgile', 'browser.json'), JSON.stringify({
      environments: { staging: { kind: 'staging', url: 'https://staging.project.example' } },
    }))
    addTrustedFolder(folder)
    approveBrowserProjectFile(folder, describeBrowserProjectFile(folder).digest)
    manager.createInstance('proj-1')
    manager.bindSession('proj-1', 'sess-project')
    const instance = (manager as any).instances.get('proj-1')
    await saveBrowserSignIn({ folder, environment: 'staging', kind: 'staging', session: instance.browserSession, cookies: 0, sites: [], state: { cookies: [] } })
    instance.currentUrl = 'https://staging.project.example/home'
    instance.pageView.webContents.getURL = () => instance.currentUrl
    await signIns.prepareNavigation.call(manager, instance, instance.currentUrl)
    signIns.notePageCommitted.call(manager, instance)
    expect(signIns.signInInfo(instance)?.saved).toBeDefined()

    const events: string[] = []
    manager.onStateChange(info => events.push(info.id))
    manager.signInsForgotten({ folder, environment: 'other' })
    manager.signInsForgotten({ folder: `${folder}-2` })
    expect(signIns.signInInfo(instance)?.saved).toBeDefined()
    expect(events).toEqual([])
    manager.signInsForgotten({ folder, environment: 'staging', session: instance.browserSession })
    expect(signIns.signInInfo(instance)).toBeUndefined()
    expect(events).toEqual(['proj-1'])
  })
})

describe.skipIf(!throwawayConfigDir)('BrowserPaneManager and the Settings > Browser switches', () => {
  let manager: InstanceType<typeof BrowserPaneManager>

  beforeEach(() => {
    createdWindows.length = 0
    toolbarLoadFailures = { remaining: 0 }
    manager = new BrowserPaneManager()
  })

  afterAll(() => writeAppConfig())

  it('with the inline Browser panel on, the agent\'s open asks for the panel instead of showing a window', () => {
    writeAppConfig()
    const events: any[] = []
    manager.onStateChange((info) => events.push(info))
    const id = manager.focusBoundForSession('sess-panel')
    const instance = (manager as any).instances.get(id)
    expect(instance.window.show).not.toHaveBeenCalled()
    expect(events.filter(e => e.id === id).at(-1)?.panelRequest).toBe(1)
    manager.focusBoundForSession('sess-panel')
    expect(events.filter(e => e.id === id).at(-1)?.panelRequest).toBe(2)
  })

  it('with the inline Browser panel off, the agent\'s sessions open in their own window', () => {
    writeAppConfig({ browserSettings: { inlinePanel: false } })
    const id = manager.focusBoundForSession('sess-window')
    const instance = (manager as any).instances.get(id)
    instance.toolbarReady = true
    manager.focus(id)
    expect(instance.window.show).toHaveBeenCalled()
    expect(manager.listInstances().find(i => i.id === id)?.panelRequest ?? 0).toBe(0)
  })

  it('"Offer a visible browser window" off keeps the agent\'s sessions in the panel even with the inline panel off', () => {
    writeAppConfig({ browserSettings: { inlinePanel: false, window: false } })
    const id = manager.focusBoundForSession('sess-nowindow')
    expect((manager as any).instances.get(id).window.show).not.toHaveBeenCalled()
    expect(manager.listInstances().find(i => i.id === id)?.panelRequest).toBe(1)
  })

  it('"Show what the agent does" draws the pointer and click on the overlay, and is skipped when off', async () => {
    writeAppConfig()
    manager.createInstance('show-1')
    manager.bindSession('show-1', 'sess-show')
    manager.setAgentControl('sess-show', { displayName: 'Click' })
    const instance = (manager as any).instances.get('show-1')
    instance.nativeOverlayReady = true
    const overlay = instance.nativeOverlayView.webContents.executeJavaScript
    const drawn = () => overlay.mock.calls.filter((c: any[]) => String(c[0]).includes('agent-pointer')).length

    expect(await manager.showAgentAction(instance, { point: { x: 10, y: 20 }, click: true })).toBe(true)
    expect(drawn()).toBe(1)
    expect(instance.lastActionVisual).toMatchObject({ point: { x: 10, y: 20 }, click: true })

    writeAppConfig({ browserSettings: { showActions: false } })
    expect(await manager.showAgentAction(instance, { point: { x: 10, y: 20 }, click: true })).toBe(false)
    expect(drawn()).toBe(1)

    // Not while the agent is not in control
    writeAppConfig()
    manager.clearAgentControl('sess-show')
    expect(await manager.showAgentAction(instance, { point: { x: 1, y: 1 } })).toBe(false)
  })

  it('BRW-13: with "Show what the agent does" on, every click draws the pointer and a ripple; off, none does', async () => {
    writeAppConfig()
    manager.createInstance('show-clicks')
    manager.bindSession('show-clicks', 'sess-clicks')
    manager.setAgentControl('sess-clicks', { displayName: 'Click' })
    const instance = (manager as any).instances.get('show-clicks')
    instance.nativeOverlayReady = true
    const overlay = instance.nativeOverlayView.webContents.executeJavaScript
    const scripts = () => overlay.mock.calls.map((c: any[]) => String(c[0])).filter((script: string) => script.includes('agent-pointer'))
    const ripples = () => scripts().filter((script: string) => script.includes('"click":true')).length

    await manager.clickElement('show-clicks', '@e1')
    await manager.clickElement('show-clicks', '@e2')
    await manager.clickAtCoordinates('show-clicks', 40, 50)
    // One pointer and one ripple per click; a click on an element also outlines it
    expect(ripples()).toBe(3)
    expect(scripts().filter((script: string) => script.includes('"box"')).length).toBe(2)
    expect(instance.lastActionVisual).toMatchObject({ point: { x: 40, y: 50 }, click: true })

    // A fill outlines and points, without a ripple
    await manager.fillElement('show-clicks', '@e3', 'x')
    expect(ripples()).toBe(3)
    expect(scripts().length).toBe(4)

    writeAppConfig({ browserSettings: { showActions: false } })
    await manager.clickElement('show-clicks', '@e1')
    await manager.clickAtCoordinates('show-clicks', 1, 1)
    expect(scripts().length).toBe(4)
    writeAppConfig()
  })

  it('BRW-13: the panel learns whether a session is docked, and Bring back in its window asks the panel to take it back', () => {
    writeAppConfig()
    const events: any[] = []
    manager.onStateChange((info) => events.push(info))
    const id = manager.createForSession('sess-bring')
    const instance = (manager as any).instances.get(id)
    const info = () => manager.listInstances().find(i => i.id === id)
    expect(info()?.docked).toBe(false)
    // In a Browser panel (the views are moved by dock(), not exercised by these window mocks)
    instance.dock = { host: createdWindows[0], rect: { x: 0, y: 0, width: 800, height: 600 } }
    expect(info()?.docked).toBe(true)
    // Nothing to bring back while it is in the panel
    manager.bringBack(id)
    expect(info()?.bringBackRequest).toBe(0)

    // Open window put it in its own window; Bring back from the window's menu hides the window and asks the renderer
    instance.dock = null
    instance.everDocked = true
    manager.bringBack(id)
    expect(info()?.bringBackRequest).toBe(1)
    expect(events.filter(e => e.id === id).at(-1)?.bringBackRequest).toBe(1)
  })

  it('BRW-13: a browser window opens full (maximized), on the screen of the app window in front', async () => {
    const { BrowserWindow, screen } = await import('electron') as any
    const id = manager.createInstance('own-window', { show: false })
    const instance = (manager as any).instances.get(id)
    instance.toolbarReady = true
    const win = instance.window

    // The app's window is on the second screen; the hidden browser window on the first
    const appWindow = { isDestroyed: () => false, getBounds: () => ({ x: 2000, y: 100, width: 1400, height: 900 }) }
    const second = { id: 2, workArea: { x: 1920, y: 0, width: 2560, height: 1400 } }
    const first = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }
    BrowserWindow.getFocusedWindow.mockImplementation(() => appWindow)
    screen.getDisplayMatching.mockImplementation((rect: { x: number }) => (rect.x >= 1920 ? second : first))
    try {
      manager.focus(id)
      expect(win.setBounds).toHaveBeenCalledWith({ x: 1920 + (2560 - 1200) / 2, y: (1400 - 900) / 2, width: 1200, height: 900 })
      expect(win.maximize).toHaveBeenCalledTimes(1)
      expect(win.isVisible()).toBe(true)

      // On screen already: it keeps the size the user gave it
      manager.focus(id)
      expect(win.maximize).toHaveBeenCalledTimes(1)

      // Hidden and opened again: full again
      manager.hide(id)
      manager.focus(id)
      expect(win.maximize).toHaveBeenCalledTimes(2)
    } finally {
      BrowserWindow.getFocusedWindow.mockImplementation(() => null)
      screen.getDisplayMatching.mockImplementation(() => first)
    }
  })

  describe('take over and give back (BRW-03)', () => {
    const infoOf = (id: string) => manager.listInstances().find(i => i.id === id)

    it('Take over hands the page to the user: the agent\'s overlay goes, and it cannot come back until Give back', () => {
      writeAppConfig()
      const id = manager.createForSession('sess-to')
      manager.setAgentControl('sess-to', { displayName: 'Click' })
      expect(infoOf(id)?.agentControlActive).toBe(true)

      manager.takeoverPanelAction(id, 'take-over')
      expect(infoOf(id)?.agentControlActive).toBe(false)
      expect(infoOf(id)?.takeover).toMatchObject({ kind: 'user' })
      manager.setAgentControl('sess-to', { displayName: 'Click' })
      expect(infoOf(id)?.agentControlActive).toBe(false)
      expect(manager.browserTakeover('sess-to', undefined, { op: 'status' })).toMatchObject({ exists: true, takeover: { kind: 'user' }, ended: null })

      manager.takeoverPanelAction(id, 'give-back')
      expect(infoOf(id)?.takeover ?? null).toBeNull()
      const status = manager.browserTakeover('sess-to', undefined, { op: 'consume' })
      expect(status.takeover).toBeNull()
      expect(status.ended).toMatchObject({ kind: 'user', end: 'done', by: 'panel' })
      // Read once
      expect(manager.browserTakeover('sess-to', undefined, { op: 'status' }).ended).toBeNull()
      manager.setAgentControl('sess-to', { displayName: 'Click' })
      expect(infoOf(id)?.agentControlActive).toBe(true)
    })

    it('BRW-13: touching an agent session in its own browser window takes it over; in the panel it does not', () => {
      writeAppConfig()
      const id = manager.createForSession('sess-touch')
      const instance = (manager as any).instances.get(id)
      instance.isVisible = true
      const pageWc = instance.pageView.webContents
      const overlayWc = instance.nativeOverlayView.webContents

      // In the Browser panel: a click is just a click
      instance.dock = { host: createdWindows[0], rect: { x: 0, y: 0, width: 800, height: 600 } }
      pageWc._emit('input-event', { type: 'mouseDown' })
      expect(infoOf(id)?.takeover ?? null).toBeNull()

      // In its own window, nothing running: moving the pointer is not a touch, a press is
      instance.dock = null
      pageWc._emit('input-event', { type: 'mouseMove' })
      pageWc._emit('input-event', { type: 'mouseWheel' })
      expect(infoOf(id)?.takeover ?? null).toBeNull()
      pageWc._emit('input-event', { type: 'mouseDown' })
      expect(infoOf(id)?.takeover).toMatchObject({ kind: 'user' })
      manager.takeoverPanelAction(id, 'give-back')
      manager.browserTakeover('sess-touch', undefined, { op: 'consume' })
      pageWc._emit('before-mouse-event', { type: 'mouseMove' })
      expect(infoOf(id)?.takeover ?? null).toBeNull()
      pageWc._emit('before-mouse-event', { type: 'mouseDown' })
      expect(infoOf(id)?.takeover).toMatchObject({ kind: 'user' })
      manager.takeoverPanelAction(id, 'give-back')
      manager.browserTakeover('sess-touch', undefined, { op: 'consume' })

      // The agent works there: the page does not take the agent's own input, the overlay takes the user's
      // Between turns its browser is kept for the chat's next one: still the agent's session
      manager.unbindAllForSession('sess-touch')
      pageWc._emit('before-mouse-event', { type: 'mouseDown' })
      expect(infoOf(id)?.takeover).toMatchObject({ kind: 'user' })
      manager.takeoverPanelAction(id, 'give-back')
      manager.browserTakeover('sess-touch', undefined, { op: 'consume' })
      manager.bindSession(id, 'sess-touch')
      // A window the user opened is theirs already: nothing to take over
      const mine = (manager as any).instances.get(manager.createInstance('mine-touch'))
      mine.isVisible = true
      mine.pageView.webContents._emit('before-mouse-event', { type: 'mouseDown' })
      expect(mine.takeover ?? null).toBeNull()

      manager.setAgentControl('sess-touch', { displayName: 'Click' })
      pageWc._emit('input-event', { type: 'mouseDown' })
      expect(infoOf(id)?.takeover ?? null).toBeNull()
      overlayWc._emit('input-event', { type: 'mouseMove' })
      expect(infoOf(id)?.takeover ?? null).toBeNull()
      overlayWc._emit('input-event', { type: 'mouseDown' })
      expect(infoOf(id)?.takeover).toMatchObject({ kind: 'user' })
      expect(infoOf(id)?.agentControlActive).toBe(false)
    })

    it('BRW-13: a call that waits for the session back names itself; the panel shows it until Give back', () => {
      writeAppConfig()
      const id = manager.createForSession('sess-await')
      manager.takeoverPanelAction(id, 'take-over')
      // Before Pause, an agent asks without naming its call
      manager.browserTakeover('sess-await', undefined, { op: 'status' })
      expect(infoOf(id)?.takeover?.awaiting).toBeUndefined()
      const status = manager.browserTakeover('sess-await', undefined, { op: 'status', awaiting: { command: 'click', target: '@e5' } })
      expect(status.takeover?.awaiting).toEqual({ command: 'click', target: '@e5' })
      expect(infoOf(id)?.takeover?.awaiting).toEqual({ command: 'click', target: '@e5' })
      manager.takeoverPanelAction(id, 'give-back')
      expect(infoOf(id)?.takeover ?? null).toBeNull()
      // Nothing to name when the user does not have the session
      manager.browserTakeover('sess-await', undefined, { op: 'status', awaiting: { command: 'click' } })
      expect(infoOf(id)?.takeover ?? null).toBeNull()
    })

    it('a request opens the session in the Browser panel with its reason; Done and Skip end it', () => {
      writeAppConfig()
      const expiresAt = Date.now() + 60_000
      const status = manager.browserTakeover('sess-rq', 'admin', { op: 'request', reason: 'Sign in', expiresAt })
      expect(status).toMatchObject({ exists: true, takeover: { kind: 'request', reason: 'Sign in', expiresAt } })
      const id = manager.findBrowserSessionInstance('sess-rq', 'admin')!.id
      expect(infoOf(id)?.panelRequest).toBe(1)
      expect(infoOf(id)?.takeover).toMatchObject({ kind: 'request', reason: 'Sign in', expiresAt })

      manager.takeoverPanelAction(id, 'done')
      expect(manager.browserTakeover('sess-rq', 'admin', { op: 'consume' }).ended).toMatchObject({ kind: 'request', end: 'done', by: 'panel', reason: 'Sign in' })

      manager.browserTakeover('sess-rq', 'admin', { op: 'request', reason: 'Solve it', expiresAt })
      manager.takeoverPanelAction(id, 'skip')
      expect(manager.browserTakeover('sess-rq', 'admin', { op: 'consume' }).ended).toMatchObject({ end: 'skipped', by: 'panel' })
    })

    it('a recording request (BRW-09) records the tab until Done saves it; Skip drops it; Stop in the panel is said', () => {
      writeAppConfig()
      const recorded: string[] = []
      let steps: any[] | null = []
      manager.journeyRecorder = {
        start: (instance) => { recorded.push(`start ${instance.id}`); steps = [{ type: 'navigate', url: 'http://site/login', at: 0 }] },
        stop: (instance) => { recorded.push(`stop ${instance.id}`); return steps },
        save: (sessionId, name, saving) => ({ path: `/p/e2e/${name}.spec.ts`, relative: `e2e/${name}.spec.ts`, variables: ['E2E_USER_PASSWORD'], stepCount: saving.length, code: `// ${sessionId}` }),
      }
      try {
        const expiresAt = Date.now() + 60_000
        const status = manager.browserTakeover('sess-rec', undefined, { op: 'request', reason: 'Sign in', expiresAt, record: { name: 'sign-in' } })
        expect(status.takeover).toMatchObject({ kind: 'request', record: { name: 'sign-in' } })
        const id = manager.findBrowserSessionInstance('sess-rec')!.id
        expect(recorded).toEqual([`start ${id}`])
        expect(infoOf(id)?.takeover).toMatchObject({ record: { name: 'sign-in' } })

        // Only the start page: nothing to save
        manager.takeoverPanelAction(id, 'done')
        expect(manager.browserTakeover('sess-rec', undefined, { op: 'consume' }).ended?.recording).toEqual({ notSaved: 'the user did nothing in the page while it recorded' })

        manager.browserTakeover('sess-rec', undefined, { op: 'request', reason: 'Sign in', expiresAt, record: { name: 'sign-in' } })
        steps = [{ type: 'navigate', url: 'http://site/login', at: 0 }, { type: 'click', target: { role: 'button', name: 'Sign in' }, at: 1 }]
        manager.takeoverPanelAction(id, 'done')
        expect(manager.browserTakeover('sess-rec', undefined, { op: 'consume' }).ended?.recording).toEqual({ saved: { path: '/p/e2e/sign-in.spec.ts', relative: 'e2e/sign-in.spec.ts', variables: ['E2E_USER_PASSWORD'], stepCount: 2, code: '// sess-rec' } })

        manager.browserTakeover('sess-rec', undefined, { op: 'request', reason: 'Sign in', expiresAt, record: {} })
        manager.takeoverPanelAction(id, 'skip')
        expect(manager.browserTakeover('sess-rec', undefined, { op: 'consume' }).ended?.recording?.notSaved).toContain('skipped')

        manager.browserTakeover('sess-rec', undefined, { op: 'request', reason: 'Sign in', expiresAt, record: {} })
        steps = null
        manager.takeoverPanelAction(id, 'done')
        expect(manager.browserTakeover('sess-rec', undefined, { op: 'consume' }).ended?.recording?.notSaved).toContain('Stop in the Browser panel')

        // A plain request records nothing
        recorded.length = 0
        manager.browserTakeover('sess-rec', undefined, { op: 'request', reason: 'Sign in', expiresAt })
        manager.takeoverPanelAction(id, 'done')
        expect(recorded).toEqual([])
        expect(manager.browserTakeover('sess-rec', undefined, { op: 'consume' }).ended?.recording).toBeUndefined()
      } finally {
        manager.journeyRecorder = null
      }
    })

    it('a request that runs out ends, or stays the user\'s when they are still driving', () => {
      writeAppConfig()
      manager.browserTakeover('sess-ex', undefined, { op: 'request', reason: 'Pick a date', expiresAt: Date.now() })
      manager.browserTakeover('sess-ex', undefined, { op: 'expire', keep: false })
      expect(manager.browserTakeover('sess-ex', undefined, { op: 'consume' }).ended).toMatchObject({ end: 'expired', by: 'timeout' })

      manager.browserTakeover('sess-ex', undefined, { op: 'request', reason: 'Pick a date', expiresAt: Date.now() })
      const instance = manager.findBrowserSessionInstance('sess-ex')!
      ;(instance.pageView.webContents as any)._emit('input-event', {}, { type: 'mouseDown' })
      expect(instance.takeover?.lastUserInputAt).toBeGreaterThan(0)
      const kept = manager.browserTakeover('sess-ex', undefined, { op: 'expire', keep: true })
      expect(kept.takeover).toMatchObject({ kind: 'user' })
      expect(kept.ended).toBeNull()
    })

    it('stopping the turn ends the agent\'s request, but not a session the user took over (BRW03-021)', () => {
      writeAppConfig()
      manager.browserTakeover('sess-stop', 'admin', { op: 'request', reason: 'Sign in', expiresAt: Date.now() + 60_000 })
      const requested = manager.findBrowserSessionInstance('sess-stop', 'admin')!.id
      const mine = manager.createForSession('sess-stop')
      manager.takeoverPanelAction(mine, 'take-over')

      manager.endTakeoverRequestsForSession('sess-other')
      expect(infoOf(requested)?.takeover).toMatchObject({ kind: 'request' })

      manager.endTakeoverRequestsForSession('sess-stop')
      expect(infoOf(requested)?.takeover ?? null).toBeNull()
      expect(manager.browserTakeover('sess-stop', 'admin', { op: 'consume' }).ended).toMatchObject({ kind: 'request', end: 'skipped', by: 'stopped' })
      // The user's own Take over stays theirs
      expect(infoOf(mine)?.takeover).toMatchObject({ kind: 'user' })
    })

    it('a chat message or closing the Browser panel hands the browser back', () => {
      writeAppConfig()
      const id = manager.createForSession('sess-msg')
      manager.takeoverPanelAction(id, 'take-over')
      manager.handBackBrowserForSession('sess-other')
      expect(infoOf(id)?.takeover).toBeTruthy()
      manager.handBackBrowserForSession('sess-msg')
      expect(manager.browserTakeover('sess-msg', undefined, { op: 'consume' }).ended).toMatchObject({ end: 'done', by: 'message' })

      manager.takeoverPanelAction(id, 'take-over')
      manager.takeoverPanelAction(id, 'panel-closed')
      expect(manager.browserTakeover('sess-msg', undefined, { op: 'consume' }).ended).toMatchObject({ end: 'done', by: 'panel-closed' })
    })

    it('a security check hands the page over until the user gives it back, and the remote path reaches it', async () => {
      writeAppConfig()
      const status = await manager.dispatchCapability({ v: 1, method: 'browserTakeover', args: ['s', undefined, { op: 'challenge', reason: 'Complete the check' }], sessionId: 'remote-c', workspaceId: 'ws-r' } as any) as any
      expect(status.takeover).toMatchObject({ kind: 'challenge', reason: 'Complete the check' })
      const remote = (method: string, args: unknown[]) => manager.dispatchCapability({ v: 1, method, args, sessionId: 'remote-c', workspaceId: 'ws-r' } as any) as Promise<any>
      // Without expiry: an expire does nothing to a challenge
      expect((await remote('browserTakeover', ['s', undefined, { op: 'expire', keep: false }])).takeover).toMatchObject({ kind: 'challenge' })
      await remote('handBackBrowserForSession', ['s'])
      expect((await remote('browserTakeover', ['s', undefined, { op: 'status' }])).ended).toMatchObject({ kind: 'challenge', by: 'message' })
    })

    it('reports no browser for a session that has none', () => {
      expect(manager.browserTakeover('sess-none', 'x', { op: 'status' })).toEqual({ exists: false, takeover: null, ended: null })
    })
  })

  describe('browser tool parity: mocks, offline, network-request, accessibility (BRW-14)', () => {
    const electron = () => require('electron') as any
    const network = () => {
      const results = electron().session.fromPartition.mock.results
      for (let i = results.length - 1; i >= 0; i--) {
        const ses = results[i].value
        const before = ses.webRequest.onBeforeRequest.mock.calls[0]?.[0]
        if (before) {
          return {
            before,
            answer: ses.protocol.handle.mock.calls[0][1] as (request: Request) => Response,
            sent: ses.webRequest.onSendHeaders.mock.calls[0][0],
            completed: ses.webRequest.onCompleted.mock.calls[0][0],
            failed: ses.webRequest.onErrorOccurred.mock.calls[0][0],
          }
        }
      }
      throw new Error('no partition observers registered')
    }
    const onSite = async (sessionId: string, url = 'http://127.0.0.1:4780/items') => {
      const id = manager.createForSession(sessionId)
      const instance = (manager as any).instances.get(id)
      const wc = instance.pageView.webContents
      wc._emit('did-start-navigation', url, false, true)
      await wc.loadURL(url)
      wc._emit('did-navigate', url)
      instance.onInternalPage = false
      instance.currentUrl = url
      instance.cdp.setEmulation = mock(async () => {})
      instance.cdp.responseBody = mock(async () => ({ body: '{"items":[]}', base64Encoded: false }))
      return { id, instance, wc }
    }
    let requestId = 5000

    it('route answers one site with a status: the session shows Mocked and every result says so; unroute ends it', async () => {
      const { id, instance, wc } = await onSite('sess-mock')
      const result = await manager.browserPageTool('sess-mock', undefined, { op: 'route', pattern: '**/api/items', status: 500 })
      expect(result.text).toStartWith('Added: **/api/items → 500, for http://127.0.0.1:4780.')
      expect(manager.listInstances().find((info: any) => info.id === id)!.mocked).toEqual({ routes: ['**/api/items → 500'], offline: false })

      // A matching request goes to the mock scheme, never the network; others go on
      const { before, answer, completed, failed } = network()
      const original = { id: ++requestId, url: 'http://127.0.0.1:4780/api/items', webContentsId: wc.id, method: 'GET', resourceType: 'xhr' }
      let redirect: any
      before(original, (response: any) => { redirect = response })
      expect(redirect.redirectURL).toMatch(/^nexgile-mock:\/\/m\/\d+$/)
      let passed: any
      before({ ...original, id: ++requestId, url: 'http://127.0.0.1:4780/api/other' }, (response: any) => { passed = response })
      expect(passed).toEqual({})
      // A CORS preflight is never answered by a route
      before({ ...original, id: ++requestId, method: 'OPTIONS' }, (response: any) => { passed = response })
      expect(passed).toEqual({})

      // The answer: the route's status, readable by the page's site with credentials
      const response = answer(new Request(redirect.redirectURL, { headers: { origin: 'http://127.0.0.1:4780' } }))
      expect(response.status).toBe(500)
      expect(response.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:4780')
      expect(response.headers.get('access-control-allow-credentials')).toBe('true')

      // The redirect's own end is not listed; the answer is, under the URL the page asked for
      failed({ ...original, error: 'net::ERR_ABORTED' })
      const mocked = { id: ++requestId, url: redirect.redirectURL, webContentsId: wc.id, method: 'GET', resourceType: 'xhr', statusCode: 500, statusLine: 'HTTP/1.1 500 Internal Server Error' }
      before(mocked, () => {})
      completed(mocked)
      expect(instance.diagnostics.at(-1)).toMatchObject({ status: 500, answeredBy: 'mock' })
      expect(manager.getNetworkLogs(id).filter((entry: any) => entry.url.endsWith('/api/items'))).toHaveLength(1)
      expect(manager.getNetworkLogs(id).at(-1)).toMatchObject({ url: 'http://127.0.0.1:4780/api/items', status: 500, answeredBy: 'mock', index: expect.any(Number) })
      const health = manager.takePageHealth('sess-mock')!
      expect(health.split('\n')[0]).toBe('Mocked in this session: **/api/items → 500.')
      expect(health).toContain('GET /api/items 500 (mocked)')
      // An answer that is gone says so
      expect(answer(new Request(redirect.redirectURL)).status).toBe(410)

      // A replaced route, a site the rules refuse, headers
      expect((await manager.browserPageTool('sess-mock', undefined, { op: 'route', pattern: '**/api/items', status: 404 })).text).toStartWith('Replaced:')
      await expect(manager.browserPageTool('sess-mock', undefined, { op: 'route', pattern: '**/x', status: 200, headers: ['a: b'] })).rejects.toThrow('never changes a request')
      expect((await manager.browserPageTool('sess-mock', undefined, { op: 'route-list' })).text).toContain('- **/api/items → 404 (http://127.0.0.1:4780)')

      expect((await manager.browserPageTool('sess-mock', undefined, { op: 'unroute' })).text).toBe('Removed 1 route: those requests go to the app again.')
      let after: any
      network().before({ id: ++requestId, url: 'http://127.0.0.1:4780/api/items', webContentsId: wc.id, method: 'GET', resourceType: 'xhr' }, (response: any) => { after = response })
      expect(after).toEqual({})
      expect(manager.listInstances().find((info: any) => info.id === id)!.mocked).toBeUndefined()
      expect(manager.takePageHealth('sess-mock') ?? '').not.toContain('Mocked')
      // The mocked request keeps the route's answer after the route is gone
      const mockedIndex = manager.getNetworkLogs(id).find((entry: any) => entry.answeredBy === 'mock')!.index!
      expect((await manager.browserPageTool('sess-mock', undefined, { op: 'network-request', index: mockedIndex, part: 'response-body' })).text).toBe('(empty)')
    })

    it('network-state offline (BRW-10) marks requests that fail with no network as the session\'s own', async () => {
      const { id, instance, wc } = await onSite('sess-offline')
      expect((await manager.browserEmulation('sess-offline', undefined, { op: 'network', state: 'offline' })).text).toContain('is offline')
      expect(manager.listInstances().find((info: any) => info.id === id)!.mocked).toEqual({ routes: [], offline: true })
      const { before, failed } = network()
      const details = { id: ++requestId, url: 'http://127.0.0.1:4780/api/items', webContentsId: wc.id, method: 'GET', resourceType: 'xhr', error: 'net::ERR_INTERNET_DISCONNECTED' }
      before(details, () => {})
      failed(details)
      expect(instance.diagnostics.at(-1)).toMatchObject({ answeredBy: 'offline' })
      expect(manager.takePageHealth('sess-offline')).toStartWith('Mocked in this session: offline.')
      await manager.browserEmulation('sess-offline', undefined, { op: 'network', state: 'online' })
      expect(instance.offline).toBe(false)
    })

    it('network-request gives one request in full, or one part', async () => {
      const { id, wc } = await onSite('sess-netreq')
      const { before, sent, completed } = network()
      const details = {
        id: ++requestId, url: 'http://127.0.0.1:4780/api/items', webContentsId: wc.id, method: 'POST', resourceType: 'xhr',
        uploadData: [{ bytes: Buffer.from('{"name":"Apple"}') }], requestHeaders: { 'Content-Type': 'application/json' },
        statusCode: 201, statusLine: 'HTTP/1.1 201 Created', responseHeaders: { 'content-type': ['application/json'] },
      }
      before(details, () => {})
      sent(details)
      completed(details)
      const index = manager.getNetworkLogs(id).at(-1)!.index!
      expect((manager.getNetworkLogs(id).at(-1) as any).details).toBeUndefined()
      const full = (await manager.browserPageTool('sess-netreq', undefined, { op: 'network-request', index })).text
      expect(full).toContain(`Request #${index}: POST http://127.0.0.1:4780/api/items`)
      expect(full).toContain('Status: 201 Created')
      expect(full).toContain('Content-Type: application/json')
      expect(full).toContain('{"name":"Apple"}')
      expect(full).toContain('### Response body\n{"items":[]}')
      expect((await manager.browserPageTool('sess-netreq', undefined, { op: 'network-request', index, part: 'request-body' })).text).toBe('{"name":"Apple"}')
      expect((await manager.browserPageTool('sess-netreq', undefined, { op: 'network-request', index: 999999 })).text).toContain('No request #999999')
    })

    it('check-accessibility loads axe-core in an isolated world and lists rules worst first', async () => {
      const { instance } = await onSite('sess-a11y')
      const { ACCESSIBILITY_WORLD_ID } = await import('../browser-pane-manager/page-tool')
      const worlds: number[] = []
      const codes: string[] = []
      instance.pageView.webContents.executeJavaScriptInIsolatedWorld = mock(async (world: number, list: Array<{ code: string }>) => {
        worlds.push(world)
        codes.push(list[0]!.code)
        if (list[0]!.code.startsWith('typeof window.axe')) return false
        if (list[0]!.code.includes('axe.run')) {
          return {
            version: '4.14.0',
            violations: [
              { id: 'region', impact: 'moderate', help: 'All page content should be contained by landmarks', tags: ['best-practice'], nodeCount: 1, nodes: [{ target: 'h1', html: '<h1>' }] },
              { id: 'image-alt', impact: 'critical', help: 'Images must have alternative text', tags: ['wcag2a', 'wcag111'], nodeCount: 1, nodes: [{ target: 'img', html: '<img src="/x.png">' }] },
            ],
            elementCount: 2,
            incomplete: 0,
            hasFrames: false,
          }
        }
        return true
      })
      const result = await manager.browserPageTool('sess-a11y', undefined, { op: 'accessibility' })
      expect(worlds.every(world => world === ACCESSIBILITY_WORLD_ID)).toBe(true)
      // axe-core itself is loaded from the app, not fetched
      expect(codes.some(code => code.includes('(function (define, module, exports)') && code.length > 100_000)).toBe(true)
      const lines = result.text.split('\n')
      expect(lines[0]).toBe('Accessibility check of /items (axe-core 4.14.0, WCAG 2.2 A and AA): 2 rules failed on 2 elements.')
      expect(lines[1]).toStartWith('- image-alt (critical, WCAG A, 1.1.1)')
      expect(lines[2]).toStartWith('- region (moderate)')
      expect(result.problems).toBe(2)
    })

    it('the mouse, hover and inspect reach the page through the debugger', async () => {
      const { instance } = await onSite('sess-mouse')
      instance.cdp.mouseClick = mock(async () => {})
      instance.cdp.mouseWheel = mock(async () => {})
      instance.cdp.hoverElement = mock(async () => ({ ...geometry('@e3'), name: 'Menu' }))
      instance.cdp.elementFacts = mock(async () => ({ tagName: 'button', text: 'Load items', visible: true, testId: 'load-items', role: 'button', name: 'Load items', value: undefined }))
      expect((await manager.browserPageTool('sess-mouse', undefined, { op: 'mouse-click', x: 10, y: 20, button: 'right', clickCount: 2 })).text).toBe('Clicked the right button at 10, 20 2 times.')
      expect(instance.cdp.mouseClick).toHaveBeenCalledWith(10, 20, { button: 'right', clickCount: 2, delayMs: undefined })
      await manager.browserPageTool('sess-mouse', undefined, { op: 'mouse-wheel', deltaX: 0, deltaY: 300 })
      expect(instance.cdp.mouseWheel).toHaveBeenCalledWith(0, 300)
      expect((await manager.browserPageTool('sess-mouse', undefined, { op: 'hover', ref: '@e3' })).text).toBe('Hovering over @e3 "Menu".')
      const inspected = await manager.browserPageTool('sess-mouse', undefined, { op: 'inspect', ref: '@e4' })
      expect(inspected.element).toEqual({ tagName: 'button', text: 'Load items', visible: true, testId: 'load-items', role: 'button', name: 'Load items' })
      await expect(manager.browserPageTool('nobody', undefined, { op: 'hover', ref: '@e1' })).rejects.toThrow('No browser is open in this session yet')
    })
  })

  describe('Select an element and Annotate (BRW-07)', () => {
    it('picks in an isolated world and crops the picture to the part of the element on screen', async () => {
      manager.createInstance('pick-1')
      const instance = (manager as any).instances.get('pick-1')
      const scripts: Array<{ world: number; code: string }> = []
      instance.pageView.webContents.executeJavaScriptInIsolatedWorld = mock(async (world: number, list: Array<{ code: string }>) => {
        scripts.push({ world, code: list[0]!.code })
        if (list[0]!.code.includes('__nexgilePicker.cancel()')) {
          return { selector: '#save', tagName: 'button', text: 'Save\nchanges', rect: { x: 900.4, y: -10, width: 200, height: 40 }, extra: 'dropped' }
        }
        return [1000, 800]
      })
      const result = await manager.pickElement('pick-1')
      expect(scripts[0]!.world).toBe(PICKER_WORLD_ID)
      expect(scripts[0]!.code).toContain('event.isTrusted')
      expect(result).toMatchObject({ element: { selector: '#save', tagName: 'button', text: 'Save\nchanges' }, url: expect.any(String) })
      expect((result!.element as any).extra).toBeUndefined()
      expect(result!.imageBase64).toBe(Buffer.from('fake-png').toString('base64'))
      // Only the visible part: from x 900 to the viewport's right edge, from the top to y 30
      const rects = instance.pageView.webContents.capturePage.mock.calls.map((c: any[]) => c[0]).filter(Boolean)
      expect(rects.at(-1)).toEqual({ x: 900, y: 0, width: 100, height: 30 })
    })

    it('a cancelled pick is null; cancelPick stops the picker; elementAt clamps the point; Annotate takes a picture', async () => {
      manager.createInstance('pick-2')
      const instance = (manager as any).instances.get('pick-2')
      const codes: string[] = []
      instance.pageView.webContents.executeJavaScriptInIsolatedWorld = mock(async (_world: number, list: Array<{ code: string }>) => {
        codes.push(list[0]!.code)
        return list[0]!.code.includes('elementFromPoint(1 *') ? { selector: 'main', tagName: 'main' } : null
      })
      expect(await manager.pickElement('pick-2')).toBeNull()
      await manager.cancelPick('pick-2')
      expect(codes.at(-1)).toBe(CANCEL_PICKER_SCRIPT)
      expect(await manager.elementAt('pick-2', 7, -3)).toEqual({ selector: 'main', tagName: 'main' })
      expect(codes.at(-1)).toContain('elementFromPoint(1 * window.innerWidth, 0 * window.innerHeight)')
      const capture = await manager.captureForAnnotate('pick-2')
      expect(capture.imageBase64).toBe(Buffer.from('fake-png').toString('base64'))
      expect(capture.url).toEqual(expect.any(String))
    })

    it('visibleCrop keeps the on-screen part, or nothing', () => {
      expect(visibleCrop({ x: 10.6, y: 20.2, width: 50, height: 30 }, { width: 800, height: 600 })).toEqual({ x: 10, y: 20, width: 51, height: 31 })
      expect(visibleCrop({ x: -100, y: 700, width: 50, height: 30 }, { width: 800, height: 600 })).toBeNull()
    })
  })

  describe('Pause, Step and Resume (BRW-04)', () => {
    const infoOf = (id: string) => manager.listInstances().find(i => i.id === id)
    const gate = (sid: string, command: string, holdId?: string) =>
      manager.browserTakeover(sid, undefined, { op: 'gate', call: { command, target: '@e5' }, ...(holdId ? { holdId } : {}) }).gate!

    it('Pause holds the next call and names it; nothing is held until Pause', () => {
      writeAppConfig()
      const id = manager.createForSession('sess-p')
      expect(gate('sess-p', 'click')).toEqual({ pass: true })
      expect(infoOf(id)?.pause).toBeUndefined()

      manager.takeoverPanelAction(id, 'pause')
      expect(infoOf(id)?.pause).toEqual({ paused: true, held: null })
      const held = gate('sess-p', 'click')
      expect(held.pass).toBe(false)
      expect(infoOf(id)?.pause).toMatchObject({ paused: true, held: { command: 'click', target: '@e5' } })
      expect(manager.browserTakeover('sess-p', undefined, { op: 'status' }).pause).toMatchObject({ paused: true, held: { command: 'click' } })
      // Asking again keeps it waiting
      const holdId = (held as { holdId: string }).holdId
      expect(gate('sess-p', 'click', holdId)).toEqual({ pass: false, holdId })
    })

    it('Step runs exactly the one call that waits and holds the next', () => {
      writeAppConfig()
      const id = manager.createForSession('sess-s')
      manager.takeoverPanelAction(id, 'pause')
      const first = gate('sess-s', 'click') as { holdId: string }
      const second = gate('sess-s', 'fill') as { holdId: string }
      expect(infoOf(id)?.pause?.held?.command).toBe('click')

      manager.takeoverPanelAction(id, 'step')
      expect(gate('sess-s', 'click', first.holdId)).toEqual({ pass: true, how: 'step' })
      expect(gate('sess-s', 'fill', second.holdId)).toEqual({ pass: false, holdId: second.holdId })
      expect(infoOf(id)?.pause).toMatchObject({ paused: true, held: { command: 'fill' } })

      // Step with nothing waiting lets the next call through once
      manager.takeoverPanelAction(id, 'step')
      expect(gate('sess-s', 'fill', second.holdId)).toEqual({ pass: true, how: 'step' })
      manager.takeoverPanelAction(id, 'step')
      expect(gate('sess-s', 'snapshot')).toEqual({ pass: true, how: 'step' })
      expect(gate('sess-s', 'snapshot').pass).toBe(false)
    })

    it('Resume releases every waiting call and ends the pause', () => {
      writeAppConfig()
      const id = manager.createForSession('sess-r')
      manager.takeoverPanelAction(id, 'pause')
      const a = gate('sess-r', 'click') as { holdId: string }
      const b = gate('sess-r', 'navigate') as { holdId: string }
      manager.takeoverPanelAction(id, 'resume')
      expect(infoOf(id)?.pause).toBeUndefined()
      expect(gate('sess-r', 'click', a.holdId)).toEqual({ pass: true, how: 'resume' })
      expect(gate('sess-r', 'navigate', b.holdId)).toEqual({ pass: true, how: 'resume' })
      expect(gate('sess-r', 'snapshot')).toEqual({ pass: true })
      // Step and Resume do nothing when not paused
      manager.takeoverPanelAction(id, 'step')
      expect(gate('sess-r', 'snapshot')).toEqual({ pass: true })
    })

    it('a held call that gives up, or stops asking, is no longer listed; a closed session tells the waiting call', () => {
      writeAppConfig()
      const id = manager.createForSession('sess-u')
      manager.takeoverPanelAction(id, 'pause')
      const a = gate('sess-u', 'click') as { holdId: string }
      manager.browserTakeover('sess-u', undefined, { op: 'unhold', holdId: a.holdId })
      expect(infoOf(id)?.pause).toEqual({ paused: true, held: null })

      const b = gate('sess-u', 'click') as { holdId: string }
      const instance = manager.findBrowserSessionInstance('sess-u')!
      instance.pause.waiters[0]!.seenAt = Date.now() - 60_000
      // Another call asking drops the stale one
      gate('sess-u', 'snapshot')
      expect(instance.pause.waiters.map(w => w.call.command)).toEqual(['snapshot'])
      expect(b.holdId).toBeTruthy()

      manager.destroyInstance(id)
      expect(manager.browserTakeover('sess-u', undefined, { op: 'gate', call: { command: 'click' }, holdId: 'hold-x' })).toMatchObject({ exists: false })
    })

    it('the user\'s own tabs have no agent calls to pause, and the remote path reaches Pause', async () => {
      writeAppConfig()
      const own = manager.createInstance(undefined, { show: false })
      manager.takeoverPanelAction(own, 'pause')
      expect(infoOf(own)?.pause).toBeUndefined()

      const remote = (args: unknown[]) => manager.dispatchCapability({ v: 1, method: 'browserTakeover', args, sessionId: 'remote-p', workspaceId: 'ws-r' } as any) as Promise<any>
      await remote(['s', undefined, { op: 'status' }])
      expect((await remote(['s', undefined, { op: 'gate', call: { command: 'click' } }])).gate).toEqual({ pass: true })
    })
  })
})

describe('page dialogs, file choosers and field pickers as cards (BRW-11)', () => {
  let manager: InstanceType<typeof BrowserPaneManager>
  beforeEach(() => {
    manager = new BrowserPaneManager()
    mockShowOpenDialog.mockClear()
  })

  /** Send what the page preload sends, from the instance's page; returns the sync reply holder. */
  function fromPage(id: string, channel: string, payload: unknown): { returnValue?: unknown } {
    const instance = manager.getInstance(id) as any
    const event: { sender: { id: number }; returnValue?: unknown } = { sender: { id: instance.pageView.webContents.id } }
    ipcMainListeners.get(channel)!(event, payload)
    return event
  }
  const card = (id: string) => manager.listInstances().find(info => info.id === id)?.pageCard

  it('gives every page the page preload and listens for its requests', () => {
    const id = manager.createForSession('sess-cards')
    expect(ipcMainListeners.has('browser-page:dialog')).toBe(true)
    expect(ipcMainListeners.has('browser-page:file-chooser')).toBe(true)
    expect(manager.getInstance(id)).toBeTruthy()
  })

  it('a confirm() waits for the agent: browser_handle_dialog answers the page', async () => {
    const id = manager.createForSession('sess-confirm')
    const event = fromPage(id, 'browser-page:dialog', { kind: 'confirm', message: 'Delete it?', origin: 'http://localhost:4200/x' })
    expect(event.returnValue).toBeUndefined() // the page is still waiting
    expect(card(id)).toMatchObject({ type: 'dialog', kind: 'confirm', message: 'Delete it?', origin: 'http://localhost:4200' })
    const status = await manager.pageCards('sess-confirm', undefined, { op: 'status' })
    expect(status.card).toMatchObject({ kind: 'confirm' })
    const answered = await manager.pageCards('sess-confirm', undefined, { op: 'dialog', accept: true })
    expect(answered.result).toContain('Accepted')
    expect(event.returnValue).toEqual({ accept: true, text: undefined })
    expect(card(id)).toBeUndefined()
    // Answering again says nothing is open and does not read as if this call answered something
    const again = await manager.pageCards('sess-confirm', undefined, { op: 'dialog', accept: true }).catch((error: Error) => error.message)
    expect(again).toStartWith('No dialog is open on this page; nothing was answered now. The last one: ')
  })

  it('the user answers a prompt from the panel; a stale answer goes nowhere', async () => {
    const id = manager.createInstance('manual-prompt', { show: false })
    const event = fromPage(id, 'browser-page:dialog', { kind: 'prompt', message: 'Name?', defaultValue: 'Ada' })
    const open = card(id)!
    expect(await manager.answerPageCard(id, { type: 'dialog', id: 'other', accept: true })).toEqual({ ok: false })
    const result = await manager.answerPageCard(id, { type: 'dialog', id: open.id, accept: true, promptText: 'Grace' })
    expect(result.ok).toBe(true)
    expect(event.returnValue).toEqual({ accept: true, text: 'Grace' })
  })

  it('tells a recording of the tab how a question of the page was answered (#1257)', async () => {
    const id = manager.createInstance('manual-recorded', { show: false })
    const told = () => ((manager.getInstance(id) as any).pageView.webContents.emit as ReturnType<typeof mock>).mock.calls.filter((call: unknown[]) => call[0] === 'page-dialog-answered').map((call: unknown[]) => call[2])
    fromPage(id, 'browser-page:dialog', { kind: 'prompt', message: 'Name?', defaultValue: 'Ada' })
    expect(told()).toEqual([]) // nothing is answered yet
    await manager.answerPageCard(id, { type: 'dialog', id: card(id)!.id, accept: true, promptText: 'Grace' })
    fromPage(id, 'browser-page:dialog', { kind: 'confirm', message: 'Delete it?' })
    await manager.answerPageCard(id, { type: 'dialog', id: card(id)!.id, accept: false })
    expect(told()).toEqual([
      { kind: 'prompt', accept: true, text: 'Grace' },
      { kind: 'confirm', accept: false, text: '' },
    ])
  })

  it('a browser the user has in its own window keeps the browser\'s own dialogs and pickers', () => {
    const id = manager.createInstance('manual-window', { show: false })
    ;(manager.getInstance(id) as any).isVisible = true
    expect(fromPage(id, 'browser-page:dialog', { kind: 'alert', message: 'Hi' }).returnValue).toBeNull()
    expect(fromPage(id, 'browser-page:file-chooser', { id: 'file-1', accept: [] }).returnValue).toBe(false)
    expect(card(id)).toBeUndefined()
  })

  it('a file field opens the card; the agent uploads a file through the marked field', async () => {
    const id = manager.createForSession('sess-file')
    const reply = fromPage(id, 'browser-page:file-chooser', { id: 'file-7', label: 'Invoice', accept: ['.txt'], multiple: false, directory: false, current: [] })
    expect(reply.returnValue).toBe(true)
    expect(card(id)).toMatchObject({ type: 'file', label: 'Invoice', accept: ['.txt'] })
    const instance = manager.getInstance(id) as any
    const sent: Array<[string, any]> = []
    instance.cdp.setFileInputFilesBySelector = async (selector: string, files: string[]) => { sent.push([selector, files]) }
    const { mkdtempSync, rmSync, writeFileSync } = await import('fs')
    const { join } = await import('path')
    const { tmpdir } = await import('os')
    // The system temp folder, which uploads allow (a literal /tmp is a folder at the drive's root on Windows, outside it)
    const dir = mkdtempSync(join(tmpdir(), 'brw11-'))
    const file = join(dir, 'a.txt')
    writeFileSync(file, 'x')
    const status = await manager.pageCards('sess-file', undefined, { op: 'upload', paths: [file] })
    expect(status.result).toContain('a.txt')
    expect(sent).toEqual([['[data-nexgile-file-chooser="file-7"]', [file]]])
    expect(card(id)).toBeUndefined()
    rmSync(dir, { recursive: true, force: true })
    // Cancelling tells the page (the preload fires the field's cancel event)
    fromPage(id, 'browser-page:file-chooser', { id: 'file-8', accept: [] })
    await manager.pageCards('sess-file', undefined, { op: 'upload', paths: [] })
    expect(instance.pageView.webContents.send).toHaveBeenCalledWith('browser-page:card-closed', { id: 'file-8', cancelled: true })
  })

  it('Browse… opens the system file dialog with the field\'s filters; cancelling it keeps the card', async () => {
    const id = manager.createInstance('manual-browse', { show: false })
    fromPage(id, 'browser-page:file-chooser', { id: 'file-9', accept: ['.pdf'], multiple: true })
    const result = await manager.answerPageCard(id, { type: 'file', id: 'file-9', action: 'browse', defaultPath: '/tmp' })
    expect(result.ok).toBe(false)
    const options = mockShowOpenDialog.mock.calls[0]![1] as any
    expect(options.properties).toEqual(['openFile', 'multiSelections'])
    expect(options.defaultPath).toBe('/tmp')
    expect(options.filters[0].extensions).toEqual(['pdf'])
    expect(card(id)).toMatchObject({ type: 'file' })
  })

  it('a date field opens the picker card; pick sends the value to the page, a bad value is refused', async () => {
    const id = manager.createForSession('sess-date')
    expect(fromPage(id, 'browser-page:field-picker', { id: 'field-1', kind: 'date', value: '', min: '2026-01-01', clearable: true, label: 'Start' }).returnValue).toBe(true)
    expect(card(id)).toMatchObject({ type: 'field', kind: 'date', min: '2026-01-01', label: 'Start', clearable: true })
    await expect(manager.pageCards('sess-date', undefined, { op: 'pick', value: '11/10/2026' })).rejects.toThrow('not a date value')
    await manager.pageCards('sess-date', undefined, { op: 'pick', value: '2026-11-10' })
    const instance = manager.getInstance(id) as any
    expect(instance.pageView.webContents.send).toHaveBeenCalledWith('browser-page:set-field', { id: 'field-1', value: '2026-11-10' })
    expect(card(id)).toBeUndefined()
  })

  it('a picker goes when the person goes on elsewhere in the page', () => {
    const id = manager.createForSession('sess-left')
    fromPage(id, 'browser-page:field-picker', { id: 'field-1', kind: 'date', value: '' })
    fromPage(id, 'browser-page:field-picker', { id: 'field-2', kind: 'time', value: '' })
    expect(fromPage(id, 'browser-page:field-picker', { id: 'field-1', left: true }).returnValue).toBe(true)
    expect(card(id)).toMatchObject({ id: 'field-2' })
    fromPage(id, 'browser-page:field-picker', { id: 'field-2', left: true })
    expect(card(id)).toBeUndefined()
  })

  it('"Leave this page?": Stay keeps the page, Leave lets the navigation through', () => {
    const id = manager.createForSession('sess-leave')
    const instance = manager.getInstance(id) as any
    let retried = 0
    const { noteUnloadRetry } = require('../browser-pane-manager/page-cards')
    noteUnloadRetry(instance, () => { retried++ })
    let prevented = 0
    instance.pageView.webContents._emit = undefined
    const fire = () => { for (const cb of instance.pageView.webContents._listeners['will-prevent-unload'] || []) cb({ preventDefault: () => { prevented++ } }) }
    fire()
    expect(card(id)).toMatchObject({ type: 'dialog', kind: 'beforeunload' })
    expect(prevented).toBe(0)
    return manager.pageCards('sess-leave', undefined, { op: 'dialog', accept: true }).then((status) => {
      expect(status.result).toBe('Left the page.')
      expect(retried).toBe(1)
      fire() // the retried navigation asks again: let through once
      expect(prevented).toBe(1)
      expect(card(id)).toBeUndefined()
    })
  })

  it('SHW-9: a sign-in on this computer is never offered to the organisation', async () => {
    const id = manager.createInstance()
    expect(await manager.signInAction(id, 'share')).toEqual({ ok: false, error: 'Only the browser of a cloud workspace can share a sign-in with the organisation.' })
  })

  it('reaches the agent over the remote path too', async () => {
    const id = await manager.dispatchCapability({ v: 1, method: 'browserTakeover', args: ['s', undefined, { op: 'status' }], sessionId: 'remote-card', workspaceId: 'ws-r' } as any)
    expect(id).toBeTruthy()
    const status = await manager.dispatchCapability({ v: 1, method: 'pageCards', args: ['s', undefined, { op: 'status' }], sessionId: 'remote-card', workspaceId: 'ws-r' } as any) as any
    expect(status).toEqual({ exists: false, card: null })
  })
})

