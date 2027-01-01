/**
 * DSK-09: the download page (code.nexgile.com/download/) in a real browser.
 *
 * The site is built with the real command (`bun scripts/build-nexgile-site.ts <dir> --manifest <file>`), so the
 * page carries the plain list of one version, and a local server serves that folder as code.nexgile.com does.
 * The release lists the page's script reads (`/releases/latest/manifest.json`, then `/releases/beta/`) are
 * answered per test: a newer stable list, no stable release yet (404, or 403 from a host that does not list
 * its files), a server error, a broken file, and a list with hostile names.
 *
 * The visitor's system is set with an init script (navigator.platform, the user agent and its client hints),
 * as macOS, Windows, Linux and phone browsers report them. Each test checks that the page raised no
 * Content-Security-Policy violation. The accessibility scan (axe) runs in light and dark, and the keyboard
 * test walks every link with Tab.
 *
 * This file needs no Electron app; it only uses Playwright's Chromium.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join, normalize, sep } from 'node:path'
import { chromium, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { REPO_ROOT } from './support/app'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'

/** The version the page is built for, and the newer ones the release lists name. */
const BUILT = '0.15.11'
const STABLE = '0.16.0'
const CANDIDATE = '0.17.0-rc.1'

const KEYS = [
  'darwin-arm64', 'darwin-x64', 'win32-x64', 'win32-arm64',
  'linux-x64', 'linux-x64-deb', 'linux-x64-rpm', 'linux-x64-pacman',
  'linux-arm64', 'linux-arm64-deb', 'linux-arm64-rpm', 'linux-arm64-pacman',
] as const

function fileName(key: string): string {
  const [os, arch, format] = key.split('-')
  if (os === 'darwin') return `Nexgile-Code-${arch}.dmg`
  if (os === 'win32') return `Nexgile-Code-${arch}.exe`
  return `Nexgile-Code-${arch}.${format === 'deb' ? 'deb' : format === 'rpm' ? 'rpm' : format === 'pacman' ? 'pacman' : 'AppImage'}`
}

/** A release manifest as publish.ts writes it: every required build, with its size and checksum. */
function manifest(version: string, folder: string): { version: string; binaries: Record<string, unknown> } {
  const binaries: Record<string, unknown> = {}
  KEYS.forEach((key, index) => {
    const filename = fileName(key)
    binaries[key] = {
      url: `https://code.nexgile.com/releases/${folder}/${filename}`,
      filename,
      size: 100_000_000 + index * 1_000_000,
      sha256: (index.toString(16).padStart(2, '0')).repeat(32),
    }
  })
  return { version, binaries }
}

interface Answer { status: number; body?: string; type?: string }

interface SiteHost {
  origin: string
  /** Paths requested, in order */
  requests: string[]
  /** Answers for paths under /releases/, set per test; any other /releases/ path answers 404 */
  releases: Map<string, Answer>
  close(): Promise<void>
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.sh': 'text/plain; charset=utf-8',
  '.ps1': 'text/plain; charset=utf-8',
}

/** Serves the built site folder (a folder path serves its index.html) and the per-test release answers. */
async function serveSite(dir: string): Promise<SiteHost> {
  const requests: string[] = []
  const releases = new Map<string, Answer>()
  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://site').pathname)
    requests.push(path)
    if (path.startsWith('/releases/')) {
      const answer = releases.get(path) ?? { status: 404 }
      res.writeHead(answer.status, { 'content-type': answer.type ?? 'application/json' })
      res.end(answer.body ?? '')
      return
    }
    let file = normalize(join(dir, path))
    if (!file.startsWith(dir + sep) && file !== dir) {
      res.writeHead(403)
      res.end()
      return
    }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
    if (!existsSync(file)) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('not found')
      return
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    res.end(readFileSync(file))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    releases,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}

/** What a browser on this system reports. */
interface Visitor {
  userAgent: string
  platform: string
  /** navigator.userAgentData; absent in Safari and Firefox */
  hints?: { platform: string; mobile: boolean; architecture?: string; bitness?: string }
}

const CHROME = 'Chrome/131.0.0.0 Safari/537.36'
const VISITORS = {
  macAppleSilicon: {
    userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) ${CHROME}`,
    platform: 'MacIntel',
    hints: { platform: 'macOS', mobile: false, architecture: 'arm', bitness: '64' },
  },
  windowsX64: {
    userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ${CHROME}`,
    platform: 'Win32',
    hints: { platform: 'Windows', mobile: false, architecture: 'x86', bitness: '64' },
  },
  windowsArm: {
    userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ${CHROME}`,
    platform: 'Win32',
    hints: { platform: 'Windows', mobile: false, architecture: 'arm', bitness: '64' },
  },
  linuxX64Firefox: {
    userAgent: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
    platform: 'Linux x86_64',
  },
  linuxArm64: {
    userAgent: `Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) ${CHROME}`,
    platform: 'Linux aarch64',
    hints: { platform: 'Linux', mobile: false, architecture: 'arm', bitness: '64' },
  },
  windows32: {
    userAgent: `Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) ${CHROME}`,
    platform: 'Win32',
    hints: { platform: 'Windows', mobile: false, architecture: 'x86', bitness: '32' },
  },
  android: {
    userAgent: `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) ${CHROME.replace('Safari', 'Mobile Safari')}`,
    platform: 'Linux armv8l',
    hints: { platform: 'Android', mobile: true, architecture: '', bitness: '' },
  },
} satisfies Record<string, Visitor>

let siteDir: string
let host: SiteHost
let browser: Browser

test.beforeAll(async () => {
  const work = mkdtempSync(join(tmpdir(), 'nexgile-download-page-'))
  siteDir = join(work, 'site')
  const built = join(work, 'manifest.json')
  writeFileSync(built, JSON.stringify(manifest(BUILT, BUILT)))
  execFileSync('bun', ['scripts/build-nexgile-site.ts', siteDir, '--manifest', built], { cwd: REPO_ROOT, stdio: 'pipe' })
  host = await serveSite(siteDir)
  try {
    browser = await chromium.launch()
  } catch {
    browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })
  }
})

test.afterAll(async () => {
  await browser?.close()
  await host?.close()
  if (siteDir) rmSync(join(siteDir, '..'), { recursive: true, force: true })
})

test.beforeEach(() => {
  host.releases.clear()
  host.requests.length = 0
})

function answerJson(path: string, value: unknown): void {
  host.releases.set(path, { status: 200, body: JSON.stringify(value) })
}

/** Opens the download page as `visitor`; records CSP violations and page errors. */
async function openDownloadPage(visitor: Visitor, options: { javaScript?: boolean; colorScheme?: 'light' | 'dark'; width?: number } = {}): Promise<{ page: Page; context: BrowserContext; problems: () => Promise<string[]> }> {
  const context = await browser.newContext({
    userAgent: visitor.userAgent,
    javaScriptEnabled: options.javaScript ?? true,
    colorScheme: options.colorScheme ?? 'light',
    viewport: { width: options.width ?? 1100, height: 900 },
  })
  const errors: string[] = []
  if (options.javaScript !== false) {
    await context.addInitScript((v: Visitor) => {
      const violations: string[] = []
      ;(window as unknown as { __cspViolations: string[] }).__cspViolations = violations
      document.addEventListener('securitypolicyviolation', event => {
        violations.push(`${event.violatedDirective} ${event.blockedURI}`)
      })
      Object.defineProperty(Navigator.prototype, 'platform', { get: () => v.platform, configurable: true })
      const hints = v.hints
      Object.defineProperty(Navigator.prototype, 'userAgentData', {
        configurable: true,
        get: () => hints
          ? {
              platform: hints.platform,
              mobile: hints.mobile,
              brands: [],
              getHighEntropyValues: async () => ({ architecture: hints.architecture, bitness: hints.bitness }),
            }
          : undefined,
      })
    }, visitor)
  }
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(`page error: ${error.message}`))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  await page.goto(`${host.origin}/download/`)
  return {
    page,
    context,
    problems: async () => [
      ...errors,
      ...(options.javaScript === false ? [] : await page.evaluate(() => (window as unknown as { __cspViolations: string[] }).__cspViolations)),
    ],
  }
}

async function recommendedLinks(page: Page): Promise<{ text: string; href: string }[]> {
  return page.locator('#recommended a').evaluateAll(links => links.map(link => ({ text: link.textContent ?? '', href: link.getAttribute('href') ?? '' })))
}

async function listLinks(page: Page): Promise<string[]> {
  return page.locator('#download-list a').evaluateAll(links => links.map(link => link.getAttribute('href') ?? ''))
}

test.describe('Download page', () => {
  test('the program for the terminal is shown only while the newest release has one, and never first', async () => {
    const list = manifest(STABLE, 'latest')
    answerJson('/releases/latest/manifest.json', list)
    const { page, context, problems } = await openDownloadPage(VISITORS.linuxX64Firefox)
    await expect(page.locator('#download')).toHaveAttribute('data-loaded', 'true')
    await expect(page.locator('#terminal-program')).toBeHidden()

    list.binaries['terminal-linux-x64'] = { filename: 'nexgile-linux-x64.tar.gz', size: 359_440_522, sha256: 'c'.repeat(64) }
    answerJson('/releases/latest/manifest.json', list)
    await page.reload()
    await expect(page.locator('#terminal-program')).toBeVisible()
    await expect(page.locator('#terminal-program code').first()).toHaveText('nexgile')
    await expect(page.locator('#terminal-program pre')).toHaveText([/install-terminal\.sh \| sh/, /install-terminal\.ps1 \| iex/])
    await expect(page.locator('#download-list h3').last()).toHaveText('The program for the terminal')
    expect(await listLinks(page)).toContain('/releases/latest/nexgile-linux-x64.tar.gz')
    expect((await recommendedLinks(page)).map(link => link.href).filter(href => href.includes('/nexgile-'))).toEqual([])
    expect(await problems()).toEqual([])
    await context.close()
  })

  test('a Mac gets both Mac installers from the newest stable list, with how to tell the chip', async () => {
    answerJson('/releases/latest/manifest.json', manifest(STABLE, 'latest'))
    const { page, context, problems } = await openDownloadPage(VISITORS.macAppleSilicon)
    await expect(page.locator('#download')).toHaveAttribute('data-loaded', 'true')
    await expect(page.locator('#download-status')).toHaveText(`Version ${STABLE}.`)
    expect(await recommendedLinks(page)).toEqual([
      { text: 'Download for macOS, Apple silicon (.dmg)', href: '/releases/latest/Nexgile-Code-arm64.dmg' },
      { text: 'Download for macOS, Intel (.dmg)', href: '/releases/latest/Nexgile-Code-x64.dmg' },
    ])
    await expect(page.locator('#recommended .hint')).toContainText('About This Mac')
    // The full list is the newest one, every file in /releases/latest/, with sizes and checksums
    const links = await listLinks(page)
    expect(links).toHaveLength(12)
    expect(links.every(href => href.startsWith('/releases/latest/Nexgile-Code-'))).toBe(true)
    await expect(page.locator('#download-list .size').first()).toHaveText('100 MB')
    await expect(page.locator('#download-list .sha code').first()).toHaveText('00'.repeat(32))
    // The checksum files follow the list's folder
    expect(await page.locator('a[data-release-file]').evaluateAll(as => as.map(a => a.getAttribute('href')))).toEqual([
      '/releases/latest/SHA256SUMS', '/releases/latest/SHA256SUMS.asc', '/releases/latest/nexgile-code-release-key.asc',
    ])
    expect(host.requests).toContain('/releases/latest/manifest.json')
    expect(host.requests).not.toContain('/releases/beta/manifest.json')
    expect(await problems()).toEqual([])
    await context.close()
  })

  test('Windows gets its own processor\'s installer; Linux gets every package of its processor', async () => {
    answerJson('/releases/latest/manifest.json', manifest(STABLE, 'latest'))
    const cases: [Visitor, { text: string; href: string }[]][] = [
      [VISITORS.windowsX64, [{ text: 'Download for Windows x64 (.exe)', href: '/releases/latest/Nexgile-Code-x64.exe' }]],
      [VISITORS.windowsArm, [{ text: 'Download for Windows on Arm (.exe)', href: '/releases/latest/Nexgile-Code-arm64.exe' }]],
      [VISITORS.linuxX64Firefox, [
        { text: 'Download for Linux x64, .AppImage (any distribution)', href: '/releases/latest/Nexgile-Code-x64.AppImage' },
        { text: 'Download for Linux x64, .deb (Ubuntu, Debian, Linux Mint)', href: '/releases/latest/Nexgile-Code-x64.deb' },
        { text: 'Download for Linux x64, .rpm (Fedora, RHEL, openSUSE)', href: '/releases/latest/Nexgile-Code-x64.rpm' },
        { text: 'Download for Linux x64, .pacman (Arch Linux)', href: '/releases/latest/Nexgile-Code-x64.pacman' },
      ]],
      [VISITORS.linuxArm64, [
        { text: 'Download for Linux arm64, .AppImage (any distribution)', href: '/releases/latest/Nexgile-Code-arm64.AppImage' },
        { text: 'Download for Linux arm64, .deb (Ubuntu, Debian, Linux Mint)', href: '/releases/latest/Nexgile-Code-arm64.deb' },
        { text: 'Download for Linux arm64, .rpm (Fedora, RHEL, openSUSE)', href: '/releases/latest/Nexgile-Code-arm64.rpm' },
        { text: 'Download for Linux arm64, .pacman (Arch Linux)', href: '/releases/latest/Nexgile-Code-arm64.pacman' },
      ]],
    ]
    for (const [visitor, expected] of cases) {
      const { page, context, problems } = await openDownloadPage(visitor)
      await expect(page.locator('#download')).toHaveAttribute('data-loaded', 'true')
      expect({ ua: visitor.userAgent, links: await recommendedLinks(page) }).toEqual({ ua: visitor.userAgent, links: expected })
      await expect(page.locator('#recommended .hint')).toHaveCount(0)
      await expect(page.locator('#recommended .note')).toHaveCount(0)
      expect(await problems()).toEqual([])
      await context.close()
    }
  })

  test('a 32-bit PC and a phone get no installer, a note, and the full list', async () => {
    answerJson('/releases/latest/manifest.json', manifest(STABLE, 'latest'))
    for (const [visitor, note] of [
      [VISITORS.windows32, 'Nexgile Code is built for 64-bit processors (x64 and arm64) only. The full list is below.'],
      [VISITORS.android, 'Pick the file for your computer from the list below.'],
    ] as const) {
      const { page, context, problems } = await openDownloadPage(visitor)
      await expect(page.locator('#download')).toHaveAttribute('data-loaded', 'true')
      await expect(page.locator('#recommended')).toBeVisible()
      await expect(page.locator('#recommended .note')).toHaveText(note)
      expect(await recommendedLinks(page)).toEqual([])
      expect(await listLinks(page)).toHaveLength(12)
      expect(await problems()).toEqual([])
      await context.close()
    }
  })

  test('a stable list without this system\'s installer says so', async () => {
    const onlyMac = manifest(STABLE, 'latest')
    onlyMac.binaries = { 'darwin-arm64': onlyMac.binaries['darwin-arm64'], 'darwin-x64': onlyMac.binaries['darwin-x64'] }
    answerJson('/releases/latest/manifest.json', onlyMac)
    const { page, context, problems } = await openDownloadPage(VISITORS.windowsX64)
    await expect(page.locator('#download')).toHaveAttribute('data-loaded', 'true')
    await expect(page.locator('#recommended .note')).toContainText('This list has no installer for your system')
    expect(await recommendedLinks(page)).toEqual([])
    expect(await listLinks(page)).toEqual(['/releases/latest/Nexgile-Code-arm64.dmg', '/releases/latest/Nexgile-Code-x64.dmg'])
    expect(await problems()).toEqual([])
    await context.close()
  })

  for (const status of [404, 403]) {
    test(`before the first stable release (latest answers ${status}) the page offers the release candidates and says so`, async () => {
      host.releases.set('/releases/latest/manifest.json', { status, body: '<Error>denied</Error>', type: 'application/xml' })
      answerJson('/releases/beta/manifest.json', manifest(CANDIDATE, 'beta'))
      const { page, context, problems } = await openDownloadPage(VISITORS.windowsX64)
      await expect(page.locator('#download')).toHaveAttribute('data-loaded', 'true')
      await expect(page.locator('#download')).toHaveAttribute('data-folder', 'beta')
      await expect(page.locator('#download-status strong')).toHaveText('No stable release is published yet. These are release-candidate builds, for trying out before the first stable release.')
      await expect(page.locator('#download-status')).toContainText(`Version ${CANDIDATE}.`)
      expect(await recommendedLinks(page)).toEqual([{ text: 'Download for Windows x64 (.exe)', href: '/releases/beta/Nexgile-Code-x64.exe' }])
      expect((await listLinks(page)).every(href => href.startsWith('/releases/beta/'))).toBe(true)
      expect(await page.locator('a[data-release-file]').first().getAttribute('href')).toBe('/releases/beta/SHA256SUMS')
      expect(host.requests.filter(path => path.endsWith('manifest.json'))).toEqual(['/releases/latest/manifest.json', '/releases/beta/manifest.json'])
      // The failed request is the browser's own console line; the page itself raises nothing
      expect((await problems()).filter(line => !line.includes(`status of ${status}`))).toEqual([])
      await context.close()
    })
  }

  const failures: [string, () => void][] = [
    ['a server error', () => host.releases.set('/releases/latest/manifest.json', { status: 500 })],
    ['no list at all', () => undefined],
    ['a broken file', () => host.releases.set('/releases/latest/manifest.json', { status: 200, body: '{"version": "0.16.0", "binaries": ' })],
    ['a list with nothing it may link', () => answerJson('/releases/latest/manifest.json', { version: STABLE, binaries: { 'win32-x64': { filename: '../x.exe' } } })],
  ]
  for (const [what, arrange] of failures) {
    test(`with ${what} the page keeps the files it was built with, says so, and still recommends one`, async () => {
      arrange()
      const { page, context, problems } = await openDownloadPage(VISITORS.windowsX64)
      await expect(page.locator('#download')).toHaveAttribute('data-loaded', 'false')
      await expect(page.locator('#download-status')).toHaveText(`Could not load the newest list; showing the files of ${BUILT}.`)
      const links = await listLinks(page)
      expect(links).toHaveLength(12)
      expect(links.every(href => href.startsWith(`/releases/${BUILT}/`))).toBe(true)
      expect(await recommendedLinks(page)).toEqual([{ text: 'Download for Windows x64 (.exe)', href: `/releases/${BUILT}/Nexgile-Code-x64.exe` }])
      // The sizes and checksums of the build-time list are still there
      await expect(page.locator('#download-list .sha code').first()).toHaveText('00'.repeat(32))
      expect((await problems()).filter(line => !/status of (404|500)/.test(line))).toEqual([])
      await context.close()
    })
  }

  test('nothing in a hostile list becomes markup, runs, or links anywhere but its own release folder', async () => {
    const hostile = manifest(STABLE, 'latest')
    Object.assign(hostile.binaries, {
      'win32-x64': { filename: '<img src=x onerror="window.__pwned=1">.exe', size: 1 },
      'win32-arm64': { filename: '../../../evil.exe' },
      'darwin-arm64': { filename: 'https://evil.example/x.dmg' },
      'darwin-x64': { filename: 'Nexgile-Code-x64.dmg', size: '<b>big</b>', sha256: '<script>window.__pwned=2</script>' },
      '<script>window.__pwned=3</script>': { filename: 'Nexgile-Code-extra.zip' },
      'linux-x64': { filename: 'javascript:alert(1)' },
    })
    hostile.version = '<img src=x onerror="window.__pwned=4">'
    answerJson('/releases/latest/manifest.json', hostile)
    const { page, context, problems } = await openDownloadPage(VISITORS.windowsX64)
    await expect(page.locator('#download')).toHaveAttribute('data-loaded', 'true')
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined()
    await expect(page.locator('main img, main script, main b')).toHaveCount(0)
    const hrefs = await page.locator('main a[href]').evaluateAll(as => as.map(a => a.getAttribute('href') ?? ''))
    for (const href of hrefs) expect(href).toMatch(/^\/(releases\/latest\/[A-Za-z0-9._-]+|docs\/[a-z-]*\/?)$/)
    // The unsafe entries are left out; the unknown key with a safe name is listed under its file name
    const listed = await listLinks(page)
    expect(listed).not.toContain('/releases/latest/Nexgile-Code-x64.exe')
    expect(listed).toContain('/releases/latest/Nexgile-Code-extra.zip')
    expect(listed).toContain('/releases/latest/Nexgile-Code-x64.deb')
    // No version line from a value that is not a version
    await expect(page.locator('#download-status')).toHaveText('')
    // Windows x64 has no safe installer in this list, so none is recommended
    await expect(page.locator('#recommended .note')).toContainText('This list has no installer for your system')
    expect(await problems()).toEqual([])
    await context.close()
  })

  test('without JavaScript the page is the plain list it was built with, and requests no list', async () => {
    answerJson('/releases/latest/manifest.json', manifest(STABLE, 'latest'))
    const { page, context } = await openDownloadPage(VISITORS.windowsX64, { javaScript: false })
    await expect(page.getByRole('heading', { name: 'Download Nexgile Code' })).toBeVisible()
    await expect(page.locator('#download-status')).toHaveText(`Version ${BUILT}.`)
    await expect(page.locator('#recommended')).toBeHidden()
    const links = await listLinks(page)
    expect(links).toEqual(KEYS.map(key => `/releases/${BUILT}/${fileName(key)}`))
    await expect(page.getByRole('link', { name: 'Nexgile-Code-x64.exe' })).toBeVisible()
    await expect(page.locator('.fingerprint-missing, .fingerprint').first()).toBeVisible()
    expect(host.requests.filter(path => path.startsWith('/releases/'))).toEqual([])
    await context.close()
  })

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`the page passes the accessibility scan in ${colorScheme} mode, as loaded, as a release candidate and after a failure`, async () => {
      const states: [string, () => void][] = [
        ['stable', () => answerJson('/releases/latest/manifest.json', manifest(STABLE, 'latest'))],
        ['candidate', () => answerJson('/releases/beta/manifest.json', manifest(CANDIDATE, 'beta'))],
        ['failed', () => host.releases.set('/releases/latest/manifest.json', { status: 500 })],
      ]
      for (const [state, arrange] of states) {
        host.releases.clear()
        arrange()
        const { page, context } = await openDownloadPage(VISITORS.macAppleSilicon, { colorScheme })
        await expect(page.locator('#download')).toHaveAttribute('data-loaded', /true|false/)
        await expect(page.locator('#recommended')).toBeVisible()
        const violations = (await scanAccessibility(page)).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
        expect(formatViolations(violations), `${state}, ${colorScheme}`).toBe('')
        await context.close()
      }
      const context = await browser.newContext({ colorScheme })
      const root = await context.newPage()
      await root.goto(`${host.origin}/`)
      await expect(root.getByRole('link', { name: 'Download Nexgile Code' })).toHaveAttribute('href', '/download/')
      const violations = (await scanAccessibility(root)).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
      expect(formatViolations(violations), `root page, ${colorScheme}`).toBe('')
      await context.close()
    })
  }

  test('Tab reaches every link, the download links first, in the order they are shown, with a visible focus ring', async () => {
    answerJson('/releases/latest/manifest.json', manifest(STABLE, 'latest'))
    const { page, context, problems } = await openDownloadPage(VISITORS.macAppleSilicon)
    await expect(page.locator('#download')).toHaveAttribute('data-loaded', 'true')
    const inOrder = await page.locator('a[href]').evaluateAll(as => as.map(a => a.getAttribute('href') ?? ''))
    const focused: { href: string; top: number; outline: string }[] = []
    for (let i = 0; i < inOrder.length + 2; i++) {
      await page.keyboard.press('Tab')
      const now = await page.evaluate(() => {
        const active = document.activeElement
        if (!(active instanceof HTMLAnchorElement)) return null
        return { href: active.getAttribute('href') ?? '', top: active.getBoundingClientRect().top + window.scrollY, outline: getComputedStyle(active).outlineStyle }
      })
      if (!now) break
      focused.push(now)
    }
    expect(focused.map(f => f.href)).toEqual(inOrder)
    // Visual order: each link is at or below the one before it
    for (let i = 1; i < focused.length; i++) expect(focused[i]!.top).toBeGreaterThanOrEqual(focused[i - 1]!.top - 1)
    expect(focused.every(f => f.outline !== 'none')).toBe(true)
    // After the home link, the recommended downloads come first, then every file of the full list
    expect(focused.slice(1, 3).map(f => f.href)).toEqual(['/releases/latest/Nexgile-Code-arm64.dmg', '/releases/latest/Nexgile-Code-x64.dmg'])
    expect(focused.map(f => f.href)).toEqual(expect.arrayContaining(await listLinks(page)))
    expect(await problems()).toEqual([])
    // Enter on a focused download link starts that download
    await page.locator('#recommended a').first().focus()
    const [request] = await Promise.all([
      page.waitForRequest(req => req.url().endsWith('/releases/latest/Nexgile-Code-arm64.dmg')),
      page.keyboard.press('Enter'),
    ])
    expect(request.url()).toBe(`${host.origin}/releases/latest/Nexgile-Code-arm64.dmg`)
    await context.close()
  })

  test('at phone width nothing scrolls sideways', async () => {
    answerJson('/releases/latest/manifest.json', manifest(STABLE, 'latest'))
    const { page, context } = await openDownloadPage(VISITORS.android, { width: 360 })
    await expect(page.locator('#download')).toHaveAttribute('data-loaded', 'true')
    const widths = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }))
    expect(widths.scroll).toBeLessThanOrEqual(widths.client)
    await context.close()
  })

  test('the help links on the page open the built install guide and Get help pages', async () => {
    const { page, context } = await openDownloadPage(VISITORS.linuxX64Firefox, { javaScript: false })
    await page.getByRole('link', { name: 'Install guide' }).click()
    await expect(page).toHaveURL(`${host.origin}/docs/installing/`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Installing Nexgile Code')
    await page.goto(`${host.origin}/download/`)
    await page.getByRole('link', { name: 'Get help' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Get help')
    await context.close()
  })
})
