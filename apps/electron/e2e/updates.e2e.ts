/**
 * Updates come only from the Nexgile release area (issue #1, KR-05):
 * Settings > Check Now finds a newer Nexgile release, downloads it and installs
 * it on restart; an earlier release can be installed from the same page; and
 * after a downgrade the launch check doesn't update straight back.
 *
 * A local server stands in for https://code.nexgile.com/releases (the app is
 * pointed at it with NEXGILE_SITE_URL) and records every request. The update
 * flow runs unpackaged with NEXGILE_FORCE_DEV_UPDATES=1. On Linux the
 * "installed app" is a stand-in AppImage file (APPIMAGE); each published
 * release is a small script that records which version was started, so the
 * test can see electron-updater replace the file and launch the new release.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { REPO_ROOT, type AppProfile } from './support/app'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openSettingsPage } from './support/settings-dialog'

const CURRENT_VERSION = (JSON.parse(readFileSync(join(REPO_ROOT, 'apps', 'electron', 'package.json'), 'utf-8')) as { version: string }).version
const APPIMAGE_NAME = 'Nexgile-Code-x64.AppImage'

test.skip(process.platform !== 'linux', 'The install step is exercised through the Linux AppImage updater')

interface ReleaseServer {
  url: string
  /** Paths requested so far (without query strings). */
  requests: string[]
  /** Which release /releases/latest/ serves. */
  setLatest(version: string): void
  /** Serve this release's file with one byte changed (same size, wrong sha512). */
  corrupt(version: string): void
  close(): Promise<void>
}

/** A published release: a script that appends "<version> started" to `marker` when run. */
function releaseFile(version: string, marker: string): Buffer {
  return Buffer.from(`#!/bin/sh\necho "${version} started" >> "${marker}"\n`)
}

async function startReleaseServer(versions: string[], marker: string): Promise<ReleaseServer> {
  let latest = CURRENT_VERSION
  const requests: string[] = []
  const corrupted = new Set<string>()
  const files = new Map(versions.map(v => [v, releaseFile(v, marker)]))

  const feed = (version: string): string => {
    const file = files.get(version)!
    const sha512 = createHash('sha512').update(file).digest('base64')
    return [
      `version: ${version}`,
      'files:',
      `  - url: ${APPIMAGE_NAME}`,
      `    sha512: ${sha512}`,
      `    size: ${file.length}`,
      `path: ${APPIMAGE_NAME}`,
      `sha512: ${sha512}`,
      `releaseDate: '2026-11-09T00:00:00.000Z'`,
      '',
    ].join('\n')
  }

  const server: Server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!
    requests.push(path)
    if (path === '/releases/versions.json') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ versions: versions.map(version => ({ version, date: '2026-11-01' })) }))
      return
    }
    const match = /^\/releases\/([^/]+)\/(latest-linux\.yml|Nexgile-Code-x64\.AppImage)$/.exec(path)
    const version = match ? (match[1] === 'latest' ? latest : match[1]!) : null
    if (!match || !version || !files.has(version)) {
      res.writeHead(404)
      res.end('not found')
      return
    }
    if (match[2] === 'latest-linux.yml') {
      res.writeHead(200, { 'content-type': 'text/yaml' })
      res.end(feed(version))
    } else {
      let file = files.get(version)!
      if (corrupted.has(version)) {
        file = Buffer.from(file)
        file[file.length - 2] = file[file.length - 2]! ^ 0x01
      }
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(file.length) })
      res.end(file)
    }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    setLatest: (version) => { latest = version },
    corrupt: (version) => { corrupted.add(version) },
    close: () => new Promise(resolve => server.close(() => resolve())),
  }
}

interface UpdateSetup {
  releases: ReleaseServer
  appImage: string
  marker: string
  env: Record<string, string>
}

let llm: FakeLlmServer
let setup: UpdateSetup | null = null

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Hello.' })
})

test.afterEach(async () => {
  await llm.close()
  await setup?.releases.close()
  setup = null
})

async function prepare(profile: AppProfile, versions: string[]): Promise<UpdateSetup> {
  const installDir = join(profile.home, 'Applications')
  mkdirSync(installDir, { recursive: true })
  const appImage = join(installDir, APPIMAGE_NAME)
  const marker = join(profile.home, 'started-releases.log')
  writeFileSync(appImage, `#!/bin/sh\necho "${CURRENT_VERSION} started" >> "${marker}"\n`, { mode: 0o755 })
  const releases = await startReleaseServer(versions, marker)
  setup = {
    releases,
    appImage,
    marker,
    env: {
      NEXGILE_SITE_URL: releases.url,
      NEXGILE_FORCE_DEV_UPDATES: '1',
      APPIMAGE: appImage,
    },
  }
  return setup
}

/** Hosts electron-updater's own network session contacted (in addition to the release server's log). */
async function recordUpdaterHosts(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ session }) => {
    const seen: string[] = []
    ;(globalThis as { __updaterHosts?: string[] }).__updaterHosts = seen
    for (const s of [session.fromPartition('electron-updater', { cache: false }), session.defaultSession]) {
      s.webRequest.onBeforeRequest((details, callback) => {
        // Network requests only: the app's own files (lazy-loaded screens) are not hosts
        try {
          const url = new URL(details.url)
          if (url.protocol === 'http:' || url.protocol === 'https:') seen.push(url.host)
        } catch { /* ignore */ }
        callback({})
      })
    }
  })
}

function updaterHosts(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => (globalThis as { __updaterHosts?: string[] }).__updaterHosts ?? [])
}

function storedConfig(profile: AppProfile): Record<string, unknown> {
  return JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')) as Record<string, unknown>
}

function aboutCard(window: Page) {
  return window.getByRole('dialog')
}

/** Restart to install: the app quits, electron-updater swaps the AppImage and starts the new one. */
async function restartToInstall(app: ElectronApplication, window: Page, version: string): Promise<void> {
  const closed = app.waitForEvent('close', { timeout: 60_000 })
  await window.getByRole('button', { name: `Restart to Update to v${version}` }).click()
  await closed
}

async function waitForStartedRelease(marker: string, version: string): Promise<void> {
  await expect.poll(() => (existsSync(marker) ? readFileSync(marker, 'utf-8') : ''), { timeout: 20_000 })
    .toContain(`${version} started`)
}

test('Check Now finds a newer Nexgile release, downloads it and installs it on restart (KR-05)', async ({ launch, profile }) => {
  const { releases, appImage, marker, env } = await prepare(profile, ['99.0.0', CURRENT_VERSION])
  const { app, window, pageErrors, mainLog } = await launch({ env })
  await recordUpdaterHosts(app)

  // The launch check asked the Nexgile feed and found nothing newer.
  await expect.poll(() => releases.requests).toContain('/releases/latest/latest-linux.yml')

  await completeOnboardingWithFakeLlm(window, llm)
  await openSettingsPage(window, 'App')
  await expect(aboutCard(window).getByText(CURRENT_VERSION, { exact: true })).toBeVisible()

  // A newer release is published; Check Now finds it and downloads it.
  releases.setLatest('99.0.0')
  await aboutCard(window).getByRole('button', { name: 'Check Now' }).click()
  await expect(window.getByRole('button', { name: 'Restart to Update to v99.0.0' })).toBeVisible({ timeout: 60_000 })
  expect(releases.requests).toContain(`/releases/latest/${APPIMAGE_NAME}`)

  // Nothing went to the upstream Craft Agents service.
  const hosts = await updaterHosts(app)
  expect(hosts.length).toBeGreaterThan(0)
  expect(hosts.every(host => host === new URL(releases.url).host)).toBe(true)
  expect(mainLog.join('')).not.toContain('thecraftagents.com')
  expect(pageErrors).toEqual([])

  await restartToInstall(app, window, '99.0.0')
  await waitForStartedRelease(marker, '99.0.0')
  expect(readFileSync(appImage, 'utf-8')).toContain('99.0.0 started')
})

test('installs an earlier Nexgile release from Settings and holds the newest one (KR-05 downgrade)', async ({ launch, profile }) => {
  const { releases, appImage, marker, env } = await prepare(profile, ['0.15.0', CURRENT_VERSION])
  const { app, window, pageErrors } = await launch({ env })
  await recordUpdaterHosts(app)

  await completeOnboardingWithFakeLlm(window, llm)
  await openSettingsPage(window, 'App')

  // The list comes from /releases/versions.json and leaves out the running version.
  await aboutCard(window).getByRole('button', { name: 'Choose version' }).click()
  await expect(window.getByRole('button', { name: new RegExp(`^v${CURRENT_VERSION.replace(/\./g, '\\.')}\\b`) })).toHaveCount(0)
  await window.getByRole('button', { name: /^v0\.15\.0\b/ }).click()
  await aboutCard(window).getByRole('button', { name: 'Install', exact: true }).click()

  await expect(window.getByRole('button', { name: 'Restart to Update to v0.15.0' })).toBeVisible({ timeout: 60_000 })
  expect(releases.requests).toContain('/releases/versions.json')
  expect(releases.requests).toContain('/releases/0.15.0/latest-linux.yml')
  expect(releases.requests).toContain(`/releases/0.15.0/${APPIMAGE_NAME}`)
  // The newest release is held so the next launch doesn't undo the downgrade.
  expect(storedConfig(profile).updateHoldVersion).toBe(CURRENT_VERSION)
  expect((await updaterHosts(app)).every(host => host === new URL(releases.url).host)).toBe(true)
  expect(pageErrors).toEqual([])

  await restartToInstall(app, window, '0.15.0')
  await waitForStartedRelease(marker, '0.15.0')
  expect(readFileSync(appImage, 'utf-8')).toContain('0.15.0 started')
})

test('a held release is not downloaded on launch, but Check Now and newer releases still update (KR-05)', async ({ launch, profile }) => {
  const { releases, env } = await prepare(profile, ['99.0.0', '99.1.0', CURRENT_VERSION])

  // First run: onboarding only.
  {
    const { app, window } = await launch({ env })
    await completeOnboardingWithFakeLlm(window, llm)
    await app.close()
  }

  // As after installing an earlier version: the newest release (99.0.0) is held.
  const config = storedConfig(profile)
  writeFileSync(join(profile.configDir, 'config.json'), JSON.stringify({ ...config, updateHoldVersion: '99.0.0' }, null, 2))
  releases.setLatest('99.0.0')
  releases.requests.length = 0
  {
    const { app, window, mainLog } = await launch({ env })
    await expect.poll(() => mainLog.join('')).toContain('99.0.0 is held after a downgrade')
    expect(releases.requests).toContain('/releases/latest/latest-linux.yml')
    expect(releases.requests).not.toContain(`/releases/latest/${APPIMAGE_NAME}`)
    expect(storedConfig(profile).updateHoldVersion).toBe('99.0.0')

    // Check Now is the user asking: it lifts the hold and downloads 99.0.0.
    await openSettingsPage(window, 'App')
    await aboutCard(window).getByRole('button', { name: 'Check Now' }).click()
    await expect(window.getByRole('button', { name: 'Restart to Update to v99.0.0' })).toBeVisible({ timeout: 60_000 })
    expect(storedConfig(profile).updateHoldVersion).toBeUndefined()
    await app.close()
  }

  // Held again, but a newer release than the held one comes out: the launch check downloads it.
  writeFileSync(join(profile.configDir, 'config.json'), JSON.stringify({ ...storedConfig(profile), updateHoldVersion: '99.0.0' }, null, 2))
  releases.setLatest('99.1.0')
  releases.requests.length = 0
  {
    const { window } = await launch({ env })
    await expect.poll(() => releases.requests, { timeout: 60_000 }).toContain(`/releases/latest/${APPIMAGE_NAME}`)
    await expect.poll(() => storedConfig(profile).updateHoldVersion).toBeUndefined()
    await openSettingsPage(window, 'App')
    await expect(window.getByRole('button', { name: 'Restart to Update to v99.1.0' })).toBeVisible({ timeout: 60_000 })
  }
})

test('a download that fails its checksum is never installed, and an unreachable release server is an error, not "up to date" (KR-05)', async ({ launch, profile }) => {
  const { releases, appImage, env } = await prepare(profile, ['99.0.0', CURRENT_VERSION])
  const installed = readFileSync(appImage, 'utf-8')
  const { window, pageErrors } = await launch({ env })
  await completeOnboardingWithFakeLlm(window, llm)
  await openSettingsPage(window, 'App')

  // A newer release whose file does not match the sha512 in the feed (tampered or truncated)
  releases.corrupt('99.0.0')
  releases.setLatest('99.0.0')
  await aboutCard(window).getByRole('button', { name: 'Check Now' }).click()
  await expect.poll(() => releases.requests, { timeout: 60_000 }).toContain(`/releases/latest/${APPIMAGE_NAME}`)
  await expect(aboutCard(window).getByRole('alert').filter({ hasText: 'Update failed:' })).toContainText(/sha512/i, { timeout: 60_000 })
  await expect(window.getByRole('button', { name: 'Restart to Update to v99.0.0' })).toHaveCount(0)
  expect(readFileSync(appImage, 'utf-8')).toBe(installed)

  // The release server goes away (offline): Check Now says it failed, never "You're up to date"
  await releases.close()
  await aboutCard(window).getByRole('button', { name: 'Check Now' }).click()
  await expect(window.getByText('Failed to check for updates').first()).toBeVisible({ timeout: 30_000 })
  await expect(window.getByText("You're up to date")).toHaveCount(0)
  await expect(window.getByRole('button', { name: 'Restart to Update to v99.0.0' })).toHaveCount(0)
  expect(readFileSync(appImage, 'utf-8')).toBe(installed)
  expect(pageErrors).toEqual([])
})
