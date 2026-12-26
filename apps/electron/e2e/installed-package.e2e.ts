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
 * which package format it was installed from (so updates keep that format), that
 * it carries its licences and notices and Settings opens them (DSK-14), and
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
 * - NEXGILE_E2E_ROLLOUT_SITE (a release site's URL, such as the local stack's release bucket) runs the staged rollout
 *   test against a real site instead of the test's own server: B is published to its releases/latest/ and A to
 *   releases/<A>/, and the test moves the rollout with rollout.ts on the bucket of the NEXGILE_RELEASES_S3_* settings
 *   (docs/release.md "Rehearsing a release on the local stack").
 * - NEXGILE_E2E_ROLLOUT_RECORD (a Markdown file) with NEXGILE_E2E_CAPTURE_ENVELOPES (the file of a running
 *   `release-health.ts capture`, whose DSN A and B were built with) makes the rollout test DSK-16's launch rehearsal:
 *   the install agrees to crash reports, B's numbers are read from the capture at each change and written to the
 *   rollout record, and at 50% B reports an unhandled error, which the halt rules must turn into a halt (0%) before
 *   the rollout goes on to 100% and back (docs/release.md "Rehearsing the launch"). When no capture answers at the
 *   builds' DSN, the test starts one there itself; when the error never arrives, rehearsal-probe.json says why.
 * - NEXGILE_E2E_APPARMOR=1 (an installed .deb or .rpm on a host where AppArmor stops programs without a profile from
 *   making user namespaces, as Ubuntu 24.04 does) checks the app's AppArmor profile: the app runs under it, a command
 *   it starts may make a user namespace where the test runner may not, and with NEXGILE_E2E_CHROMIUM_SANDBOX=1 the
 *   renderer runs in Chromium's sandbox, in a user namespace of its own (DSK-03).
 * - NEXGILE_E2E_PACKAGE_TYPE=AppImage updates an AppImage (NEXGILE_E2E_APP_EXECUTABLE is the .AppImage file; without
 *   FUSE, set APPIMAGE_EXTRACT_AND_RUN=1): electron-updater replaces the file with the new one.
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
 *   host's files could do): electron-updater accepts the download and the app's check refuses it. refused-copied-list
 *   runs it for another release's installers with that release's own signed list, served as this version (a replay of
 *   an older package): every hash matches, the signed version does not. scripts/ci/update-variants.ts makes both folders.
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { basename, dirname, join } from 'node:path'
import type { ElectronApplication, Page, TestInfo } from '@playwright/test'
import * as yaml from 'js-yaml'
import { expect, test } from './support/fixtures'
import { INSTALLED_APP, REPO_ROOT } from './support/app'
import { setUpCustomEndpoint, sendMessage } from './support/custom-endpoint'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { openSettingsPage } from './support/settings-dialog'
import { enterWithoutConnection, transcriptMessage } from './support/setup'
import { NOTICE_FILES, THIRD_PARTY_FILE, parseThirdPartyList } from '../../../scripts/licenses/collect'
import { REQUIRED_NAMES } from '../../../scripts/release/check-notices'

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

// DSK-14 (#441): every package carries the licences folder, and Settings > App > About > Open-source notices
// opens it, checked on the installed app rather than the build output. linux-packages.yml runs this file on each
// supported distribution after installing with its package manager; windows-signing.yml (windows-latest and
// windows-11-arm, installed with the NSIS installer) and linux-packages.yml's AppArmor job pick it by its title's
// start, "the installed package is the packaged app".
test('the installed package is the packaged app with its licences and notices, and Settings opens them (DSK-14)', async ({ launch }) => {
  const { app, window, pageErrors } = await launch()
  const { resourcesPath, electronVersion } = await app.evaluate(() =>
    ({ resourcesPath: process.resourcesPath, electronVersion: process.versions.electron }))
  const folder = join(resourcesPath, 'licenses')
  for (const file of NOTICE_FILES) expect(statSync(join(folder, file)).size, `licenses/${file}`).toBeGreaterThan(0)
  expect(readFileSync(join(folder, 'NOTICE'), 'utf-8')).toContain(THIRD_PARTY_FILE)

  const sections = parseThirdPartyList(readFileSync(join(folder, THIRD_PARTY_FILE), 'utf-8'))
  const names = new Set(sections.map(section => section.name))
  // A program inside a package is listed where that package is: the app ships neither tesseract.js nor sherpa-onnx
  const programs = (JSON.parse(readFileSync(join(REPO_ROOT, 'scripts', 'licenses', 'binaries.json'), 'utf-8')) as Array<{ name: string; inside?: string }>)
    .filter(program => !program.inside || names.has(program.inside))
    .map(program => program.name)
  expect([...REQUIRED_NAMES, ...programs].filter(name => !names.has(name))).toEqual([])
  // The list describes this build: its Electron is the one running
  expect(sections.find(section => section.name === 'electron')?.version).toBe(electronVersion)

  await enterWithoutConnection(window)
  await openSettingsPage(window, 'App')
  const button = window.getByTestId('open-source-notices-show')
  await button.scrollIntoViewIfNeeded()
  await expect(window.getByText('Open-source notices', { exact: true })).toBeVisible()
  // In end-to-end runs the handler checks the folder instead of opening a file manager window
  await button.click()
  await expect(button).toBeEnabled()
  await expect(window.getByTestId('open-source-notices-error')).toHaveCount(0)
  expect(pageErrors).toEqual([])
})

// DSK-17 (#477): the Electron fuses in the binary the installed app runs from are the ones electron-builder.yml sets
// (docs/release.md "Electron fuses"). Its title starts as the other packaged-app checks' do, so linux-packages.yml and
// windows-signing.yml read them on each package they install.
test('the installed package is the packaged app with the Electron fuses electron-builder.yml sets (DSK-17)', async ({ launch }) => {
  const { app, pageErrors } = await launch()
  const exe = await app.evaluate(() => process.execPath)
  // macOS keeps the fuse wire in the Electron framework, the others in the executable
  const binary = process.platform === 'darwin'
    ? join(dirname(dirname(exe)), 'Frameworks', 'Electron Framework.framework', 'Electron Framework')
    : exe
  const wire = readFuseWire(readFileSync(binary))
  const config = yaml.load(readFileSync(join(REPO_ROOT, 'apps', 'electron', 'electron-builder.yml'), 'utf-8')) as { electronFuses: Record<string, boolean> }
  const set = Object.entries(config.electronFuses)
  expect(set.length).toBeGreaterThan(0)
  console.log(`Fuses of ${binary}: ${FUSE_ORDER.map((name, i) => `${name} ${wire[i] ?? 'absent'}`).join(', ')}`)
  expect(Object.fromEntries(set.map(([name]) => [name, wire[FUSE_ORDER.indexOf(name)]])))
    .toEqual(Object.fromEntries(set.map(([name, on]) => [name, on ? 'on' : 'off'])))
  expect(pageErrors).toEqual([])
})

/** The fuses in the order of Electron's fuse wire (@electron/fuses' FuseV1Options), by electron-builder.yml's names. */
const FUSE_ORDER = [
  'runAsNode', 'enableCookieEncryption', 'enableNodeOptionsEnvironmentVariable', 'enableNodeCliInspectArguments',
  'enableEmbeddedAsarIntegrityValidation', 'onlyLoadAppFromAsar', 'loadBrowserProcessSpecificV8Snapshot', 'grantFileProtocolExtraPrivileges',
]

/** Electron's fuse wire: after its sentinel, the wire's version (1), the number of fuses, then '1' (on), '0' (off) or 'r' (removed) for each. */
function readFuseWire(binary: Buffer): string[] {
  const sentinel = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX')
  const at = binary.indexOf(sentinel)
  expect(at, 'the binary holds the fuse wire').toBeGreaterThan(-1)
  const start = at + sentinel.length
  expect(binary[start], 'fuse wire version').toBe(1)
  return [...binary.subarray(start + 2, start + 2 + binary[start + 1]!)].map(c => c === 49 ? 'on' : c === 48 ? 'off' : 'removed')
}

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


// ─── AppArmor's user namespace rule (Ubuntu 24.04+, DSK-03) ─────────────────────────────────────────────────────────

const APPARMOR = process.env.NEXGILE_E2E_APPARMOR === '1'

/** `unshare --user --map-root-user true`: whether this process (and so its AppArmor profile) may make a user namespace. */
function userNamespaceAllowed(run: (cmd: string, args: string[]) => { status: number | null }): boolean {
  return run('unshare', ['--user', '--map-root-user', 'true']).status === 0
}

test('under AppArmor\'s user namespace rule the installed app runs in its profile, and its sandboxes start (DSK-03)', async ({ launch }) => {
  test.skip(!APPARMOR || process.platform !== 'linux', 'Set NEXGILE_E2E_APPARMOR=1 on Linux with AppArmor (Ubuntu 24.04+) and an installed .deb or .rpm')
  // The host blocks user namespaces for programs without a profile, and the test runner has none
  expect(readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf-8').trim()).toBe('1')
  expect(userNamespaceAllowed((cmd, args) => spawnSync(cmd, args, { stdio: 'ignore' }))).toBe(false)

  const { app, pageErrors } = await launch()
  const inApp = await app.evaluate(({ app, BrowserWindow }) => {
    const cp = process.getBuiltinModule('node:child_process') as typeof import('node:child_process')
    const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
    const window = BrowserWindow.getAllWindows()[0]!
    const renderer = window.webContents.getOSProcessId()
    return {
      label: fs.readFileSync('/proc/self/attr/current', 'utf-8').replace(/\0/g, '').trim(),
      exe: process.execPath,
      unshare: cp.spawnSync('unshare', ['--user', '--map-root-user', 'true'], { stdio: 'ignore' }).status,
      noSandboxSwitch: app.commandLine.hasSwitch('no-sandbox'),
      mainUserNs: fs.readlinkSync('/proc/self/ns/user'),
      rendererUserNs: fs.readlinkSync(`/proc/${renderer}/ns/user`),
    }
  })
  // The package's profile (apps/electron/build/linux/apparmor-profile), attached by its path
  expect(inApp.label).toBe('nexgile-code (unconfined)')
  // What the app starts stays under it, so the agent sandbox (bubblewrap) may make its namespaces
  expect(inApp.unshare).toBe(0)
  if (process.env.NEXGILE_E2E_CHROMIUM_SANDBOX === '1') {
    // Chromium's own sandbox: the renderer is in a user namespace of its own
    expect(inApp.noSandboxSwitch).toBe(false)
    expect(inApp.rendererUserNs).not.toBe(inApp.mainUserNs)
  }
  console.log(`AppArmor: ${inApp.exe} runs as "${inApp.label}"; unshare --user from the app: allowed, from the test runner: refused; renderer user namespace ${inApp.rendererUserNs}, main ${inApp.mainUserNs}`)
  expect(pageErrors).toEqual([])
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
const REFUSED_CHECK_REASONS: Record<string, string> = {
  'refused-signature': 'signature-invalid',
  'refused-hash': 'hash-mismatch',
  'refused-copied-list': 'signature-invalid',
}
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

/** An AppImage's version: X-AppImage-Version of the desktop entry inside it (electron-builder writes the full version). */
function appImageVersion(appImage: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-appimage-'))
  try {
    execFileSync(appImage, ['--appimage-extract', '*.desktop'], { cwd: dir, stdio: 'ignore' })
    const root = join(dir, 'squashfs-root')
    const desktop = readdirSync(root).find(name => name.endsWith('.desktop'))
    const version = desktop ? /^X-AppImage-Version=(.+)$/m.exec(readFileSync(join(root, desktop), 'utf-8'))?.[1]?.trim() : undefined
    if (!version) throw new Error(`${appImage} has no X-AppImage-Version`)
    return version
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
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
  // electron-updater downloads the new AppImage and puts it in place of the running one ($APPIMAGE)
  if (type === 'AppImage') {
    return {
      feed: arch === 'x64' ? 'latest-linux.yml' : `latest-linux-${arch}.yml`,
      installer: `Nexgile-Code-${arch}.AppImage`,
      installedVersion: () => appImageVersion(INSTALLED_APP!),
      shown: version => version,
    }
  }
  // macOS updates from the zip (Squirrel.Mac swaps the bundle), never the .dmg
  if (type === 'mac-zip') return { feed: 'latest-mac.yml', installer: `Nexgile-Code-${arch}.zip`, installedVersion: bundleVersion, shown: v => v }
  // Windows runs the NSIS installer of its own architecture, in the install mode it was installed with
  if (type === 'nsis') return { feed: 'latest.yml', installer: `Nexgile-Code-${arch}.exe`, installedVersion: windowsInstalledVersion, shown: v => v }
  throw new Error(`Unknown package type ${type}: deb, rpm, pacman, AppImage, mac-zip or nsis`)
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
 * The pkill pattern for the installed app's processes: a command line that starts with the app's path (the main
 * process and Chromium's helpers, which it starts with its own path). Anchored, so that a process that only names the
 * path, such as the shell or `sudo` that started this test with NEXGILE_E2E_APP_EXECUTABLE=<path> on its command line,
 * is not killed with the app (which ended the whole test run without a result).
 */
function installedAppPattern(executable: string): string {
  return `^${executable.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`
}

/**
 * Stop every running copy of the installed app. After installing, the updater starts the new version itself: on macOS
 * and Windows with the user's own profile, on Linux (app.relaunch) with the test's; the test starts it on its profile.
 */
function stopInstalledApp(): void {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/F', '/T', '/IM', basename(INSTALLED_APP!)], { stdio: 'ignore' })
    else execFileSync('pkill', ['-KILL', '-f', installedAppPattern(INSTALLED_APP!)], { stdio: 'ignore' })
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

/**
 * Resolves once the app has quit to install an update: its window closed or its process exited. Not the app's 'close'
 * event: Playwright sends that when the process's output pipes have closed too, and on Windows and macOS the installer
 * the updater starts (NSIS, Squirrel's ShipIt) and the new version it starts keep them open, so it never came (update-e2e
 * run 48439082344 on Windows and macOS, windows-signing run 48638716385). The installed version is the real check.
 *
 * `pid` is the app's main process (`process.pid` in it, read before the click). Node keeps a quitting process alive
 * while a debugger is attached ("Waiting for the debugger to disconnect..."), and the test's Playwright is one; the
 * NSIS installer then waits for the old app to close, and the version stayed A (windows-signing run 48661374475). A
 * person's app has no debugger, so when the process is still there 15 s after it quit, the test ends it.
 */
async function quitForUpdate(app: ElectronApplication, window: Page, pid: number, timeout = 300_000): Promise<void> {
  const proc = app.process()
  const exited = new Promise<boolean>(resolve => {
    if (proc.exitCode !== null || proc.signalCode !== null) resolve(true)
    else proc.once('exit', () => resolve(true))
  })
  const windowClosed = window.isClosed() ? Promise.resolve(true) : window.waitForEvent('close', { timeout }).then(() => true, () => false)
  if (!(await Promise.race([exited, windowClosed]))) throw new Error(`The app did not quit for the update within ${timeout / 1000} s`)
  const until = Date.now() + 15_000
  while (processRunning(pid) && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 500))
  if (processRunning(pid)) {
    console.log(`The app's main process ${pid} is still running 15 s after it quit for the update (held by the test's debugger); ending it`)
    try { process.kill(pid) } catch { /* it ended meanwhile */ }
  }
}

function processRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * How long an update's install may take. On a Windows arm64 runner the NSIS installer (x86, emulated) and the old
 * version's uninstaller look for the running app with PowerShell, which starts slowly there (electron-updater's own
 * PowerShell call timed out after 30 s), and the installer still had not finished after 5 minutes, idle, in
 * windows-signing run 48731352828; on x64 it took under a minute.
 */
const INSTALL_TIMEOUT_MS = process.platform === 'win32' && process.arch === 'arm64' ? 900_000 : 300_000

/** Waits for the installed version to be `version`; when it is not, prints the processes an install runs. */
async function expectInstalledVersion(pkg: PackageUpdate, version: string): Promise<void> {
  try {
    await expect.poll(() => installedVersionNow(pkg), { timeout: INSTALL_TIMEOUT_MS, intervals: [2_000] }).toBe(pkg.shown(version))
  } catch (error) {
    const listing = process.platform === 'win32'
      ? spawnSync('tasklist', ['/v', '/fo', 'csv'], { encoding: 'utf-8' }).stdout
      : spawnSync('ps', ['-eo', 'pid,ppid,etime,args'], { encoding: 'utf-8' }).stdout
    const name = basename(INSTALLED_APP!, '.exe')
    // The app, its installer, the old version's uninstaller (a copy in TEMP, Un_*.exe or Au_.exe) and the PowerShell
    // and tasklist the installer runs to look for the app
    const wanted = (line: string) => line.includes(name) || /Nexgile-Code|"(Un_\w*|Au_|powershell|pwsh|tasklist|taskkill)\.exe"/i.test(line)
    console.log(`Processes of the install when the version was still ${installedVersionNow(pkg)}:\n${(listing ?? '').split(/\r?\n/).filter(wanted).join('\n') || '(none)'}`)
    throw error
  }
}

/**
 * Removes electron-updater's download cache (app-update.yml's updaterCacheDirName in the OS's cache folder). An
 * install finds an update of the same version there and installs it without downloading it again, and so without
 * checking its publisher: the A that expects another publisher found the B the staged rollout had downloaded, and
 * offered it (windows-signing run 48731352828).
 */
function clearUpdaterCache(): void {
  const candidates = [
    join(dirname(INSTALLED_APP!), 'resources', 'app-update.yml'), // Windows, Linux
    join(dirname(dirname(INSTALLED_APP!)), 'Resources', 'app-update.yml'), // macOS: <app>/Contents/MacOS/<exe>
  ]
  const file = candidates.find(existsSync)
  const name = file ? /^updaterCacheDirName:\s*['"]?([^'"\r\n]+)/m.exec(readFileSync(file, 'utf-8'))?.[1]?.trim() : undefined
  if (!name) return
  const base = process.platform === 'win32' ? process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
    : process.platform === 'darwin' ? join(homedir(), 'Library', 'Caches')
    : process.env.XDG_CACHE_HOME || join(homedir(), '.cache')
  rmSync(join(base, name), { recursive: true, force: true })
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
      // app quitting (quitForUpdate) and the installed version are what count.
      const pid = await app.evaluate(() => process.pid)
      const quit = quitForUpdate(app, window, pid)
      const clicked = ui.restart.click({ timeout: 300_000 }).catch(() => undefined)
      await quit
      await clicked
      await expectInstalledVersion(pkg, UPDATE_VERSION!)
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

// ─── A staged rollout on a real release site (DSK-05) ─────────────────────────────────────────────────────────────

const ROLLOUT_SITE = process.env.NEXGILE_E2E_ROLLOUT_SITE?.trim().replace(/\/+$/, '')
/** electron-updater places an install by the last four bytes of <userData>/.updaterId: 0x4ccccccd is just past 0.3 */
const STAGING_ID_AT_30 = '6c2f1a0e-5d7b-4e0a-8f00-00004ccccccd'

/** rollout.ts, as the Rollout workflow runs it, on the bucket of the NEXGILE_RELEASES_S3_* settings. */
function rollout(...args: string[]): string {
  const summary = join(tmpdir(), `nexgile-rollout-summary-${process.pid}.md`)
  try {
    return execFileSync('bun', [join(REPO_ROOT, 'scripts', 'release', 'rollout.ts'), UPDATE_VERSION!, ...args, '--summary', summary], { cwd: REPO_ROOT, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string }
    throw new Error(`rollout.ts ${args.join(' ')} failed:\n${e.stdout ?? ''}${e.stderr ?? ''}`)
  } finally {
    rmSync(summary, { force: true })
  }
}

// DSK-16's launch rehearsal: the rollout record and the capture endpoint's numbers
const ROLLOUT_RECORD = process.env.NEXGILE_E2E_ROLLOUT_RECORD?.trim() || undefined
const CAPTURE_ENVELOPES = process.env.NEXGILE_E2E_CAPTURE_ENVELOPES?.trim() || undefined

function releaseHealthCli(...args: string[]): string {
  try {
    return execFileSync('bun', [join(REPO_ROOT, 'scripts', 'release', 'release-health.ts'), ...args], { cwd: REPO_ROOT, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string }
    throw new Error(`release-health.ts ${args.join(' ')} failed:\n${e.stdout ?? ''}${e.stderr ?? ''}`)
  }
}

/** Appends a row for B to the rollout record, with B's numbers from the capture (nothing outside the rehearsal). */
function recordChange(change: string[], reason: string): void {
  if (!ROLLOUT_RECORD || !CAPTURE_ENVELOPES) return
  console.log(releaseHealthCli('record', '--file', ROLLOUT_RECORD, '--version', UPDATE_VERSION!, ...change, '--reason', reason, '--envelopes', CAPTURE_ENVELOPES, '--source', 'capture endpoint (rehearsal)').trim())
}

/** B's release health and the halt rules' decision, read from the capture. */
function releaseHealthNow(): { sessions: number; crashed: number; users: number; halt: boolean; reasons: string[] } {
  return JSON.parse(releaseHealthCli('health', '--release', UPDATE_VERSION!, '--envelopes', CAPTURE_ENVELOPES!, '--json'))
}

/** What the rehearsal needs of the running app, and what tells why the capture got nothing when it does. */
interface RehearsalProbe {
  /** The DSN of the app's Sentry client (the capture endpoint's, in a rehearsal build); undefined without one */
  dsn?: string
  enabled?: boolean
  /** The capture's /healthz through Electron's network stack, the one Sentry's transport sends with */
  appReach: string
  /** The app's Sentry folder: what the transport could not send waits in its queue */
  sentryFiles: string[]
}

async function probeRehearsal(app: ElectronApplication): Promise<RehearsalProbe> {
  return app.evaluate(async ({ app, net }) => {
    const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
    const path = process.getBuiltinModule('node:path') as typeof import('node:path')
    type Client = { getOptions(): { dsn?: string; enabled?: boolean } }
    type Scope = { getClient?(): Client | undefined }
    // Sentry keeps its scopes, and the client on them, under globalThis.__SENTRY__[<SDK version>]
    const carrier = (globalThis as { __SENTRY__?: Record<string, unknown> }).__SENTRY__ ?? {}
    let client: Client | undefined
    for (const entry of Object.values(carrier)) {
      if (!entry || typeof entry !== 'object') continue
      const scopes = entry as { defaultCurrentScope?: Scope; defaultIsolationScope?: Scope }
      client = scopes.defaultCurrentScope?.getClient?.() ?? scopes.defaultIsolationScope?.getClient?.()
      if (client) break
    }
    const dsn = client?.getOptions().dsn
    let appReach = 'no DSN'
    if (dsn) {
      const { protocol, host } = new URL(dsn)
      try {
        appReach = `HTTP ${(await net.fetch(`${protocol}//${host}/healthz`)).status}`
      } catch (error) {
        appReach = String(error)
      }
    }
    const root = path.join(app.getPath('userData'), 'sentry')
    const sentryFiles: string[] = []
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(file)
        else sentryFiles.push(`${path.relative(root, file)} (${fs.statSync(file).size} bytes)`)
      }
    }
    try {
      walk(root)
    } catch {
      // No Sentry folder yet
    }
    return { dsn, enabled: client?.getOptions().enabled, appReach, sentryFiles }
  })
}

/** The crash-report choice in the profile's config (crash-reporting.ts sends nothing unless it is 'granted'). */
function crashReportConsent(configDir: string): string {
  try {
    const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { crashReporting?: { consent?: string } }
    return config.crashReporting?.consent ?? 'unset'
  } catch {
    return 'no config'
  }
}

/** The capture endpoint's address in a DSN such as http://rehearsal@127.0.0.1:9700/1. */
function captureOrigin(dsn: string): string {
  const { protocol, host } = new URL(dsn)
  return `${protocol}//${host}`
}

async function captureAnswers(origin: string): Promise<boolean> {
  try {
    return (await fetch(`${origin}/healthz`, { signal: AbortSignal.timeout(3_000) })).ok
  } catch {
    return false
  }
}

/**
 * The rehearsal's numbers come from the capture endpoint at the DSN the builds carry. When none answers there (the
 * Windows job's, started by an earlier step, got nothing in run 49151026821), the test starts one on that port,
 * writing to NEXGILE_E2E_CAPTURE_ENVELOPES, and stops it at the end.
 */
async function ensureCapture(origin: string): Promise<ChildProcess | undefined> {
  if (await captureAnswers(origin)) {
    console.log(`[rehearsal] the capture endpoint at ${origin} answers`)
    return undefined
  }
  const child = spawn('bun', [join(REPO_ROOT, 'scripts', 'release', 'release-health.ts'), 'capture', '--port', new URL(origin).port, '--out', CAPTURE_ENVELOPES!], { cwd: REPO_ROOT, stdio: ['ignore', 'inherit', 'inherit'] })
  await expect.poll(() => captureAnswers(origin), { message: `a capture endpoint at ${origin}`, timeout: 30_000 }).toBe(true)
  console.log(`[rehearsal] no capture endpoint answered at ${origin}, so the test started one (pid ${child.pid})`)
  return child
}

function describeProbe(probe: RehearsalProbe, consent: string): string {
  return `DSN ${probe.dsn ?? 'none'} (enabled: ${probe.enabled}), crash reports ${consent}, the capture through Electron's network: ${probe.appReach}, Sentry folder: ${probe.sentryFiles.join(', ') || 'empty'}`
}

/** What the site's releases/latest/ feed for this install serves now. */
async function servedFeed(feed: string): Promise<{ version: string; staging: number | null }> {
  const response = await fetch(`${ROLLOUT_SITE}/releases/latest/${feed}`, { cache: 'no-store' })
  expect(response.status).toBe(200)
  const text = await response.text()
  const staging = /^stagingPercentage:\s*(\d+)/m.exec(text)?.[1]
  return { version: /^version:\s*['"]?([^'"\s]+)/m.exec(text)?.[1] ?? '', staging: staging === undefined ? null : Number(staging) }
}

test('follows a staged rollout on the release site: held at 10%, updated at 50%; 100% and the way back leave it on the update (DSK-05)', async ({ launch, profile }, testInfo) => {
  test.skip(!ROLLOUT_SITE || !UPDATE_VERSION || !PACKAGE_TYPE, 'Set NEXGILE_E2E_ROLLOUT_SITE, NEXGILE_E2E_UPDATE_VERSION, NEXGILE_E2E_PACKAGE_TYPE and the NEXGILE_RELEASES_S3_* settings')
  test.setTimeout(1_200_000 + INSTALL_TIMEOUT_MS)
  const pkg = packageUpdate(PACKAGE_TYPE!)
  // DSK-15: the packaged app ignores an http: update host that is not this computer, so it updates from the site
  const env = { NEXGILE_SITE_URL: ROLLOUT_SITE!, NEXGILE_UPDATE_URL: IGNORED_UPDATE_URL }
  mkdirSync(profile.userDataDir, { recursive: true })
  writeFileSync(join(profile.userDataDir, '.updaterId'), STAGING_ID_AT_30)
  const placed = (share: string) => new RegExp(`Staging percentage: ${share.replace('.', '\\.')}, percentage: 0\\.3\\d*, user id: ${STAGING_ID_AT_30}`)
  let logFile = ''
  let ownCapture: ChildProcess | undefined

  try {
    let { app, window } = await launch({ env })
    const versionA = await app.evaluate(({ app }) => app.getVersion())
    expect(versionA).not.toBe(UPDATE_VERSION)
    expect(installedVersionNow(pkg)).toBe(pkg.shown(versionA))
    logFile = join(await app.evaluate(({ app }) => app.getPath('logs')), 'main.log')
    // Past onboarding, with a custom endpoint, as the other update tests
    llm = await startFakeLlmServer({ reply: 'ok', model: 'fake-model' })
    if (ROLLOUT_RECORD) {
      // The rehearsal's builds carry the capture endpoint's DSN, so the crash-report question opens as onboarding
      // ends, over its last screen: this install agrees to crash reports
      await window.addLocatorHandler(window.getByTestId('crash-reporting-consent'), async consent => {
        await consent.getByRole('button', { name: 'Send crash reports' }).click()
      }, { times: 1 })
    }
    await setUpCustomEndpoint(window, llm.baseUrl)
    await openSettingsPage(window, 'App')
    let ui = updateControls(window)
    let captureAt = ''
    if (ROLLOUT_RECORD) {
      // The install said yes, the build carries the capture endpoint's DSN, and an endpoint answers there
      await expect.poll(() => crashReportConsent(profile.configDir), { message: 'crash reports agreed to', timeout: 10_000 }).toBe('granted')
      const probe = await probeRehearsal(app)
      console.log(`[rehearsal] ${versionA}: ${describeProbe(probe, crashReportConsent(profile.configDir))}`)
      expect(probe.dsn, 'the rehearsal build carries the capture endpoint DSN').toBeTruthy()
      captureAt = captureOrigin(probe.dsn!)
      ownCapture = await ensureCapture(captureAt)
    }

    await test.step(`at 10% the install, at 0.3, is not offered ${UPDATE_VERSION}`, async () => {
      console.log(rollout('--percent', '10').trim())
      recordChange(['--change', '0-10'], `published at the start share (rehearsal on ${process.platform}, ${PACKAGE_TYPE})`)
      expect(await servedFeed(pkg.feed)).toEqual({ version: UPDATE_VERSION, staging: 10 })
      await ui.checkNow()
      await expect(window.getByText("You're up to date").first()).toBeVisible({ timeout: 120_000 })
      await expect(ui.restart).toHaveCount(0)
      await expect.poll(() => (existsSync(logFile) ? readFileSync(logFile, 'utf-8') : ''), { timeout: 30_000 }).toMatch(placed('0.1'))
      expect(installedVersionNow(pkg)).toBe(pkg.shown(versionA))
    })

    await test.step(`at 50% it downloads ${UPDATE_VERSION} and installs it on restart`, async () => {
      console.log(rollout('--percent', '50').trim())
      recordChange(['--change', '10-50'], 'no halt rule met (rehearsal: no wait)')
      expect(await servedFeed(pkg.feed)).toEqual({ version: UPDATE_VERSION, staging: 50 })
      await ui.checkNow()
      await expect(ui.restart).toBeVisible({ timeout: 300_000 })
      expect(readFileSync(logFile, 'utf-8')).toMatch(placed('0.5'))
      const pid = await app.evaluate(() => process.pid)
      const quit = quitForUpdate(app, window, pid)
      const clicked = ui.restart.click({ timeout: 300_000 }).catch(() => undefined)
      await quit
      await clicked
      await expectInstalledVersion(pkg, UPDATE_VERSION!)
      await stopRelaunchedApp()
      ;({ app, window } = await launch({ env }))
      expect(await app.evaluate(({ app }) => app.getVersion())).toBe(UPDATE_VERSION)
      await openSettingsPage(window, 'App')
      ui = updateControls(window)
    })

    if (ROLLOUT_RECORD) {
      await test.step(`the halt: ${UPDATE_VERSION} reports an unhandled error, the halt rules call a halt, and 0% offers it to no one`, async () => {
        expect(CAPTURE_ENVELOPES, 'NEXGILE_E2E_CAPTURE_ENVELOPES').toBeTruthy()
        const before = await probeRehearsal(app)
        console.log(`[rehearsal] ${UPDATE_VERSION}: ${describeProbe(before, crashReportConsent(profile.configDir))}`)
        await app.evaluate(() => { setTimeout(() => { void Promise.reject(new Error('rehearsal: an unhandled error in the update')) }, 0) })
        try {
          await expect.poll(() => releaseHealthNow().crashed, { timeout: 60_000 }).toBeGreaterThan(0)
        } catch (error) {
          // Why nothing arrived: no DSN, no consent, the endpoint gone, or the app unable to reach it (its queue holds the report)
          const after = await probeRehearsal(app).catch(e => String(e))
          const capture = captureAt ? await captureAnswers(captureAt) : false
          const consent = crashReportConsent(profile.configDir)
          await testInfo.attach('rehearsal-probe.json', { body: JSON.stringify({ before, after, consent, captureAt, captureAnswersTheTest: capture }, null, 2), contentType: 'application/json' })
          console.log(`[rehearsal] nothing reached the capture; after the error: ${typeof after === 'string' ? after : describeProbe(after, consent)}; the capture answers the test: ${capture}`)
          throw error
        }
        const health = releaseHealthNow()
        expect(health.halt).toBe(true)
        expect(health.reasons.join('\n')).toContain('new crash group "Error: rehearsal: an unhandled error in the update"')
        console.log(rollout('--percent', '0').trim())
        expect(await servedFeed(pkg.feed)).toEqual({ version: UPDATE_VERSION, staging: 0 })
        recordChange(['--change', '50-0'], `halt rules: ${health.reasons.join('; ')}`)
        // A halt recalls nothing: the install on the update stays on it
        expect(installedVersionNow(pkg)).toBe(pkg.shown(UPDATE_VERSION!))
      })
    }

    await test.step('at 100% the feeds have no share left', async () => {
      console.log(rollout('--percent', '100').trim())
      expect(await servedFeed(pkg.feed)).toEqual({ version: UPDATE_VERSION, staging: null })
      recordChange(['--change', ROLLOUT_RECORD ? '0-100' : '50-100'], ROLLOUT_RECORD ? 'rehearsal: the halt\'s cause was the rehearsal\'s own error' : 'no halt rule met')
    })

    await test.step(`the way back: latest/ serves ${versionA} again, and the install on ${UPDATE_VERSION} stays on it`, async () => {
      console.log(rollout('--point-latest-to', versionA).trim())
      expect((await servedFeed(pkg.feed)).version).toBe(versionA)
      recordChange(['--point-latest-to', versionA], 'the way back (rehearsal)')
      await ui.checkNow()
      await expect(window.getByText("You're up to date").first()).toBeVisible({ timeout: 120_000 })
      await expect(window.getByRole('button', { name: /^Restart to Update/ })).toHaveCount(0)
      expect(installedVersionNow(pkg)).toBe(pkg.shown(UPDATE_VERSION!))
      expect(app.process().exitCode).toBeNull()
    })

    const log = await attachUpdaterLog(testInfo, logFile)
    expect(log).toContain(`Update ${UPDATE_VERSION} verified: ${pkg.installer} matches the signed SHA256SUMS`)
    expect(log).toContain('NEXGILE_UPDATE_URL is ignored')
    expect(log).not.toContain('update-host.invalid')
    // A signed Windows install checked the installer's Authenticode publisher against app-update.yml's publisherName
    if (EXPECT_PUBLISHER_CHECK && process.platform === 'win32') expect(log).toContain('Verifying signature')
  } finally {
    if (!testInfo.attachments.some(a => a.name === 'updater-main.log')) await attachUpdaterLog(testInfo, logFile).catch(() => '')
    ownCapture?.kill()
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
    'Set NEXGILE_E2E_UPDATE_EXPECT=refused-signature (the update is signed with a key the installed app does not hold), refused-hash (its package changed after its list was signed) or refused-copied-list (another release\'s package and signed list, served as this version)')
  test.skip(process.platform === 'darwin', 'macOS: Squirrel.Mac takes the update before the check ends; the code signature protects it')
  test.setTimeout(600_000)
  const pkg = packageUpdate(PACKAGE_TYPE!)
  // B must be downloaded, and so checked, by this install: not taken from the cache of an earlier test
  clearUpdaterCache()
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
  // B must be downloaded, and so checked, by this install: not taken from the cache of an earlier test
  clearUpdaterCache()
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
