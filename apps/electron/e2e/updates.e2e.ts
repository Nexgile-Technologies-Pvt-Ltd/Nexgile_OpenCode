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
 *
 * DSK-05 adds a staged rollout (the feed's `stagingPercentage` against each install's
 * <userData>/.updaterId), a download cut off half-way, and latest/ pointed back at the
 * previous release (`release:rollout --point-latest-to`).
 *
 * DSK-15: each release folder also serves SHA256SUMS and SHA256SUMS.sig, signed with a key
 * made for the test run; the app trusts it through NEXGILE_UPDATE_KEYS_DIR (read only by an
 * unpackaged app). An update whose list names another hash, whose signature is another
 * key's, or whose folder serves an older release's file with that release's own signed list
 * (`replay`), is downloaded but never installed; a non-HTTPS update host is ignored.
 *
 * The managed setting `appUpdates: off` (an organization that installs each version itself): nothing is asked of the
 * release area, offered or installed, and an update that was ready before the policy arrived is taken back.
 */
import { createHash, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { createProfile, launchApp, REPO_ROOT, type AppProfile, type RunningApp } from './support/app'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openSettingsPage, switchSettingsPage } from './support/settings-dialog'
import { signUpdateSums, updateKeyId } from '../../../packages/shared/src/version/update-signature'

const CURRENT_VERSION = (JSON.parse(readFileSync(join(REPO_ROOT, 'apps', 'electron', 'package.json'), 'utf-8')) as { version: string }).version
const APPIMAGE_NAME = 'Nexgile-Code-x64.AppImage'

test.skip(process.platform !== 'linux', 'The install step is exercised through the Linux AppImage updater')

interface ReleaseServer {
  url: string
  /** Paths requested so far (without query strings). */
  requests: string[]
  /** The release served by each download of an installer. */
  downloads: string[]
  /** The x-user-staging-id header of each feed request (electron-updater sends the install's .updaterId). */
  feedStagingIds: string[]
  /** Which release /releases/latest/ serves. */
  setLatest(version: string): void
  /** The feeds' stagingPercentage (DSK-05); null serves no field. */
  setStaging(percent: number | null): void
  /** Serve this release's file with one byte changed (same size, wrong sha512). */
  corrupt(version: string): void
  /** Close the connection after half of this release's file (true), or serve it whole again (false). */
  cut(version: string, on: boolean): void
  /**
   * DSK-15: how this release's SHA256SUMS and SHA256SUMS.sig are served. `signed` (default): the file's hash, signed
   * with the key the app trusts; `other-hash`: the signed list names another hash than the file's (the file on the
   * host was replaced); `other-key`: the right list, signed with a key the app does not hold.
   */
  setList(version: string, mode: 'signed' | 'other-hash' | 'other-key'): void
  /**
   * DSK-15: serve release `from`'s file and its own signed SHA256SUMS and SHA256SUMS.sig as `version` (the feed says
   * `version` and names `from`'s file): a list copied from another release folder, to install an older package under
   * a newer version. null serves `version`'s own files again.
   */
  replay(version: string, from: string | null): void
  close(): Promise<void>
}

/** DSK-15: the key a test run signs its releases' SHA256SUMS with, and the folder that holds its public key. */
interface UpdateKeys {
  dir: string
  key: KeyObject
  /** Another key, whose public part the app does not hold. */
  other: KeyObject
}

function makeUpdateKeys(home: string): UpdateKeys {
  const dir = join(home, 'update-keys')
  mkdirSync(dir, { recursive: true })
  const pair = generateKeyPairSync('ed25519')
  writeFileSync(join(dir, `${updateKeyId(pair.publicKey)}.pem`), pair.publicKey.export({ type: 'spki', format: 'pem' }).toString())
  return { dir, key: pair.privateKey, other: generateKeyPairSync('ed25519').privateKey }
}

/** A published release: a script that appends "<version> started" to `marker` when run. */
function releaseFile(version: string, marker: string): Buffer {
  return Buffer.from(`#!/bin/sh\necho "${version} started" >> "${marker}"\n`)
}

async function startReleaseServer(versions: string[], marker: string, keys: UpdateKeys): Promise<ReleaseServer> {
  let latest = CURRENT_VERSION
  const listModes = new Map<string, 'signed' | 'other-hash' | 'other-key'>()
  const replays = new Map<string, string>()
  let staging: number | null = null
  const requests: string[] = []
  const downloads: string[] = []
  const feedStagingIds: string[] = []
  const corrupted = new Set<string>()
  const cutOff = new Set<string>()
  const files = new Map(versions.map(v => [v, releaseFile(v, marker)]))
  /** The release whose file and signed list `version`'s folder serves (itself, unless replayed). */
  const source = (version: string): string => replays.get(version) ?? version

  const feed = (version: string): string => {
    const file = files.get(source(version))!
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
      ...(staging === null ? [] : [`stagingPercentage: ${staging}`]),
      '',
    ].join('\n')
  }

  // releases/<version>/SHA256SUMS and its signature (DSK-15), as publish.ts writes them
  const sums = (version: string): string => {
    if (source(version) !== version) return sums(source(version))
    const mode = listModes.get(version) ?? 'signed'
    const hash = mode === 'other-hash' ? createHash('sha256').update('another package').digest('hex') : createHash('sha256').update(files.get(version)!).digest('hex')
    return `${hash}  ${APPIMAGE_NAME}\n`
  }
  const signature = (version: string): string => {
    if (source(version) !== version) return signature(source(version))
    return signUpdateSums(listModes.get(version) === 'other-key' ? keys.other : keys.key, version, sums(version))
  }

  const server: Server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!
    requests.push(path)
    if (path === '/releases/versions.json') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ versions: versions.map(version => ({ version, date: '2026-11-01' })) }))
      return
    }
    const match = /^\/releases\/([^/]+)\/(latest-linux\.yml|Nexgile-Code-x64\.AppImage|SHA256SUMS|SHA256SUMS\.sig)$/.exec(path)
    const version = match ? (match[1] === 'latest' ? latest : match[1]!) : null
    if (!match || !version || !files.has(version)) {
      res.writeHead(404)
      res.end('not found')
      return
    }
    if (match[2] === 'SHA256SUMS' || match[2] === 'SHA256SUMS.sig') {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(match[2] === 'SHA256SUMS' ? sums(version) : signature(version))
      return
    }
    if (match[2] === 'latest-linux.yml') {
      feedStagingIds.push(String(req.headers['x-user-staging-id'] ?? ''))
      res.writeHead(200, { 'content-type': 'text/yaml' })
      res.end(feed(version))
    } else {
      let file = files.get(source(version))!
      downloads.push(version)
      if (corrupted.has(version)) {
        file = Buffer.from(file)
        file[file.length - 2] = file[file.length - 2]! ^ 0x01
      }
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(file.length) })
      if (cutOff.has(version)) {
        // The connection drops half-way, as on a train or a flaky Wi-Fi
        res.write(file.subarray(0, Math.floor(file.length / 2)))
        setTimeout(() => res.socket?.destroy(), 100)
        return
      }
      res.end(file)
    }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    downloads,
    feedStagingIds,
    setLatest: (version) => { latest = version },
    setStaging: (percent) => { staging = percent },
    corrupt: (version) => { corrupted.add(version) },
    cut: (version, on) => { if (on) cutOff.add(version); else cutOff.delete(version) },
    setList: (version, mode) => { listModes.set(version, mode) },
    replay: (version, from) => { if (from) replays.set(version, from); else replays.delete(version) },
    close: () => new Promise(resolve => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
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
  const keys = makeUpdateKeys(profile.home)
  const releases = await startReleaseServer(versions, marker, keys)
  setup = {
    releases,
    appImage,
    marker,
    env: {
      NEXGILE_SITE_URL: releases.url,
      NEXGILE_FORCE_DEV_UPDATES: '1',
      NEXGILE_UPDATE_KEYS_DIR: keys.dir,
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

// ─── DSK-05: staged rollout and an interrupted download ──────────────────────

/** Staging IDs electron-updater reads the last four bytes of (readUInt32BE(12) / 0xffffffff): 0 and 1. */
const INSIDE_ANY_SHARE = '5a3f1c2e-8b4d-4e6f-9a7b-1c2d00000000'
const OUTSIDE_EVERY_SHARE = '5a3f1c2e-8b4d-4e6f-9a7b-1c2dffffffff'

interface Install {
  profile: AppProfile
  env: Record<string, string>
  launch(): Promise<RunningApp>
}

/**
 * Give an install the staging ID it reads at its first update check of a launch: launch once (onboarding, and
 * Electron's userData folder), close, write <userData>/.updaterId.
 */
async function setStagingId(install: Install, id: string): Promise<void> {
  const { app, window } = await install.launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const userData = await app.evaluate(({ app }) => app.getPath('userData'))
  await app.close()
  writeFileSync(join(userData, '.updaterId'), id)
}

/** The app's main.log (electron-updater's own lines go there, not to the console the test reads). */
async function updaterLog(running: RunningApp): Promise<string> {
  const logs = await running.app.evaluate(({ app }) => app.getPath('logs'))
  const file = join(logs, 'main.log')
  return existsSync(file) ? readFileSync(file, 'utf-8') : ''
}

async function checkNow(window: Page): Promise<void> {
  await aboutCard(window).getByRole('button', { name: 'Check Now' }).click()
}

async function expectUpToDate(window: Page): Promise<void> {
  await expect(window.getByText("You're up to date").first()).toBeVisible({ timeout: 60_000 })
  await expect(window.getByRole('button', { name: /^Restart to Update/ })).toHaveCount(0)
}

test('a staged rollout reaches only the installs inside its share; 0 halts it and no field reaches everyone (DSK-05)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { releases, env } = await prepare(profile, ['99.0.0', '99.1.0', '99.2.0', CURRENT_VERSION])
  // A second install on this machine: its own profile and stand-in AppImage, the same release server
  const otherProfile = createProfile()
  const otherAppImage = join(otherProfile.home, 'Applications', APPIMAGE_NAME)
  mkdirSync(join(otherProfile.home, 'Applications'), { recursive: true })
  writeFileSync(otherAppImage, `#!/bin/sh\necho "${CURRENT_VERSION} started" >> "${join(otherProfile.home, 'started-releases.log')}"\n`, { mode: 0o755 })
  const otherEnv = { ...env, APPIMAGE: otherAppImage }
  const launchedOther: RunningApp[] = []
  const inside: Install = { profile, env, launch: () => launch({ env }) }
  const outside: Install = {
    profile: otherProfile,
    env: otherEnv,
    launch: async () => {
      const running = await launchApp(otherProfile, { env: otherEnv })
      launchedOther.push(running)
      return running
    },
  }

  try {
    await setStagingId(inside, INSIDE_ANY_SHARE)
    await setStagingId(outside, OUTSIDE_EVERY_SHARE)

    // 99.0.0 goes to half of the installs
    releases.setStaging(50)
    releases.setLatest('99.0.0')
    const a = await inside.launch()
    await openSettingsPage(a.window, 'App')
    await expect(a.window.getByRole('button', { name: 'Restart to Update to v99.0.0' })).toBeVisible({ timeout: 60_000 })
    const downloadsInside = releases.downloads.length
    expect(downloadsInside).toBeGreaterThan(0)

    const b = await outside.launch()
    await openSettingsPage(b.window, 'App')
    await checkNow(b.window)
    await expectUpToDate(b.window)
    expect(releases.downloads.length).toBe(downloadsInside)
    // Both asked the feed with their own ID (electron-updater's x-user-staging-id header), and electron-updater
    // placed them at 0 and 1 of the share
    expect(releases.feedStagingIds).toEqual(expect.arrayContaining([INSIDE_ANY_SHARE, OUTSIDE_EVERY_SHARE]))
    expect(await updaterLog(a)).toContain(`Staging percentage: 0.5, percentage: 0, user id: ${INSIDE_ANY_SHARE}`)
    expect(await updaterLog(b)).toContain(`Staging percentage: 0.5, percentage: 1, user id: ${OUTSIDE_EVERY_SHARE}`)

    // Halted at 0: 99.1.0 reaches neither, and the install inside no longer offers 99.0.0
    releases.setStaging(0)
    releases.setLatest('99.1.0')
    await checkNow(a.window)
    await expectUpToDate(a.window)
    await checkNow(b.window)
    await expectUpToDate(b.window)
    expect(releases.downloads.length).toBe(downloadsInside)

    // No field: 99.2.0 reaches both
    releases.setStaging(null)
    releases.setLatest('99.2.0')
    await checkNow(a.window)
    await expect(a.window.getByRole('button', { name: 'Restart to Update to v99.2.0' })).toBeVisible({ timeout: 60_000 })
    await checkNow(b.window)
    await expect(b.window.getByRole('button', { name: 'Restart to Update to v99.2.0' })).toBeVisible({ timeout: 60_000 })
    expect(releases.downloads.filter(version => version === '99.2.0').length).toBeGreaterThanOrEqual(2)
    expect(a.pageErrors).toEqual([])
    expect(b.pageErrors).toEqual([])
  } finally {
    for (const running of launchedOther) await running.app.close().catch(() => {})
    otherProfile.dispose()
  }
})

test('a download cut off half-way is an error, installs nothing, and the next Check Now installs the release (DSK-05)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { releases, appImage, marker, env } = await prepare(profile, ['99.0.0', CURRENT_VERSION])
  const installed = readFileSync(appImage, 'utf-8')
  {
    const { app, window, pageErrors } = await launch({ env })
    await completeOnboardingWithFakeLlm(window, llm)
    await openSettingsPage(window, 'App')

    // The connection drops half-way through 99.0.0
    releases.cut('99.0.0', true)
    releases.setLatest('99.0.0')
    await checkNow(window)
    await expect.poll(() => releases.downloads, { timeout: 60_000 }).toContain('99.0.0')
    await expect(aboutCard(window).getByRole('alert').filter({ hasText: 'Update failed:' })).toBeVisible({ timeout: 60_000 })
    await expect(window.getByRole('button', { name: /^Restart to Update/ })).toHaveCount(0)
    expect(pageErrors).toEqual([])

    // Quitting installs nothing: the installed app is still the one it was
    await app.close()
    expect(readFileSync(appImage, 'utf-8')).toBe(installed)
    expect(existsSync(marker) ? readFileSync(marker, 'utf-8') : '').not.toContain('99.0.0 started')
  }

  // The next launch is still version A; with the server working again, Check Now downloads and installs B
  releases.cut('99.0.0', false)
  releases.setLatest(CURRENT_VERSION)
  {
    const { app, window, pageErrors } = await launch({ env })
    await openSettingsPage(window, 'App')
    await expect(aboutCard(window).getByText(CURRENT_VERSION, { exact: true })).toBeVisible()
    releases.setLatest('99.0.0')
    await checkNow(window)
    await expect(window.getByRole('button', { name: 'Restart to Update to v99.0.0' })).toBeVisible({ timeout: 60_000 })
    expect(pageErrors).toEqual([])
    await restartToInstall(app, window, '99.0.0')
    await waitForStartedRelease(marker, '99.0.0')
    expect(readFileSync(appImage, 'utf-8')).toContain('99.0.0 started')
  }
})

test('once latest/ is pointed back at the previous release, an older install updates to it and an install on the bad release stays (DSK-05)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  // 0.0.1 stands for the previous release when this install (CURRENT_VERSION) took the bad one; 99.0.0 for the
  // previous release when this install is older than it
  const { releases, env } = await prepare(profile, ['0.0.1', '99.0.0', CURRENT_VERSION])
  const { window, pageErrors } = await launch({ env })
  await completeOnboardingWithFakeLlm(window, llm)
  await openSettingsPage(window, 'App')

  // On the bad release: latest/ now serves an older version, and allowDowngrade is off, so nothing changes
  releases.setLatest('0.0.1')
  await checkNow(window)
  await expectUpToDate(window)
  expect(releases.downloads).toEqual([])

  // On an older version than the previous release: latest/ serves it, so the install updates to it
  releases.setLatest('99.0.0')
  await checkNow(window)
  await expect(window.getByRole('button', { name: 'Restart to Update to v99.0.0' })).toBeVisible({ timeout: 60_000 })
  expect([...new Set(releases.downloads)]).toEqual(['99.0.0'])
  expect(pageErrors).toEqual([])
})

// ─── DSK-15: every update is checked against its release's signed SHA256SUMS ─────────────────

/** Installer files left in electron-updater's pending folder (<home>/.cache/<name>-updater/pending on Linux). */
async function pendingDownloads(running: RunningApp): Promise<string[]> {
  const cache = await running.app.evaluate(({ app }) => process.env.XDG_CACHE_HOME || `${app.getPath('home')}/.cache`)
  if (!existsSync(cache)) return []
  const found: string[] = []
  for (const dir of readdirSync(cache).filter(name => name.endsWith('-updater'))) {
    const pending = join(cache, dir, 'pending')
    if (!existsSync(pending)) continue
    for (const name of readdirSync(pending)) if (name.endsWith('.AppImage')) found.push(join(pending, name))
  }
  return found
}

function notVerified(window: Page) {
  return aboutCard(window).getByRole('alert').filter({ hasText: 'This update could not be verified, so it was not installed.' })
}

test('an update whose signed list names another hash, or is signed with another key, is downloaded but never installed (DSK-15)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { releases, appImage, marker, env } = await prepare(profile, ['99.0.0', '99.1.0', CURRENT_VERSION])
  const installed = readFileSync(appImage, 'utf-8')
  {
    const running = await launch({ env })
    const { app, window, pageErrors } = running
    await completeOnboardingWithFakeLlm(window, llm)
    await openSettingsPage(window, 'App')

    // The signed SHA256SUMS of 99.0.0 names another hash than the file the feed serves
    releases.setList('99.0.0', 'other-hash')
    releases.setLatest('99.0.0')
    await checkNow(window)
    await expect.poll(() => releases.downloads, { timeout: 60_000 }).toContain('99.0.0')
    await expect(notVerified(window)).toBeVisible({ timeout: 60_000 })
    await expect(window.getByRole('button', { name: /^Restart to Update/ })).toHaveCount(0)
    expect(releases.requests).toEqual(expect.arrayContaining(['/releases/99.0.0/SHA256SUMS', '/releases/99.0.0/SHA256SUMS.sig']))
    expect(await pendingDownloads(running)).toEqual([])
    expect(await updaterLog(running)).toContain('Update 99.0.0 was not verified (hash-mismatch)')

    // 99.1.0: the right list, signed with a key the app does not hold
    releases.setList('99.1.0', 'other-key')
    releases.setLatest('99.1.0')
    await checkNow(window)
    await expect.poll(() => releases.downloads, { timeout: 60_000 }).toContain('99.1.0')
    await expect.poll(() => updaterLog(running), { timeout: 60_000 }).toContain('Update 99.1.0 was not verified (signature-invalid)')
    await expect(notVerified(window)).toBeVisible()
    await expect(window.getByRole('button', { name: /^Restart to Update/ })).toHaveCount(0)
    expect(await pendingDownloads(running)).toEqual([])
    expect(pageErrors).toEqual([])

    // Quitting installs nothing (on Linux install-on-quit waits for the check to pass)
    await app.close()
    await new Promise(resolve => setTimeout(resolve, 3_000))
    expect(readFileSync(appImage, 'utf-8')).toBe(installed)
    expect(existsSync(marker) ? readFileSync(marker, 'utf-8') : '').not.toMatch(/99\.[01]\.0 started/)
  }

  // A correctly signed release installs as before
  releases.setList('99.1.0', 'signed')
  {
    const running = await launch({ env })
    await openSettingsPage(running.window, 'App')
    await checkNow(running.window)
    await expect(running.window.getByRole('button', { name: 'Restart to Update to v99.1.0' })).toBeVisible({ timeout: 60_000 })
    expect(await updaterLog(running)).toMatch(/Update 99\.1\.0 verified: Nexgile-Code-x64\.AppImage matches the signed SHA256SUMS \(key [0-9a-f]{16}/)
    await restartToInstall(running.app, running.window, '99.1.0')
    await waitForStartedRelease(marker, '99.1.0')
    expect(readFileSync(appImage, 'utf-8')).toContain('99.1.0 started')
  }
})

test('a release folder serving an older release\'s file with that release\'s own signed list is refused (DSK-15)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { releases, appImage, marker, env } = await prepare(profile, ['99.0.0', '99.1.0', CURRENT_VERSION])
  const installed = readFileSync(appImage, 'utf-8')
  const running = await launch({ env })
  const { app, window, pageErrors } = running
  await completeOnboardingWithFakeLlm(window, llm)
  await openSettingsPage(window, 'App')

  // 99.1.0's folder serves 99.0.0's file, its feed names that file, and its SHA256SUMS and .sig are 99.0.0's own,
  // genuine and signed with the key the app trusts: every hash matches, only the signed version (99.0.0) does not
  releases.replay('99.1.0', '99.0.0')
  releases.setLatest('99.1.0')
  await checkNow(window)
  await expect.poll(() => releases.downloads, { timeout: 60_000 }).toContain('99.1.0')
  await expect.poll(() => updaterLog(running), { timeout: 60_000 }).toContain('Update 99.1.0 was not verified (signature-invalid)')
  await expect(notVerified(window)).toBeVisible()
  await expect(window.getByRole('button', { name: /^Restart to Update/ })).toHaveCount(0)
  expect(releases.requests).toEqual(expect.arrayContaining(['/releases/99.1.0/SHA256SUMS', '/releases/99.1.0/SHA256SUMS.sig']))
  expect(await pendingDownloads(running)).toEqual([])
  expect(pageErrors).toEqual([])

  // Once the folder serves 99.1.0's own files again, the next Check Now installs it
  releases.replay('99.1.0', null)
  await checkNow(window)
  await expect(window.getByRole('button', { name: 'Restart to Update to v99.1.0' })).toBeVisible({ timeout: 60_000 })
  expect(await updaterLog(running)).toMatch(/Update 99\.1\.0 verified: Nexgile-Code-x64\.AppImage matches the signed SHA256SUMS/)
  expect(readFileSync(appImage, 'utf-8')).toBe(installed)
  await restartToInstall(app, window, '99.1.0')
  await waitForStartedRelease(marker, '99.1.0')
  expect(readFileSync(appImage, 'utf-8')).toContain('99.1.0 started')
  expect(readFileSync(marker, 'utf-8')).not.toContain('99.0.0 started')
})

test('an earlier release is checked against its own signed list before it can be installed (DSK-15)', async ({ launch, profile }) => {
  const { releases, env } = await prepare(profile, ['0.15.0', CURRENT_VERSION])
  const { window, pageErrors } = await launch({ env })
  await completeOnboardingWithFakeLlm(window, llm)
  await openSettingsPage(window, 'App')

  // As an older release published before DSK-15: its list is not signed with a key the app holds
  releases.setList('0.15.0', 'other-key')
  await aboutCard(window).getByRole('button', { name: 'Choose version' }).click()
  await window.getByRole('button', { name: /^v0\.15\.0\b/ }).click()
  await aboutCard(window).getByRole('button', { name: 'Install', exact: true }).click()
  await expect(notVerified(window)).toBeVisible({ timeout: 60_000 })
  await expect(window.getByRole('button', { name: /^Restart to Update/ })).toHaveCount(0)
  expect(releases.requests).toContain('/releases/0.15.0/SHA256SUMS.sig')
  // Not held: nothing was installed, so the newest release stays the one to update to
  expect(storedConfig(profile).updateHoldVersion).toBeUndefined()
  expect(pageErrors).toEqual([])
})

test('a non-HTTPS update host is ignored and named in main.log; http://127.0.0.1 is still used (DSK-15)', async ({ launch, profile }) => {
  // No NEXGILE_FORCE_DEV_UPDATES: the unpackaged app checks nothing, so code.nexgile.com is not contacted
  let seen = 0
  {
    const running = await launch({ env: { NEXGILE_UPDATE_URL: 'http://example.com/releases' } })
    await expect.poll(() => updaterLog(running)).toContain('NEXGILE_UPDATE_URL is ignored')
    const log = await updaterLog(running)
    expect(log).toContain('Update feed: https://code.nexgile.com/releases/latest')
    expect(log).not.toContain('example.com/releases/latest')
    await running.app.close()
    seen = log.length
  }
  const { releases, env } = await prepare(profile, ['99.0.0', CURRENT_VERSION])
  {
    const running = await launch({ env: { ...env, NEXGILE_SITE_URL: '', NEXGILE_UPDATE_URL: `${releases.url}/releases` } })
    await expect.poll(() => releases.requests, { timeout: 60_000 }).toContain('/releases/latest/latest-linux.yml')
    // This launch's lines only (the profile's main.log also holds the first launch's)
    const log = (await updaterLog(running)).slice(seen)
    expect(log).toContain(`Update feed: ${releases.url}/releases/latest`)
    expect(log).not.toContain('is ignored')
  }
})

/** The organization's policy file, as NEXGILE_MANAGED_SETTINGS_FILE names it. */
function policyFile(profile: AppProfile, settings: Record<string, unknown>): string {
  const file = join(profile.home, 'managed-settings.json')
  writeFileSync(file, JSON.stringify(settings))
  return file
}

test('an organization that installs the versions itself: the app asks for nothing, offers nothing and installs nothing', async ({ launch, profile }, testInfo) => {
  const { releases, appImage, marker, env } = await prepare(profile, ['99.0.0', CURRENT_VERSION])
  releases.setLatest('99.0.0')
  const installed = readFileSync(appImage, 'utf-8')
  const running = await launch({
    env: { ...env, NEXGILE_MANAGED_SETTINGS_FILE: policyFile(profile, { appUpdates: 'off' }) },
  })
  const { app, window, pageErrors } = running
  await completeOnboardingWithFakeLlm(window, llm)
  await openSettingsPage(window, 'App')

  // About says who installs new versions, in place of the controls
  const about = aboutCard(window)
  await expect(about.getByTestId('updates-off')).toHaveText('Set by your organisation')
  await expect(about.getByText('Your organisation installs new versions of Nexgile Code on this computer.')).toBeVisible()
  await expect(about.getByText(CURRENT_VERSION, { exact: true })).toBeVisible()
  await expect(about.getByRole('button', { name: 'Install guide' })).toBeVisible()
  for (const gone of ['Check Now', 'Choose version', 'Update channel', 'Download page']) {
    await expect(about.getByRole('button', { name: gone })).toHaveCount(0)
  }
  await about.getByTestId('updates-off').scrollIntoViewIfNeeded()
  await window.screenshot({ path: testInfo.outputPath('updates-off.png') })

  // Asked directly, the main process refuses
  const answers = await window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: {
      checkForUpdates(): Promise<unknown>
      listUpdateVersions(): Promise<unknown>
      installUpdateVersion(version: string): Promise<unknown>
      installUpdate(): Promise<unknown>
    } }).electronAPI
    const answer = (asked: Promise<unknown>) => asked.then(() => 'accepted', (error: unknown) => (error instanceof Error ? error.message : String(error)))
    return Promise.all([answer(api.checkForUpdates()), answer(api.listUpdateVersions()), answer(api.installUpdateVersion('99.0.0')), answer(api.installUpdate())])
  })
  for (const answer of answers) expect(answer).toContain('Your organisation installs new versions of Nexgile Code')

  // Nothing was asked of the release area since the start, and quitting installs nothing
  expect(await updaterLog(running)).toContain('managed setting appUpdates')
  expect(pageErrors).toEqual([])
  await app.close()
  expect(releases.requests).toEqual([])
  expect(readFileSync(appImage, 'utf-8')).toBe(installed)
  expect(existsSync(marker)).toBe(false)
})

test('an update that was ready is taken back when the organization takes over the versions', async ({ launch, profile }) => {
  const { releases, appImage, marker, env } = await prepare(profile, ['99.0.0', CURRENT_VERSION])
  const file = policyFile(profile, { updateChannel: 'stable' })
  const running = await launch({ env: { ...env, NEXGILE_MANAGED_SETTINGS_FILE: file } })
  const { app, window, pageErrors } = running
  const installed = readFileSync(appImage, 'utf-8')
  await completeOnboardingWithFakeLlm(window, llm)
  await openSettingsPage(window, 'App')
  releases.setLatest('99.0.0')
  await checkNow(window)
  await expect(window.getByRole('button', { name: 'Restart to Update to v99.0.0' })).toBeVisible({ timeout: 60_000 })
  expect(await pendingDownloads(running)).not.toEqual([])

  // The policy arrives; Check again reads it at once, as the app does by itself every 15 minutes
  policyFile(profile, { updateChannel: 'stable', appUpdates: 'off' })
  await switchSettingsPage(window, 'Enterprise')
  await window.getByRole('button', { name: 'Check again' }).click()
  await expect(window.getByTestId('managed-setting-appUpdates')).toHaveText('Off, your organisation installs new versions')
  await switchSettingsPage(window, 'App')
  await expect(aboutCard(window).getByTestId('updates-off')).toBeVisible()
  await expect(window.getByRole('button', { name: /^Restart to Update/ })).toHaveCount(0)
  await expect.poll(() => pendingDownloads(running)).toEqual([])

  expect(pageErrors).toEqual([])
  await app.close()
  expect(readFileSync(appImage, 'utf-8')).toBe(installed)
  expect(existsSync(marker)).toBe(false)
})
