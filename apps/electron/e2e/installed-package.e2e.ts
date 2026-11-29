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
 * With NEXGILE_E2E_UPDATE_DIR (a folder holding a newer build's packages and its
 * latest-linux*.yml) and NEXGILE_E2E_UPDATE_VERSION, it also updates the installed
 * app from a local release server: the app must download the file of its own
 * package format and install it with the package manager (run as root, or with
 * sudo/pkexec available).
 */
import { execFileSync } from 'node:child_process'
import { createReadStream, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { expect, test } from './support/fixtures'
import { INSTALLED_APP } from './support/app'
import { setUpCustomEndpoint, sendMessage } from './support/custom-endpoint'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { openSettingsPage } from './support/settings-dialog'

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
  if (expectedType) {
    // electron-updater reads this to update with the same package manager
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

const UPDATE_DIR = process.env.NEXGILE_E2E_UPDATE_DIR?.trim()
const UPDATE_VERSION = process.env.NEXGILE_E2E_UPDATE_VERSION?.trim()

test('updates itself in the package format it was installed with', async ({ launch }) => {
  test.skip(!UPDATE_DIR || !UPDATE_VERSION || !process.env.NEXGILE_E2E_PACKAGE_TYPE, 'Set NEXGILE_E2E_UPDATE_DIR, NEXGILE_E2E_UPDATE_VERSION and NEXGILE_E2E_PACKAGE_TYPE')
  const type = process.env.NEXGILE_E2E_PACKAGE_TYPE!
  test.setTimeout(600_000)

  // A local stand-in for code.nexgile.com: releases/latest/ serves UPDATE_DIR.
  const requests: string[] = []
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]!)
    requests.push(path)
    const name = path.startsWith('/releases/latest/') ? path.slice('/releases/latest/'.length) : ''
    const file = name && !name.includes('/') ? join(UPDATE_DIR!, name) : ''
    let size = 0
    try { size = file ? statSync(file).size : 0 } catch { size = 0 }
    if (!size) { res.writeHead(404); res.end('not found'); return }
    res.writeHead(200, { 'content-length': String(size) })
    createReadStream(file).pipe(res)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const siteUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  try {
    const { app, window } = await launch({ env: { NEXGILE_SITE_URL: siteUrl } })
    llm = await startFakeLlmServer({ reply: 'ok', model: 'fake-model' })
    await setUpCustomEndpoint(window, llm.baseUrl)
    await openSettingsPage(window, 'App')
    await window.getByRole('dialog').getByRole('button', { name: 'Check Now' }).click()
    const restart = window.getByRole('button', { name: `Restart to Update to v${UPDATE_VERSION}` })
    await expect(restart).toBeVisible({ timeout: 300_000 })

    // It fetched this architecture's feed and the package of its own format, nothing else
    const feedName = process.arch === 'x64' ? 'latest-linux.yml' : `latest-linux-${process.arch}.yml`
    expect(requests).toContain(`/releases/latest/${feedName}`)
    const downloads = requests.filter(r => /\.(AppImage|deb|rpm|pacman)$/.test(r))
    expect([...new Set(downloads)]).toEqual([`/releases/latest/Nexgile-Code-${process.arch}.${type}`])

    // Restart: electron-updater installs the package with the system package manager
    // (dpkg, dnf, zypper or pacman, run synchronously in the main process) and quits.
    // While the package manager runs the main process answers nothing, so the click may
    // never be acknowledged; the app closing and the installed version are what count.
    const closed = app.waitForEvent('close', { timeout: 300_000 })
    const clicked = restart.click({ timeout: 300_000 }).catch(() => undefined)
    await closed
    await clicked
    await expect.poll(() => installedPackageVersion(type), { timeout: 300_000, intervals: [2_000] }).toBe(packageManagerVersion(UPDATE_VERSION!, type))
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})
