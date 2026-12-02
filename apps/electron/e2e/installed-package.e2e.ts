/**
 * Issue #88: the installed package works, not just the development build.
 *
 * Runs only against an installed app:
 *
 *   NEXGILE_E2E_APP_EXECUTABLE=/opt/nexgile-code/nexgile-code \
 *   NEXGILE_E2E_PACKAGE_TYPE=deb \
 *   xvfb-run -a bun run test:e2e installed-package
 *
 * Checks the app is the packaged build for this machine's architecture, knows
 * which package format it was installed from (so updates keep that format), and
 * that a chat works end to end through the bundled Bun, Pi agent server and
 * network interceptor. With DEEPSEEK_API_KEY set the chat goes to DeepSeek,
 * otherwise to a local fake model. Nothing may be written inside the install
 * folder, which is read-only for users of a .deb/.rpm/.pacman or a Windows
 * all-users install.
 *
 * The first test also measures the installed app's cold start (a fresh profile, up to its first
 * window) and attaches it as `packaged-start.json` (DSK-10); with NEXGILE_PACKAGED_START_REPORT set
 * it writes the same JSON to that file, which scripts/perf-report.ts shows in the job summary.
 * It has no budget until three releases have numbers (docs/quality.md "Trend report").
 *
 * With NEXGILE_E2E_UPDATE_DIR (a folder holding a newer build's installers and its
 * feeds, laid out like releases/latest/) and NEXGILE_E2E_UPDATE_VERSION, it also updates the installed
 * app from a local release server: the app must download the file of its own
 * package format and install it. NEXGILE_E2E_PACKAGE_TYPE names the format:
 * deb, rpm or pacman (installed with the package manager: run as root, or with
 * sudo/pkexec available; DSK-03), mac-zip (the app in ~/Applications, updated from
 * latest-mac.yml's zip) or nsis (a Windows install, updated from latest.yml's
 * installer) (DSK-05).
 *
 * DSK-05 (.github/workflows/update-e2e.yml, signed builds on macOS and Windows):
 * - NEXGILE_E2E_UPDATE_CHECKS=1 also checks, on the installed version A, that a download failing its
 *   checksum is refused, an unreachable release server is an error and a download cut off half-way installs
 *   nothing (A after a restart), then that the chat made on A is still there on B and a new message goes
 *   through the same endpoint without asking for the key.
 * - NEXGILE_E2E_EXPECT_PUBLISHER_CHECK=1 (a signed Windows build) expects electron-updater's publisher check in
 *   main.log ("Verifying signature"); the updater's lines of main.log are attached to every update test.
 * - NEXGILE_E2E_UPDATE_EXPECT=refused-publisher runs only the DSK-05 refusal test: the installed app expects another
 *   publisher than the one that signed the update, so the update is refused.
 *
 * DSK-15: the update folder also holds SHA256SUMS and SHA256SUMS.sig, served from releases/latest/ and
 * releases/<version>/; the app checks the download against them before it can be installed, and main.log must say the
 * check passed. The update test also sets NEXGILE_UPDATE_URL to an http: host, which the installed app must ignore
 * (and name in main.log), or it could not update from the local server.
 * - NEXGILE_E2E_UPDATE_EXPECT=refused-signature runs only the DSK-15 refusal test: the installed app holds none of the
 *   keys the update's list is signed with (a Release run's build against a test build B), so it must download the
 *   update, refuse it, delete it and stay on its version (Linux and Windows; macOS's Squirrel.Mac takes the update
 *   before the check ends, and its code signature is what protects it). refused-hash runs the same test for a package
 *   changed after its list was signed, with its feed's sha512 changed to match (what someone who can change the release
 *   host's files could do): electron-updater accepts the download and the app's check refuses it.
 */
import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { basename, dirname, join } from 'node:path'
import type { Page, TestInfo } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { INSTALLED_APP } from './support/app'
import { setUpCustomEndpoint, sendMessage } from './support/custom-endpoint'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { openSettingsPage } from './support/settings-dialog'
import { transcriptMessage } from './support/setup'

test.skip(!INSTALLED_APP, 'Set NEXGILE_E2E_APP_EXECUTABLE to the installed app to run these tests')

/** Every file under `dir` with its modification time. */
function snapshot(dir: string): Map<string, number> {
  const out = new Map<string, number>()
  const walk = (d: string) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) out.set(full, statSync(full).mtimeMs)
    }
  }
  walk(dir)
  return out
}

let llm: FakeLlmServer | null = null
test.afterEach(async () => { await llm?.close(); llm = null })

test('the installed package is the packaged app for this machine and knows its format', async ({ launch }, testInfo) => {
  // Cold start: this test's profile is new, so this is the app's first start in it.
  const started = performance.now()
  const { app, pageErrors } = await launch()
  const packagedColdStartMs = Math.round(performance.now() - started)
  const startReport = JSON.stringify({ platform: process.platform, arch: process.arch, packageType: process.env.NEXGILE_E2E_PACKAGE_TYPE ?? null, metrics: { packagedColdStartMs }, budgets: {} }, null, 2)
  console.log(`Installed app cold start to first window: ${packagedColdStartMs} ms`)
  await testInfo.attach('packaged-start.json', { body: startReport, contentType: 'application/json' })
  if (process.env.NEXGILE_PACKAGED_START_REPORT) writeFileSync(process.env.NEXGILE_PACKAGED_START_REPORT, startReport)

  const info = await app.evaluate(({ app }) => ({
    isPackaged: app.isPackaged,
    version: app.getVersion(),
    arch: process.arch,
    exe: process.execPath,
    resourcesPath: process.resourcesPath,
  }))
  expect(info.isPackaged).toBe(true)
  expect(info.exe).toBe(INSTALLED_APP)
  expect(info.arch).toBe(process.arch)
  const pkg = JSON.parse(readFileSync(join(info.resourcesPath, 'app', 'package.json'), 'utf-8')) as { version: string }
  expect(info.version).toBe(pkg.version)

  const expectedType = process.env.NEXGILE_E2E_PACKAGE_TYPE
  if (expectedType && expectedType !== 'mac-zip' && expectedType !== 'nsis') {
    // electron-updater reads this to update a Linux install with the same package manager
    expect(readFileSync(join(info.resourcesPath, 'package-type'), 'utf-8').trim()).toBe(expectedType)
  }
  const updateConfig = readFileSync(join(info.resourcesPath, 'app-update.yml'), 'utf-8')
  expect(updateConfig).toContain('url: https://code.nexgile.com/releases/latest')
  expect(pageErrors).toEqual([])
})

test('chats through the installed app without writing into the install folder', async ({ launch }) => {
  const installDir = dirname(INSTALLED_APP!)
  const before = snapshot(installDir)

  const { window, pageErrors } = await launch()
  const deepseek = process.env.DEEPSEEK_API_KEY?.trim()
  const expected = 'INSTALLED-PACKAGE-OK'
  if (deepseek) {
    await setUpCustomEndpoint(window, 'https://api.deepseek.com/v1', 'deepseek-chat', deepseek)
  } else {
    llm = await startFakeLlmServer({ reply: expected, model: 'fake-model' })
    await setUpCustomEndpoint(window, llm.baseUrl)
  }

  await sendMessage(window, `Reply with exactly ${expected} and nothing else.`)
  await expect(window.getByRole('paragraph').filter({ hasText: new RegExp(`^${expected}\\.?$`) }).first()).toBeVisible({ timeout: 120_000 })
  expect(pageErrors).toEqual([])

  const after = snapshot(installDir)
  const changed = [...after].filter(([file, mtime]) => before.get(file) !== mtime).map(([file]) => file)
  expect(changed).toEqual([])
})


// ─── Updates: Linux packages (DSK-03), the macOS zip and the Windows installer (DSK-05) ──────────

const UPDATE_DIR = process.env.NEXGILE_E2E_UPDATE_DIR?.trim()
const UPDATE_VERSION = process.env.NEXGILE_E2E_UPDATE_VERSION?.trim()
const PACKAGE_TYPE = process.env.NEXGILE_E2E_PACKAGE_TYPE?.trim()
/**
 * DSK-05 (update-e2e.yml): before updating, the installed app refuses a download that fails its checksum, reports an
 * unreachable release server as an error and survives a download cut off half-way; it chats before the update, and
 * after it the chat is still there and a new message goes through the same endpoint.
 */
const UPDATE_CHECKS = process.env.NEXGILE_E2E_UPDATE_CHECKS === '1'
/** DSK-05: the installed app expects another publisher than the one that signed the update (Windows), so it refuses it. */
const EXPECT_REFUSED_PUBLISHER = process.env.NEXGILE_E2E_UPDATE_EXPECT === 'refused-publisher'
/** DSK-05: the installed app has a publisherName (a signed Windows build), so the updater log shows the check. */
const EXPECT_PUBLISHER_CHECK = process.env.NEXGILE_E2E_EXPECT_PUBLISHER_CHECK === '1'
/** DSK-15: why the installed app must refuse the update: its list is signed with a key it does not hold, or the package
 * no longer matches its signed list. */
const REFUSED_CHECK_REASONS: Record<string, string> = { 'refused-signature': 'signature-invalid', 'refused-hash': 'hash-mismatch' }
const EXPECT_REFUSED_CHECK = REFUSED_CHECK_REASONS[process.env.NEXGILE_E2E_UPDATE_EXPECT ?? '']
/** DSK-15: an http: update host that is not this computer: the installed app must ignore it (never resolves). */
const IGNORED_UPDATE_URL = 'http://update-host.invalid/releases'

const API_KEY = 'sk-e2e-test-key'
const PROMPT_ON_A = 'This message was sent before the update.'
const ANSWER_ON_A = 'ANSWERED-BEFORE-THE-UPDATE'
const PROMPT_ON_B = 'This message was sent after the update.'
const ANSWER_ON_B = 'ANSWERED-AFTER-THE-UPDATE'

/** Version of the installed nexgile-code package, from the system package database. */
function installedPackageVersion(type: string): string {
  switch (type) {
    case 'deb': return execFileSync('dpkg-query', ['-W', '-f=${Version}', 'nexgile-code'], { encoding: 'utf-8' }).trim()
    case 'rpm': return execFileSync('rpm', ['-q', '--qf', '%{VERSION}', 'nexgile-code'], { encoding: 'utf-8' }).trim()
    case 'pacman': return execFileSync('pacman', ['-Q', 'nexgile-code'], { encoding: 'utf-8' }).trim().split(' ')[1]!.replace(/-\d+$/, '')
    default: throw new Error(`Unknown package type ${type}`)
  }
}

/**
 * `version` as the package manager shows it: electron-builder writes a prerelease
 * dash as `~` into a .deb or .rpm and as `_` into a .pacman (LinuxTargetHelper
 * getSanitizedVersion), so 0.15.12-test.7 is installed as 0.15.12~test.7.
 */
function packageManagerVersion(version: string, type: string): string {
  return version.replace(/-/g, type === 'pacman' ? '_' : '~')
}

/** macOS: CFBundleShortVersionString of the installed bundle (electron-builder writes the full version there). */
function bundleVersion(): string {
  const plist = join(dirname(dirname(INSTALLED_APP!)), 'Info.plist')
  return execFileSync('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', plist], { encoding: 'utf-8' }).trim()
}

/**
 * Windows: DisplayVersion of the uninstall entry of this install (the NSIS installer writes `${VERSION}` there,
 * under HKCU for a per-user install), else the executable's product version.
 */
function windowsInstalledVersion(): string {
  const script = [
    "$dir = $env:NEXGILE_E2E_INSTALL_DIR.TrimEnd('\\')",
    "$keys = @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')",
    "$entries = @(Get-ItemProperty -Path $keys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'Nexgile Code*' })",
    "$own = @($entries | Where-Object { $_.InstallLocation -and ($_.InstallLocation.Trim('\"').TrimEnd('\\') -ieq $dir) })",
    '$entry = if ($own.Count) { $own[0] } elseif ($entries.Count) { $entries[0] } else { $null }',
    'if ($entry -and $entry.DisplayVersion) { $entry.DisplayVersion } else { (Get-Item -LiteralPath $env:NEXGILE_E2E_APP_EXECUTABLE).VersionInfo.ProductVersion }',
  ].join('; ')
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf-8',
    env: { ...process.env, NEXGILE_E2E_INSTALL_DIR: dirname(INSTALLED_APP!) },
  }).trim()
}

/** What an install of one package format reads and downloads, and how it reports its version. */
interface PackageUpdate {
  /** The feed this architecture reads in releases/latest/. */
  feed: string
  /** The one installer it may download. */
  installer: string
  /** The installed version, as the system reports it. */
  installedVersion(): string
  /** `version` in the form installedVersion() gives it. */
  shown(version: string): string
}

const LINUX_PACKAGE_TYPES = ['deb', 'rpm', 'pacman']

function packageUpdate(type: string): PackageUpdate {
  const arch = process.arch
  if (LINUX_PACKAGE_TYPES.includes(type)) {
    return {
      feed: arch === 'x64' ? 'latest-linux.yml' : `latest-linux-${arch}.yml`,
      installer: `Nexgile-Code-${arch}.${type}`,
      installedVersion: () => installedPackageVersion(type),
      shown: version => packageManagerVersion(version, type),
    }
  }
  // macOS updates from the zip (Squirrel.Mac swaps the bundle), never the .dmg
  if (type === 'mac-zip') return { feed: 'latest-mac.yml', installer: `Nexgile-Code-${arch}.zip`, installedVersion: bundleVersion, shown: v => v }
  // Windows runs the NSIS installer of its own architecture, in the install mode it was installed with
  if (type === 'nsis') return { feed: 'latest.yml', installer: `Nexgile-Code-${arch}.exe`, installedVersion: windowsInstalledVersion, shown: v => v }
  throw new Error(`Unknown package type ${type}: deb, rpm, pacman, mac-zip or nsis`)
}

/** The installed version, or why it could not be read (a package manager or installer may be half-way). */
function installedVersionNow(pkg: PackageUpdate): string {
  try {
    return pkg.installedVersion()
  } catch (error) {
    return `unreadable: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`
  }
}

/** How the release server answers a download of the installer. */
type ServeMode = 'whole' | 'corrupt' | 'cut'

interface UpdateServer {
  url: string
  /** Paths requested so far (without query strings). */
  requests: string[]
  /** How each download of the installer was answered. */
  installerServes: ServeMode[]
  /** whole; corrupt: one byte changed (same size, wrong sha512); cut: the connection drops after half of it. */
  mode: ServeMode
  /** Stop answering: the release host is unreachable. */
  stop(): Promise<void>
  /** Answer again, on the same port. */
  start(): Promise<void>
}

/**
 * A local stand-in for code.nexgile.com: releases/latest/ and releases/<version>/ (where the app reads the signed
 * SHA256SUMS of the version it installs, DSK-15) serve `dir`.
 */
async function startUpdateServer(dir: string, installer: string, version: string): Promise<UpdateServer> {
  let http: Server | null = null
  let port = 0
  const folders = ['/releases/latest/', `/releases/${version}/`]
  const handle = (req: IncomingMessage, res: ServerResponse) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]!)
    server.requests.push(path)
    const folder = folders.find(prefix => path.startsWith(prefix))
    const name = folder ? path.slice(folder.length) : ''
    const file = name && !/[\\/]/.test(name) ? join(dir, name) : ''
    let size = 0
    try { size = file ? statSync(file).size : 0 } catch { size = 0 }
    if (!size) { res.writeHead(404); res.end('not found'); return }
    const mode: ServeMode = name === installer ? server.mode : 'whole'
    if (name === installer) server.installerServes.push(mode)
    res.writeHead(200, { 'content-length': String(size) })
    if (mode === 'corrupt') {
      const data = readFileSync(file)
      data[data.length - 2] = data[data.length - 2]! ^ 0x01
      res.end(data)
    } else if (mode === 'cut') {
      // The connection drops half-way, as on a train or a flaky Wi-Fi
      const half = createReadStream(file, { end: Math.floor(size / 2) - 1 })
      half.on('end', () => setTimeout(() => res.socket?.destroy(), 100))
      half.pipe(res, { end: false })
    } else {
      createReadStream(file).pipe(res)
    }
  }
  const server: UpdateServer = {
    url: '',
    requests: [],
    installerServes: [],
    mode: 'whole',
    stop: () => new Promise<void>(resolve => {
      const running = http
      http = null
      if (!running) { resolve(); return }
      running.closeAllConnections()
      running.close(() => resolve())
    }),
    start: () => new Promise<void>((resolve, reject) => {
      const next = createServer(handle)
      next.once('error', reject)
      next.listen(port, '127.0.0.1', () => {
        port = (next.address() as AddressInfo).port
        http = next
        resolve()
      })
    }),
  }
  await server.start()
  server.url = `http://127.0.0.1:${port}`
  return server
}

/**
 * Stop every running copy of the installed app. After installing, the updater starts the new version itself: on macOS
 * and Windows with the user's own profile, on Linux (app.relaunch) with the test's; the test starts it on its profile.
 */
function stopInstalledApp(): void {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/F', '/T', '/IM', basename(INSTALLED_APP!)], { stdio: 'ignore' })
    else execFileSync('pkill', ['-KILL', '-f', INSTALLED_APP!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')], { stdio: 'ignore' })
  } catch {
    // None was running (taskkill exits 128, pkill 1)
  }
}

/** The updater starts the new version a moment after installing it: keep stopping it for a while. */
async function stopRelaunchedApp(): Promise<void> {
  const until = Date.now() + 20_000
  while (Date.now() < until) {
    stopInstalledApp()
    await new Promise(resolve => setTimeout(resolve, 2_000))
  }
}

/** The settings page's update controls (Settings > App must be open). */
function updateControls(window: Page) {
  const dialog = window.getByRole('dialog')
  return {
    checkNow: () => dialog.getByRole('button', { name: 'Check Now' }).click(),
    restart: window.getByRole('button', { name: `Restart to Update to v${UPDATE_VERSION}` }),
    failed: dialog.getByRole('alert').filter({ hasText: 'Update failed:' }),
    notVerified: dialog.getByRole('alert').filter({ hasText: 'This update could not be verified, so it was not installed.' }),
  }
}

/**
 * Attach the updater's lines of main.log (electron-updater writes there, not to the console) and print its signature
 * lines and the app's check of the download (DSK-15: its result and how long it took).
 */
async function attachUpdaterLog(testInfo: TestInfo, file: string): Promise<string> {
  const text = file && existsSync(file) ? readFileSync(file, 'utf-8') : ''
  const lines = text.split(/\r?\n/).filter(line => /updat|signature|publisher|sha512|checksum|NEXGILE_\w+_URL/i.test(line))
  await testInfo.attach('updater-main.log', { body: lines.slice(-500).join('\n') || '(no updater lines)', contentType: 'text/plain' })
  for (const line of lines.filter(l => /signature|publisher|verified/i.test(l))) console.log(`[main.log] ${line}`)
  return text
}

/** The fake model answers each prompt with its own marker, so a test sees which message was answered. */
function answerByPrompt(body: unknown) {
  const prompt = lastUserText(body)
  if (prompt.includes(PROMPT_ON_A)) return { content: ANSWER_ON_A }
  if (prompt.includes(PROMPT_ON_B)) return { content: ANSWER_ON_B }
  return undefined
}

test('updates itself in the package format it was installed with', async ({ launch }, testInfo) => {
  test.skip(!UPDATE_DIR || !UPDATE_VERSION || !PACKAGE_TYPE, 'Set NEXGILE_E2E_UPDATE_DIR, NEXGILE_E2E_UPDATE_VERSION and NEXGILE_E2E_PACKAGE_TYPE')
  test.skip(EXPECT_REFUSED_PUBLISHER, 'NEXGILE_E2E_UPDATE_EXPECT=refused-publisher: this update must be refused (DSK-05 refusal test)')
  test.skip(!!EXPECT_REFUSED_CHECK, `NEXGILE_E2E_UPDATE_EXPECT=${process.env.NEXGILE_E2E_UPDATE_EXPECT}: this update must be refused (DSK-15 refusal test)`)
  test.setTimeout(UPDATE_CHECKS ? 1_500_000 : 600_000)
  const pkg = packageUpdate(PACKAGE_TYPE!)
  const server = await startUpdateServer(UPDATE_DIR!, pkg.installer, UPDATE_VERSION!)
  // With the checks, the launch's own update check must not fetch a good copy first (a cached download is reused)
  server.mode = UPDATE_CHECKS ? 'corrupt' : 'whole'
  // DSK-15: the packaged app ignores an http: update host that is not this computer, so it updates from the site
  const env = { NEXGILE_SITE_URL: server.url, NEXGILE_UPDATE_URL: IGNORED_UPDATE_URL }
  let logFile = ''
  let sentinel = ''

  try {
    let { app, window } = await launch({ env })
    const versionA = await app.evaluate(({ app }) => app.getVersion())
    logFile = join(await app.evaluate(({ app }) => app.getPath('logs')), 'main.log')
    llm = await startFakeLlmServer({ reply: 'ok', model: 'fake-model', respond: answerByPrompt })
    await setUpCustomEndpoint(window, llm.baseUrl, 'fake-model', API_KEY)

    if (UPDATE_CHECKS) {
      expect(installedVersionNow(pkg)).toBe(pkg.shown(versionA))
      await test.step('on version A: a chat with one answered message', async () => {
        await sendMessage(window, PROMPT_ON_A)
        await expect(transcriptMessage(window, ANSWER_ON_A)).toBeVisible({ timeout: 120_000 })
      })
      if (process.platform === 'win32') {
        // The uninstaller an update runs must keep the app's data folder (deleteAppDataOnUninstall skips updates)
        const appData = await app.evaluate(({ app }) => ({ root: app.getPath('appData'), name: app.getName() }))
        mkdirSync(join(appData.root, appData.name), { recursive: true })
        sentinel = join(appData.root, appData.name, 'update-e2e-sentinel.txt')
        writeFileSync(sentinel, 'kept across updates')
      }
    }

    await openSettingsPage(window, 'App')
    let ui = updateControls(window)

    if (UPDATE_CHECKS) {
      await test.step('a download that fails its checksum is never installed', async () => {
        await ui.checkNow()
        await expect.poll(() => server.installerServes, { timeout: 120_000 }).toContain('corrupt')
        await expect(ui.failed).toContainText(/sha512|checksum/i, { timeout: 180_000 })
        await expect(ui.restart).toHaveCount(0)
      })

      await test.step('an unreachable release server is an error, not "up to date"', async () => {
        await server.stop()
        await ui.checkNow()
        await expect(window.getByText('Failed to check for updates').first()).toBeVisible({ timeout: 60_000 })
        await expect(window.getByText("You're up to date")).toHaveCount(0)
        await expect(ui.restart).toHaveCount(0)
      })

      await test.step('a download cut off half-way is an error, and quitting installs nothing', async () => {
        server.mode = 'cut'
        await server.start()
        const served = server.installerServes.length
        await ui.checkNow()
        await expect.poll(() => server.installerServes.slice(served), { timeout: 120_000 }).toContain('cut')
        await expect(ui.failed).toBeVisible({ timeout: 180_000 })
        await expect(ui.failed).not.toContainText('ERR_CONNECTION_REFUSED')
        await expect(ui.restart).toHaveCount(0)
        await app.close()
        // Nothing complete was downloaded, so the quit (autoInstallOnAppQuit) installs nothing
        await new Promise(resolve => setTimeout(resolve, 10_000))
        expect(installedVersionNow(pkg)).toBe(pkg.shown(versionA))
      })

      await test.step('the next launch is still version A', async () => {
        ;({ app, window } = await launch({ env }))
        expect(await app.evaluate(({ app }) => app.getVersion())).toBe(versionA)
        await openSettingsPage(window, 'App')
        ui = updateControls(window)
      })
      server.mode = 'whole'
    }

    await test.step(`Check Now downloads ${UPDATE_VERSION}`, async () => {
      await ui.checkNow()
      await expect(ui.restart).toBeVisible({ timeout: 300_000 })
    })

    // It fetched this architecture's feed and the installer of its own format, nothing else
    expect(server.requests).toContain(`/releases/latest/${pkg.feed}`)
    const downloads = server.requests.filter(r => /\.(AppImage|deb|rpm|pacman|zip|exe|dmg)$/.test(r))
    expect([...new Set(downloads)]).toEqual([`/releases/latest/${pkg.installer}`])
    // and checked it against the version's signed SHA256SUMS before offering it (DSK-15)
    expect(server.requests).toEqual(expect.arrayContaining([`/releases/${UPDATE_VERSION}/SHA256SUMS`, `/releases/${UPDATE_VERSION}/SHA256SUMS.sig`]))

    await test.step(`Restart to Update installs ${UPDATE_VERSION}`, async () => {
      // Restart: electron-updater installs the update and quits. On Linux the package manager (dpkg, dnf, zypper
      // or pacman) runs synchronously in the main process, which then answers nothing, so the click may never be
      // acknowledged; on macOS Squirrel.Mac swaps the bundle after the quit, on Windows the NSIS installer runs. The
      // app closing and the installed version are what count.
      const closed = app.waitForEvent('close', { timeout: 300_000 })
      const clicked = ui.restart.click({ timeout: 300_000 }).catch(() => undefined)
      await closed
      await clicked
      await expect.poll(() => installedVersionNow(pkg), { timeout: 300_000, intervals: [2_000] }).toBe(pkg.shown(UPDATE_VERSION!))
    })

    if (UPDATE_CHECKS) {
      await stopRelaunchedApp()
      await test.step(`the restarted app is ${UPDATE_VERSION}, keeps A's chat and answers through the same endpoint`, async () => {
        const b = await launch({ env })
        expect(await b.app.evaluate(({ app }) => app.getVersion())).toBe(UPDATE_VERSION)
        await expect(b.window.getByRole('heading', { name: 'Choose your provider' })).toHaveCount(0)
        await b.window.locator('[data-session-id] > button').first().click()
        await expect(transcriptMessage(b.window, PROMPT_ON_A)).toBeVisible()
        await expect(transcriptMessage(b.window, ANSWER_ON_A)).toBeVisible()
        const before = llm!.requests.length
        await sendMessage(b.window, PROMPT_ON_B)
        await expect(transcriptMessage(b.window, ANSWER_ON_B)).toBeVisible({ timeout: 120_000 })
        await expect(b.window.locator('#api-key')).toHaveCount(0)
        const onB = llm!.requests.slice(before).find(r => r.body?.stream === true && lastUserText(r.body).includes(PROMPT_ON_B))
        expect(onB?.headers.authorization).toBe(`Bearer ${API_KEY}`)
        if (sentinel) expect(existsSync(sentinel)).toBe(true)
        expect(b.pageErrors).toEqual([])
      })
    }

    const log = await attachUpdaterLog(testInfo, logFile)
    if (EXPECT_PUBLISHER_CHECK && process.platform === 'win32') {
      // electron-updater checked the installer's Authenticode publisher against app-update.yml's publisherName
      expect(log).toContain('Verifying signature')
    }
    // DSK-15: the app's own check passed, and the http: update host was ignored by name
    expect(log).toContain(`Update ${UPDATE_VERSION} verified: ${pkg.installer} matches the signed SHA256SUMS`)
    expect(log).toContain('NEXGILE_UPDATE_URL is ignored')
    expect(log).not.toContain('update-host.invalid')
  } finally {
    if (!testInfo.attachments.some(a => a.name === 'updater-main.log')) await attachUpdaterLog(testInfo, logFile).catch(() => '')
    if (sentinel) rmSync(sentinel, { force: true })
    await server.stop()
  }
})

/** Installers left in electron-updater's pending folder (Linux: <cache>/<name>-updater/pending; Windows: %LOCALAPPDATA%). */
async function pendingDownloads(app: import('@playwright/test').ElectronApplication, installer: string): Promise<string[]> {
  const roots = await app.evaluate(({ app }) => [
    process.env.XDG_CACHE_HOME || `${app.getPath('home')}/.cache`,
    process.env.LOCALAPPDATA ?? '',
  ].filter(Boolean))
  const found: string[] = []
  for (const root of roots) {
    if (!existsSync(root)) continue
    for (const dir of readdirSync(root).filter(name => name.endsWith('-updater'))) {
      const pending = join(root, dir, 'pending')
      if (existsSync(pending) && readdirSync(pending).includes(installer)) found.push(join(pending, installer))
    }
  }
  return found
}

test('refuses an update that fails its check against the signed SHA256SUMS (DSK-15)', async ({ launch }, testInfo) => {
  test.skip(!EXPECT_REFUSED_CHECK || !UPDATE_DIR || !UPDATE_VERSION || !PACKAGE_TYPE,
    'Set NEXGILE_E2E_UPDATE_EXPECT=refused-signature (the update is signed with a key the installed app does not hold) or refused-hash (its package changed after its list was signed)')
  test.skip(process.platform === 'darwin', 'macOS: Squirrel.Mac takes the update before the check ends; the code signature protects it')
  test.setTimeout(600_000)
  const pkg = packageUpdate(PACKAGE_TYPE!)
  const server = await startUpdateServer(UPDATE_DIR!, pkg.installer, UPDATE_VERSION!)
  let logFile = ''
  try {
    const { app, window } = await launch({ env: { NEXGILE_SITE_URL: server.url } })
    const versionA = await app.evaluate(({ app }) => app.getVersion())
    logFile = join(await app.evaluate(({ app }) => app.getPath('logs')), 'main.log')
    llm = await startFakeLlmServer({ reply: 'ok', model: 'fake-model' })
    await setUpCustomEndpoint(window, llm.baseUrl)
    await openSettingsPage(window, 'App')
    const ui = updateControls(window)
    await ui.checkNow()
    // Downloaded (it passed electron-updater's sha512 check), then refused by the app's own check
    await expect.poll(() => server.requests, { timeout: 300_000 }).toContain(`/releases/latest/${pkg.installer}`)
    await expect(ui.notVerified).toBeVisible({ timeout: 300_000 })
    await expect(ui.restart).toHaveCount(0)
    expect(server.requests).toContain(`/releases/${UPDATE_VERSION}/SHA256SUMS.sig`)
    expect(await pendingDownloads(app, pkg.installer)).toEqual([])
    await app.close()
    await new Promise(resolve => setTimeout(resolve, 10_000))
    expect(installedVersionNow(pkg)).toBe(pkg.shown(versionA))
    const log = await attachUpdaterLog(testInfo, logFile)
    expect(log).toContain(`Update ${UPDATE_VERSION} was not verified (${EXPECT_REFUSED_CHECK})`)
  } finally {
    if (!testInfo.attachments.some(a => a.name === 'updater-main.log')) await attachUpdaterLog(testInfo, logFile).catch(() => '')
    await server.stop()
  }
})

test('refuses an update that is not signed by the application owner (DSK-05)', async ({ launch }, testInfo) => {
  test.skip(!EXPECT_REFUSED_PUBLISHER || !UPDATE_DIR || !UPDATE_VERSION || !PACKAGE_TYPE,
    'Set NEXGILE_E2E_UPDATE_EXPECT=refused-publisher with an installed app that expects another publisher than the update\'s')
  test.setTimeout(600_000)
  const pkg = packageUpdate(PACKAGE_TYPE!)
  const server = await startUpdateServer(UPDATE_DIR!, pkg.installer, UPDATE_VERSION!)
  let logFile = ''
  try {
    const { app, window } = await launch({ env: { NEXGILE_SITE_URL: server.url } })
    const versionA = await app.evaluate(({ app }) => app.getVersion())
    logFile = join(await app.evaluate(({ app }) => app.getPath('logs')), 'main.log')
    llm = await startFakeLlmServer({ reply: 'ok', model: 'fake-model' })
    await setUpCustomEndpoint(window, llm.baseUrl)
    await openSettingsPage(window, 'App')
    const ui = updateControls(window)
    await ui.checkNow()
    await expect(ui.failed).toContainText('not signed by the application owner', { timeout: 300_000 })
    await expect(ui.restart).toHaveCount(0)
    await app.close()
    await new Promise(resolve => setTimeout(resolve, 10_000))
    expect(installedVersionNow(pkg)).toBe(pkg.shown(versionA))
    const log = await attachUpdaterLog(testInfo, logFile)
    expect(log).toContain('Verifying signature')
  } finally {
    if (!testInfo.attachments.some(a => a.name === 'updater-main.log')) await attachUpdaterLog(testInfo, logFile).catch(() => '')
    await server.stop()
  }
})
