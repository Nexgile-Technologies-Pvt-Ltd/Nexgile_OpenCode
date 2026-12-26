/**
 * RUN-06 milestone 2: the headless browser host's parts that need no Chromium — the Chromium
 * process (a fake launcher), uploads, emulation, the logs, the page scripts and CDP commands sent
 * through a navigation. The site rules, the network check, profiles and the package's imports have
 * files of their own (site-policy, network, profiles and no-electron .test.ts).
 */

import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, LaunchOptions } from 'playwright-core'
import { bundledChromiumVersion, CRASH_LOOP, ChromiumHost, CrashLoopError, crashLoopMessage } from '../chromium'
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
import { SILENT_LOG } from '../log'
import { CLIPBOARD_SCRIPT, POPUP_SCRIPT, syntaxErrorOf } from '../page-scripts'
import { FRAME_HOST_WAIT_MS, sendThroughNavigation } from '../cdp-send'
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

  test.skipIf(!globalThis.Bun || process.platform === 'win32')('under Bun, an ended child\'s extra pipes never close a later socket (keepBunChildPipes)', () => {
    // Bun 1.3.10 closes an ended child's fd 3 and up again when it collects the child, and a listener that
    // took the number goes with it. In a process of its own (bun test collects on another schedule)
    const run = (mode: 'keep' | 'bare') => {
      const result = spawnSync(process.execPath, [join(import.meta.dir, 'fixtures', 'child-pipes.ts'), mode], { encoding: 'utf8', timeout: 30_000 })
      expect(result.status).toBe(0)
      return JSON.parse(result.stdout.trim().split('\n').at(-1)!) as { kept: number; listeners: number; closed: number }
    }
    // As ChromiumHost starts Chromium: the four with extra pipes kept, the plain one not, no listener lost
    expect(run('keep')).toEqual({ kept: 4, listeners: 16, closed: 0 })
    // The control: without it Bun closes some. When Bun collects the ended children depends on the machine's load,
    // so a busy machine gets up to three tries before the control counts as not shown
    let bare = run('bare')
    for (let attempt = 1; attempt < 3 && bare.closed === 0; attempt++) bare = run('bare')
    expect(bare.kept).toBe(0)
    if (Bun.version === '1.3.10') expect(bare.closed).toBeGreaterThan(0)
    else console.log(`[browser-host] Bun ${Bun.version} without keepBunChildPipes: ${bare.closed} of ${bare.listeners} listeners closed (1.3.10 closes 2)`)
  })

  test('ChromiumHost keeps Bun\'s children\'s pipes from its first start (keepBunChildPipes)', () => {
    new ChromiumHost({ log: SILENT_LOG, launch: fakeLauncher().launch })
    const childProcess = createRequire(import.meta.url)('node:child_process') as typeof import('node:child_process')
    expect(childProcess.spawn.name).toBe(globalThis.Bun ? 'spawnKeepingPipes' : 'spawn')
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

  test('RUN-18: its version is the running Chromium\'s, else the one Playwright installs, without starting it', async () => {
    const fake = fakeLauncher()
    const host = new ChromiumHost({ log: SILENT_LOG, launch: fake.launch })
    const bundled = bundledChromiumVersion()
    expect(bundled).toMatch(/^\d+\.\d+\.\d+\.\d+$/)
    expect(host.version()).toBe(bundled)
    expect(fake.launched).toHaveLength(0)
    await host.get()
    expect(host.version()).toBe('158.0.8127.36')
    fake.launched[0]!.crash()
    expect(host.version()).toBe(bundled)
  })

  test('the pause message counts minutes up', () => {
    expect(crashLoopMessage(4, 600_000, 1_000 + 61_000, 1_000)).toContain('2 more minutes')
    expect(crashLoopMessage(4, 600_000, 2_000, 1_000)).toContain('1 more minute.')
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
    // A link to /proc, which exists only on Linux (the runner image)
    if (process.platform === 'linux') {
      symlinkSync('/proc/self/environ', join(workspace, 'innocent.txt'))
      await expect(checkUploadPaths([join(workspace, 'innocent.txt')], rules)).rejects.toThrow(/runner's own files/)
    }
    symlinkSync(join(configDir, 'secrets', 'token'), join(workspace, 'token-link'))
    await expect(checkUploadPaths([join(workspace, 'token-link')], rules)).rejects.toThrow(/runner's own files/)
    // The config folder named through a link (DSK-12: on macOS every temp folder is one): the real path of the
    // link is still inside it
    symlinkSync(configDir, join(root, 'config-link'))
    await expect(checkUploadPaths([join(workspace, 'token-link')], { ...rules, configDir: join(root, 'config-link') })).rejects.toThrow(/runner's own files/)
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
  const instance = () => newInstance({ id: 'b1', ownerSessionId: 's1', workspaceId: null, browserSession: 'main', member: null, savedProfile: true, now: 0, viewport: { width: 1280, height: 800 } })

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
