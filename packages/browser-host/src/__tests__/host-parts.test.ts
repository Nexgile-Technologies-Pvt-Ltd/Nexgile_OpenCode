/**
 * RUN-06 milestone 2: the headless browser host's parts that need no Chromium — the Chromium
 * process (a fake launcher), profiles, uploads, the network check, emulation, the logs, the page
 * scripts — and that the package never reaches the desktop app or the platform's server code.
 */

import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, LaunchOptions } from 'playwright-core'
import { CRASH_LOOP, ChromiumHost, CrashLoopError, crashLoopMessage } from '../chromium'
import { chromeVersionOf, cdpEmulationOf } from '../emulation'
import {
  MAX_CONSOLE_LOG_ENTRIES,
  MAX_NETWORK_LOG_ENTRIES,
  desktopConsoleLevel,
  desktopResourceType,
  electronConsoleLevel,
  newInstance,
  notePageEvent,
  pageEventMark,
  pageEventsSince,
  pushConsole,
  pushNetwork,
  recordDiagnostic,
  scopeLogsToPage,
} from '../instances'
import { SILENT_LOG, hostForLog } from '../log'
import { LOOPBACK_ONLY_CHROMIUM_ARGS, NO_GATEWAY_MESSAGE, loopbackOnlyNetwork, noNetwork, schemeRefusal } from '../network'
import { CLIPBOARD_SCRIPT, POPUP_SCRIPT, syntaxErrorOf } from '../page-scripts'
import { FRAME_HOST_WAIT_MS, sendThroughNavigation } from '../cdp-send'
import { loadStorageState, mainProfileFile, memberFolderName, safeDownloadName, uniqueFilename, writeStorageState } from '../profiles'
import { checkUploadPaths } from '../uploads'

// -- A fake Chromium -------------------------------------------------------------

class FakeBrowser {
  private connected = true
  private readonly listeners: Array<() => void> = []
  closes = 0
  version(): string { return '158.0.8127.36' }
  isConnected(): boolean { return this.connected }
  once(event: string, listener: () => void): this {
    if (event === 'disconnected') this.listeners.push(listener)
    return this
  }
  async close(): Promise<void> {
    this.closes++
    this.crash()
  }
  /** Chromium went away. */
  crash(): void {
    if (!this.connected) return
    this.connected = false
    for (const listener of this.listeners.splice(0)) listener()
  }
}

function fakeLauncher() {
  const launched: FakeBrowser[] = []
  const options: LaunchOptions[] = []
  return {
    launched,
    options,
    launch: async (given: LaunchOptions) => {
      options.push(given)
      const browser = new FakeBrowser()
      launched.push(browser)
      return browser as unknown as Browser
    },
  }
}

describe('the Chromium process (RUN-06)', () => {
  test('starts sandboxed, headless, with the runner in charge of signals, the given flags and proxy', async () => {
    const fake = fakeLauncher()
    const host = new ChromiumHost({ log: SILENT_LOG, launch: fake.launch, args: ['--a'], proxy: { server: 'http://gateway:3128' }, executablePath: '/usr/local/bin/limit-run' })
    await host.get()
    expect(fake.options[0]).toEqual({
      headless: true,
      chromiumSandbox: true,
      handleSIGTERM: false,
      handleSIGINT: false,
      handleSIGHUP: false,
      executablePath: '/usr/local/bin/limit-run',
      args: ['--a'],
      proxy: { server: 'http://gateway:3128' },
    })
    expect(fake.options[0]!.args?.some(arg => /no-sandbox/.test(arg))).toBe(false)
  })

  test('two callers at once share one start; a running Chromium is reused', async () => {
    const fake = fakeLauncher()
    const host = new ChromiumHost({ log: SILENT_LOG, launch: fake.launch })
    const [a, b] = await Promise.all([host.get(), host.get()])
    expect(a).toBe(b)
    expect(await host.get()).toBe(a)
    expect(fake.launched).toHaveLength(1)
    expect(host.isRunning()).toBe(true)
  })

  test('closing on purpose is no crash; a crash is told, and the next call starts Chromium again', async () => {
    const fake = fakeLauncher()
    const lost: string[] = []
    const host = new ChromiumHost({ log: SILENT_LOG, launch: fake.launch, onLost: detail => lost.push(detail) })
    await host.get()
    await host.close('idle')
    expect(lost).toEqual([])
    expect(host.isRunning()).toBe(false)
    await host.get()
    fake.launched[1]!.crash()
    expect(lost).toEqual(['the browser process ended'])
    await host.get()
    expect(fake.launched).toHaveLength(3)
  })

  test(`more than ${CRASH_LOOP.crashes} crashes in ${CRASH_LOOP.windowMs / 60_000} minutes pause calls for ${CRASH_LOOP.pauseMs / 60_000} minutes`, async () => {
    const fake = fakeLauncher()
    let now = 1_000_000
    const lost: string[] = []
    const host = new ChromiumHost({ log: SILENT_LOG, launch: fake.launch, now: () => now, onLost: detail => lost.push(detail) })
    for (let crash = 0; crash < CRASH_LOOP.crashes; crash++) {
      await host.get()
      fake.launched.at(-1)!.crash()
      now += 60_000
    }
    // Three crashes: still allowed
    await host.get()
    fake.launched.at(-1)!.crash()
    expect(lost.at(-1)).toBe('the browser crashed again and calls are paused')
    expect(() => host.assertNotPaused()).toThrow(CrashLoopError)
    await expect(host.get()).rejects.toThrow(/crashed 4 times in 10 minutes, so browser calls are paused for 5 more minutes/)
    now += CRASH_LOOP.pauseMs - 60_000
    await expect(host.get()).rejects.toThrow(/paused for 1 more minute\./)
    now += 60_000
    await host.get()
    expect(host.isRunning()).toBe(true)
  })

  test('crashes spread over more than the window never pause', async () => {
    const fake = fakeLauncher()
    let now = 0
    const host = new ChromiumHost({ log: SILENT_LOG, launch: fake.launch, now: () => now })
    for (let crash = 0; crash < 10; crash++) {
      await host.get()
      fake.launched.at(-1)!.crash()
      now += CRASH_LOOP.windowMs / 3 + 1
    }
    await host.get()
    expect(host.isRunning()).toBe(true)
  })

  test('the pause message counts minutes up', () => {
    expect(crashLoopMessage(4, 600_000, 1_000 + 61_000, 1_000)).toContain('2 more minutes')
    expect(crashLoopMessage(4, 600_000, 2_000, 1_000)).toContain('1 more minute.')
  })
})

describe('profiles and downloads (RUN-06)', () => {
  test('a member\'s folder name never leaves the profiles folder or lands in another member\'s', () => {
    expect(memberFolderName('user_123')).toBe('user_123')
    for (const sub of ['..', '.', '../other', 'a/b', 'google-oauth2|123', 'workspace', 'sub-abc', '', 'x'.repeat(200)]) {
      const name = memberFolderName(sub)
      expect(name).toMatch(/^sub-[0-9a-f]{32}$/)
    }
    expect(memberFolderName('a/b')).not.toBe(memberFolderName('a|b'))
    expect(mainProfileFile('/cfg', null)).toBe('/cfg/browser/profiles/workspace/main/storage.json')
    expect(mainProfileFile('/cfg', 'alice')).toBe('/cfg/browser/profiles/alice/main/storage.json')
  })

  test('a profile is written owner-only and whole, read back, and a broken one starts empty', () => {
    const dir = mkdtempSync(join(tmpdir(), 'profiles-'))
    try {
      const file = join(dir, 'p', 'main', 'storage.json')
      const state = { cookies: [{ name: 'a', value: 'b', domain: 'x.test', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' as const }], origins: [] }
      writeStorageState(file, state)
      expect(statSync(file).mode & 0o777).toBe(0o600)
      expect(statSync(join(dir, 'p', 'main')).mode & 0o777).toBe(0o700)
      expect(readdirSync(join(dir, 'p', 'main'))).toEqual(['storage.json'])
      expect(loadStorageState(file, SILENT_LOG)).toEqual(state)
      writeFileSync(file, '{not json')
      const warnings: string[] = []
      expect(loadStorageState(file, { ...SILENT_LOG, warn: message => warnings.push(message) })).toBeUndefined()
      expect(warnings[0]).toContain('profile not loaded')
      expect(loadStorageState(join(dir, 'missing.json'), SILENT_LOG)).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a download\'s name is one safe file name, never replacing a file', () => {
    expect(safeDownloadName('../../etc/passwd')).toBe('passwd')
    expect(safeDownloadName('C:\\Users\\x\\report.pdf')).toBe('report.pdf')
    expect(safeDownloadName('.bashrc')).toBe('bashrc')
    expect(safeDownloadName('a\u0000b<c>.txt')).toBe('a_b_c_.txt')
    expect(safeDownloadName('...')).toBe('download')
    expect(safeDownloadName('')).toBe('download')
    const dir = mkdtempSync(join(tmpdir(), 'downloads-'))
    try {
      expect(uniqueFilename(dir, 'report.csv')).toBe('report.csv')
      writeFileSync(join(dir, 'report.csv'), '')
      expect(uniqueFilename(dir, 'report.csv')).toBe('report_1.csv')
      writeFileSync(join(dir, 'report_1.csv'), '')
      expect(uniqueFilename(dir, 'report.csv')).toBe('report_2.csv')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('which files a page may be given (RUN-06)', () => {
  const root = mkdtempSync(join(tmpdir(), 'uploads-'))
  const workspace = join(root, 'workspace')
  const configDir = join(root, 'config')
  mkdirSync(join(workspace, 'docs'), { recursive: true })
  mkdirSync(join(configDir, 'secrets'), { recursive: true })
  writeFileSync(join(workspace, 'docs', 'invoice.pdf'), 'pdf')
  writeFileSync(join(configDir, 'secrets', 'token'), 'secret')
  const rules = { allowedDirs: [workspace], configDir, workspaceRoot: workspace, engineDir: join(root, 'engine') }

  test('a workspace file is given', async () => {
    expect(await checkUploadPaths([join(workspace, 'docs', 'invoice.pdf')], rules)).toEqual([join(workspace, 'docs', 'invoice.pdf')])
  })

  test('the runner\'s own files never are, by name or through a link', async () => {
    for (const path of ['/proc/self/environ', '/proc/1/cmdline', '/sys/kernel/mm', '/run/nexgile/token', '/run/nexgile-bootstrap/key', join(root, 'engine', 'settings.json'), join(configDir, 'secrets', 'token')]) {
      await expect(checkUploadPaths([path], rules)).rejects.toThrow(`Access denied: ${path} is one of the runner's own files`)
    }
    symlinkSync('/proc/self/environ', join(workspace, 'innocent.txt'))
    await expect(checkUploadPaths([join(workspace, 'innocent.txt')], rules)).rejects.toThrow(/runner's own files/)
    symlinkSync(join(configDir, 'secrets', 'token'), join(workspace, 'token-link'))
    await expect(checkUploadPaths([join(workspace, 'token-link')], rules)).rejects.toThrow(/runner's own files/)
  })

  test('keys and credentials never are, wherever they are', async () => {
    for (const name of ['id_rsa', 'id_ed25519', '.netrc', '.git-credentials', '.npmrc', 'cert.p12', 'server.key']) {
      writeFileSync(join(workspace, name), 'x')
      await expect(checkUploadPaths([join(workspace, name)], rules)).rejects.toThrow(/Access denied/)
    }
    mkdirSync(join(workspace, '.aws'), { recursive: true })
    writeFileSync(join(workspace, '.aws', 'credentials'), 'x')
    await expect(checkUploadPaths([join(workspace, '.aws', 'credentials')], rules)).rejects.toThrow('is a key or credentials file')
    // server-core's own list
    writeFileSync(join(workspace, '.env'), 'x')
    await expect(checkUploadPaths([join(workspace, '.env')], rules)).rejects.toThrow(/Access denied/)
  })

  test('a folder, a missing file and a path outside the allowed folders are refused; one refusal gives nothing', async () => {
    await expect(checkUploadPaths([join(workspace, 'docs')], rules)).rejects.toThrow('is not a regular file')
    await expect(checkUploadPaths([join(workspace, 'nope.pdf')], rules)).rejects.toThrow('File not found')
    await expect(checkUploadPaths(['/etc/hostname'], rules)).rejects.toThrow(/Access denied/)
    await expect(checkUploadPaths(['relative.txt'], rules)).rejects.toThrow(/absolute/)
    await expect(checkUploadPaths([join(workspace, 'docs', 'invoice.pdf'), '/proc/self/environ'], rules)).rejects.toThrow(/runner's own files/)
  })
})

describe('the network check (RUN-06)', () => {
  test('only web pages and the empty page may be opened', () => {
    for (const address of ['file:///etc/passwd', 'data:text/html,hi', 'chrome://version', 'javascript:alert(1)', 'about:config', 'ftp://x.test/', 'view-source:http://x.test/']) {
      const refusal = schemeRefusal(new URL(address))
      expect(refusal).toMatchObject({ allowed: false, reason: 'scheme' })
    }
    expect(schemeRefusal(new URL('about:blank'))).toBeNull()
    expect(schemeRefusal(new URL('https://x.test/'))).toBeNull()
  })

  test('no gateway: nothing leaves, and the agent is told why', () => {
    expect(noNetwork().check(new URL('https://example.com/'))).toEqual({ allowed: false, reason: 'no_gateway', message: NO_GATEWAY_MESSAGE })
    expect(noNetwork().describe()).toBe('none')
  })

  test('test mode reaches 127.0.0.1 only, and Chromium itself resolves nothing else', () => {
    const network = loopbackOnlyNetwork()
    expect(network.check(new URL('http://127.0.0.1:8080/x')).allowed).toBe(true)
    for (const address of ['http://localhost:8080/', 'http://[::1]/', 'http://127.0.0.2/', 'https://example.com/', 'http://10.0.0.1/', 'http://169.254.169.254/latest/meta-data']) {
      expect(network.check(new URL(address)).allowed).toBe(false)
    }
    expect(network.chromiumArgs).toEqual([...LOOPBACK_ONLY_CHROMIUM_ARGS])
    expect(network.proxy).toBeUndefined()
  })

  test('a log line names a host, never a path or query', () => {
    expect(hostForLog('https://shop.test/account?token=abc')).toBe('https://shop.test')
    expect(hostForLog(undefined)).toBe('none')
    expect(hostForLog('not a url')).toBe('invalid')
  })
})

describe('emulation (RUN-06, BRW-10)', () => {
  test('the engine\'s Chrome version from its user agent', () => {
    expect(chromeVersionOf('Mozilla/5.0 HeadlessChrome/158.0.8127.36 Safari/537.36')).toBe('158.0.8127.36')
    expect(chromeVersionOf('Chrome/158.0.1')).toBe('158.0.1')
    expect(chromeVersionOf(undefined)).toBe('120.0.0.0')
  })

  test('desktop with nothing emulated sends no overrides', () => {
    expect(cdpEmulationOf({ device: null, media: {}, offline: false }, 'Chrome/158.0.8127.36')).toBeNull()
  })

  test('a phone is its whole screen at scale 1, with the device\'s Android user agent', () => {
    const emulation = cdpEmulationOf({ device: 'phone', media: {}, offline: false }, 'Chrome/158.0.8127.36')!
    expect(emulation.device).toMatchObject({ width: 412, height: 839, deviceScaleFactor: 2.625, mobile: true, scale: 1, touch: true, screenWidth: 412, screenHeight: 915 })
    expect(emulation.device!.userAgent).toContain('Android')
    expect(emulation.device!.userAgent).toContain('Chrome/158.0.8127.36')
    expect(emulation.device!.userAgentMetadata).toMatchObject({ platform: 'Android', mobile: true, model: 'Pixel 7' })
    const tablet = cdpEmulationOf({ device: 'tablet', media: {}, offline: false }, 'Chrome/158.0.8127.36')!
    expect(tablet.device!.userAgentMetadata!.mobile).toBe(false)
  })

  test('media features and offline', () => {
    const emulation = cdpEmulationOf({ device: null, media: { colorScheme: 'dark', media: 'print' } as never, offline: true }, undefined)!
    expect(emulation.offline).toBe(true)
    expect(emulation.media?.type).toBe('print')
    expect(emulation.media?.features).toEqual([{ name: 'prefers-color-scheme', value: 'dark' }])
  })
})

describe('the logs, as on desktop (RUN-06)', () => {
  const instance = () => newInstance({ id: 'b1', ownerSessionId: 's1', workspaceId: null, browserSession: 'main', member: null, now: 0, viewport: { width: 1280, height: 800 } })

  test('Playwright\'s words in the desktop\'s', () => {
    expect(desktopResourceType('document', true)).toBe('mainFrame')
    expect(desktopResourceType('document', false)).toBe('subFrame')
    expect(desktopResourceType('fetch', false)).toBe('xhr')
    expect(desktopResourceType('eventsource', false)).toBe('xhr')
    expect(desktopResourceType('websocket', false)).toBe('webSocket')
    expect(desktopResourceType('image', false)).toBe('image')
    expect(desktopResourceType('manifest', false)).toBe('other')
    expect(desktopResourceType('anything', false)).toBe('other')
    expect(['log', 'debug', 'info', 'warning', 'error', 'assert'].map(desktopConsoleLevel)).toEqual(['info', 'log', 'info', 'warn', 'error', 'error'])
    expect(['debug', 'log', 'warning', 'error'].map(electronConsoleLevel)).toEqual([0, 1, 2, 3])
  })

  test('the newest entries are kept, each request numbered once', () => {
    const record = instance()
    for (let i = 0; i < MAX_CONSOLE_LOG_ENTRIES + 10; i++) pushConsole(record, { timestamp: i, level: 'info', message: String(i) })
    expect(record.consoleLogs).toHaveLength(MAX_CONSOLE_LOG_ENTRIES)
    expect(record.consoleLogs[0]!.message).toBe('10')
    for (let i = 0; i < MAX_NETWORK_LOG_ENTRIES + 5; i++) pushNetwork(record, { timestamp: i, method: 'GET', url: `http://x/${i}`, status: 200, resourceType: 'xhr', ok: true })
    expect(record.networkLogs).toHaveLength(MAX_NETWORK_LOG_ENTRIES)
    const indexes = record.networkLogs.map(entry => entry.index!)
    expect(new Set(indexes).size).toBe(indexes.length)
  })

  test('another site\'s page starts its own logs; a request of the earlier site that ends later is not listed', () => {
    const record = instance()
    scopeLogsToPage(record, 'http://a.test', 0)
    pushNetwork(record, { timestamp: 10, method: 'GET', url: 'http://a.test/1', status: 200, resourceType: 'xhr', ok: true }, 10)
    pushConsole(record, { timestamp: 10, level: 'info', message: 'a' })
    scopeLogsToPage(record, 'http://a.test', 20)
    expect(record.networkLogs).toHaveLength(1)
    scopeLogsToPage(record, 'http://b.test', 30)
    expect(record.networkLogs).toHaveLength(0)
    expect(record.consoleLogs).toHaveLength(0)
    pushNetwork(record, { timestamp: 40, method: 'GET', url: 'http://a.test/late', status: 200, resourceType: 'xhr', ok: true }, 25)
    pushNetwork(record, { timestamp: 40, method: 'GET', url: 'http://b.test/1', status: 200, resourceType: 'xhr', ok: true }, 31)
    expect(record.networkLogs.map(entry => entry.url)).toEqual(['http://b.test/1'])
  })

  test('the browser\'s own icon request is listed, never counted against the page', () => {
    const record = instance()
    recordDiagnostic(record, { level: 'error', kind: 'request', text: 'GET /favicon.ico 404', url: 'http://a.test/favicon.ico', status: 404 })
    expect(record.diagnostics).toHaveLength(1)
    expect(record.pageHealth.take().failedRequests).toBe(0)
  })

  test('page events since a mark, each line once', () => {
    const record = instance()
    notePageEvent(record, 'before')
    const mark = pageEventMark()
    expect(pageEventsSince(record, mark)).toBeUndefined()
    notePageEvent(record, 'a popup')
    notePageEvent(record, 'a popup')
    notePageEvent(record, 'a dialog')
    expect(pageEventsSince(record, mark)).toBe('a popup\na dialog')
  })
})

describe('the page scripts (RUN-06)', () => {
  test('compile', () => {
    expect(syntaxErrorOf(CLIPBOARD_SCRIPT)).toBeNull()
    expect(syntaxErrorOf(POPUP_SCRIPT)).toBeNull()
  })

  test('the clipboard script never asks for the machine\'s clipboard', () => {
    expect(CLIPBOARD_SCRIPT).not.toMatch(/permissions|clipboard-read/)
  })
})

describe('the package stays on its side (RUN-06)', () => {
  const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })

  test('no source imports Electron, the desktop app or the platform\'s server packages', () => {
    const offenders = sources(join(import.meta.dir, '..')).flatMap((file) => {
      const specifiers = [...readFileSync(file, 'utf8').matchAll(/(?:from|import\(|require\()\s*['"]([^'"]+)['"]/g)].map(match => match[1]!)
      return specifiers
        .filter(specifier => /^electron($|\/)|^@nexgile\/(electron|web|cloud-runner|platform-api|db)($|\/)|(^|\/)apps\/|(^|\/)packages\/db($|\/)/.test(specifier))
        .map(specifier => `${file}: ${specifier}`)
    })
    expect(offenders).toEqual([])
  })

  test('Chromium is never started without its sandbox by the host', () => {
    const offenders = sources(join(import.meta.dir, '..')).filter(file => /no-sandbox|chromiumSandbox:\s*false/.test(readFileSync(file, 'utf8')))
    expect(offenders).toEqual([])
  })
})

describe('a CDP command while a navigation swaps the page\'s frame host', () => {
  const betweenHosts = () => new Error('Protocol error (Page.getNavigationHistory): Not attached to an active page')
  /** A session that answers "Not attached" `refusals` times, then answers. */
  const session = (refusals: number) => {
    const sent: string[] = []
    return {
      sent,
      send: async (method: string) => {
        sent.push(method)
        if (sent.length <= refusals) throw betweenHosts()
        return { currentIndex: 1 }
      },
    }
  }

  test('is sent again until the page has its frame host, then answers', async () => {
    const fake = session(3)
    expect(await sendThroughNavigation(fake, 'Page.getNavigationHistory')).toEqual({ currentIndex: 1 })
    expect(fake.sent).toEqual(Array(4).fill('Page.getNavigationHistory'))
  })

  test('gives Chromium\'s answer when the page never gets one, after the wait', async () => {
    let clock = 0
    const fake = session(Number.POSITIVE_INFINITY)
    const sleep = async (ms: number) => { clock += ms }
    await expect(sendThroughNavigation(fake, 'Runtime.evaluate', {}, { now: () => clock, sleep })).rejects.toThrow('Not attached to an active page')
    expect(clock).toBeGreaterThanOrEqual(FRAME_HOST_WAIT_MS)
    expect(fake.sent.length).toBe(FRAME_HOST_WAIT_MS / 10 + 1)
  })

  test('another error is not sent again', async () => {
    let sends = 0
    const fake = { send: async () => { sends++; throw new Error('Protocol error (Runtime.evaluate): Session closed') } }
    await expect(sendThroughNavigation(fake, 'Runtime.evaluate')).rejects.toThrow('Session closed')
    expect(sends).toBe(1)
  })
})
