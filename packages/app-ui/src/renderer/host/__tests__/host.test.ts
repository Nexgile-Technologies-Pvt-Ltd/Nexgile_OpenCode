/**
 * The host seam (FND-03): installing and reading the host, `window.electronAPI`, the capability
 * hook, and the desktop and test hosts' fixed values.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { getAppHost, hostOffersMethod, hostRoleAllows, hostShowsSavedFiles, installAppHost, peekAppHost, resetAppHostForTests, useHostCapabilities, useSharedWorkspace, useWorkspaceAccess } from '../index'
import { createConsoleLogger, NOOP_CRASH_REPORTER } from '../console'
import { CLOUD_LIVE_VIEW_METHODS, createDesktopCapabilities, createDesktopHost, DESKTOP_CAPABILITIES, desktopFilesPlatform, isMethodOfferedInCloud } from '../desktop'
import { channelMinRole } from '../channel-roles'
import { CHANNEL_MAP } from '../../../transport/channel-map'
import { staysLocal } from '../../../transport/routed-client'
import { isLocalOnly } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS, isAvailableOnRunner } from '@nexgile/shared/protocol/cloud-availability'
import { createTestHost, TEST_CAPABILITIES } from '../test'
import { answerOf } from '../test/hook-answer'
import { BROWSER_PAGE_CAPABILITIES, createBrowserPageHost } from '../browser-page'
import type { AppHost, HostCapabilities, HostCapabilityFlag, HostLogger } from '../types'
import type { ElectronAPI } from '../../../shared/types'

const FLAGS: HostCapabilityFlag[] = [
  'localFolders', 'nativeDialogs', 'browserPane', 'terminal', 'languageServers', 'debugger', 'editorExtensions',
  'officeAddins', 'windowControls', 'appUpdates', 'osNotifications', 'computerUse', 'localOAuthCallback', 'localSpeechModel',
]

const g = globalThis as unknown as { window?: unknown; navigator?: unknown }
const originalWindow = g.window
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')

function recordingLogger(): HostLogger & { warnings: unknown[][] } {
  const warnings: unknown[][] = []
  const quiet = { debug: () => {}, info: () => {}, warn: (...args: unknown[]) => { warnings.push(args) }, error: () => {} }
  return { ...quiet, scope: () => quiet, warnings }
}

function hostWith(api: object, logger: HostLogger = recordingLogger()): AppHost {
  return {
    api: api as ElectronAPI,
    capabilities: DESKTOP_CAPABILITIES,
    logger,
    crash: NOOP_CRASH_REPORTER,
    filesPlatform: 'posix',
  }
}

function stubPlatform(platform: string): void {
  Object.defineProperty(globalThis, 'navigator', { value: { platform }, configurable: true, writable: true })
}

beforeEach(() => {
  resetAppHostForTests()
})

afterEach(() => {
  resetAppHostForTests()
  if (originalWindow === undefined) delete g.window
  else g.window = originalWindow
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator)
  else delete g.navigator
})

describe('installing the host', () => {
  test('getAppHost before any install throws "App host not installed"', () => {
    expect(() => getAppHost()).toThrow('App host not installed')
    expect(peekAppHost()).toBeNull()
  })

  test('the installed host is the one every reader gets', () => {
    const host = hostWith({})
    installAppHost(host)
    expect(getAppHost()).toBe(host)
    expect(peekAppHost()).toBe(host)
  })

  test('a second install throws "App host already installed" and keeps the first host', () => {
    const first = hostWith({})
    installAppHost(first)
    expect(() => installAppHost(hostWith({}))).toThrow('App host already installed')
    expect(() => installAppHost(first)).toThrow('App host already installed')
    expect(getAppHost()).toBe(first)
  })

  test('installs with no window at all (a worker or a test)', () => {
    delete g.window
    const host = hostWith({})
    expect(() => installAppHost(host)).not.toThrow()
    expect(getAppHost()).toBe(host)
  })
})

describe('window.electronAPI', () => {
  test('is set to the host API when the page has none', () => {
    g.window = {}
    const api = { probe: true }
    installAppHost(hostWith(api))
    expect((g.window as { electronAPI?: unknown }).electronAPI).toBe(api)
  })

  test('is set when the property exists but holds nothing yet', () => {
    g.window = { electronAPI: undefined }
    const api = { probe: true }
    installAppHost(hostWith(api))
    expect((g.window as { electronAPI?: unknown }).electronAPI).toBe(api)
  })

  test('stays as it is, with no warning, when it already is the host API (the desktop preload)', () => {
    const api = { probe: true }
    const win = {}
    Object.defineProperty(win, 'electronAPI', { value: api, writable: false, configurable: false, enumerable: true })
    g.window = win
    const logger = recordingLogger()
    installAppHost(hostWith(api, logger))
    expect((g.window as { electronAPI?: unknown }).electronAPI).toBe(api)
    expect(logger.warnings).toEqual([])
  })

  test('a read-only property holding another API is not overwritten, and that is logged', () => {
    const preloadApi = { from: 'preload' }
    const win = {}
    Object.defineProperty(win, 'electronAPI', { value: preloadApi, writable: false, configurable: false, enumerable: true })
    g.window = win
    const logger = recordingLogger()
    expect(() => installAppHost(hostWith({ from: 'host' }, logger))).not.toThrow()
    expect((g.window as { electronAPI?: unknown }).electronAPI).toBe(preloadApi)
    expect(logger.warnings).toHaveLength(1)
    expect(String(logger.warnings[0]![0])).toContain('window.electronAPI was already set')
  })

  test('a writable property already set by the page is kept too (no silent swap)', () => {
    const pageApi = { from: 'page' }
    g.window = { electronAPI: pageApi }
    const logger = recordingLogger()
    installAppHost(hostWith({ from: 'host' }, logger))
    expect((g.window as { electronAPI?: unknown }).electronAPI).toBe(pageApi)
    expect(logger.warnings).toHaveLength(1)
  })
})

describe('useHostCapabilities', () => {
  test('returns the installed host capabilities: DESKTOP_CAPABILITIES on the desktop host', () => {
    installAppHost(hostWith({}))
    expect(useHostCapabilities()).toBe(DESKTOP_CAPABILITIES)
  })

  test('returns the test host capabilities on the test host', () => {
    installAppHost(createTestHost())
    expect(useHostCapabilities()).toBe(TEST_CAPABILITIES)
  })

  test('throws the clear error before a host is installed', () => {
    expect(() => useHostCapabilities()).toThrow('App host not installed')
  })
})

describe('useWorkspaceAccess (WEB-05)', () => {
  test('a host that gives no role (the desktop with a workspace of this computer) reads as the owner', () => {
    stubPlatform('MacIntel')
    g.window = { electronAPI: { probe: true } }
    const host = createDesktopHost()
    expect(host.workspaceAccess).toBeUndefined()
    installAppHost(host)
    expect(answerOf(useWorkspaceAccess)).toBe('owner')
    expect(answerOf(useSharedWorkspace)).toBe(false)
  })

  test.each(['owner', 'editor', 'viewer'] as const)('a host that gives %p is read as it is', (access) => {
    installAppHost({ ...hostWith({}), workspaceAccess: access })
    expect(answerOf(useWorkspaceAccess)).toBe(access)
  })

  test('the test host passes it on, and leaves it unset unless given', () => {
    expect('workspaceAccess' in createTestHost()).toBe(false)
    installAppHost(createTestHost({ workspaceAccess: 'viewer' }))
    expect(answerOf(useWorkspaceAccess)).toBe('viewer')
  })

  test('throws the clear error before a host is installed', () => {
    expect(() => answerOf(useWorkspaceAccess)).toThrow('App host not installed')
  })
})

describe('hostOffersMethod and hostShowsSavedFiles (code outside components)', () => {
  test('before a host is installed both answer true, as on the desktop', () => {
    expect(hostOffersMethod('savePdfFile')).toBe(true)
    expect(hostShowsSavedFiles()).toBe(true)
  })

  test('they follow the installed host: a hidden method, and no local folders (a browser download)', () => {
    installAppHost(createTestHost({ capabilities: { localFolders: false, isMethodAvailable: name => name !== 'savePdfFile' } }))
    expect(hostOffersMethod('savePdfFile')).toBe(false)
    expect(hostOffersMethod('saveTextFile')).toBe(true)
    expect(hostShowsSavedFiles()).toBe(false)
  })

  test('the desktop host offers every method and shows saved files', () => {
    installAppHost(hostWith({}))
    expect(hostOffersMethod('savePdfFile')).toBe(true)
    expect(hostShowsSavedFiles()).toBe(true)
  })
})

describe('capabilities', () => {
  test('the desktop offers everything and hides nothing but the live view of a cloud browser (WEB-08), a cloud workspace\'s screen (MCH-7) and phones (MCH-8), and its Docker and system packages (MCH-5)', () => {
    expect(DESKTOP_CAPABILITIES.kind).toBe('desktop')
    for (const flag of FLAGS) expect(DESKTOP_CAPABILITIES[flag]).toBe(true)
    expect(DESKTOP_CAPABILITIES.isMethodAvailable('setBackgroundSettings')).toBe(true)
    expect(DESKTOP_CAPABILITIES.isMethodAvailable('browserPane.dock')).toBe(true)
    expect([...CLOUD_LIVE_VIEW_METHODS].sort()).toEqual(['browserPane.frameAck', 'browserPane.input', 'browserPane.onFrame', 'browserPane.setViewSize', 'browserPane.unwatch', 'browserPane.watch', 'containers.addPackages', 'containers.onStateChanged', 'containers.removePackages', 'containers.reset', 'containers.resetPackages', 'containers.setOn', 'containers.state', 'phone.do', 'phone.frameAck', 'phone.input', 'phone.onFrame', 'phone.onStateChanged', 'phone.start', 'phone.state', 'phone.stop', 'phone.takeover', 'phone.unwatch', 'phone.watch', 'screen.copy', 'screen.frameAck', 'screen.input', 'screen.onFrame', 'screen.onStateChanged', 'screen.onThreadStateChanged', 'screen.setSize', 'screen.start', 'screen.state', 'screen.stop', 'screen.takeover', 'screen.unwatch', 'screen.watch'])
    for (const method of CLOUD_LIVE_VIEW_METHODS) expect(DESKTOP_CAPABILITIES.isMethodAvailable(method)).toBe(false)
    expect(DESKTOP_CAPABILITIES.isSettingsPageAvailable('app')).toBe(true)
    expect(Object.isFrozen(DESKTOP_CAPABILITIES)).toBe(true)
  })

  test('the test host has every desktop-only flag off and hides no method or page', () => {
    expect(TEST_CAPABILITIES.kind).toBe('test')
    for (const flag of FLAGS) expect(TEST_CAPABILITIES[flag]).toBe(false)
    expect(TEST_CAPABILITIES.isMethodAvailable('setBackgroundSettings')).toBe(true)
    expect(TEST_CAPABILITIES.isSettingsPageAvailable('app')).toBe(true)
    expect(Object.isFrozen(TEST_CAPABILITIES)).toBe(true)
  })

  test('the browser pages host (artifact pages opened in a browser) is web with every flag off', () => {
    expect(BROWSER_PAGE_CAPABILITIES.kind).toBe('web')
    for (const flag of FLAGS) expect(BROWSER_PAGE_CAPABILITIES[flag]).toBe(false)
    const host = createBrowserPageHost({} as ElectronAPI)
    expect(host.capabilities).toBe(BROWSER_PAGE_CAPABILITIES)
    expect(host.crash).toBe(NOOP_CRASH_REPORTER)
  })

  test('every flag of the type is listed here, so a new flag gets a value in each host', () => {
    const keys = (caps: HostCapabilities) => Object.keys(caps).filter(key => !['kind', 'providerHost', 'browserPageView', 'isMethodAvailable', 'isSettingsPageAvailable'].includes(key)).sort()
    expect(keys(DESKTOP_CAPABILITIES)).toEqual([...FLAGS].sort())
    expect(keys(TEST_CAPABILITIES)).toEqual([...FLAGS].sort())
    expect(keys(BROWSER_PAGE_CAPABILITIES)).toEqual([...FLAGS].sort())
  })

  test('providerHost is desktop in these hosts: the provider screens change nothing outside the web app (WEB-06)', () => {
    expect(DESKTOP_CAPABILITIES.providerHost).toBe('desktop')
    expect(TEST_CAPABILITIES.providerHost).toBe('desktop')
    expect(BROWSER_PAGE_CAPABILITIES.providerHost).toBe('desktop')
  })

  test('the Browser panel shows a native browser view in these hosts (WEB-08: only the web app streams one)', () => {
    expect(DESKTOP_CAPABILITIES.browserPageView).toBe('native')
    expect(TEST_CAPABILITIES.browserPageView).toBe('native')
    expect(BROWSER_PAGE_CAPABILITIES.browserPageView).toBe('native')
  })
})

describe('the desktop host', () => {
  test.each([
    ['Win32', 'win32'],
    ['MacIntel', 'posix'],
    ['Linux x86_64', 'posix'],
  ] as const)('navigator.platform %p gives filesPlatform %p', (platform, expected) => {
    stubPlatform(platform)
    expect(desktopFilesPlatform()).toBe(expected)
    g.window = { electronAPI: { probe: true } }
    expect(createDesktopHost().filesPlatform).toBe(expected)
  })

  test('with no navigator the files are posix', () => {
    // Bun has a navigator of its own (navigator.platform "Win32" on Windows), and an undefined
    // argument takes the default: take it away (restored after each test)
    delete g.navigator
    expect(desktopFilesPlatform()).toBe('posix')
  })

  test('uses the API the preload exposed, every capability and no hotkeyDefaults', () => {
    stubPlatform('MacIntel')
    const api = { probe: true }
    g.window = { electronAPI: api }
    const host = createDesktopHost()
    expect(host.api).toBe(api as unknown as ElectronAPI)
    // HND-05: they follow the window's workspace; with a local one (here no cloud workspace) every capability
    for (const flag of FLAGS) expect(host.capabilities[flag]).toBe(true)
    expect(host.capabilities.providerHost).toBe('desktop')
    expect('hotkeyDefaults' in host).toBe(false)
    expect(host.hotkeyDefaults).toBeUndefined()
  })

  test('throws a clear error when the preload exposed no API', () => {
    g.window = {}
    expect(() => createDesktopHost()).toThrow('The desktop preload did not expose window.electronAPI')
  })
})

describe('the test host', () => {
  test('is posix, sends nothing, and has no hotkeyDefaults unless given', () => {
    const host = createTestHost({ logger: createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} }) })
    expect(host.capabilities.kind).toBe('test')
    expect(host.filesPlatform).toBe('posix')
    expect(host.crash).toBe(NOOP_CRASH_REPORTER)
    expect('hotkeyDefaults' in host).toBe(false)
    expect(createTestHost({ hotkeyDefaults: { 'app.newChat': null } }).hotkeyDefaults).toEqual({ 'app.newChat': null })
  })

  test('takes capability overrides and keeps the rest', () => {
    const host = createTestHost({ capabilities: { appUpdates: true } })
    expect(host.capabilities.appUpdates).toBe(true)
    expect(host.capabilities.localFolders).toBe(false)
    expect(host.capabilities.kind).toBe('test')
    expect(Object.isFrozen(host.capabilities)).toBe(true)
  })

  test('answers its channels through the real client API, and logs a channel it has no answer for once', async () => {
    const warnings: unknown[][] = []
    const logger = { ...createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} }), warn: (...args: unknown[]) => { warnings.push(args) } }
    const host = createTestHost({ logger })
    expect(await host.api.getWindowWorkspace()).toBe('test-workspace')
    expect((await host.api.getWorkspaces()).map(w => w.id)).toEqual(['test-workspace'])
    expect(await host.api.getSessions()).toEqual([])
    expect(host.api.getRuntimeEnvironment()).toBe('web')

    expect(await host.api.getUnreadSummary()).toEqual({ totalUnreadSessions: 0, byWorkspace: {}, hasUnreadByWorkspace: {} })
    expect(host.rpc.unanswered()).toEqual([])

    expect(await host.api.listLabels('test-workspace')).toEqual([])
    expect(await (host.api.getSkillsPolicy as () => Promise<unknown>)()).toBeUndefined()
    expect(await (host.api.getSkillsPolicy as () => Promise<unknown>)()).toBeUndefined()
    expect(host.rpc.unanswered()).toEqual(['skills:getPolicy'])
    expect(warnings).toEqual([['[test-host] no answer for skills:getPolicy']])
  })

  test('copies a fixed answer for each call, so one caller cannot change another caller\'s data', async () => {
    const host = createTestHost()
    const first = await host.api.getWorkspaces()
    first[0]!.name = 'changed by a caller'
    expect((await host.api.getWorkspaces())[0]!.name).toBe('Test workspace')
  })

  test('answers new sessions with fresh ids and takes extra answers', async () => {
    const host = createTestHost({ answers: { 'labels:list': [{ id: 'bug', name: 'Bug' }] } })
    const a = await host.api.createSession('test-workspace')
    const b = await host.api.createSession('test-workspace')
    expect(a.id).not.toBe(b.id)
    expect(a.workspaceId).toBe('test-workspace')
    expect(await host.api.listLabels('test-workspace')).toEqual([{ id: 'bug', name: 'Bug' }] as never)
  })

  test('pushes events to the app as the server would', () => {
    const host = createTestHost()
    const seen: unknown[] = []
    const off = host.rpc.on('session:event', (...args) => { seen.push(args) })
    host.rpc.emit('session:event', { type: 'x' })
    off()
    host.rpc.emit('session:event', { type: 'y' })
    expect(seen).toEqual([[{ type: 'x' }]])
  })
})

describe('the desktop in a cloud workspace (HND-05)', () => {
  const CLOUD = { apiUrl: 'https://cloud.example', orgId: 'o', orgName: 'Acme', workspaceId: 'w' }

  test('with a local workspace the capabilities are the desktop ones', () => {
    const caps = createDesktopCapabilities(() => null)
    for (const flag of FLAGS) expect(caps[flag]).toBe(DESKTOP_CAPABILITIES[flag])
    expect(caps.providerHost).toBe('desktop')
    for (const method of Object.keys(CHANNEL_MAP)) expect([method, caps.isMethodAvailable(method as never)]).toEqual([method, DESKTOP_CAPABILITIES.isMethodAvailable(method as never)])
    expect(Object.isFrozen(caps)).toBe(true)
  })

  test('the hidden methods are derived from RUN-10\'s table: LOCAL_ONLY or offered on the runner', () => {
    let cloud: typeof CLOUD | null = CLOUD
    const caps = createDesktopCapabilities(() => cloud)
    const hidden: string[] = []
    for (const [method, entry] of Object.entries(CHANNEL_MAP)) {
      const offered = isLocalOnly(entry.channel) || isAvailableOnRunner(entry.channel)
      expect([method, isMethodOfferedInCloud(method as never)]).toEqual([method, offered])
      expect([method, caps.isMethodAvailable(method as never)]).toEqual([method, offered && !CLOUD_LIVE_VIEW_METHODS.has(method as never)])
      if (!offered) hidden.push(method)
    }
    expect(hidden.length).toBeGreaterThan(0)
    // A method the preload answers itself is not hidden
    expect(caps.isMethodAvailable('performOAuth')).toBe(true)
    // The flags about this computer are off and the agent runs in the cloud; they come back with a local workspace
    expect([caps.localFolders, caps.nativeDialogs, caps.languageServers, caps.debugger, caps.editorExtensions, caps.officeAddins, caps.computerUse, caps.localOAuthCallback]).toEqual(Array(8).fill(false))
    expect(caps.terminal).toBe(isAvailableOnRunner('terminal:open'))
    expect([caps.windowControls, caps.appUpdates, caps.osNotifications, caps.browserPane]).toEqual([true, true, true, true])
    expect(caps.providerHost).toBe('cloud')
    cloud = null
    expect(caps.localFolders).toBe(true)
    expect(caps.providerHost).toBe('desktop')
    expect(caps.isMethodAvailable(hidden[0] as never)).toBe(true)
  })

  test('createDesktopHost reads the window\'s cloud workspace from the preload', () => {
    let cloud: typeof CLOUD | null = null
    g.window = { electronAPI: { getActiveCloudWorkspace: () => cloud } }
    const host = createDesktopHost()
    expect(host.capabilities.providerHost).toBe('desktop')
    cloud = CLOUD
    expect(host.capabilities.providerHost).toBe('cloud')
    expect(host.capabilities.localFolders).toBe(false)
  })

  test('the person and their role follow the window: known in a cloud workspace, not in one on this computer', () => {
    let member: { id: string; role: 'owner' | 'editor' | 'viewer' } | null = null
    const callbacks: Array<() => void> = []
    g.window = {
      electronAPI: {
        getActiveCloudMember: () => member && { ...member },
        onActiveCloudWorkspaceChanged: (callback: () => void) => { callbacks.push(callback); return () => {} },
        onTransportConnectionStateChanged: (callback: () => void) => { callbacks.push(callback); callback(); return () => {} },
      },
    }
    const host = createDesktopHost()
    let told = 0
    const stop = host.onMemberChanged!(() => { told += 1 })
    const editorsOnly = Object.keys(CLOUD_CHANNELS).find(channel => !staysLocal(channel) && channelMinRole(channel) === 'editor')!
    const ofThisComputer = Object.keys(CLOUD_CHANNELS).find(channel => staysLocal(channel))!
    // A workspace on this computer: nobody else, every control
    expect([host.memberId, host.workspaceAccess]).toEqual([undefined, undefined])
    expect(hostRoleAllows(host, editorsOnly)).toBe(true)

    member = { id: 'vera', role: 'viewer' }
    for (const callback of callbacks) callback()
    expect([host.memberId, host.workspaceAccess, told]).toEqual(['vera', 'viewer', 1])
    expect(hostRoleAllows(host, editorsOnly)).toBe(false)
    expect(hostRoleAllows(host, ofThisComputer)).toBe(true)

    // Her role changed: told once, not again for the same person
    member = { id: 'vera', role: 'editor' }
    for (const callback of callbacks) callback()
    expect([host.workspaceAccess, told]).toEqual(['editor', 2])
    expect(hostRoleAllows(host, editorsOnly)).toBe(true)

    stop()
    member = null
    for (const callback of callbacks) callback()
    expect([host.memberId, host.workspaceAccess, told]).toEqual([undefined, undefined, 2])
  })
})
