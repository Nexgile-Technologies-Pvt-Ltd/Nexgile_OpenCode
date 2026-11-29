/**
 * Issue #5: the release pipeline. Builds a folder that looks like the output
 * of the four build jobs (real files, electron-builder style feeds), runs it
 * through prepareRelease + publishRelease into a local folder laid out like the
 * Nexgile site, and checks the signing configuration and signature checks.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { createHash } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import yaml from 'js-yaml'
import {
  addToVersionsIndex,
  archFromFileName,
  mergeFeeds,
  parseFeed,
  prepareRelease,
  type UpdateFeed,
} from '../release/feed'
import { DirectoryStore, s3ConfigFromEnv } from '../release/store'
import { parseArgs, publishRelease, publishSite, verifyPublished } from '../release/publish'
import { describePlan, planMacSigning, planWindowsSigning, releaseSigningArgs } from '../release/signing'
import {
  checkAuthenticode,
  checkMacDetails,
  listWindowsBinaries,
  parseCodesignDetails,
  spctlAcceptsNotarized,
  startedWindowsHelpers,
  subjectCommonName,
  verifyWindows,
  type AuthenticodeResult,
  type CommandRunner,
} from '../release/verify-signature'
import { checkVersions } from '../check-version'
import { setVersion, setVersionInPackageJson } from '../release'
import { parseBuildArgs } from '../build'

let work: string

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'nexgile-release-test-'))
})
afterEach(() => {
  rmSync(work, { recursive: true, force: true })
})

const sha512 = (b: Buffer) => createHash('sha512').update(b).digest('base64')

/** Write installers + an electron-builder style feed into `dir`, like one build job. */
function fakeBuild(dir: string, feedName: string, version: string, files: string[]): void {
  mkdirSync(dir, { recursive: true })
  const entries = files.map(name => {
    const body = Buffer.from(`${name} ${version} ${Math.random()}`)
    writeFileSync(join(dir, name), body)
    writeFileSync(join(dir, `${name}.blockmap`), `blockmap of ${name}`)
    return { url: name, sha512: sha512(body), size: body.length }
  })
  const feed = { version, files: entries, path: entries[0]!.url, sha512: entries[0]!.sha512, releaseDate: '2026-11-09T10:00:00.000Z' }
  writeFileSync(join(dir, feedName), yaml.dump(feed))
}

function fakeAllBuilds(root: string, version: string): void {
  fakeBuild(join(root, 'build-darwin-arm64'), 'latest-mac.yml', version, ['Nexgile-Code-arm64.zip', 'Nexgile-Code-arm64.dmg'])
  fakeBuild(join(root, 'build-darwin-x64'), 'latest-mac.yml', version, ['Nexgile-Code-x64.zip', 'Nexgile-Code-x64.dmg'])
  fakeBuild(join(root, 'build-win32-x64'), 'latest.yml', version, ['Nexgile-Code-x64.exe'])
  fakeBuild(join(root, 'build-linux-x64'), 'latest-linux.yml', version, ['Nexgile-Code-x64.AppImage'])
}

const ALL = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64']
const RELEASES_URL = 'https://code.nexgile.com/releases'

describe('feed assembly', () => {
  it('reads the architecture from artifact names', () => {
    expect(archFromFileName('Nexgile-Code-arm64.dmg')).toBe('arm64')
    expect(archFromFileName('Nexgile-Code-x64.exe')).toBe('x64')
    expect(archFromFileName('Nexgile-Code-x86_64.AppImage')).toBe('x64')
    expect(archFromFileName('Nexgile-Code.exe')).toBeNull()
  })

  it('merges the two macOS feeds with zips first and refuses conflicting builds', () => {
    const a = parseFeed('version: 1.0.0\nfiles:\n  - {url: A-arm64.dmg, sha512: x, size: 1}\n  - {url: A-arm64.zip, sha512: y, size: 2}\n', 'a')
    const b = parseFeed('version: 1.0.0\nfiles:\n  - {url: A-x64.zip, sha512: z, size: 3}\n', 'b')
    const merged = mergeFeeds([a, b], 'latest-mac.yml')
    expect(merged.files.map(f => f.url)).toEqual(['A-arm64.zip', 'A-x64.zip', 'A-arm64.dmg'])
    expect(merged.path).toBe('A-arm64.zip')
    const c: UpdateFeed = { version: '1.0.1', files: [{ url: 'A-x64.zip', sha512: 'z', size: 3 }] }
    expect(() => mergeFeeds([a, c], 'latest-mac.yml')).toThrow(/disagree on the version/)
    const d: UpdateFeed = { version: '1.0.0', files: [{ url: 'A-x64.zip', sha512: 'other', size: 3 }] }
    expect(() => mergeFeeds([b, d], 'latest-mac.yml')).toThrow(/two different builds/)
  })

  it('prepares one release folder from all four builds', async () => {
    fakeAllBuilds(work, '1.2.0')
    const release = await prepareRelease(work, { version: '1.2.0', releasesUrl: RELEASES_URL, require: ALL, notes: 'Signed builds', date: '2026-11-09T12:00:00.000Z' })

    expect(release.binaries.map(b => b.name)).toEqual([
      'Nexgile-Code-arm64.dmg', 'Nexgile-Code-arm64.dmg.blockmap', 'Nexgile-Code-arm64.zip', 'Nexgile-Code-arm64.zip.blockmap',
      'Nexgile-Code-x64.AppImage', 'Nexgile-Code-x64.AppImage.blockmap', 'Nexgile-Code-x64.dmg', 'Nexgile-Code-x64.dmg.blockmap',
      'Nexgile-Code-x64.exe', 'Nexgile-Code-x64.exe.blockmap', 'Nexgile-Code-x64.zip', 'Nexgile-Code-x64.zip.blockmap',
    ])
    expect(release.metadata.map(m => m.name).sort()).toEqual(['SHA256SUMS', 'latest-linux.yml', 'latest-mac.yml', 'latest.yml', 'manifest.json'])

    // One macOS feed with both architectures, each entry tagged with its arch for the install scripts
    const mac = yaml.load(release.metadata.find(m => m.name === 'latest-mac.yml')!.content!) as UpdateFeed
    expect(mac.files.map(f => [f.url, f.arch])).toEqual([
      ['Nexgile-Code-arm64.zip', 'arm64'], ['Nexgile-Code-x64.zip', 'x64'], ['Nexgile-Code-arm64.dmg', 'arm64'], ['Nexgile-Code-x64.dmg', 'x64'],
    ])
    const win = yaml.load(release.metadata.find(m => m.name === 'latest.yml')!.content!) as UpdateFeed
    expect(win.files[0]).toMatchObject({ url: 'Nexgile-Code-x64.exe', arch: 'x64' })

    // manifest.json follows VersionManifest (packages/shared/src/version/manifest.ts)
    expect(Object.keys(release.manifest.binaries).sort()).toEqual(ALL)
    const linux = release.manifest.binaries['linux-x64']!
    expect(linux.url).toBe(`${RELEASES_URL}/1.2.0/Nexgile-Code-x64.AppImage`)
    expect(linux.sha256).toBe(createHash('sha256').update(readFileSync(join(work, 'build-linux-x64', 'Nexgile-Code-x64.AppImage'))).digest('hex'))
    expect(release.manifest.notes).toBe('Signed builds')

    // SHA256SUMS works with `sha256sum -c`
    const sums = release.metadata.find(m => m.name === 'SHA256SUMS')!.content!
    expect(sums).toContain(`${linux.sha256}  Nexgile-Code-x64.AppImage`)
  })

  it('refuses mismatched versions, missing or corrupt files, and missing platforms', async () => {
    fakeAllBuilds(work, '1.2.0')
    await expect(prepareRelease(work, { version: '1.3.0', releasesUrl: RELEASES_URL })).rejects.toThrow(/is for version 1.2.0/)

    rmSync(join(work, 'build-win32-x64'), { recursive: true })
    await expect(prepareRelease(work, { version: '1.2.0', releasesUrl: RELEASES_URL, require: ALL })).rejects.toThrow(/missing required builds: win32-x64/)

    writeFileSync(join(work, 'build-linux-x64', 'Nexgile-Code-x64.AppImage'), 'tampered')
    await expect(prepareRelease(work, { version: '1.2.0', releasesUrl: RELEASES_URL })).rejects.toThrow(/Nexgile-Code-x64.AppImage: size/)

    rmSync(join(work, 'build-linux-x64', 'Nexgile-Code-x64.AppImage'))
    await expect(prepareRelease(work, { version: '1.2.0', releasesUrl: RELEASES_URL })).rejects.toThrow(/not among the build outputs/)

    const empty = join(work, 'empty')
    mkdirSync(empty)
    await expect(prepareRelease(empty, { version: '1.2.0', releasesUrl: RELEASES_URL })).rejects.toThrow(/No update feeds/)
  })

  it('keeps versions.json newest first without duplicates', () => {
    const index = addToVersionsIndex({ versions: [{ version: '1.0.0', date: '2026-10-01' }, { version: '1.1.0' }] }, { version: '1.0.0', date: '2026-11-09' })
    expect(index.versions).toEqual([{ version: '1.1.0' }, { version: '1.0.0', date: '2026-11-09' }])
  })
})

describe('publishing', () => {
  async function publish(version: string, site: DirectoryStore, options: { force?: boolean; channel?: 'stable' | 'beta' } = {}) {
    const builds = join(work, `builds-${version}`)
    fakeAllBuilds(builds, version)
    const release = await prepareRelease(builds, { version, releasesUrl: RELEASES_URL, require: ALL })
    return { release, result: await publishRelease(site, release, options) }
  }

  it('lays out releases/<version>/, releases/latest/ and versions.json like the app expects', async () => {
    const root = join(work, 'site')
    const site = new DirectoryStore(root)
    const { release, result } = await publish('1.2.0', site)
    expect(result.movedLatest).toBe(true)

    for (const folder of ['1.2.0', 'latest']) {
      for (const name of ['latest-mac.yml', 'latest.yml', 'latest-linux.yml', 'manifest.json', 'SHA256SUMS', 'Nexgile-Code-x64.AppImage', 'Nexgile-Code-arm64.dmg', 'Nexgile-Code-x64.exe.blockmap']) {
        expect(existsSync(join(root, 'releases', folder, name))).toBe(true)
      }
    }
    expect(JSON.parse(readFileSync(join(root, 'releases', 'latest', 'manifest.json'), 'utf-8')).version).toBe('1.2.0')
    expect(JSON.parse(readFileSync(join(root, 'releases', 'versions.json'), 'utf-8')).versions.map((v: { version: string }) => v.version)).toEqual(['1.2.0'])

    // Binaries before the feeds that point at them, version folder before latest/, versions.json last
    const order = result.keys
    expect(order.indexOf('releases/1.2.0/Nexgile-Code-x64.AppImage')).toBeLessThan(order.indexOf('releases/1.2.0/latest-linux.yml'))
    expect(order.indexOf('releases/1.2.0/latest-linux.yml')).toBeLessThan(order.indexOf('releases/latest/Nexgile-Code-x64.AppImage'))
    expect(order.indexOf('releases/latest/Nexgile-Code-x64.AppImage')).toBeLessThan(order.indexOf('releases/latest/latest-linux.yml'))
    expect(order.at(-1)).toBe('releases/versions.json')

    // Caching: versioned installers are immutable, the moving pointers are never cached
    expect(site.headers.get('releases/1.2.0/Nexgile-Code-x64.exe')!.cacheControl).toContain('immutable')
    expect(site.headers.get('releases/latest/latest.yml')!.cacheControl).toBe('no-cache')
    expect(site.headers.get('releases/versions.json')!.cacheControl).toBe('no-cache')
    expect(site.headers.get('releases/latest/latest.yml')!.contentType).toContain('text/yaml')

    // The published feed is what was prepared, byte for byte
    expect(readFileSync(join(root, 'releases', 'latest', 'latest-linux.yml'), 'utf-8')).toBe(release.metadata.find(m => m.name === 'latest-linux.yml')!.content!)
  })

  it('does not move latest/ for an older hotfix, and refuses to publish a version twice', async () => {
    const root = join(work, 'site')
    const site = new DirectoryStore(root)
    await publish('1.2.0', site)
    const { result } = await publish('1.1.5', site)
    expect(result.movedLatest).toBe(false)
    expect(JSON.parse(readFileSync(join(root, 'releases', 'latest', 'manifest.json'), 'utf-8')).version).toBe('1.2.0')
    expect(existsSync(join(root, 'releases', '1.1.5', 'latest-linux.yml'))).toBe(true)
    expect(JSON.parse(readFileSync(join(root, 'releases', 'versions.json'), 'utf-8')).versions.map((v: { version: string }) => v.version)).toEqual(['1.2.0', '1.1.5'])

    await expect(publish('1.2.0', site)).rejects.toThrow(/already published/)
    await expect(publish('1.2.0', site, { force: true })).resolves.toBeDefined()
  })

  it('publishes beta releases to releases/beta/ only, and stable releases to both channels (issue #79)', async () => {
    const root = join(work, 'site')
    const site = new DirectoryStore(root)
    const versionOf = (folder: string) => JSON.parse(readFileSync(join(root, 'releases', folder, 'manifest.json'), 'utf-8')).version

    const stable = await publish('1.2.0', site)
    expect(stable.result).toMatchObject({ channel: 'stable', movedLatest: true, movedBeta: true })
    expect(versionOf('latest')).toBe('1.2.0')
    expect(versionOf('beta')).toBe('1.2.0')

    const beta = await publish('1.3.0-beta.1', site, { channel: 'beta' })
    expect(beta.result).toMatchObject({ channel: 'beta', movedLatest: false, movedBeta: true })
    expect(versionOf('latest')).toBe('1.2.0')
    expect(versionOf('beta')).toBe('1.3.0-beta.1')
    for (const name of ['latest-linux.yml', 'latest.yml', 'latest-mac.yml', 'Nexgile-Code-x64.AppImage']) {
      expect(existsSync(join(root, 'releases', 'beta', name))).toBe(true)
    }
    const index = JSON.parse(readFileSync(join(root, 'releases', 'versions.json'), 'utf-8'))
    expect(index.versions).toEqual([
      expect.objectContaining({ version: '1.3.0-beta.1', channel: 'beta' }),
      expect.not.objectContaining({ channel: 'beta' }),
    ])

    // A stable hotfix older than the beta moves latest/ (newest stable) but not beta/
    const hotfix = await publish('1.2.1', site)
    expect(hotfix.result).toMatchObject({ movedLatest: true, movedBeta: false })
    expect(versionOf('latest')).toBe('1.2.1')
    expect(versionOf('beta')).toBe('1.3.0-beta.1')

    // The stable release after the beta reaches both channels
    const next = await publish('1.3.0', site)
    expect(next.result).toMatchObject({ movedLatest: true, movedBeta: true })
    expect(versionOf('beta')).toBe('1.3.0')
  })

  it('publishes a TAA release under releases/taa/ only, leaving the standard feed alone (PRV-07)', async () => {
    const root = join(work, 'site')
    const site = new DirectoryStore(root)
    await publish('1.2.0', site)
    const builds = join(work, 'builds-taa')
    fakeAllBuilds(builds, '1.3.0')
    const release = await prepareRelease(builds, { version: '1.3.0', releasesUrl: `${RELEASES_URL}/taa`, require: ALL })
    const result = await publishRelease(site, release, { edition: 'taa' })
    expect(result.root).toBe('releases/taa')
    expect(result.keys.every(key => key.startsWith('releases/taa/'))).toBe(true)
    expect(result.keys.at(-1)).toBe('releases/taa/versions.json')
    for (const folder of ['1.3.0', 'latest', 'beta']) {
      expect(existsSync(join(root, 'releases', 'taa', folder, 'latest-linux.yml'))).toBe(true)
    }
    expect(JSON.parse(readFileSync(join(root, 'releases', 'taa', 'latest', 'manifest.json'), 'utf-8')).version).toBe('1.3.0')
    expect(JSON.parse(readFileSync(join(root, 'releases', 'taa', 'versions.json'), 'utf-8')).versions.map((v: { version: string }) => v.version)).toEqual(['1.3.0'])
    // The standard edition still serves 1.2.0 and does not list the TAA release
    expect(JSON.parse(readFileSync(join(root, 'releases', 'latest', 'manifest.json'), 'utf-8')).version).toBe('1.2.0')
    expect(JSON.parse(readFileSync(join(root, 'releases', 'versions.json'), 'utf-8')).versions.map((v: { version: string }) => v.version)).toEqual(['1.2.0'])
    // Publishing it to the TAA tree twice is refused like a standard release
    await expect(publishRelease(site, release, { edition: 'taa' })).rejects.toThrow(/already published/)

    expect(parseArgs([]).edition).toBe('standard')
    expect(parseArgs(['--edition', 'taa']).edition).toBe('taa')
    expect(() => parseArgs(['--edition', 'other'])).toThrow(/standard or taa/)
  })

  it('picks the channel from the version unless --channel is given', async () => {
    const { defaultChannelFor } = await import('../release/publish')
    expect(defaultChannelFor('1.3.0-beta.1')).toBe('beta')
    expect(defaultChannelFor('1.3.0')).toBe('stable')
    expect(parseArgs(['--channel', 'beta']).channel).toBe('beta')
    expect(() => parseArgs(['--channel', 'nightly'])).toThrow(/stable or beta/)
  })

  it('uploads the site folder but never lets it overwrite releases/', async () => {
    const siteDir = join(work, 'nexgile-site')
    mkdirSync(join(siteDir, 'docs'), { recursive: true })
    writeFileSync(join(siteDir, 'docs', 'index.html'), '<h1>Docs</h1>')
    writeFileSync(join(siteDir, 'install-app.sh'), '#!/bin/sh')
    const store = new DirectoryStore(join(work, 'out'))
    expect((await publishSite(store, siteDir)).sort()).toEqual(['docs/index.html', 'install-app.sh'])
    expect(store.headers.get('docs/index.html')!.contentType).toContain('text/html')
    mkdirSync(join(siteDir, 'releases'))
    writeFileSync(join(siteDir, 'releases', 'versions.json'), '{}')
    await expect(publishSite(store, siteDir)).rejects.toThrow(/must not contain releases/)
  })

  it('checks a live site serves exactly what was published', async () => {
    const root = join(work, 'site')
    const { release } = await publish('1.2.0', new DirectoryStore(root))
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const path = decodeURIComponent(new URL(req.url).pathname)
        const file = join(root, ...path.split('/').filter(Boolean))
        return existsSync(file) ? new Response(Bun.file(file)) : new Response('not found', { status: 404 })
      },
    })
    try {
      const url = `http://127.0.0.1:${server.port}`
      await verifyPublished(url, release, { latest: true })
      writeFileSync(join(root, 'releases', 'latest', 'latest.yml'), 'version: 0.0.1\n')
      await expect(verifyPublished(url, release, { latest: true })).rejects.toThrow(/latest\/latest.yml: content differs/)
    } finally {
      server.stop(true)
    }
  })

  it('needs the upload settings for a real publish', () => {
    expect(() => s3ConfigFromEnv({})).toThrow(/NEXGILE_RELEASES_S3_BUCKET, NEXGILE_RELEASES_S3_ACCESS_KEY_ID, NEXGILE_RELEASES_S3_SECRET_ACCESS_KEY/)
    expect(s3ConfigFromEnv({
      NEXGILE_RELEASES_S3_BUCKET: 'code-nexgile',
      NEXGILE_RELEASES_S3_ENDPOINT: 'https://abc.r2.cloudflarestorage.com',
      NEXGILE_RELEASES_S3_ACCESS_KEY_ID: 'id',
      NEXGILE_RELEASES_S3_SECRET_ACCESS_KEY: 'secret',
      NEXGILE_RELEASES_S3_PREFIX: '/site/',
    })).toMatchObject({ bucket: 'code-nexgile', region: 'auto', prefix: 'site' })
  })

  it('parses the publish command line', () => {
    expect(parseArgs(['--artifacts', 'a', '--version=v1.2.0', '--require', 'linux-x64,win32-x64', '--dry-run', 'out', '--force'])).toMatchObject({
      artifacts: 'a', version: '1.2.0', require: ['linux-x64', 'win32-x64'], dryRun: 'out', force: true,
    })
    expect(() => parseArgs(['--bogus'])).toThrow(/Unknown option/)
  })
})

describe('signing configuration', () => {
  it('leaves local macOS builds unsigned and never picks a keychain identity', () => {
    const plan = planMacSigning({})
    expect(plan.method).toBe('unsigned')
    expect(plan.env.CSC_IDENTITY_AUTO_DISCOVERY).toBe('false')
    expect(plan.builderArgs).toContain('-c.mac.identity=null')
    expect(() => releaseSigningArgs(plan)).toThrow(/CSC_LINK[\s\S]*APPLE_ID/)
  })

  it('signs and notarizes macOS release builds', () => {
    const plan = planMacSigning({ CSC_LINK: 'base64', CSC_KEY_PASSWORD: 'pw', APPLE_ID: 'a@nexgile.com', APPLE_APP_SPECIFIC_PASSWORD: 'x', APPLE_TEAM_ID: 'TEAM123' })
    expect(plan).toMatchObject({ method: 'developer-id-certificate', notarization: 'apple-id', missing: [] })
    expect(releaseSigningArgs(plan)).toEqual(['-c.forceCodeSigning=true'])
    expect(planMacSigning({ CSC_LINK: 'x', CSC_KEY_PASSWORD: 'p', APPLE_API_KEY: 'k', APPLE_API_KEY_ID: 'id' }).missing).toEqual(['APPLE_API_ISSUER'])
    expect(planMacSigning({ CSC_NAME: 'Developer ID Application: Nexgile (TEAM123)', APPLE_KEYCHAIN_PROFILE: 'notary' })).toMatchObject({
      method: 'developer-id-keychain', notarization: 'keychain-profile', env: { CSC_NAME: 'Nexgile (TEAM123)' }, missing: [],
    })
  })

  // DSK-01: the six secrets of docs/release.md, as release.yml passes them to a macOS build (APPLE_ID and its password unset)
  const sixSecrets = {
    CSC_LINK: 'MIIK…base64', // MACOS_CERTIFICATE_P12_BASE64
    CSC_KEY_PASSWORD: 'pw', // MACOS_CERTIFICATE_PASSWORD
    APPLE_TEAM_ID: 'TEAM123',
    APPLE_API_KEY: '-----BEGIN PRIVATE KEY-----', // APPLE_API_KEY_P8
    APPLE_API_KEY_ID: 'ABC123DEF4',
    APPLE_API_ISSUER: '69a6de7e-0000-47e3-e053-5b8c7c11a4d1',
    APPLE_ID: '',
    APPLE_APP_SPECIFIC_PASSWORD: '',
  }

  it('notarizes with the API key when the API key trio and APPLE_TEAM_ID are set, and APPLE_ID is not (DSK-01)', () => {
    const plan = planMacSigning(sixSecrets)
    expect(plan).toMatchObject({ method: 'developer-id-certificate', notarization: 'app-store-connect-api-key', missing: [] })
    expect(releaseSigningArgs(plan)).toEqual(['-c.forceCodeSigning=true'])
    expect(describePlan(plan)).toBe('darwin: developer-id-certificate, notarization app-store-connect-api-key')
    // Whitespace is not a value
    expect(planMacSigning({ ...sixSecrets, APPLE_ID: '  ' }).notarization).toBe('app-store-connect-api-key')
  })

  it('APPLE_ID or its password alone still picks the Apple ID method and names what is missing', () => {
    expect(planMacSigning({ CSC_LINK: 'x', CSC_KEY_PASSWORD: 'p', APPLE_ID: 'a@nexgile.com', APPLE_TEAM_ID: 'TEAM123' })).toMatchObject({
      notarization: 'apple-id', missing: ['APPLE_APP_SPECIFIC_PASSWORD'],
    })
    expect(planMacSigning({ CSC_LINK: 'x', CSC_KEY_PASSWORD: 'p', APPLE_APP_SPECIFIC_PASSWORD: 'x' })).toMatchObject({
      notarization: 'apple-id', missing: ['APPLE_ID', 'APPLE_TEAM_ID'],
    })
    // Apple ID wins over the API key, as in electron-builder
    expect(planMacSigning({ ...sixSecrets, APPLE_ID: 'a@nexgile.com' })).toMatchObject({ notarization: 'apple-id', missing: ['APPLE_APP_SPECIFIC_PASSWORD'] })
  })

  it('APPLE_TEAM_ID alone selects no notarization method, so a release build stops', () => {
    const plan = planMacSigning({ CSC_LINK: 'x', CSC_KEY_PASSWORD: 'p', APPLE_TEAM_ID: 'TEAM123' })
    expect(plan.notarization).toBeUndefined()
    expect(plan.missing).toEqual([expect.stringMatching(/^APPLE_API_KEY \+ APPLE_API_KEY_ID \+ APPLE_API_ISSUER \(recommended\)/)])
    expect(() => releaseSigningArgs(plan)).toThrow(/APPLE_API_KEY/)
    // Part of the API key trio names the rest, and ignores the Team ID
    expect(planMacSigning({ CSC_LINK: 'x', CSC_KEY_PASSWORD: 'p', APPLE_TEAM_ID: 'TEAM123', APPLE_API_KEY_ID: 'id' }).missing).toEqual(['APPLE_API_KEY', 'APPLE_API_ISSUER'])
  })

  it('configures Azure Trusted Signing, a .pfx, or a store certificate on Windows', () => {
    const azure = planWindowsSigning({
      NEXGILE_WIN_PUBLISHER_NAME: 'Nexgile Technologies Private Limited',
      NEXGILE_AZURE_SIGNING_ENDPOINT: 'https://eus.codesigning.azure.net',
      NEXGILE_AZURE_SIGNING_ACCOUNT: 'nexgile',
      NEXGILE_AZURE_SIGNING_PROFILE: 'nexgile-public',
      AZURE_TENANT_ID: 't', AZURE_CLIENT_ID: 'c', AZURE_CLIENT_SECRET: 's',
    })
    expect(azure.method).toBe('azure-trusted-signing')
    expect(azure.missing).toEqual([])
    expect(azure.builderArgs).toEqual([
      '-c.win.azureSignOptions.endpoint=https://eus.codesigning.azure.net',
      '-c.win.azureSignOptions.codeSigningAccountName=nexgile',
      '-c.win.azureSignOptions.certificateProfileName=nexgile-public',
      '-c.win.azureSignOptions.publisherName=Nexgile Technologies Private Limited',
    ])
    expect(describePlan(azure)).toBe('win32: azure-trusted-signing, publisher "Nexgile Technologies Private Limited"')

    const pfx = planWindowsSigning({ WIN_CSC_LINK: 'x', WIN_CSC_KEY_PASSWORD: 'p', NEXGILE_WIN_PUBLISHER_NAME: 'Nexgile' })
    expect(pfx).toMatchObject({ method: 'certificate-file', missing: [], builderArgs: ['-c.win.signtoolOptions.publisherName=Nexgile'] })
    expect(planWindowsSigning({ NEXGILE_WIN_CERT_SHA1: 'ABC', NEXGILE_WIN_PUBLISHER_NAME: 'Nexgile' }).builderArgs[0]).toBe('-c.win.signtoolOptions.certificateSha1=ABC')

    const none = planWindowsSigning({})
    expect(none.method).toBe('unsigned')
    expect(() => releaseSigningArgs(none)).toThrow(/Windows signing method[\s\S]*NEXGILE_WIN_PUBLISHER_NAME/)
    expect(planWindowsSigning({ NEXGILE_AZURE_SIGNING_ENDPOINT: 'e' }).missing).toContain('AZURE_CLIENT_SECRET')
  })
})

describe('signature checks', () => {
  const signedApp = [
    'Executable=/Applications/Nexgile Code.app/Contents/MacOS/Nexgile Code',
    'CodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1+7 location=embedded',
    'Authority=Developer ID Application: Nexgile Technologies Private Limited (TEAM123)',
    'Authority=Developer ID Certification Authority',
    'Authority=Apple Root CA',
    'Timestamp=9 Nov 2026 at 12:00:00',
    'TeamIdentifier=TEAM123',
  ].join('\n')
  const accepted = '/Applications/Nexgile Code.app: accepted\nsource=Notarized Developer ID\norigin=Developer ID Application: Nexgile Technologies Private Limited (TEAM123)'

  it('accepts a notarized Developer ID app and explains what is wrong otherwise', () => {
    const details = parseCodesignDetails(signedApp)
    expect(details).toEqual({
      authorities: ['Developer ID Application: Nexgile Technologies Private Limited (TEAM123)', 'Developer ID Certification Authority', 'Apple Root CA'],
      teamId: 'TEAM123', runtime: true, timestamped: true,
    })
    expect(spctlAcceptsNotarized(accepted)).toBe(true)
    expect(checkMacDetails('Nexgile Code.app', details, accepted, 'TEAM123')).toEqual([])

    expect(spctlAcceptsNotarized('Nexgile Code.app: accepted\nsource=Developer ID')).toBe(false)
    const adhoc = parseCodesignDetails('CodeDirectory v=20400 flags=0x2(adhoc)\nTeamIdentifier=not set')
    const problems = checkMacDetails('Nexgile Code.app', adhoc, 'Nexgile Code.app: rejected', 'TEAM123')
    expect(problems.join('\n')).toMatch(/not signed with a Developer ID[\s\S]*team none[\s\S]*hardened runtime[\s\S]*timestamp[\s\S]*Gatekeeper/)
  })

  it('requires a valid, timestamped Authenticode signature from the Nexgile publisher', () => {
    expect(subjectCommonName('CN="Nexgile Technologies, Inc.", O=Nexgile, C=IN')).toBe('Nexgile Technologies, Inc.')
    expect(subjectCommonName('CN=Nexgile Technologies Private Limited, O=Nexgile Technologies Private Limited, L=Pune, C=IN')).toBe('Nexgile Technologies Private Limited')
    const good = { Path: 'Nexgile-Code-x64.exe', Status: 'Valid', Subject: 'CN=Nexgile Technologies Private Limited, O=Nexgile, C=IN', TimeStamper: 'CN=Microsoft Public RSA Time Stamping Authority' }
    expect(checkAuthenticode(good, 'Nexgile Technologies Private Limited')).toEqual([])
    expect(checkAuthenticode({ ...good, Subject: 'CN=Someone Else' }, 'Nexgile Technologies Private Limited')[0]).toMatch(/signed by "Someone Else"/)
    expect(checkAuthenticode({ Path: 'x.exe', Status: 'NotSigned', Subject: null, TimeStamper: null }, 'Nexgile').length).toBe(3)
  })
})

describe('Windows signature checks (DSK-02)', () => {
  const PUBLISHER = 'Nexgile Technologies Private Limited'
  const NEXGILE = `CN=${PUBLISHER}, O=${PUBLISHER}, C=IN`
  const STAMP = 'CN=Microsoft Public RSA Time Stamping Authority'
  type Signature = Omit<AuthenticodeResult, 'Path'>
  const byNexgile: Signature = { Status: 'Valid', Subject: NEXGILE, TimeStamper: STAMP }
  const unsigned: Signature = { Status: 'NotSigned', Subject: null, TimeStamper: null }
  // Windows quotes a CN that holds a comma (CN="Anthropic, PBC")
  const vendor = (cn: string, stamped = true): Signature => {
    const quoted = cn.includes(',') ? `"${cn}"` : cn
    return { Status: 'Valid', Subject: `CN=${quoted}, O=${quoted}, C=US`, TimeStamper: stamped ? STAMP : null }
  }

  let release: string
  let scratch: string
  beforeEach(() => {
    release = mkdtempSync(join(tmpdir(), 'verify-win-release-'))
    scratch = mkdtempSync(join(tmpdir(), 'verify-win-scratch-'))
  })
  afterEach(() => {
    rmSync(release, { recursive: true, force: true })
    rmSync(scratch, { recursive: true, force: true })
  })

  /** An electron-builder output folder: the installer and win-unpacked (or win-arm64-unpacked) with the app's programs. */
  function layout(arch: 'x64' | 'arm64' = 'x64', omit: string[] = []) {
    writeFileSync(join(release, `Nexgile-Code-${arch}.exe`), 'installer')
    writeFileSync(join(release, `Nexgile-Code-${arch}.exe.blockmap`), 'map')
    const root = join(release, arch === 'x64' ? 'win-unpacked' : 'win-arm64-unpacked')
    for (const rel of ['Nexgile Code.exe', 'ffmpeg.dll', 'resources/app/node_modules/@lydell/node-pty-win32-x64/conpty/conpty.dll', ...startedWindowsHelpers(arch)]) {
      if (omit.includes(rel)) continue
      mkdirSync(join(root, rel, '..'), { recursive: true })
      writeFileSync(join(root, rel), 'binary')
    }
  }

  /**
   * A fake Windows: 7z unpacks "Uninstall Nexgile Code.exe" from an installer (or nothing), and
   * PowerShell answers Get-AuthenticodeSignature from `signatures` (by path suffix, default: Nexgile).
   */
  function fakeWindows(signatures: Record<string, Signature> = {}, options: { no7z?: boolean; noUninstaller?: boolean; powershell?: (script: string) => { ok: boolean; output: string } } = {}) {
    const scripts: string[] = []
    const runner: CommandRunner = (cmd, args) => {
      if (cmd === '7z' || cmd.endsWith('7z.exe')) {
        if (options.no7z) return { ok: false, output: `spawnSync ${cmd} ENOENT` }
        if (args[0] === 'i') return { ok: true, output: '7-Zip' }
        const out = args.find(a => a.startsWith('-o'))!.slice(2)
        mkdirSync(out, { recursive: true })
        if (!options.noUninstaller) writeFileSync(join(out, 'Uninstall Nexgile Code.exe'), 'uninstaller')
        return { ok: true, output: 'Everything is Ok' }
      }
      if (cmd === 'powershell') {
        const script = args[args.length - 1]!
        scripts.push(script)
        if (options.powershell) return options.powershell(script)
        const listFile = /-LiteralPath '([^']+)'/.exec(script)![1]!.replace(/''/g, "'")
        const files = JSON.parse(readFileSync(listFile, 'utf-8')) as string[]
        const answer = files.map(path => {
          const posix = path.replace(/\\/g, '/')
          const key = Object.keys(signatures).find(suffix => posix.endsWith(suffix))
          return { Path: path, ...(key ? signatures[key]! : byNexgile) }
        })
        return { ok: true, output: JSON.stringify(answer) }
      }
      throw new Error(`unexpected command ${cmd} ${args.join(' ')}`)
    }
    return { runner, scripts }
  }

  const signedRelease = { 'bun.exe': vendor('Oven'), 'uv.exe': vendor('Astral Software Inc.'), 'claude.exe': vendor('Anthropic, PBC'), 'ffmpeg.dll': unsigned, 'conpty.dll': vendor('Microsoft Corporation') }

  it('passes a release whose installer, uninstaller and app are Nexgile\'s and whose helpers are Nexgile\'s or their vendor\'s', () => {
    layout()
    const logs: string[] = []
    const win = fakeWindows(signedRelease)
    expect(verifyWindows(release, { requireSigned: true, publisher: PUBLISHER, runner: win.runner, scratch, log: line => logs.push(line) })).toEqual([])
    expect(logs).toEqual(expect.arrayContaining([
      `Nexgile-Code-x64.exe: signed by "${PUBLISHER}", timestamped`,
      `Nexgile-Code-x64.exe › Uninstall Nexgile Code.exe: signed by "${PUBLISHER}", timestamped`,
      `win-unpacked/Nexgile Code.exe: signed by "${PUBLISHER}", timestamped`,
      'win-unpacked/resources/vendor/bun/bun.exe: signed by its vendor "Oven", timestamped',
      'win-unpacked/resources/app/resources/bin/win32-x64/uv.exe: signed by its vendor "Astral Software Inc.", timestamped',
      `win-unpacked/resources/app/node_modules/@vscode/ripgrep/bin/rg.exe: signed by "${PUBLISHER}", timestamped`,
      'win-unpacked/resources/app/node_modules/@anthropic-ai/claude-agent-sdk-binary/claude.exe: signed by its vendor "Anthropic, PBC", timestamped',
      'win-unpacked/ffmpeg.dll: not signed (not started by the app)',
      'win-unpacked/resources/app/node_modules/@lydell/node-pty-win32-x64/conpty/conpty.dll: signed by "Microsoft Corporation" (not started by the app)',
    ]))
    // One PowerShell call; the file list goes through a file (no path on the command line), removed afterwards
    expect(win.scripts).toHaveLength(1)
    expect(win.scripts[0]).not.toContain('Nexgile Code.exe')
    expect(readdirSync(scratch)).toEqual([])
  })

  it('fails on an unsigned helper the app starts, and on a vendor signature without a timestamp', () => {
    layout()
    const problems = verifyWindows(release, { requireSigned: true, publisher: PUBLISHER, runner: fakeWindows({ ...signedRelease, 'uv.exe': unsigned, 'bun.exe': vendor('Oven', false) }).runner, scratch, log: () => {} })
    expect(problems).toEqual([
      'win-unpacked/resources/app/resources/bin/win32-x64/uv.exe: signature status NotSigned',
      `win-unpacked/resources/app/resources/bin/win32-x64/uv.exe: signed by "nobody", expected "${PUBLISHER}"`,
      'win-unpacked/resources/app/resources/bin/win32-x64/uv.exe: signature has no timestamp',
      'win-unpacked/resources/vendor/bun/bun.exe: signed by "Oven" without a timestamp (sign it in the build instead)',
    ])
  })

  it('fails on a tampered installer (HashMismatch) and on an unsigned uninstaller', () => {
    layout()
    const tampered = { Status: 'HashMismatch', StatusMessage: 'The contents of the file may have been tampered with', Subject: NEXGILE, TimeStamper: STAMP }
    const problems = verifyWindows(release, { requireSigned: true, publisher: PUBLISHER, runner: fakeWindows({ ...signedRelease, 'Nexgile-Code-x64.exe': tampered, 'Uninstall Nexgile Code.exe': unsigned }).runner, scratch, log: () => {} })
    expect(problems[0]).toBe('Nexgile-Code-x64.exe: signature status HashMismatch (The contents of the file may have been tampered with)')
    expect(problems).toContain('Nexgile-Code-x64.exe › Uninstall Nexgile Code.exe: signature status NotSigned')
  })

  it('a broken signature on any other .exe or .dll fails; an unsigned one is only listed', () => {
    layout()
    const problems = verifyWindows(release, { requireSigned: true, publisher: PUBLISHER, runner: fakeWindows({ ...signedRelease, 'conpty.dll': { Status: 'HashMismatch', Subject: null, TimeStamper: null } }).runner, scratch, log: () => {} })
    expect(problems).toEqual(['win-unpacked/resources/app/node_modules/@lydell/node-pty-win32-x64/conpty/conpty.dll: signature status HashMismatch'])
  })

  it('fails when the installer has no uninstaller inside, or 7-Zip is missing on a release build', () => {
    layout()
    expect(verifyWindows(release, { requireSigned: true, publisher: PUBLISHER, runner: fakeWindows(signedRelease, { noUninstaller: true }).runner, scratch, log: () => {} }))
      .toEqual(['Nexgile-Code-x64.exe: no uninstaller ("Uninstall *.exe") inside'])
    expect(verifyWindows(release, { requireSigned: true, publisher: PUBLISHER, runner: fakeWindows(signedRelease, { no7z: true }).runner, scratch, log: () => {} }))
      .toEqual(['7-Zip (7z.exe) was not found, so the uninstaller inside the installer cannot be checked (set NEXGILE_7Z to its path)'])
    const logs: string[] = []
    expect(verifyWindows(release, { requireSigned: false, publisher: PUBLISHER, runner: fakeWindows(signedRelease, { no7z: true }).runner, scratch, log: line => logs.push(line) })).toEqual([])
    expect(logs).toContain('Uninstaller: not checked (7-Zip not found)')
    expect(readdirSync(scratch)).toEqual([])
  })

  it('fails when a program the app starts is missing from the build', () => {
    layout('x64', ['resources/app/node_modules/@vscode/ripgrep/bin/rg.exe'])
    expect(verifyWindows(release, { requireSigned: true, publisher: PUBLISHER, runner: fakeWindows(signedRelease).runner, scratch, log: () => {} }))
      .toEqual(['win-unpacked/resources/app/node_modules/@vscode/ripgrep/bin/rg.exe: missing (the app starts it)'])
  })

  it('checks win-arm64-unpacked with the arm64 uv', () => {
    layout('arm64')
    const logs: string[] = []
    expect(verifyWindows(release, { requireSigned: true, publisher: PUBLISHER, runner: fakeWindows(signedRelease).runner, scratch, log: line => logs.push(line) })).toEqual([])
    expect(logs).toContain('win-arm64-unpacked/resources/app/resources/bin/win32-arm64/uv.exe: signed by its vendor "Astral Software Inc.", timestamped')
  })

  it('reports an unsigned local build and passes without --require-signed', () => {
    layout()
    const logs: string[] = []
    const everythingUnsigned = { '.exe': unsigned, '.dll': unsigned }
    expect(verifyWindows(release, { requireSigned: false, runner: fakeWindows(everythingUnsigned).runner, scratch, log: line => logs.push(line) })).toEqual([])
    expect(logs).toContain('Nexgile-Code-x64.exe: unsigned (local build)')
    expect(logs).toContain('win-unpacked/resources/vendor/bun/bun.exe: unsigned (local build)')
    // A release build of the same folder fails on every program the app starts
    const problems = verifyWindows(release, { requireSigned: true, publisher: PUBLISHER, runner: fakeWindows(everythingUnsigned).runner, scratch, log: () => {} })
    expect(problems.filter(p => p.endsWith('signature status NotSigned'))).toHaveLength(7)
  })

  it('says so once when NEXGILE_WIN_PUBLISHER_NAME is missing, and reports PowerShell failures', () => {
    layout()
    expect(verifyWindows(release, { requireSigned: true, runner: fakeWindows(signedRelease).runner, scratch, log: () => {} }))
      .toEqual(['NEXGILE_WIN_PUBLISHER_NAME is not set, so the publisher cannot be checked'])
    expect(verifyWindows(release, { requireSigned: true, publisher: PUBLISHER, runner: fakeWindows({}, { powershell: () => ({ ok: false, output: 'Get-AuthenticodeSignature : Access denied' }) }).runner, scratch, log: () => {} }))
      .toEqual(['Get-AuthenticodeSignature failed:\nGet-AuthenticodeSignature : Access denied'])
    expect(verifyWindows(release, { requireSigned: true, publisher: PUBLISHER, runner: fakeWindows({}, { powershell: () => ({ ok: true, output: 'WARNING: something' }) }).runner, scratch, log: () => {} })[0])
      .toMatch(/^Get-AuthenticodeSignature printed something that is not JSON/)
    expect(readdirSync(scratch)).toEqual([])
  })

  it('a folder with no Windows build fails, and a release needs the installer and the unpacked app', () => {
    expect(verifyWindows(release, { requireSigned: false, runner: fakeWindows().runner, scratch })).toEqual([`No .exe found in ${release}`])
    writeFileSync(join(release, 'Nexgile-Code-x64.exe'), 'installer')
    expect(verifyWindows(release, { requireSigned: true, publisher: PUBLISHER, runner: fakeWindows().runner, scratch, log: () => {} }))
      .toEqual([`No win-unpacked/Nexgile Code.exe found in ${release}`])
  })

  it('lists every .exe and .dll below a folder, any case, with / separators', () => {
    mkdirSync(join(release, 'a', 'b'), { recursive: true })
    for (const name of ['Z.EXE', 'a/x.dll', 'a/b/y.exe', 'a/readme.txt', 'a/b/z.node']) writeFileSync(join(release, name), '')
    expect(listWindowsBinaries(release)).toEqual(['Z.EXE', 'a/b/y.exe', 'a/x.dll'])
  })
})

describe('versions and build arguments', () => {
  function fakeRepo(versions: Record<string, string>): string {
    const root = join(work, 'repo')
    for (const [dir, version] of Object.entries(versions)) {
      mkdirSync(join(root, dir), { recursive: true })
      writeFileSync(join(root, dir, 'package.json'), `{\n  "name": "${dir}",\n  "version": "${version}",\n  "private": true\n}\n`)
    }
    return root
  }

  it('checks every package carries the app version and the tag matches', () => {
    const root = fakeRepo({ '.': '1.2.0', 'apps/electron': '1.2.0', 'packages/shared': '1.2.0' })
    expect(checkVersions(root, 'v1.2.0').problems).toEqual([])
    expect(checkVersions(root, 'refs/tags/v1.2.0').problems).toEqual([])
    expect(checkVersions(root, 'v1.3.0').problems).toEqual(['Tag v1.3.0 does not match the app version 1.2.0'])
    writeFileSync(join(root, 'package.json'), '{"version": "1.1.0"}')
    expect(checkVersions(root).problems).toEqual(['package.json: version 1.1.0, but the app is 1.2.0'])
  })

  it('bumps the version in every package without reformatting', () => {
    expect(setVersionInPackageJson('{\n  "name": "x",\n  "version": "0.15.8",\n  "dependencies": {"a": "1.0.0"}\n}\n', '0.16.0'))
      .toBe('{\n  "name": "x",\n  "version": "0.16.0",\n  "dependencies": {"a": "1.0.0"}\n}\n')
    const root = fakeRepo({ '.': '1.2.0', 'apps/electron': '1.2.0', 'packages/shared': '1.2.0', 'packages/legacy': '0.9.0' })
    expect(setVersion(root, '1.3.0').length).toBe(3)
    expect(JSON.parse(readFileSync(join(root, 'packages/legacy/package.json'), 'utf-8')).version).toBe('0.9.0')
    expect(checkVersions(root, 'v1.3.0').problems).toEqual([])
  })

  it('builds for the host platform only', () => {
    const host = { platform: 'linux', arch: 'x64' }
    expect(parseBuildArgs([], host)).toEqual({ platform: 'linux', arch: 'x64', release: false, install: false, taa: false })
    expect(parseBuildArgs(['--platform=linux', '--arch', 'arm64', '--release'], host)).toMatchObject({ arch: 'arm64', release: true })
    expect(() => parseBuildArgs(['--platform=darwin'], host)).toThrow(/Build darwin installers on darwin/)
    expect(() => parseBuildArgs(['--arch=ia32'], host)).toThrow(/Unsupported architecture/)
  })
})

describe('the repository version', () => {
  it('is consistent across packages', () => {
    expect(checkVersions().problems).toEqual([])
  })
})
