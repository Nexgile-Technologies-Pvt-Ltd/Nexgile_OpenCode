/**
 * Issue #5: what the release pipeline publishes is what the app updates from.
 *
 * Fake "build job" outputs (an AppImage plus an electron-builder style
 * latest-linux.yml per version) go through the real publish command
 * (`bun run scripts/release/publish.ts --dry-run`), which writes the
 * code.nexgile.com layout to a folder. A plain static server serves that folder,
 * and the app, pointed at it with NEXGILE_SITE_URL, finds the newest release,
 * downloads it (checking the SHA-512 from the published feed) and installs it.
 * An older hotfix published afterwards must not move releases/latest/.
 *
 * DSK-15: publish signs each release's SHA256SUMS with NEXGILE_UPDATE_SIGNING_KEY (here a key
 * made for the test run), and the app installs the download only after it matched that list;
 * the app trusts the key through NEXGILE_UPDATE_KEYS_DIR (read only by an unpackaged app).
 */
import { execFileSync } from 'node:child_process'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join, normalize } from 'node:path'
import { expect, test } from './support/fixtures'
import { REPO_ROOT, type AppProfile } from './support/app'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openSettingsPage } from './support/settings-dialog'
import { updateKeyId } from '../../../packages/shared/src/version/update-signature'

const CURRENT_VERSION = (JSON.parse(readFileSync(join(REPO_ROOT, 'apps', 'electron', 'package.json'), 'utf-8')) as { version: string }).version
const APPIMAGE_NAME = 'Nexgile-Code-x64.AppImage'

test.skip(process.platform !== 'linux', 'The install step is exercised through the Linux AppImage updater')

/** One Linux build job's output: the AppImage (a script that records it was started) and its feed. */
function writeLinuxBuild(dir: string, version: string, marker: string): void {
  mkdirSync(dir, { recursive: true })
  const body = Buffer.from(`#!/bin/sh\necho "${version} started" >> "${marker}"\n`)
  writeFileSync(join(dir, APPIMAGE_NAME), body, { mode: 0o755 })
  const sha512 = createHash('sha512').update(body).digest('base64')
  writeFileSync(join(dir, 'latest-linux.yml'), [
    `version: ${version}`,
    'files:',
    `  - url: ${APPIMAGE_NAME}`,
    `    sha512: ${sha512}`,
    `    size: ${body.length}`,
    `    blockMapSize: 10`,
    `path: ${APPIMAGE_NAME}`,
    `sha512: ${sha512}`,
    `releaseDate: '2026-11-09T00:00:00.000Z'`,
    '',
  ].join('\n'))
}

/** Run the real publish command in dry-run mode into `siteDir`, signing with the run's update key. */
function publish(artifacts: string, version: string, siteDir: string, signingKey: string): string {
  return execFileSync('bun', ['run', 'scripts/release/publish.ts', '--artifacts', artifacts, '--version', version, '--require', 'linux-x64', '--dry-run', siteDir], {
    cwd: REPO_ROOT,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NEXGILE_UPDATE_SIGNING_KEY: signingKey },
  })
}

/** A key made for this run: its public half in a folder the app is pointed at, its private half for publish. */
function makeUpdateKey(home: string): { dir: string; id: string; privatePem: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const dir = join(home, 'update-keys')
  mkdirSync(dir, { recursive: true })
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const id = updateKeyId(publicPem)
  writeFileSync(join(dir, `${id}.pem`), publicPem)
  return { dir, id, privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }
}

interface StaticSite { url: string; requests: string[]; close(): Promise<void> }

async function serveFolder(root: string): Promise<StaticSite> {
  const requests: string[] = []
  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]!)
    requests.push(path)
    const file = normalize(join(root, path))
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404)
      res.end('not found')
      return
    }
    res.writeHead(200, { 'content-length': String(statSync(file).size) })
    createReadStream(file).pipe(res)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(() => resolve()) }),
  }
}

let llm: FakeLlmServer
let site: StaticSite | null = null

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Hello.' })
})

test.afterEach(async () => {
  await llm.close()
  await site?.close()
  site = null
})

function prepare(profile: AppProfile) {
  const marker = join(profile.home, 'started-releases.log')
  const installDir = join(profile.home, 'Applications')
  mkdirSync(installDir, { recursive: true })
  const appImage = join(installDir, APPIMAGE_NAME)
  writeFileSync(appImage, `#!/bin/sh\necho "${CURRENT_VERSION} started" >> "${marker}"\n`, { mode: 0o755 })
  return { marker, appImage, siteDir: join(profile.home, 'release-site'), builds: join(profile.home, 'builds'), key: makeUpdateKey(profile.home) }
}

test('the app installs a release published by the release pipeline (issue #5)', async ({ launch, profile }) => {
  const { marker, appImage, siteDir, builds, key } = prepare(profile)

  // Publish the running version, then a newer one, then an older hotfix.
  for (const version of [CURRENT_VERSION, '99.0.0', '0.15.1']) {
    writeLinuxBuild(join(builds, version, 'build-linux-x64'), version, marker)
    const output = publish(join(builds, version), version, siteDir, key.privatePem)
    expect(output).toContain(`Release ${version}`)
    // DSK-15: the list is signed with the run's key, never with a key the output names by value
    expect(readFileSync(join(siteDir, 'releases', version, 'SHA256SUMS.sig'), 'utf-8')).toMatch(/^[A-Za-z0-9+/]{86}==\n$/)
    expect(output).not.toContain('PRIVATE KEY')
  }
  // The hotfix did not take over releases/latest/, and every release is listed.
  expect(readFileSync(join(siteDir, 'releases', 'latest', 'latest-linux.yml'), 'utf-8')).toContain('version: 99.0.0')
  const index = JSON.parse(readFileSync(join(siteDir, 'releases', 'versions.json'), 'utf-8')) as { versions: Array<{ version: string }> }
  expect(index.versions.map(v => v.version)).toEqual(['99.0.0', CURRENT_VERSION, '0.15.1'])
  // The feed carries the arch the install scripts look for.
  expect(readFileSync(join(siteDir, 'releases', '99.0.0', 'latest-linux.yml'), 'utf-8')).toContain('arch: x64')
  // Publishing the same version again is refused.
  expect(() => publish(join(builds, '99.0.0'), '99.0.0', siteDir, key.privatePem)).toThrow()

  site = await serveFolder(siteDir)
  const { app, window, pageErrors } = await launch({
    env: { NEXGILE_SITE_URL: site.url, NEXGILE_FORCE_DEV_UPDATES: '1', APPIMAGE: appImage, NEXGILE_UPDATE_KEYS_DIR: key.dir },
  })

  await completeOnboardingWithFakeLlm(window, llm)
  await openSettingsPage(window, 'App')
  await window.getByRole('dialog').getByRole('button', { name: 'Check Now' }).click()
  await expect(window.getByRole('button', { name: 'Restart to Update to v99.0.0' })).toBeVisible({ timeout: 60_000 })
  expect(site.requests).toContain('/releases/latest/latest-linux.yml')
  expect(site.requests).toContain(`/releases/latest/${APPIMAGE_NAME}`)
  // DSK-15: the download was checked against 99.0.0's signed list before Restart was offered
  expect(site.requests).toContain('/releases/99.0.0/SHA256SUMS')
  expect(site.requests).toContain('/releases/99.0.0/SHA256SUMS.sig')
  expect(pageErrors).toEqual([])

  // Restart: electron-updater replaces the AppImage with the published 99.0.0 and starts it.
  const closed = app.waitForEvent('close', { timeout: 60_000 })
  await window.getByRole('button', { name: 'Restart to Update to v99.0.0' }).click()
  await closed
  await expect.poll(() => (existsSync(marker) ? readFileSync(marker, 'utf-8') : ''), { timeout: 20_000 }).toContain('99.0.0 started')
  expect(readFileSync(appImage)).toEqual(readFileSync(join(siteDir, 'releases', '99.0.0', APPIMAGE_NAME)))
})
