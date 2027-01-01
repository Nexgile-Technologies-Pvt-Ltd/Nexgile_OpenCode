/**
 * The Browser panel's handlers after the move into server-core (RUN-14 step 2, E5), on a fake
 * `IBrowserPanelHost`:
 * - every handled channel reaches the host with the same arguments as the desktop handler gave it;
 * - the checks it made before (takeover actions, page card answers, sign-in, record, scroll) still refuse;
 * - with `windows` (desktop) `dock` scales by the window's zoom and `focus`/`undock` reach the host;
 *   without it (cloud) `dock`, `undock` and `focus` resolve and do nothing (C23);
 * - `launch` passes the web contents id, or null in the cloud;
 * - state, removed and interacted go to every client, as before;
 * - the live view's channels (RUN-14 step 3) are registered only by `registerBrowserLiveViewHandlers`,
 *   reach the host with the caller, and a frame goes to its one client;
 * - who calls (RUN-14 step 5): the channels that tell members apart pass the caller, and a host with
 *   `checkPanelCall` (the cloud's) is asked before each channel on one browser and can refuse it; a host
 *   without it (the desktop's) is never asked.
 */
import { describe, expect, it } from 'bun:test'
import { LOCAL_ONLY_CHANNELS, RPC_CHANNELS, type BrowserInstanceInfo, type BrowserPanelFrame, type PushTarget } from '@nexgile/shared/protocol'
import type { HandlerFn, Principal, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { IBrowserLiveViewHost, IBrowserPanelHost } from '../../browser-panel-host-interface.ts'
import {
  browserPanelCallerOf,
  HANDLED_CHANNELS,
  LIVE_VIEW_CHANNELS,
  registerBrowserLiveViewHandlers,
  registerBrowserPaneHandlers,
  type BrowserPaneHandlerOptions,
} from '../browser-pane'

interface Pushed { channel: string; target: PushTarget; args: unknown[] }
interface HostCall { method: string; args: unknown[] }

interface FakeWindow { name: string }

/**
 * A host whose every method records its call and returns `results[method]` (or undefined). It has
 * `checkPanelCall` (the cloud's rules) only when `results` gives one, as the desktop's host has none.
 */
function fakeHost(results: Record<string, unknown> = {}) {
  const calls: HostCall[] = []
  const listeners = {
    state: [] as Array<(info: BrowserInstanceInfo) => void>,
    removed: [] as Array<(id: string, end?: 'lost') => void>,
    interacted: [] as Array<(id: string) => void>,
  }
  const own: Record<string, unknown> = {
    onStateChange: (cb: (info: BrowserInstanceInfo) => void) => { listeners.state.push(cb) },
    onRemoved: (cb: (id: string, end?: 'lost') => void) => { listeners.removed.push(cb) },
    onInteracted: (cb: (id: string) => void) => { listeners.interacted.push(cb) },
  }
  const host = new Proxy(own, {
    get(target, prop: string) {
      if (prop in target) return target[prop]
      if (prop === 'checkPanelCall' && !(prop in results)) return undefined
      return (...args: unknown[]) => {
        calls.push({ method: prop, args })
        const result = results[prop]
        if (result instanceof Error) throw result
        return typeof result === 'function' ? (result as (...a: unknown[]) => unknown)(...args) : result
      }
    },
  }) as unknown as IBrowserPanelHost<FakeWindow>
  return { host, calls, listeners }
}

function fakeServer() {
  const handlers = new Map<string, HandlerFn>()
  const pushed: Pushed[] = []
  const server: RpcServer = {
    handle: (channel, handler) => { handlers.set(channel, handler) },
    push: (channel, target, ...args) => { pushed.push({ channel, target, args }) },
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
  }
  const call = (channel: string, ctx: Partial<RequestContext>, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`no handler for ${channel}`)
    const full: RequestContext = { clientId: 'c1', workspaceId: 'w1', webContentsId: null, ...ctx }
    return Promise.resolve().then(() => handler(full, ...args))
  }
  return { server, handlers, pushed, call }
}

function setup(options: BrowserPaneHandlerOptions<FakeWindow> = {}, results: Record<string, unknown> = {}) {
  const { host, calls, listeners } = fakeHost(results)
  const errors: unknown[][] = []
  const { server, handlers, pushed, call } = fakeServer()
  registerBrowserPaneHandlers(server, host, { log: { error: (...a: unknown[]) => { errors.push(a) } }, ...options })
  return { host, calls, listeners, handlers, pushed, call, errors }
}

const ch = RPC_CHANNELS.browserPane
/** The caller of a request without a principal (the desktop, and a server that does not authenticate). */
const localCaller = { clientId: 'c1', sub: 'c1', name: '', role: 'owner' }
const desktopWindows = (zoom: number, window: FakeWindow | null = { name: 'main' }) => ({
  dockTarget: (ctx: RequestContext) => (window && ctx.webContentsId === 7 ? { window, zoom } : null),
})

describe('registerBrowserPaneHandlers', () => {
  it('registers exactly HANDLED_CHANNELS', () => {
    const { handlers } = setup()
    expect([...handlers.keys()].sort()).toEqual([...HANDLED_CHANNELS].sort())
    expect(HANDLED_CHANNELS.length).toBe(36)
  })

  it('changes by hand (SHW-5): the list, a change with its number, an element of it, the pictures, each checked first', async () => {
    const asked: unknown[][] = []
    const editor = {
      list: async () => ({ rev: 1, edits: [], states: {} }),
      set: async (...args: unknown[]) => { asked.push(['set', ...args]); return { rev: 2, edits: [], states: {} } },
      look: async (at: unknown) => { asked.push(['look', at]); return null },
      leave: async () => { asked.push(['leave']) },
      pictures: async () => ({ before: 'b' }),
    }
    const { call, calls } = setup({}, { pageEditor: editor, checkPanelCall: undefined })
    expect(await call(ch.PAGE_EDITS, {}, 'b1')).toEqual({ rev: 1, edits: [], states: {} })
    expect(await call(ch.EDIT_PAGE, {}, 'b1', 1, [])).toMatchObject({ rev: 2 })
    expect(await call(ch.LOOK_AT_ELEMENT, {}, 'b1', [{ selector: 'h1', extra: 1 }])).toBeNull()
    expect(await call(ch.LOOK_AT_ELEMENT, {}, 'b1', null)).toBeNull()
    expect(await call(ch.EDIT_PICTURES, {}, 'b1')).toEqual({ before: 'b' })
    expect(asked).toEqual([['set', 1, []], ['look', { path: [{ selector: 'h1' }] }], ['leave']])
    expect(calls.filter(one => one.method === 'checkPanelCall').map(one => one.args[1])).toEqual([ch.PAGE_EDITS, ch.EDIT_PAGE, ch.LOOK_AT_ELEMENT, ch.LOOK_AT_ELEMENT, ch.EDIT_PICTURES])
    await expect(call(ch.LOOK_AT_ELEMENT, {}, 'b1', [{ selector: 1 }])).rejects.toThrow('This change of the page cannot be read: target.path.')
  })

  it('with the switch off nothing of it reaches the browser, and Select element answers as before', async () => {
    const { call, calls } = setup({ isPageEditsOn: () => false }, { pickElement: null })
    for (const [channel, ...args] of [[ch.PAGE_EDITS], [ch.EDIT_PAGE, 0, []], [ch.LOOK_AT_ELEMENT, null], [ch.EDIT_PICTURES]] as [string, ...unknown[]][]) {
      await expect(call(channel, {}, 'b1', ...args)).rejects.toThrow('Changing a page by hand is switched off.')
    }
    await call(ch.PICK_ELEMENT, {}, 'b1', { edit: true })
    expect(calls).toEqual([{ method: 'pickElement', args: ['b1', localCaller] }])
  })

  it('create: a string id, a session binding, or options; stamped with the caller workspace', async () => {
    const { call, calls } = setup({}, { createInstance: 'b1', createForSession: 'b2' })
    expect(await call(ch.CREATE, {}, 'given')).toBe('b1')
    expect(await call(ch.CREATE, { workspaceId: null }, { bindToSessionId: 's1' })).toBe('b2')
    expect(await call(ch.CREATE, {}, { id: 'x', show: true })).toBe('b1')
    expect(await call(ch.CREATE, {})).toBe('b1')
    expect(calls).toEqual([
      { method: 'createInstance', args: ['given', { workspaceId: 'w1' }, localCaller] },
      { method: 'createForSession', args: ['s1', { show: false, workspaceId: null }] },
      { method: 'createInstance', args: ['x', { show: true, workspaceId: 'w1' }, localCaller] },
      { method: 'createInstance', args: [undefined, { show: undefined, workspaceId: 'w1' }, localCaller] },
    ])
  })

  it('passes the simple calls through to the host', async () => {
    const results = {
      getDiagnostics: [{ kind: 'console' }],
      getSteps: [{ index: 1 }],
      openStepArtifact: { path: 'downloads/a.png' },
      pickElement: null,
      elementAt: { tag: 'a' },
      captureForAnnotate: { base64: 'x' },
      listInstances: [{ id: 'b1' }],
      navigate: { url: 'https://example.com/' },
      goBack: { ok: true },
      goForward: { ok: true },
      getAccessibilitySnapshot: { nodes: [] },
      clickElement: { clicked: true },
      fillElement: { filled: true },
      selectOption: { selected: true },
      evaluate: 42,
      scroll: { scrolled: true },
      answerPageCard: { ok: true, result: 'answered' },
      signInAction: { ok: true },
      panelRecording: null,
    }
    const { call, calls } = setup({}, results)
    expect(await call(ch.DESTROY, {}, 'b1')).toBeUndefined()
    expect(await call(ch.CLOSE_SESSION, {}, 'b1')).toBeUndefined()
    expect(await call(ch.DIAGNOSTICS, {}, 'b1')).toEqual([{ kind: 'console' }])
    expect(await call(ch.CLEAR_DIAGNOSTICS, {}, 'b1')).toBeUndefined()
    expect(await call(ch.STEPS, {}, 'b1')).toEqual([{ index: 1 }])
    expect(await call(ch.OPEN_STEP_ARTIFACT, {}, 'b1', '/w/downloads/a.png')).toEqual({ path: 'downloads/a.png' })
    expect(await call(ch.PICK_ELEMENT, {}, 'b1')).toBeNull()
    expect(await call(ch.CANCEL_PICK, {}, 'b1')).toBeUndefined()
    expect(await call(ch.ELEMENT_AT, {}, 'b1', '10', 20)).toEqual({ tag: 'a' })
    expect(await call(ch.CAPTURE_FOR_ANNOTATE, {}, 'b1')).toEqual({ base64: 'x' })
    expect(await call(ch.LIST, {})).toEqual([{ id: 'b1' }])
    expect(await call(ch.NAVIGATE, {}, 'b1', 'https://example.com')).toEqual({ url: 'https://example.com/' })
    expect(await call(ch.GO_BACK, {}, 'b1')).toEqual({ ok: true })
    expect(await call(ch.GO_FORWARD, {}, 'b1')).toEqual({ ok: true })
    expect(await call(ch.RELOAD, {}, 'b1')).toBeUndefined()
    expect(await call(ch.STOP, {}, 'b1')).toBeUndefined()
    expect(await call(ch.SNAPSHOT, {}, 'b1')).toEqual({ nodes: [] })
    expect(await call(ch.CLICK, {}, 'b1', 'e3')).toEqual({ clicked: true })
    expect(await call(ch.FILL, {}, 'b1', 'e4', 'hello')).toEqual({ filled: true })
    expect(await call(ch.SELECT, {}, 'b1', 'e5', 'two')).toEqual({ selected: true })
    expect(await call(ch.EVALUATE, {}, 'b1', '6*7')).toBe(42)
    expect(await call(ch.SCROLL, {}, 'b1', 'down', 300)).toEqual({ scrolled: true })
    expect(await call(ch.ANSWER_PAGE_CARD, {}, 'b1', { type: 'dialog', id: 'd1', action: 'accept' })).toEqual({ ok: true, result: 'answered' })
    expect(await call(ch.SIGN_IN, {}, 'b1', 'dismiss')).toEqual({ ok: true })
    expect(await call(ch.RECORD, {}, 'b1', 'start')).toBeNull()
    expect(await call(ch.TAKEOVER, {}, 'b1', 'take-over')).toBeUndefined()
    expect(calls.map(c => [c.method, ...c.args])).toEqual([
      ['destroyInstance', 'b1'],
      ['closeBrowserSession', 'b1'],
      ['getDiagnostics', 'b1'],
      ['clearDiagnostics', 'b1'],
      ['getSteps', 'b1'],
      ['openStepArtifact', 'b1', '/w/downloads/a.png'],
      ['pickElement', 'b1', localCaller],
      ['cancelPick', 'b1'],
      ['elementAt', 'b1', 10, 20],
      ['captureForAnnotate', 'b1'],
      ['listInstances'],
      ['navigate', 'b1', 'https://example.com'],
      ['goBack', 'b1'],
      ['goForward', 'b1'],
      ['reload', 'b1'],
      ['stop', 'b1'],
      ['getAccessibilitySnapshot', 'b1'],
      ['clickElement', 'b1', 'e3'],
      ['fillElement', 'b1', 'e4', 'hello'],
      ['selectOption', 'b1', 'e5', 'two'],
      ['evaluate', 'b1', '6*7'],
      ['scroll', 'b1', 'down', 300],
      ['answerPageCard', 'b1', { type: 'dialog', id: 'd1', action: 'accept' }, localCaller],
      ['signInAction', 'b1', 'dismiss', localCaller],
      ['panelRecording', 'b1', 'start'],
      ['takeoverPanelAction', 'b1', 'take-over', localCaller],
    ])
  })

  it('screenshot: the image as base64 with its format and metadata', async () => {
    const { call, calls } = setup({}, {
      screenshot: async () => ({ imageBuffer: Buffer.from('png-bytes'), imageFormat: 'png', metadata: { width: 10 } }),
    })
    expect(await call(ch.SCREENSHOT, {}, 'b1', { annotate: true })).toEqual({
      base64: Buffer.from('png-bytes').toString('base64'),
      imageFormat: 'png',
      metadata: { width: 10 },
    })
    expect(calls).toEqual([{ method: 'screenshot', args: ['b1', { annotate: true }] }])
  })

  it('refuses what the desktop handler refused, without reaching the host', async () => {
    const { call, calls } = setup()
    await expect(call(ch.TAKEOVER, {}, 'b1', 'steal')).rejects.toThrow('Unknown takeover action: steal')
    await expect(call(ch.ANSWER_PAGE_CARD, {}, 'b1', null)).rejects.toThrow('Unknown page card answer')
    await expect(call(ch.ANSWER_PAGE_CARD, {}, 'b1', { type: 'popup', id: 'x' })).rejects.toThrow('Unknown page card answer')
    await expect(call(ch.ANSWER_PAGE_CARD, {}, 'b1', { type: 'dialog', id: 3 })).rejects.toThrow('Unknown page card answer')
    await expect(call(ch.SIGN_IN, {}, 'b1', 'steal')).rejects.toThrow('Unknown sign-in action')
    await expect(call(ch.SIGN_IN, {}, 5, 'save')).rejects.toThrow('Unknown sign-in action')
    await expect(call(ch.RECORD, {}, 'b1', 'pause')).rejects.toThrow('Unknown recording action: pause')
    await expect(call(ch.SCROLL, {}, 'b1', 'sideways')).rejects.toThrow('Invalid scroll direction: sideways')
    expect(calls).toEqual([])
  })

  it('every takeover panel action the desktop allowed still reaches the host', async () => {
    const { call, calls } = setup()
    const actions = ['take-over', 'give-back', 'done', 'skip', 'panel-closed', 'pause', 'step', 'resume']
    for (const action of actions) await call(ch.TAKEOVER, {}, 'b1', action)
    expect(calls.map(c => c.args[1])).toEqual(actions)
  })

  it('logs a failed page call to the given log and rethrows it', async () => {
    const { call, errors } = setup({}, { navigate: new Error('net::ERR_NAME_NOT_RESOLVED') })
    await expect(call(ch.NAVIGATE, {}, 'b1', 'https://nowhere.invalid')).rejects.toThrow('net::ERR_NAME_NOT_RESOLVED')
    expect(errors.length).toBe(1)
    expect(String(errors[0]![0])).toBe('[browser-pane] navigate failed for b1:')
  })

  describe('windows', () => {
    it('desktop: dock scales the CSS px rectangle by the window zoom; focus and undock reach the host', async () => {
      const win = { name: 'main' }
      const { call, calls } = setup({ windows: desktopWindows(1.25, win) })
      await call(ch.DOCK, { webContentsId: 7 }, 'b1', { x: 10, y: 20.4, width: 400, height: -8 })
      await call(ch.FOCUS, {}, 'b1')
      await call(ch.UNDOCK, {}, 'b1')
      expect(calls).toEqual([
        { method: 'dock', args: ['b1', win, { x: 13, y: 26, width: 500, height: 0 }] },
        { method: 'focus', args: ['b1'] },
        { method: 'undock', args: ['b1'] },
      ])
    })

    it('desktop: a zoom of 0 counts as 1, and a dock from a window that is gone does nothing', async () => {
      const win = { name: 'main' }
      const { call, calls } = setup({ windows: desktopWindows(0, win) })
      await call(ch.DOCK, { webContentsId: 7 }, 'b1', { x: 1, y: 2, width: 3, height: 4 })
      await call(ch.DOCK, { webContentsId: 8 }, 'b1', { x: 1, y: 2, width: 3, height: 4 })
      expect(calls).toEqual([{ method: 'dock', args: ['b1', win, { x: 1, y: 2, width: 3, height: 4 }] }])
    })

    it('cloud (no windows): dock, undock and focus resolve and do nothing', async () => {
      const { call, calls } = setup({}, { focus: new Error('There is no window here') })
      expect(await call(ch.DOCK, { webContentsId: null }, 'b1', { x: 0, y: 0, width: 800, height: 600 })).toBeUndefined()
      expect(await call(ch.UNDOCK, {}, 'b1')).toBeUndefined()
      expect(await call(ch.FOCUS, {}, 'b1')).toBeUndefined()
      expect(calls).toEqual([])
    })
  })

  it('launch passes the sender web contents id, or null in the cloud', async () => {
    const { call, calls } = setup({}, { handleEmptyStateLaunchFromRenderer: async () => ({ ok: true, handled: true }) })
    expect(await call(ch.LAUNCH, { webContentsId: 7 }, { route: 'https://example.com' })).toEqual({ ok: true, handled: true })
    expect(await call(ch.LAUNCH, { webContentsId: null }, { route: 'settings' })).toEqual({ ok: true, handled: true })
    expect(calls).toEqual([
      { method: 'handleEmptyStateLaunchFromRenderer', args: [7, { route: 'https://example.com' }, localCaller] },
      { method: 'handleEmptyStateLaunchFromRenderer', args: [null, { route: 'settings' }, localCaller] },
    ])
  })

  it('says to every client when a browser ended by itself', () => {
    const { listeners, pushed } = setup()
    for (const cb of listeners.removed) cb('b1', 'lost')
    expect(pushed).toEqual([{ channel: ch.REMOVED, target: { to: 'all' }, args: ['b1', 'lost'] }])
  })

  it('pushes state, removed and interacted to every client', () => {
    const { listeners, pushed } = setup()
    const info = { id: 'b1', url: 'https://example.com/' } as BrowserInstanceInfo
    for (const cb of listeners.state) cb(info)
    for (const cb of listeners.removed) cb('b1')
    for (const cb of listeners.interacted) cb('b1')
    expect(pushed).toEqual([
      { channel: ch.STATE_CHANGED, target: { to: 'all' }, args: [info] },
      { channel: ch.REMOVED, target: { to: 'all' }, args: ['b1'] },
      { channel: ch.INTERACTED, target: { to: 'all' }, args: ['b1'] },
    ])
  })

  it('falls back to console when no log is given', async () => {
    const { host, calls } = fakeHost({ goBack: new Error('gone') })
    const { server, call } = fakeServer()
    registerBrowserPaneHandlers(server, host)
    const original = console.error
    const seen: unknown[][] = []
    console.error = (...a: unknown[]) => { seen.push(a) }
    try {
      await expect(call(ch.GO_BACK, {}, 'b1')).rejects.toThrow('gone')
    } finally {
      console.error = original
    }
    expect(calls.length).toBe(1)
    expect(String(seen[0]![0])).toBe('[browser-pane] goBack failed for b1:')
  })
})

describe('who calls (RUN-14 step 5)', () => {
  const member = (role: Principal['role'], sub = 'member-2', name = 'Meera'): Principal => ({
    sub, orgId: 'o1', workspaceId: 'w1', role, name, kind: 'person', tokenId: 't2',
  } as Principal)

  /** Each channel on one browser, its arguments, and the host method it reaches. */
  const checked: Array<[string, unknown[], string]> = [
    [ch.DESTROY, ['b1'], 'destroyInstance'],
    [ch.CLOSE_SESSION, ['b1'], 'closeBrowserSession'],
    [ch.DIAGNOSTICS, ['b1'], 'getDiagnostics'],
    [ch.CLEAR_DIAGNOSTICS, ['b1'], 'clearDiagnostics'],
    [ch.STEPS, ['b1'], 'getSteps'],
    [ch.OPEN_STEP_ARTIFACT, ['b1', '/w/a.png'], 'openStepArtifact'],
    [ch.CANCEL_PICK, ['b1'], 'cancelPick'],
    [ch.ELEMENT_AT, ['b1', 0.5, 0.5], 'elementAt'],
    [ch.CAPTURE_FOR_ANNOTATE, ['b1'], 'captureForAnnotate'],
    [ch.NAVIGATE, ['b1', 'https://example.com'], 'navigate'],
    [ch.GO_BACK, ['b1'], 'goBack'],
    [ch.GO_FORWARD, ['b1'], 'goForward'],
    [ch.RELOAD, ['b1'], 'reload'],
    [ch.STOP, ['b1'], 'stop'],
    [ch.SNAPSHOT, ['b1'], 'getAccessibilitySnapshot'],
    [ch.CLICK, ['b1', 'e1'], 'clickElement'],
    [ch.FILL, ['b1', 'e1', 'x'], 'fillElement'],
    [ch.SELECT, ['b1', 'e1', 'x'], 'selectOption'],
    [ch.SCREENSHOT, ['b1'], 'screenshot'],
    [ch.EVALUATE, ['b1', '1'], 'evaluate'],
    [ch.SCROLL, ['b1', 'down'], 'scroll'],
    // RUN-18: keeping a sign-in acts on the browser too, and so does recording it
    [ch.SIGN_IN, ['b1', 'save'], 'signInAction'],
    [ch.SIGN_IN, ['b1', 'share'], 'signInAction'],
    [ch.RECORD, ['b1', 'start'], 'panelRecording'],
  ]

  it('asks the host before every channel on one browser, with the channel and the caller', async () => {
    const { call, calls } = setup({}, {
      checkPanelCall: undefined,
      screenshot: async () => ({ imageBuffer: Buffer.from('p'), imageFormat: 'png', metadata: {} }),
    })
    const ctx = { clientId: 'c7', principal: member('editor') }
    const caller = { clientId: 'c7', sub: 'member-2', name: 'Meera', role: 'editor' }
    for (const [channel, args, method] of checked) {
      calls.length = 0
      await call(channel, ctx, ...args)
      expect(calls.map(c => c.method)).toEqual(['checkPanelCall', method])
      expect(calls[0]!.args).toEqual(['b1', channel, caller])
    }
    expect(checked.length).toBe(24)
  })

  it('SHW-9: whoever shares a sign-in with the organisation is named to the host, and what it offers comes back; another word is refused', async () => {
    const answer = { ok: true, offer: { id: 'o1', until: '2027-01-01T00:00:00.000Z' } }
    const { call, calls } = setup({}, { signInAction: answer })
    expect(await call(ch.SIGN_IN, { clientId: 'c7', principal: member('owner') }, 'b1', 'share')).toEqual(answer)
    expect(calls.at(-1)).toEqual({ method: 'signInAction', args: ['b1', 'share', { clientId: 'c7', sub: 'member-2', name: 'Meera', role: 'owner' }] })
    await expect(call(ch.SIGN_IN, {}, 'b1', 'share_all')).rejects.toThrow('Unknown sign-in action')
  })

  it('a refusal reaches the caller and the host is not used', async () => {
    const refusal = Object.assign(new Error('Meera has this browser: ask them to give it back.'), { code: 'FORBIDDEN_ROLE' })
    const { call, calls, errors } = setup({}, { checkPanelCall: refusal })
    for (const [channel, args] of checked) {
      await expect(call(channel, { principal: member('editor') }, ...args)).rejects.toThrow('Meera has this browser')
    }
    expect(calls.every(c => c.method === 'checkPanelCall')).toBe(true)
    expect(calls.length).toBe(checked.length)
    // A refusal is the rule working, not a failure of the page: nothing is logged
    expect(errors).toEqual([])
  })

  it('the channels that check their own callers pass the member and are not asked about', async () => {
    const { call, calls } = setup({}, { checkPanelCall: new Error('not asked'), createInstance: 'b9' })
    const ctx = { clientId: 'c7', principal: member('owner', 'member-3', 'Kiran') }
    const caller = { clientId: 'c7', sub: 'member-3', name: 'Kiran', role: 'owner' }
    await call(ch.CREATE, ctx)
    await call(ch.CREATE, ctx, 'given')
    await call(ch.TAKEOVER, ctx, 'b1', 'take-over')
    await call(ch.ANSWER_PAGE_CARD, ctx, 'b1', { type: 'print', id: 'p1', action: 'cancel' })
    await call(ch.PICK_ELEMENT, ctx, 'b1')
    await call(ch.LAUNCH, ctx, { route: 'https://example.com' })
    await call(ch.LIST, ctx)
    expect(calls.map(c => [c.method, c.args.at(-1)])).toEqual([
      ['createInstance', caller],
      ['createInstance', caller],
      ['takeoverPanelAction', caller],
      ['answerPageCard', caller],
      ['pickElement', caller],
      ['handleEmptyStateLaunchFromRenderer', caller],
      ['listInstances', undefined],
    ])
  })

  it('a viewer and a platform caller reach the host as viewers, for it to refuse', async () => {
    const { call, calls } = setup({}, { checkPanelCall: undefined })
    await call(ch.NAVIGATE, { principal: member('viewer') }, 'b1', 'https://example.com')
    await call(ch.NAVIGATE, { principal: { ...member('platform'), kind: 'platform' } as Principal }, 'b1', 'https://example.com')
    expect(calls.filter(c => c.method === 'checkPanelCall').map(c => (c.args[2] as { role: string }).role)).toEqual(['viewer', 'viewer'])
  })

  it('a host without checkPanelCall (the desktop) is never asked', async () => {
    const { call, calls } = setup()
    for (const [channel, args] of checked.filter(([c]) => c !== ch.SCREENSHOT)) await call(channel, {}, ...args)
    expect(calls.some(c => c.method === 'checkPanelCall')).toBe(false)
    expect(calls.length).toBe(checked.length - 1)
  })
})

describe('registerBrowserLiveViewHandlers (RUN-14 step 3)', () => {
  function liveSetup(results: Record<string, unknown> = {}) {
    const calls: HostCall[] = []
    let framePush: ((clientId: string, instanceId: string, frame: BrowserPanelFrame) => void) | null = null
    const record = (method: string) => (...args: unknown[]) => {
      calls.push({ method, args })
      const result = results[method]
      if (result instanceof Error) throw result
      return result
    }
    const host: IBrowserLiveViewHost = {
      watch: record('watch') as IBrowserLiveViewHost['watch'],
      unwatch: record('unwatch') as IBrowserLiveViewHost['unwatch'],
      frameAck: record('frameAck') as IBrowserLiveViewHost['frameAck'],
      panelInput: record('panelInput') as IBrowserLiveViewHost['panelInput'],
      setViewSize: record('setViewSize') as IBrowserLiveViewHost['setViewSize'],
      releaseClient: record('releaseClient') as IBrowserLiveViewHost['releaseClient'],
      onFrame: (push) => { framePush = push },
    }
    const { server, handlers, pushed, call } = fakeServer()
    registerBrowserLiveViewHandlers(server, host)
    return { calls, handlers, pushed, call, frame: (clientId: string, instanceId: string, f: BrowserPanelFrame) => framePush!(clientId, instanceId, f) }
  }

  const principal = (role: Principal['role'], sub = 'member-1', name = 'Asha'): Principal => ({
    sub, orgId: 'o1', workspaceId: 'w1', role, name, kind: role === 'platform' ? 'platform' : 'person', tokenId: 't1',
  } as Principal)

  it('registers the five request channels, all local-only, none of them the desktop\'s', () => {
    const { handlers } = liveSetup()
    expect([...handlers.keys()].sort()).toEqual([...LIVE_VIEW_CHANNELS].sort())
    for (const channel of [...LIVE_VIEW_CHANNELS, ch.FRAME]) {
      expect(LOCAL_ONLY_CHANNELS.has(channel)).toBe(true)
      expect((HANDLED_CHANNELS as readonly string[]).includes(channel)).toBe(false)
    }
    const desktop = setup()
    for (const channel of [...LIVE_VIEW_CHANNELS, ch.FRAME]) expect(desktop.handlers.has(channel)).toBe(false)
  })

  it('each call reaches the host with the id, its arguments and the caller', async () => {
    const watch = { ok: true, width: 640, height: 400 }
    const input = { accepted: true, applied: 1 }
    const size = { width: 390, height: 844 }
    const { calls, call } = liveSetup({ watch, panelInput: input, setViewSize: size })
    const ctx = { clientId: 'c9', principal: principal('editor') }
    const caller = { clientId: 'c9', sub: 'member-1', name: 'Asha', role: 'editor' }
    expect(await call(ch.WATCH, ctx, 'b1', { maxWidth: 640 })).toEqual(watch)
    expect(await call(ch.FRAME_ACK, ctx, 'b1', 4)).toBeUndefined()
    expect(await call(ch.INPUT, ctx, 'b1', { kind: 'text', text: 'hi' })).toEqual(input)
    expect(await call(ch.SET_VIEW_SIZE, ctx, 'b1', size)).toEqual(size)
    expect(await call(ch.UNWATCH, ctx, 'b1')).toBeUndefined()
    expect(calls).toEqual([
      { method: 'watch', args: ['b1', { maxWidth: 640 }, caller] },
      { method: 'frameAck', args: ['b1', 4, caller] },
      { method: 'panelInput', args: ['b1', { kind: 'text', text: 'hi' }, caller] },
      { method: 'setViewSize', args: ['b1', size, caller] },
      { method: 'unwatch', args: ['b1', caller] },
    ])
  })

  it('a browser id that is not a short string is refused before the host', async () => {
    const { calls, call } = liveSetup()
    for (const id of [undefined, 7, '', 'x'.repeat(201), { id: 'b1' }]) {
      await expect(call(ch.WATCH, {}, id)).rejects.toThrow('A browser is named by its id.')
      await expect(call(ch.INPUT, {}, id, { kind: 'text', text: 'x' })).rejects.toThrow('A browser is named by its id.')
    }
    expect(calls).toEqual([])
  })

  it('the host\'s refusal reaches the caller as it is', async () => {
    const { call } = liveSetup({ watch: new Error('This browser is no longer open.') })
    await expect(call(ch.WATCH, {}, 'b1')).rejects.toThrow('This browser is no longer open.')
  })

  it('a frame is pushed to its one client, never to all', () => {
    const { pushed, frame } = liveSetup()
    const f: BrowserPanelFrame = { seq: 1, data: 'AAAA', width: 640, height: 400, at: 1 }
    frame('c2', 'b1', f)
    expect(pushed).toEqual([{ channel: ch.FRAME, target: { to: 'client', clientId: 'c2' }, args: ['b1', f] }])
  })
})

describe('browserPanelCallerOf', () => {
  const base: RequestContext = { clientId: 'c1', workspaceId: 'w1', webContentsId: null }
  it('a member: their id, name and role', () => {
    for (const role of ['owner', 'editor', 'viewer'] as const) {
      expect(browserPanelCallerOf({ ...base, principal: { sub: 'u1', orgId: 'o', workspaceId: 'w1', role, name: 'Ravi', kind: 'person', tokenId: 't1' } as Principal }))
        .toEqual({ clientId: 'c1', sub: 'u1', name: 'Ravi', role })
    }
  })
  it('a platform caller counts as a viewer', () => {
    expect(browserPanelCallerOf({ ...base, principal: { sub: 'platform:api', orgId: 'o', workspaceId: 'w1', role: 'platform', name: 'api', kind: 'platform', tokenId: 't1' } as Principal }).role).toBe('viewer')
  })
  it('no principal (a server that does not authenticate): the client stands for itself as owner', () => {
    expect(browserPanelCallerOf(base)).toEqual({ clientId: 'c1', sub: 'c1', name: '', role: 'owner' })
  })
})
