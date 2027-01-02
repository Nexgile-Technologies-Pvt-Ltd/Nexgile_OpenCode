/**
 * The web host's client API (WEB-01, WEB-02; host/create-web-host.ts) on stand-ins: the channel
 * map goes to the runner, browser methods are the web host's own, hidden methods fail closed, the
 * tab answers the runner's client capabilities, and FND-03's capabilities follow the dispositions.
 */
import { describe, expect, test } from 'bun:test'
import { leavePageKeeping, resetPageLeaveForTests } from '@nexgile/app-ui/shared/page-leave'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { installAppHost, resetAppHostForTests } from '@/host'
import { createTestHost } from '@/host/test'
import { channelMinRole } from '../shared-app-host'
import { HOST_UNAVAILABLE, HostFeatureUnavailableError } from '../hidden-methods'
import { WEB_CLIENT_CAPABILITIES } from '../client-capabilities'
import { isConnectionLoss } from '@/lib/file-error'
import { LEAVING_GRACE_MS, VIEW_ONLY_TOAST_ID } from '../create-web-host'
import { fakeNotificationApi, FakePage, setupHost } from './fakes'

setupI18n()

describe('createWebHost', () => {
  test('makes a remote client with the token, reconnecting, and the five client capabilities it answers', () => {
    const { client } = setupHost()
    expect(client.url).toBe('ws://localhost:5180/__dev/runner')
    expect(client.options).toEqual({ token: 'secret-token', autoReconnect: true, mode: 'remote', clientCapabilities: [...WEB_CLIENT_CAPABILITIES] })
    expect(client.options.clientCapabilities).not.toContain('client:browser:invoke')
    expect([...client.capabilities.keys()].sort()).toEqual([...WEB_CLIENT_CAPABILITIES].sort())
  })

  test('runner methods go to the runner', async () => {
    const { api, client } = setupHost()
    client.answers.set('workspaces:get', [{ id: 'w1', slug: 'demo', name: 'Demo' }])
    expect(await api.getWorkspaces()).toEqual([{ id: 'w1', slug: 'demo', name: 'Demo' }] as never)
    expect(client.invoked.map(([channel]) => channel)).toEqual(['workspaces:get'])
  })

  test('isChannelAvailable: browser channels always, hidden channels never, runner channels as the runner registered them', () => {
    const { api } = setupHost({ kind: 'cloud-runner', registered: ['workspaces:get', 'update:check', 'browser-settings:get'] })
    expect(api.isChannelAvailable('notification:show')).toBe(true)
    expect(api.isChannelAvailable('workspaces:get')).toBe(true)
    expect(api.isChannelAvailable('sessions:get')).toBe(false)
    // Registered behind the cloud runner's guard, but not offered there
    expect(api.isChannelAvailable('update:check')).toBe(false)
    // Offered on the runner since RUN-18, and registered
    expect(api.isChannelAvailable('browser-settings:get')).toBe(true)
    // The tab answers the version question itself (Settings > App > About)
    expect(api.isChannelAvailable('update:getInfo')).toBe(true)
  })

  test('getRuntimeEnvironment is web, and the preload-only values are the browser ones', async () => {
    const { api } = setupHost()
    expect(api.getRuntimeEnvironment()).toBe('web')
    expect(await api.getSystemWarnings()).toEqual({ vcredistMissing: false })
    expect(api.getWindowVibrancy()).toBeNull()
    await expect(api.changeLanguage('de')).resolves.toBeUndefined()
    expect(api.getFilePath({ name: 'a.png' } as File)).toBeNull()
    expect(await api.getDefaultZoomLevel!()).toBe(0)
    expect(() => api.setConfirmDialogHandler!(async () => ({ response: 0 }))).not.toThrow()
  })

  test('switchWorkspace tells the runner (window:switchWorkspace), then the window shows it', async () => {
    const { host, api, client } = setupHost()
    expect(await api.getWindowWorkspace()).toBeNull()
    await api.switchWorkspace('w2')
    expect(client.invoked).toEqual([['window:switchWorkspace', ['w2']]])
    expect(await api.getWindowWorkspace()).toBe('w2')
    expect(host.runnerWorkspaceId).toBe('w2')
    expect(await api.getWindowMode()).toBe('main')
  })

  test('after a stale reconnect the runner is told the workspace again, before the shared app hears of it (WEB-05)', async () => {
    const { api, client } = setupHost()
    // Nothing to tell before a workspace was chosen
    client.push('__transport:reconnected', true)
    expect(client.invoked).toEqual([])
    await api.switchWorkspace('w2')
    const heard: Array<[boolean, number]> = []
    api.onReconnected(isStale => heard.push([isStale, client.invoked.length]))
    client.invoked.length = 0
    client.push('__transport:reconnected', true)
    expect(client.invoked).toEqual([['window:switchWorkspace', ['w2']]])
    // The shared app's own refresh comes after the switch was sent
    expect(heard).toEqual([[true, 1]])
    // A reconnect the runner replayed keeps the client's workspace: nothing to tell
    client.push('__transport:reconnected', false)
    expect(client.invoked).toHaveLength(1)
  })

  test('a failed switch after a stale reconnect is logged, not thrown', async () => {
    const { api, client, logged } = setupHost()
    await api.switchWorkspace('w2')
    client.answers.set('window:switchWorkspace', () => Promise.reject(new Error('runner busy')))
    client.push('__transport:reconnected', true)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(logged).toContainEqual([expect.stringContaining('stale reconnect'), 'runner busy'])
  })

  test('a refused switch leaves the workspace as it was', async () => {
    const { api, client } = setupHost()
    await api.switchWorkspace('w1')
    client.invoke = async () => { throw new Error('refused') }
    await expect(api.switchWorkspace('w9')).rejects.toThrow('refused')
    expect(await api.getWindowWorkspace()).toBe('w1')
  })

  test('the transport state comes from the client', async () => {
    const { api, client } = setupHost()
    expect((await api.getTransportConnectionState()).status).toBe('connected')
    const seen: string[] = []
    const off = api.onTransportConnectionStateChanged(state => seen.push(state.status))
    for (const listener of client.stateListeners) listener({ ...client.state, status: 'reconnecting' })
    off()
    expect(seen).toEqual(['reconnecting'])
    expect(client.stateListeners.size).toBe(0)
    await api.reconnectTransport()
    expect(client.reconnects).toBe(1)
  })

  test('focus follows the document and its focus and blur events', async () => {
    const { api, env } = setupHost()
    env.focused = false
    expect(await api.getWindowFocusState()).toBe(false)
    const seen: boolean[] = []
    const off = api.onWindowFocusChange(focused => seen.push(focused))
    env.emit('focus')
    env.emit('blur')
    off()
    env.emit('focus')
    expect(seen).toEqual([true, false])
  })

  test('the system theme is the browser preference', async () => {
    const { api, env } = setupHost()
    env.dark = true
    expect(await api.getSystemTheme()).toBe(true)
    expect(env.queries).toEqual(['(prefers-color-scheme: dark)'])
    const seen: boolean[] = []
    const off = api.onSystemThemeChange(dark => seen.push(dark))
    for (const listener of env.themeListeners) listener({ matches: false } as MediaQueryListEvent)
    off()
    expect(seen).toEqual([false])
    expect(env.themeListeners.size).toBe(0)
  })

  test('every method the preload adds by hand is there (the parity test list)', () => {
    const { api } = setupHost()
    const preloadOnly: Array<keyof ElectronAPI> = [
      'performOAuth', 'submitOAuthCode', 'getTransportConnectionState', 'getRuntimeEnvironment', 'revealSessionPopup',
      'showBrowserPanelMenu', 'setConfirmDialogHandler', 'onTransportConnectionStateChanged', 'reconnectTransport',
      'isChannelAvailable', 'getSystemWarnings', 'getWindowVibrancy', 'removeWorkspace', 'getDefaultZoomLevel',
      'setDefaultZoomLevel', 'transferSessionToWorkspace', 'onTransferProgress', 'changeLanguage', 'getFilePath',
    ]
    expect(preloadOnly).toHaveLength(19)
    for (const name of preloadOnly) expect(typeof api[name]).toBe('function')
  })

  test('the provider sign-ins are the web host\'s (WEB-06, sign-ins.test.ts): the popup from the click, then the runner', async () => {
    const opened: string[] = []
    const authUrl = 'https://claude.ai/oauth/authorize?state=s1'
    const { api, client } = setupHost({ deps: { openSignInPopup: () => { opened.push('popup'); return null } } })
    client.answers.set('onboarding:startClaudeOAuth', { success: true, authUrl })
    expect(await api.startClaudeOAuth()).toEqual({ success: true, authUrl })
    expect(opened).toEqual(['popup'])
    expect(client.invoked).toEqual([['onboarding:startClaudeOAuth', []]])
  })

  test('dispose closes the connection once', () => {
    const { host, client } = setupHost()
    host.dispose()
    host.dispose()
    expect(client.destroyed).toBe(1)
  })
})

describe('hidden methods', () => {
  test('a desktop-only method rejects with host_unavailable, asks the runner nothing, and logs once', async () => {
    const { api, client, logged } = setupHost()
    for (let i = 0; i < 3; i++) {
      const error = await api.checkForUpdates().then(() => null, (failure: unknown) => failure)
      expect((error as HostFeatureUnavailableError).code).toBe(HOST_UNAVAILABLE)
      expect((error as HostFeatureUnavailableError).method).toBe('checkForUpdates')
    }
    expect(client.invoked).toEqual([])
    expect(logged.map(([message]) => message)).toEqual(['[web-host] checkForUpdates is not available in the browser (desktop-only)'])
  })

  test('namespaced methods are hidden too (chromeBrowser.getStatus), with their reason in the log', async () => {
    const { api, logged } = setupHost({ kind: 'cloud-runner' })
    await expect(api.chromeBrowser.getStatus()).rejects.toMatchObject({ code: HOST_UNAVAILABLE, method: 'chromeBrowser.getStatus' })
    expect(logged[0]![0]).toBe('[web-host] chromeBrowser.getStatus is not available in the browser (desktop-only)')
  })

  test('listeners of hidden methods return a no-op unsubscribe and log nothing', () => {
    const { api, client, logged } = setupHost()
    const off = api.onUpdateAvailable(() => {})
    expect(typeof off).toBe('function')
    expect(() => off()).not.toThrow()
    // Only the host's own listener (the workspace again after a stale reconnect), none for the hidden method
    expect([...client.pushListeners.keys()]).toEqual(['__transport:reconnected'])
    expect(logged).toEqual([])
  })

  test('revealSessionPopup (called from an animation frame) returns nothing and does not throw', () => {
    const { api, logged } = setupHost()
    expect(api.revealSessionPopup('popup')).toBeUndefined()
    api.revealSessionPopup('popup')
    expect(logged).toHaveLength(1)
  })

  test("HND-05's desktop cloud workspace, read while the shared app renders: no workspace and a no-op unsubscribe, nothing thrown or rejected", () => {
    const { api, client, logged } = setupHost({ kind: 'cloud-runner' })
    expect(api.getActiveCloudWorkspace?.()).toBeUndefined()
    const off = api.onActiveCloudWorkspaceChanged?.(() => {})
    expect(typeof off).toBe('function')
    expect(() => off!()).not.toThrow()
    expect(client.invoked).toEqual([])
    // One line for the read, none for the listener (the shared app subscribes at start)
    expect(logged).toHaveLength(1)
  })

  test('workspace creation goes to the development runner, and is hidden on a cloud runner', async () => {
    const dev = setupHost({ kind: 'dev-runner' })
    dev.client.answers.set('workspaces:create', { id: 'w3' })
    await expect(dev.api.createWorkspace('/tmp/x', 'X')).resolves.toEqual({ id: 'w3' } as never)
    expect(dev.client.invoked[0]![0]).toBe('workspaces:create')
    expect(dev.host.capabilities.isMethodAvailable('createWorkspace')).toBe(true)

    const cloud = setupHost({ kind: 'cloud-runner' })
    await expect(cloud.api.createWorkspace('/tmp/x', 'X')).rejects.toMatchObject({ code: HOST_UNAVAILABLE })
    expect(cloud.client.invoked).toEqual([])
    expect(cloud.host.capabilities.isMethodAvailable('createWorkspace')).toBe(false)
  })

  test('the development runner does not bring back desktop-only methods it registers', async () => {
    const { api, client } = setupHost({ kind: 'dev-runner' })
    await expect(api.logout()).rejects.toMatchObject({ code: HOST_UNAVAILABLE })
    expect(client.invoked).toEqual([])
  })
})

describe('host capabilities (FND-03)', () => {
  test('the Browser panel streams the runner\'s browser; its live view methods follow the runner\'s channels (WEB-08)', () => {
    const { host } = setupHost({ kind: 'cloud-runner', registered: ['browser-pane:create', 'browser-pane:watch', 'browser-pane:input'] })
    const caps = host.capabilities
    expect(caps.browserPageView).toBe('stream')
    expect(caps.isMethodAvailable('browserPane.watch')).toBe(true)
    expect(caps.isMethodAvailable('browserPane.input')).toBe(true)
    // A runner without RUN-14 registers no live view
    expect(caps.isMethodAvailable('browserPane.setViewSize')).toBe(false)
    expect(setupHost({ kind: 'cloud-runner', registered: ['workspaces:get'] }).host.capabilities.isMethodAvailable('browserPane.watch')).toBe(false)
  })

  test('the web values, and methods and settings pages from the dispositions', () => {
    const { host } = setupHost({ kind: 'cloud-runner', registered: ['workspaces:get'] })
    const caps = host.capabilities
    expect(caps.kind).toBe('web')
    expect(caps.localFolders || caps.nativeDialogs || caps.browserPane || caps.terminal || caps.appUpdates || caps.windowControls).toBe(false)
    expect(caps.isMethodAvailable('showNotification')).toBe(true)
    expect(caps.isMethodAvailable('getWorkspaces')).toBe(true)
    expect(caps.isMethodAvailable('getSessions')).toBe(false)
    expect(caps.isMethodAvailable('checkForUpdates')).toBe(false)
    expect(caps.isMethodAvailable('getUpdateInfo')).toBe(true)
    expect(caps.isMethodAvailable('menuQuit')).toBe(false)
    expect(caps.isMethodAvailable('logout')).toBe(false)
    expect(caps.isMethodAvailable('openSkillInEditor')).toBe(false)
    for (const page of ['extensions', 'editor', 'browser', 'office', 'account', 'output', 'enterprise'] as const) expect(caps.isSettingsPageAvailable(page)).toBe(false)
    for (const page of ['app', 'shortcuts', 'appearance', 'permissions'] as const) expect(caps.isSettingsPageAvailable(page)).toBe(true)
  })

  test('WEB-17: Settings > Enterprise shows once the runner offers its managed settings (the organisation\'s policies)', () => {
    const { host } = setupHost({ kind: 'cloud-runner', registered: ['workspaces:get', 'managedSettings:get'] })
    expect(host.capabilities.isSettingsPageAvailable('enterprise')).toBe(true)
    // Its audit export is platform-api's (PLT-10), so the page leaves that section out
    expect(host.capabilities.isMethodAvailable('exportAuditRecord')).toBe(false)
  })

  test('osNotifications and notificationState follow the browser', () => {
    const without = setupHost()
    expect(without.host.capabilities.osNotifications).toBe(false)
    expect(without.host.capabilities.notificationState?.()).toBe('unsupported')

    const page = new FakePage()
    page.notification = fakeNotificationApi('denied').api
    const blocked = setupHost({ page })
    expect(blocked.host.capabilities.osNotifications).toBe(true)
    expect(blocked.host.capabilities.notificationState?.()).toBe('denied')
  })
})

test('CTL-3: the page that loads again by itself waits for a call that does something, and not for one that only reads', async () => {
  resetPageLeaveForTests() // other tests leave calls that never end
  const { api, client } = setupHost()
  const answers: Record<string, (value?: unknown) => void> = {}
  client.invoke = ((channel: string) => new Promise(resolve => { answers[channel] = resolve })) as typeof client.invoke
  try {
    void api.getWorkspaces()
    const sent = api.sendMessage('s1', 'Do not lose this')
    let gone = false
    const leaving = leavePageKeeping(() => { gone = true })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(gone).toBe(false)
    answers['sessions:sendMessage']!()
    await Promise.all([sent, leaving])
    expect(gone).toBe(true)
  } finally {
    resetPageLeaveForTests()
  }
})

describe('dispose while the shared app waits for an answer', () => {
  test.each([
    ['a call of the shared app', (api: ElectronAPI) => api.getWorkspaces()],
    ['the workspace that the page opens', (api: ElectronAPI) => api.switchWorkspace('w1')],
  ] as const)('%s never settles once the host is disposed (no "Client destroyed" error on the way out)', async (_, call) => {
    const { api, client, host } = setupHost()
    let rejectPending: (error: Error) => void = () => {}
    client.invoke = ((channel: string, ...args: unknown[]) => {
      client.invoked.push([channel, args])
      return new Promise((_resolve, reject) => { rejectPending = reject })
    }) as typeof client.invoke
    let settled = false
    const answer: Promise<unknown> = call(api)
    answer.then(() => { settled = true }, () => { settled = true })
    host.dispose()
    rejectPending(new Error('Client destroyed'))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(settled).toBe(false)
  })

  test('just after beforeunload (pageLeaving), a lost connection waits forever; other failures, and later ones, reach the caller', async () => {
    let clock = 1_000
    const { api, client, host } = setupHost({ deps: { now: () => clock } })
    let failWith: Error = new Error('Connection lost')
    client.invoke = (() => Promise.reject(failWith)) as typeof client.invoke
    const outcome = (promise: Promise<unknown>) => {
      const seen = { settled: false, error: undefined as unknown }
      promise.then(() => { seen.settled = true }, error => { seen.settled = true; seen.error = error })
      return seen
    }
    // Before beforeunload: the failure reaches the shared app
    await expect(api.getWorkspaces()).rejects.toThrow('The connection to the workspace was interrupted. Try again in a moment.')
    host.pageLeaving()
    clock += 10
    const lost = outcome(api.getWorkspaces())
    failWith = new Error('Not connected (channel: sessions:getPendingPlanExecution)')
    const notConnected = outcome(api.getWorkspaces())
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(lost.settled).toBe(false)
    expect(notConnected.settled).toBe(false)
    // A handler's own error is not the page going away
    failWith = new Error('No handler for: x')
    await expect(api.getWorkspaces()).rejects.toThrow('No handler for: x')
    // A "leave this page?" prompt kept the page: later, a lost connection is reported again
    clock += LEAVING_GRACE_MS
    failWith = new Error('Connection lost')
    await expect(api.getWorkspaces()).rejects.toThrow('The connection to the workspace was interrupted. Try again in a moment.')
  })

  test('what fails because the disk of the workspace is full says what to do, and names no folder of the machine', async () => {
    const { api, client } = setupHost()
    client.invoke = (() => Promise.reject(new Error("ENOSPC: no space left on device, mkdir '/data/config/workspaces/cloud/made'"))) as typeof client.invoke
    await expect(api.getWorkspaces()).rejects.toThrow('This cloud workspace is out of disk space. Delete files until less than 90% of it is used.')
  })

  test('a call lost with its connection fails in words for people, and is still known as a lost connection', async () => {
    const { api, client } = setupHost()
    for (const raw of ['Connection lost', 'WebSocket error during connection setup', 'Not connected (channel: threads:startSuggested)', 'Connection timeout after 10000ms']) {
      client.invoke = (() => Promise.reject(new Error(raw))) as typeof client.invoke
      const error = await api.getWorkspaces().then(() => null, (reason: unknown) => reason)
      expect((error as Error).message).toBe('The connection to the workspace was interrupted. Try again in a moment.')
      expect(isConnectionLoss(error)).toBe(true)
    }
    // #1116: offline, a call fails with the reason of the close, and "offline" was all that a form said
    client.invoke = (() => Promise.reject(Object.assign(new Error('offline'), { kind: 'network', code: 'WS_CLOSE_1006' }))) as typeof client.invoke
    await expect(api.getWorkspaces()).rejects.toThrow('The connection to the workspace was interrupted. Try again in a moment.')
  })

  test('isConnectionLoss knows the client\'s connection errors only', () => {
    expect(isConnectionLoss(new Error('Connection lost'))).toBe(true)
    expect(isConnectionLoss(new Error('Connection lost before handshake'))).toBe(true)
    expect(isConnectionLoss(new Error('Not connected (channel: workspaces:get)'))).toBe(true)
    expect(isConnectionLoss(new Error('Session not found'))).toBe(false)
    expect(isConnectionLoss(new Error('Request timeout: x'))).toBe(false)
    expect(isConnectionLoss('Connection lost')).toBe(true)
  })

  test('before dispose, a failure reaches the caller as it is', async () => {
    const { api, client } = setupHost()
    client.invoke = (() => Promise.reject(new Error('No handler for: x'))) as typeof client.invoke
    await expect(api.getWorkspaces()).rejects.toThrow('No handler for: x')
  })
})

describe('large files through storage (WEB-14)', () => {
  const ORG = '11111111-1111-4111-8111-111111111111'
  const PLATFORM_WS = '22222222-2222-4222-8222-222222222222'

  function cloudHost(withPlatform: boolean) {
    const calls: Array<[string, unknown]> = []
    const asked: Array<{ multiple: boolean; accept?: string }> = []
    const platform = {
      call: async (id: string, input: unknown) => {
        calls.push([id, input])
        if (id === 'fileTransfers.create') return { transfer: { id: 'transfer-1', state: 'awaiting_upload' }, objectId: 'object-1', upload: { url: 'https://storage.test/put', method: 'PUT', headers: {}, expiresAt: 'x' } }
        if (id === 'objects.complete') return { object: { id: 'object-1', state: 'verifying' } }
        if (id === 'objects.get') return { state: calls.some(([asked]) => asked === 'objects.complete') ? 'ready' : 'pending' }
        if (id === 'objects.parts') return { partBytes: 50 * 1_000_000, parts: 2, here: [] }
        if (id === 'objects.part') return { part: 1 }
        if (id === 'objects.downloadUrl') return { url: 'https://storage.test/get', expiresAt: 'x' }
        throw new Error(id)
      },
    }
    const big = { name: 'data.csv', size: 90 * 1_000_000, type: 'text/csv', arrayBuffer: async () => new ArrayBuffer(0), slice: () => new Blob([]) }
    const setup = setupHost({
      kind: 'cloud-runner',
      conn: withPlatform ? { platform: { orgId: ORG, workspaceId: PLATFORM_WS } } : {},
      deps: {
        platform: platform as never,
        pickFiles: async (options) => { asked.push(options); return [big] },
        largeFileDeps: { hash: async () => 'f'.repeat(64), sleep: async () => {} },
      },
    })
    setup.client.state = { ...setup.client.state, maxMessageBytes: 16 * 1024 * 1024 }
    setup.client.answers.set('file:importTransfer', () => ({ path: '/work/.nexgile/uploads/u1/data.csv', size: big.size, sha256: 'f'.repeat(64) }))
    setup.client.answers.set('file:exportTransfer', () => ({ transferId: 'transfer-d', objectId: 'object-d', sizeBytes: 300 * 1_000_000 }))
    setup.client.answers.set('file:stat', () => ({ size: 300 * 1_000_000, mtimeMs: 1, kind: 'file' }))
    return { ...setup, calls, asked }
  }

  test('with the workspace\'s platform ids: a large pick is uploaded through storage and imported into the runner workspace the page shows', async () => {
    const { api, client, calls } = cloudHost(true)
    await api.switchWorkspace('runner-ws')
    const answer = await client.capabilities.get('client:openFileDialog')!({ properties: ['openFile'] })
    expect(answer).toEqual({ canceled: false, filePaths: ['/work/.nexgile/uploads/u1/data.csv'] })
    expect(calls.map(([id]) => id)).toEqual(['fileTransfers.create', 'objects.get', 'objects.parts', 'objects.part', 'objects.part', 'objects.complete', 'objects.get'])
    expect((calls[0]![1] as { params: unknown }).params).toEqual({ orgId: ORG, workspaceId: PLATFORM_WS })
    expect(client.invoked.find(([channel]) => channel === 'file:importTransfer')).toEqual(['file:importTransfer', ['runner-ws', { transferId: 'transfer-1', dir: 'uploads' }]])
  })

  test('a screen\'s own "Add files…" picks and uploads in this tab, with no request the runner would have to wait for', async () => {
    const { api, client, calls } = cloudHost(true)
    await api.switchWorkspace('runner-ws')
    expect(await api.openFileDialog({ purpose: 'library' })).toEqual(['/work/.nexgile/uploads/u1/data.csv'])
    expect(calls.map(([id]) => id)).toEqual(['fileTransfers.create', 'objects.get', 'objects.parts', 'objects.part', 'objects.part', 'objects.complete', 'objects.get'])
    expect(client.invoked.map(([channel]) => channel)).not.toContain('file:openDialog')
  })

  test('a page\'s own file field (Browse… in the Browser panel) limits the chooser to one file of the kinds it takes', async () => {
    const { api, asked } = cloudHost(true)
    await api.switchWorkspace('runner-ws')
    await api.openFileDialog({ multiple: false, accept: ['.pdf', 'image/*'] })
    await api.openFileDialog({ multiple: true, accept: [] })
    await api.openFileDialog()
    expect(asked).toEqual([{ multiple: false, accept: '.pdf,image/*' }, { multiple: true, accept: undefined }, { multiple: true, accept: undefined }])
  })

  test('a viewer is told so before choosing a file, and nothing is sent', async () => {
    const { api, client, calls, page } = cloudHost(true)
    await api.switchWorkspace('runner-ws')
    installAppHost({ ...createTestHost({ workspaceAccess: 'viewer' }), minRoleOf: channelMinRole })
    try {
      expect(await api.openFileDialog()).toEqual([])
      expect(page.toasts.map(toast => toast.message)).toEqual([i18n.t('cloud.workspace.viewOnlyRefused')])
      expect(calls).toEqual([])
      expect(client.invoked.map(([channel]) => channel)).toEqual(['window:switchWorkspace'])
    } finally {
      resetAppHostForTests()
    }
  })

  test('opening a large file downloads it through a signed link the page follows', async () => {
    const { api, page } = cloudHost(true)
    await api.switchWorkspace('runner-ws')
    await api.openFile('/work/out/build.tar')
    expect(page.downloads).toEqual(['https://storage.test/get'])
  })

  test('without platform ids (a development runner, or before WEB-05) nothing goes through storage', async () => {
    const { api, client, calls, page } = cloudHost(false)
    await api.switchWorkspace('runner-ws')
    expect(await client.capabilities.get('client:openFileDialog')!({ properties: ['openFile'] })).toEqual({ canceled: true, filePaths: [] })
    expect(calls).toEqual([])
    // The development refusal (web.host.fileTooLarge), before anything is read or sent
    expect(page.toasts.map(toast => toast.kind)).toEqual(['error'])
    expect(client.invoked.map(([channel]) => channel)).toEqual(['window:switchWorkspace'])
  })
})

/** WEB-05 step 5: a viewer's change is refused by the gateway (or the runner's guard) with FORBIDDEN_ROLE. */
describe('a call refused for the workspace role', () => {
  const refusal = (code: string, needs: 'editor' | 'owner' = 'editor') => Object.assign(new Error(`Your workspace role cannot use this channel (it needs ${needs}).`), { code })

  test('shows the view-only toast, one at a time, and still rejects so the screen keeps its own handling', async () => {
    const page = new FakePage()
    const { api, client } = setupHost({ kind: 'cloud-runner', page })
    client.invoke = (() => Promise.reject(refusal('FORBIDDEN_ROLE'))) as typeof client.invoke
    await expect(api.getWorkspaces()).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    await expect(api.getWorkspaces()).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(page.toasts).toHaveLength(2)
    for (const toast of page.toasts) {
      expect(toast).toMatchObject({ id: VIEW_ONLY_TOAST_ID, kind: 'error', message: 'You can only view this workspace, so that change was not made.' })
    }
  })

  test('says whose a setting is where only the owner may change it, and the screen gets the same words', async () => {
    const page = new FakePage()
    const { api, client } = setupHost({ kind: 'cloud-runner', page })
    client.invoke = (() => Promise.reject(refusal('FORBIDDEN_ROLE', 'owner'))) as typeof client.invoke
    const message = 'Only the workspace\'s owner can change this, so that change was not made.'
    await expect(api.setSandboxSettings({ network: 'open' })).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE', message })
    expect(page.toasts).toMatchObject([{ id: VIEW_ONLY_TOAST_ID, kind: 'error', message }])
  })

  test('a chat that opens tells a viewer nothing: its screens\' own commands and reads show no toast, a change does', async () => {
    const page = new FakePage()
    const { api, client } = setupHost({ kind: 'cloud-runner', page })
    client.invoke = (() => Promise.reject(refusal('FORBIDDEN_ROLE'))) as typeof client.invoke
    for (const send of [
      () => api.sessionCommand('s', { type: 'setActiveViewing', workspaceId: 'w' }),
      () => api.sessionCommand('s', { type: 'markRead' }),
      () => api.sessionCommand('s', { type: 'listCheckpoints' }),
      () => api.sessionCommand('s', { type: 'editorCommand', request: { kind: 'goalGet' } }),
      () => api.sessionCommand('s', { type: 'editorCommand', request: { kind: 'mcpPrompts' } }),
      () => api.setDraft('s', { text: '' }),
      // The editor's, when it opens and when a file is opened in it
      () => api.debug.getState('w'),
      () => api.debug.launchConfigs('/data/workspace/repo'),
      () => api.lsp.didOpen({ root: '/data/workspace/repo', path: '/data/workspace/repo/a.ts', languageId: 'typescript', version: 1, text: 'let a' }),
    ]) {
      await expect(send()).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    }
    expect(page.toasts).toEqual([])
    await expect(api.sessionCommand('s', { type: 'rename', name: 'New' })).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    await expect(api.sessionCommand('s', { type: 'editorCommand', request: { kind: 'goalClear' } })).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(page.toasts).toHaveLength(2)
  })

  test('a call the role does not reach is refused here and never sent: the gateway ends a page that sends 20 of them in a minute', async () => {
    const page = new FakePage()
    const { api, client } = setupHost({ kind: 'cloud-runner', page, conn: { role: 'viewer' } })
    for (let opened = 0; opened < 20; opened++) {
      await expect(api.sessionCommand('s', { type: 'setActiveViewing', workspaceId: 'w' })).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    }
    expect(page.toasts).toEqual([])
    await expect(api.sessionCommand('s', { type: 'rename', name: 'New' })).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    await expect(api.setSandboxSettings({ network: 'open' })).rejects.toMatchObject({ message: 'Only the workspace\'s owner can change this, so that change was not made.' })
    expect(page.toasts.map(toast => toast.message)).toEqual([
      'You can only view this workspace, so that change was not made.',
      'Only the workspace\'s owner can change this, so that change was not made.',
    ])
    expect(client.invoked).toEqual([])
    await api.getWorkspaces()
    expect(client.invoked).toHaveLength(1)
  })

  test('an editor\'s and an owner\'s calls are sent as before, and those of a page that knows no role', async () => {
    for (const role of ['editor', 'owner', undefined] as const) {
      const { api, client } = setupHost({ kind: 'cloud-runner', conn: { role } })
      await api.sessionCommand('s', { type: 'rename', name: 'New' })
      expect(client.invoked).toHaveLength(1)
    }
  })

  test('other refusals and failures show no toast', async () => {
    const page = new FakePage()
    const { api, client } = setupHost({ kind: 'cloud-runner', page })
    for (const code of ['FEATURE_DISABLED', 'NOT_OFFERED_IN_CLOUD', 'HANDLER_ERROR']) {
      client.invoke = (() => Promise.reject(refusal(code))) as typeof client.invoke
      await expect(api.getWorkspaces()).rejects.toMatchObject({ code })
    }
    client.invoke = (() => Promise.reject(new Error('Connection lost'))) as typeof client.invoke
    await expect(api.getWorkspaces()).rejects.toThrow('The connection to the workspace was interrupted. Try again in a moment.')
    expect(page.toasts).toEqual([])
  })

})
