/**
 * Issue #5: the release pipeline. Builds a folder that looks like the output
 * of the four build jobs (real files, electron-builder style feeds), runs it
 * through prepareRelease + publishRelease into a local folder laid out like the
 * Nexgile site, and checks the signing configuration and signature checks.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { createHash } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { basename, isAbsolute, join } from 'path'
import * as yaml from 'js-yaml'
import {
  addToVersionsIndex,
  archFromFileName,
  generated,
  mergeFeeds,
  parseFeed,
  parseTerminalNote,
  prepareRelease,
  setStagingPercentage,
  stagingPercentageOf,
  type PreparedRelease,
  type UpdateFeed,
} from '../release/feed'
import { DirectoryStore, s3ConfigFromEnv } from '../release/store'
import {
  addUpdateSignature,
  channelMetadata,
  contentTypeFor,
  copyRelease,
  DEFAULT_ROLLOUT_START_PERCENT,
  parseArgs,
  parseRolloutPercent,
  publishRelease,
  publishReport,
  publishSite,
  publishSummary,
  RELEASE_KEY_FILE,
  rolloutPercentFor,
  signForApp,
  UPDATE_KEYS_DIR,
  updateKeyIdsIn,
  verifyPublished,
} from '../release/publish'
import { checkKeyFolder, githubEnvLines, keyIdOfPem, main as updateKeyMain, makeThrowawayKey, signFolder } from '../release/update-key'
import { parseSha256Sums as parseUpdateSums, updatePublicKey, updateSigningKey, verifyUpdateSums } from '../../packages/shared/src/version/update-signature'
import {
  channelFolder,
  CHANNEL_FEEDS,
  main as rolloutMain,
  parseRolloutArgs,
  pointChannelTo,
  pointSummary,
  rolloutSummary,
  setRollout,
} from '../release/rollout'
import { AZURE_KEY_VAULT_SIGN_HOOK, describePlan, missingSigningNote, planMacSigning, planWindowsSigning, releaseSigningArgs } from '../release/signing'
import { azureSignToolArgs, sign as azureKeyVaultSign } from '../release/azure-key-vault-sign.cjs'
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
import {
  checkRelease,
  checkVersions,
  main as checkVersionMain,
  notNewerProblem,
  readPublishedVersions,
  releaseLine,
  releaseTagProblem,
} from '../check-version'
import { BUILD_MATRIX, main as matrixMain, matrixFor, matrixOutputs, ONLY_VALUES, parseOnly, publishes, requiredBuildsFor, requiredTerminalBuildsFor } from '../release/matrix'
import { main as updateE2eMain, updateE2eMatrix, updateTestVersion } from '../release/update-e2e'
import { compareVersions } from '../../packages/shared/src/version/manifest'
import { bulletsUnderHeadings, main as notesMain, notesVersion, releaseNotesFor, summarize, SUMMARY_MAX } from '../release/notes'
import { branchProblem, isLinuxJob, judgeRun, GATE_WORKFLOWS, main as gateMain, newestRun, runGate, type GateIo, type RunJob, type WorkflowRun } from '../release/gate'
import {
  assetProblems,
  assetsToUpload,
  createsGithubRelease,
  folderProblems,
  githubReleaseSummary,
  listReleaseFolder,
  main as githubReleaseMain,
  parsePublishOutcome,
  parseSha256Sums,
  publishFlags,
  runGithubRelease,
  type GhRunner,
  type PublishOutcome,
  type ReleaseAsset,
} from '../release/github-release'
import { checkWorkflow } from '../ci/workflow-rules'
import { archiveName, noteName, type ArchiveNote, type System } from '../../apps/terminal/scripts/systems'
import { setVersion, setVersionInPackageJson } from '../release'
import { parseBuildArgs } from '../build'
import { spawnSync } from 'child_process'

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

/** The archive of the program for the terminal and the note of it, as apps/terminal/scripts/build.ts leaves them. */
function fakeTerminal(root: string, version: string, system: System, changed: Partial<ArchiveNote> = {}): string {
  const dir = join(root, `build-terminal-${system}`)
  mkdirSync(dir, { recursive: true })
  const body = Buffer.from(`terminal ${system} ${version}`)
  writeFileSync(join(dir, archiveName(system)), body)
  const note: ArchiveNote = { version, system, file: archiveName(system), size: body.length, sha256: createHash('sha256').update(body).digest('hex'), ...changed }
  writeFileSync(join(dir, noteName(system)), JSON.stringify(note))
  return dir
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

  it('takes the program for the terminal into the same release, and its note not (CLI-1)', async () => {
    fakeAllBuilds(work, '1.2.0')
    fakeTerminal(work, '1.2.0', 'linux-arm64')
    fakeTerminal(work, '1.2.0', 'win32-x64')
    const options = { version: '1.2.0', releasesUrl: RELEASES_URL }
    const release = await prepareRelease(work, { ...options, require: [...ALL, 'terminal-linux-arm64', 'terminal-win32-x64'] })
    const names = release.binaries.map(b => b.name)
    expect(names).toContain('nexgile-linux-arm64.tar.gz')
    expect(names).toContain('nexgile-win32-x64.zip')
    expect(names.filter(name => name.endsWith('.json'))).toEqual([])
    const file = readFileSync(join(work, 'build-terminal-linux-arm64', 'nexgile-linux-arm64.tar.gz'))
    const sha256 = createHash('sha256').update(file).digest('hex')
    expect(release.manifest.binaries['terminal-linux-arm64']).toEqual({ url: `${RELEASES_URL}/1.2.0/nexgile-linux-arm64.tar.gz`, sha256, size: file.length, filename: 'nexgile-linux-arm64.tar.gz' })
    expect(release.metadata.find(m => m.name === 'SHA256SUMS')!.content!).toContain(`${sha256}  nexgile-linux-arm64.tar.gz\n`)
    // The app updates from its feeds, which know nothing of it
    for (const { name, content } of release.metadata.filter(m => m.name.endsWith('.yml'))) expect([name, content!.includes('nexgile-')]).toEqual([name, false])
    expect(contentTypeFor('nexgile-linux-arm64.tar.gz')).toBe('application/gzip')

    await expect(prepareRelease(work, { ...options, require: ['terminal-darwin-x64'] })).rejects.toThrow(/missing required builds: terminal-darwin-x64/)
  })

  it('refuses a program for the terminal of another version, another build or without its file (CLI-1)', async () => {
    fakeAllBuilds(work, '1.2.0')
    const prepare = () => prepareRelease(work, { version: '1.2.0', releasesUrl: RELEASES_URL })
    const refused = async (dir: string, words: RegExp) => {
      await expect(prepare()).rejects.toThrow(words)
      rmSync(dir, { recursive: true })
    }
    await refused(fakeTerminal(work, '1.1.9', 'linux-x64'), /nexgile-linux-x64\.json is for version 1\.1\.9, but the release is 1\.2\.0/)
    await refused(fakeTerminal(work, '1.2.0', 'linux-x64', { sha256: '0'.repeat(64) }), /nexgile-linux-x64\.tar\.gz: size or sha256 does not match/)
    const noFile = fakeTerminal(work, '1.2.0', 'linux-x64')
    rmSync(join(noFile, 'nexgile-linux-x64.tar.gz'))
    await refused(noFile, /names nexgile-linux-x64\.tar\.gz, which is not among the build outputs/)
    // An archive without its note: nobody says what it is
    const noNote = fakeTerminal(work, '1.2.0', 'linux-x64')
    rmSync(join(noNote, 'nexgile-linux-x64.json'))
    expect((await prepare()).manifest.binaries['terminal-linux-x64']).toBeUndefined()
    rmSync(noNote, { recursive: true })
    await prepare()

    const good = { version: '1.2.0', system: 'linux-x64', file: 'nexgile-linux-x64.tar.gz', size: 1, sha256: 'a'.repeat(64) }
    expect(parseTerminalNote(JSON.stringify(good), 'x')).toEqual(good as ArchiveNote)
    for (const [change, words] of [
      [{ version: '../1' }, /no valid version/], [{ system: 'linux-ia32' }, /unknown system/], [{ file: '../../nexgile-linux-x64.tar.gz' }, /is not the file of linux-x64/],
      [{ size: '1' }, /needs size and sha256/], [{ sha256: 'A'.repeat(64) }, /needs size and sha256/],
    ] as const) expect(() => parseTerminalNote(JSON.stringify({ ...good, ...change }), 'x')).toThrow(words)
    expect(() => parseTerminalNote('null', 'x')).toThrow(/no valid version/)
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

  it('a build that is not a release, with no signing secrets, goes on unsigned and names each setting a release needs (DSK-01, DSK-02)', () => {
    // What a Release dry run gets: release.yml passes every signing variable, empty, outside the release environment
    const empty = { CSC_LINK: '', CSC_KEY_PASSWORD: '', APPLE_ID: '', APPLE_APP_SPECIFIC_PASSWORD: '', APPLE_TEAM_ID: '', APPLE_API_KEY: '', APPLE_API_KEY_ID: '', APPLE_API_ISSUER: '' }
    const mac = planMacSigning(empty)
    expect(mac.method).toBe('unsigned')
    expect(mac.notarization).toBeUndefined()
    expect(missingSigningNote(mac)).toEqual([
      '  Not a release build, so it goes on without these (a darwin release build stops until they are set):',
      '    - CSC_LINK + CSC_KEY_PASSWORD (Developer ID Application certificate)',
      '    - APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER (recommended), or APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID, for notarization',
    ])
    // The same list stops a release build
    expect(() => releaseSigningArgs(mac)).toThrow('Missing:\n  - CSC_LINK + CSC_KEY_PASSWORD (Developer ID Application certificate)\n  - APPLE_API_KEY + APPLE_API_KEY_ID')
    const win = planWindowsSigning({ NEXGILE_WIN_PUBLISHER_NAME: '', AZURE_CLIENT_SECRET: '', WIN_CSC_LINK: '', NEXGILE_WIN_CERT_SHA1: '' })
    expect(win.method).toBe('unsigned')
    const note = missingSigningNote(win)
    expect(note[0]).toBe('  Not a release build, so it goes on without these (a win32 release build stops until they are set):')
    expect(note.slice(1).map(line => line.replace(/ \(.*$/, '').replace(/:.*$/, ''))).toEqual(['    - a Windows signing method', '    - NEXGILE_WIN_PUBLISHER_NAME'])
    // A key ID alone is a half-set method: the note names the two settings still to set
    expect(missingSigningNote(planMacSigning({ ...empty, CSC_LINK: 'x', CSC_KEY_PASSWORD: 'p', APPLE_API_KEY_ID: 'ABC123DEF4' }))).toEqual([
      '  Not a release build, so it goes on without these (a darwin release build stops until they are set):',
      '    - APPLE_API_KEY',
      '    - APPLE_API_ISSUER',
    ])
    // Complete signing: nothing to say
    expect(missingSigningNote(planMacSigning({ CSC_LINK: 'x', CSC_KEY_PASSWORD: 'p', APPLE_API_KEY: 'k', APPLE_API_KEY_ID: 'id', APPLE_API_ISSUER: 'i' }))).toEqual([])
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
    APPLE_API_ISSUER: '69a6de7e-0000-47e3-e053-5b8c7c11a4d1', // gitleaks:allow: a test value, not a secret (OPS-05)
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
    expect(planWindowsSigning({ NEXGILE_WIN_CERT_SHA1: 'ABC', NEXGILE_WIN_PUBLISHER_NAME: 'Nexgile' }).builderArgs).toEqual([
      '-c.win.signtoolOptions.certificateSha1=ABC',
      '-c.win.signtoolOptions.publisherName=Nexgile',
    ])
    // No hash list on the command line: electron-builder reads `-c.….signingHashAlgorithms=sha256` as a string,
    // which its schema refuses (Windows signing on 9beabbef8); the list is in electron-builder.yml
    for (const plan of [pfx, planWindowsSigning({ NEXGILE_WIN_CERT_SHA1: 'ABC' }), planWindowsSigning({ NEXGILE_AZURE_KEY_VAULT_URL: 'u' })]) {
      expect(plan.builderArgs.filter(arg => arg.includes('signingHashAlgorithms'))).toEqual([])
    }

    const none = planWindowsSigning({})
    expect(none.method).toBe('unsigned')
    expect(() => releaseSigningArgs(none)).toThrow(/Windows signing method[\s\S]*NEXGILE_WIN_PUBLISHER_NAME/)
    expect(planWindowsSigning({ NEXGILE_AZURE_SIGNING_ENDPOINT: 'e' }).missing).toContain('AZURE_CLIENT_SECRET')
  })

  describe('a certificate in Azure Key Vault (DSK-02, the method when Artifact Signing is not open to the company)', () => {
    const keyVault = {
      NEXGILE_WIN_PUBLISHER_NAME: 'Nexgile Technologies Private Limited',
      NEXGILE_AZURE_KEY_VAULT_URL: 'https://nexgile-signing.vault.azure.net',
      NEXGILE_AZURE_KEY_VAULT_CERTIFICATE: 'nexgile-code-signing',
      AZURE_TENANT_ID: 'tenant', AZURE_CLIENT_ID: 'client', AZURE_CLIENT_SECRET: 'not-a-real-secret',
    }

    it('signs through the sign hook with SHA-256 only, and names the publisher', () => {
      const plan = planWindowsSigning(keyVault)
      expect(plan.method).toBe('azure-key-vault')
      expect(plan.missing).toEqual([])
      expect(plan.builderArgs).toEqual([
        `-c.win.signtoolOptions.sign=${AZURE_KEY_VAULT_SIGN_HOOK}`,
        '-c.win.signtoolOptions.publisherName=Nexgile Technologies Private Limited',
      ])
      // electron-builder runs in apps/electron, so the hook's path is absolute and the file is there
      expect(isAbsolute(AZURE_KEY_VAULT_SIGN_HOOK)).toBe(true)
      expect(existsSync(AZURE_KEY_VAULT_SIGN_HOOK)).toBe(true)
      expect(describePlan(plan)).toBe('win32: azure-key-vault, publisher "Nexgile Technologies Private Limited"')
      expect(releaseSigningArgs(plan)).toEqual(['-c.forceCodeSigning=true'])
    })

    it('names what is missing, and Artifact Signing wins when both are set', () => {
      expect(planWindowsSigning({ NEXGILE_AZURE_KEY_VAULT_URL: 'https://v.vault.azure.net' }).missing).toEqual([
        'NEXGILE_AZURE_KEY_VAULT_CERTIFICATE', 'AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET',
        expect.stringMatching(/^NEXGILE_WIN_PUBLISHER_NAME \(.*legal name/),
      ])
      expect(() => releaseSigningArgs(planWindowsSigning({ NEXGILE_AZURE_KEY_VAULT_CERTIFICATE: 'c' }))).toThrow(/NEXGILE_AZURE_KEY_VAULT_URL/)
      const both = planWindowsSigning({ ...keyVault, NEXGILE_AZURE_SIGNING_ENDPOINT: 'e', NEXGILE_AZURE_SIGNING_ACCOUNT: 'a', NEXGILE_AZURE_SIGNING_PROFILE: 'p' })
      expect(both.method).toBe('azure-trusted-signing')
      expect(planWindowsSigning({}).missing[0]).toContain('NEXGILE_AZURE_KEY_VAULT_*')
    })

    it('runs AzureSignTool with an RFC 3161 timestamp and SHA-256 digests on the file electron-builder names', () => {
      const file = 'C:\\build\\release\\Nexgile-Code-x64.exe'
      expect(azureSignToolArgs({ path: file, name: 'Nexgile Code', site: 'https://code.nexgile.com' }, keyVault)).toEqual([
        'sign',
        '--azure-key-vault-url', 'https://nexgile-signing.vault.azure.net',
        '--azure-key-vault-certificate', 'nexgile-code-signing',
        '--azure-key-vault-tenant-id', 'tenant',
        '--azure-key-vault-client-id', 'client',
        '--azure-key-vault-client-secret', 'not-a-real-secret',
        '--file-digest', 'sha256',
        '--timestamp-rfc3161', 'http://timestamp.digicert.com',
        '--timestamp-digest', 'sha256',
        '--description', 'Nexgile Code',
        '--description-url', 'https://code.nexgile.com',
        '--verbose', file,
      ])
      // electron-builder's rfc3161TimeStampServer setting replaces the default server
      const custom = azureSignToolArgs({ path: file, options: { signtoolOptions: { rfc3161TimeStampServer: 'http://ts.example' } } }, keyVault)
      expect(custom[custom.indexOf('--timestamp-rfc3161') + 1]).toBe('http://ts.example')
      expect(() => azureSignToolArgs({ path: file }, { ...keyVault, AZURE_CLIENT_SECRET: ' ' })).toThrow(/^AZURE_CLIENT_SECRET is not set/)
    })

    it('signs each file once, and a failure names the file but never the command line with the secret', async () => {
      const calls: { tool: string; args: string[] }[] = []
      const ok = (tool: string, args: string[]) => { calls.push({ tool, args }); return { status: 0, signal: null } }
      await azureKeyVaultSign({ path: 'a.exe', hash: 'sha1' }, undefined, { env: keyVault, run: ok as never })
      await azureKeyVaultSign({ path: 'a.exe', hash: 'sha256' }, undefined, { env: keyVault, run: ok as never })
      await azureKeyVaultSign({ path: 'b.exe' }, undefined, { env: { ...keyVault, NEXGILE_AZURE_SIGN_TOOL: 'C:\\tools\\azuresigntool.exe' }, run: ok as never })
      expect(calls.map(c => [c.tool, c.args.at(-1)])).toEqual([['azuresigntool', 'a.exe'], ['C:\\tools\\azuresigntool.exe', 'b.exe']])

      const failed = azureKeyVaultSign({ path: 'a.exe' }, undefined, { env: keyVault, run: (() => ({ status: 1, signal: null })) as never })
      await expect(failed).rejects.toThrow('azuresigntool could not sign a.exe (exit code 1); its output is above')
      const missing = azureKeyVaultSign({ path: 'a.exe' }, undefined, {
        env: keyVault,
        run: (() => ({ status: null, signal: null, error: Object.assign(new Error('spawnSync azuresigntool ENOENT'), { code: 'ENOENT' }) })) as never,
      })
      await expect(missing).rejects.toThrow(/^Could not run azuresigntool to sign a\.exe \(ENOENT\)\. Install it with "dotnet tool install --global AzureSignTool --version 7\.0\.1"/)
      for (const attempt of [failed, missing]) {
        const message = await attempt.catch((error: Error) => error.message)
        expect(message).not.toContain('not-a-real-secret')
      }
    })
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
      teamId: 'TEAM123', runtime: true, timestamped: true, adhoc: false,
    })
    expect(spctlAcceptsNotarized(accepted)).toBe(true)
    expect(checkMacDetails('Nexgile Code.app', details, accepted, 'TEAM123')).toEqual([])

    expect(spctlAcceptsNotarized('Nexgile Code.app: accepted\nsource=Developer ID')).toBe(false)
    const adhoc = parseCodesignDetails('CodeDirectory v=20400 flags=0x2(adhoc)\nTeamIdentifier=not set')
    expect(adhoc.adhoc).toBe(true)
    expect(parseCodesignDetails('Signature=adhoc\nTeamIdentifier=not set').adhoc).toBe(true)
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

// ---------------------------------------------------------------------------------------------------------------
// DSK-04: the release pipeline's platform filter, release notes, version policy, release gate, kept copy and
// GitHub Release.
// ---------------------------------------------------------------------------------------------------------------

const REPO = join(import.meta.dir, '..', '..')
const releaseWorkflow = () => yaml.load(readFileSync(join(REPO, '.github', 'workflows', 'release.yml'), 'utf-8')) as Record<string, any>
const stepNamed = (job: Record<string, any>, name: string) => (job.steps as Array<Record<string, any>>).find(step => step.name === name)!

describe('the build matrix and the platform filter (DSK-04 step 2)', () => {
  it('has one native runner per platform and architecture', () => {
    expect(BUILD_MATRIX.map(entry => `${entry.os} ${entry.platform}-${entry.arch}`)).toEqual([
      'macos-15 darwin-arm64',
      'macos-15-intel darwin-x64',
      'windows-latest win32-x64',
      'windows-11-arm win32-arm64',
      'ubuntu-latest linux-x64',
      'ubuntu-24.04-arm linux-arm64',
    ])
  })

  it('filters the matrix and the required manifest keys by the input only', () => {
    expect(matrixFor('all')).toHaveLength(6)
    for (const only of ['darwin', 'win32', 'linux'] as const) {
      expect(matrixFor(only).map(entry => entry.platform)).toEqual([only, only])
      expect(matrixFor(only).map(entry => entry.arch).sort()).toEqual(['arm64', 'x64'])
    }
    expect(requiredBuildsFor('all')).toEqual([
      'darwin-arm64', 'darwin-x64', 'win32-x64', 'win32-arm64',
      'linux-x64', 'linux-x64-deb', 'linux-x64-rpm', 'linux-x64-pacman',
      'linux-arm64', 'linux-arm64-deb', 'linux-arm64-rpm', 'linux-arm64-pacman',
    ])
    expect(requiredBuildsFor('darwin')).toEqual(['darwin-arm64', 'darwin-x64'])
    expect(requiredBuildsFor('win32')).toEqual(['win32-x64', 'win32-arm64'])
    expect(requiredBuildsFor('linux')).toEqual(['linux-x64', 'linux-x64-deb', 'linux-x64-rpm', 'linux-x64-pacman', 'linux-arm64', 'linux-arm64-deb', 'linux-arm64-rpm', 'linux-arm64-pacman'])
  })

  it('publishes a run with one platform only as a dry run', () => {
    expect(publishes('all', false)).toBe(true)
    expect(publishes('all', true)).toBe(true)
    for (const only of ['darwin', 'win32', 'linux'] as const) {
      expect(publishes(only, false)).toBe(false)
      expect(publishes(only, true)).toBe(true)
    }
    expect(matrixOutputs('darwin', false)).toEqual({
      matrix: JSON.stringify({ include: matrixFor('darwin') }),
      required: 'darwin-arm64,darwin-x64,terminal-darwin-arm64,terminal-darwin-x64',
      linux: 'false',
      terminal: 'true',
      publish: 'false',
    })
    expect(matrixOutputs('linux', true).linux).toBe('true')
    expect(requiredTerminalBuildsFor('all')).toEqual(['darwin-arm64', 'darwin-x64', 'win32-x64', 'win32-arm64', 'linux-x64', 'linux-arm64'].map(system => `terminal-${system}`))
  })

  it('builds no program for the terminal for the TAA edition (CLI-1)', () => {
    expect(matrixOutputs('all', false, 'taa')).toMatchObject({ terminal: 'false', required: requiredBuildsFor('all').join(',') })
    const printed: string[] = []
    expect(matrixMain(['--only', 'all', '--edition', 'taa'], line => printed.push(line))).toBe(0)
    expect(printed).toContain('terminal=false')
  })

  it('takes all for a tag push (no input) and refuses anything else', () => {
    expect(parseOnly(undefined)).toBe('all')
    expect(parseOnly('')).toBe('all')
    expect(parseOnly('win32')).toBe('win32')
    expect(() => parseOnly('windows')).toThrow(/only must be one of all, darwin, win32, linux/)
    expect(() => parseOnly('ALL')).toThrow()
  })

  it('writes the job outputs prepare hands to build and publish', () => {
    const output = join(work, 'github-output')
    const printed: string[] = []
    expect(matrixMain(['--only', 'win32', '--github-output', output], line => printed.push(line))).toBe(0)
    const lines = readFileSync(output, 'utf-8').trim().split('\n')
    expect(lines).toEqual(printed)
    const outputs = Object.fromEntries(lines.map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    expect(JSON.parse(outputs.matrix!)).toEqual({ include: [
      { os: 'windows-latest', platform: 'win32', arch: 'x64' },
      { os: 'windows-11-arm', platform: 'win32', arch: 'arm64' },
    ] })
    expect(outputs).toMatchObject({ required: 'win32-x64,win32-arm64,terminal-win32-x64,terminal-win32-arm64', linux: 'false', terminal: 'true', publish: 'false' })
    expect(matrixMain(['--only', 'macos'], () => {})).toBe(2)
  })

  it('release.yml builds the matrix prepare writes, and gates publish and the Linux packages on it', () => {
    const workflow = releaseWorkflow()
    const inputs = workflow.on.workflow_dispatch.inputs
    expect(inputs.only).toMatchObject({ type: 'choice', default: 'all' })
    expect(inputs.only.options).toEqual([...ONLY_VALUES])
    expect(workflow.env.ONLY).toBe("${{ inputs.only || 'all' }}")

    const prepare = workflow.jobs.prepare
    expect(prepare.outputs).toMatchObject({
      matrix: '${{ steps.matrix.outputs.matrix }}',
      required: '${{ steps.matrix.outputs.required }}',
      linux: '${{ steps.matrix.outputs.linux }}',
      terminal: '${{ steps.matrix.outputs.terminal }}',
      publish: '${{ steps.matrix.outputs.publish }}',
    })
    const matrixStep = (prepare.steps as Array<Record<string, any>>).find(step => step.id === 'matrix')!
    expect(matrixStep.run).toContain('bun scripts/release/matrix.ts')
    expect(matrixStep.run).toContain('--only "$ONLY" --github-output "$GITHUB_OUTPUT"')
    expect(matrixStep.run).toContain('args+=(--dry-run)')

    expect(workflow.jobs.build.needs).toBe('prepare')
    expect(workflow.jobs.build.strategy).toEqual({ 'fail-fast': true, matrix: '${{ fromJSON(needs.prepare.outputs.matrix) }}' })
    expect(workflow.jobs['linux-packages'].if).toBe("needs.prepare.outputs.linux == 'true'")
    const publish = workflow.jobs.publish
    expect(publish.if).toContain("needs.prepare.outputs.publish == 'true'")
    expect(publish.if).toContain("needs.build.result == 'success'")
    expect(publish.if).toContain("needs.linux-packages.result == 'skipped' && needs.prepare.outputs.linux != 'true'")
    expect(stepNamed(publish, 'Publish to the update feed').env.REQUIRED_BUILDS).toBe('${{ needs.prepare.outputs.required }}')
  })

  it('release.yml builds, signs and tries the program for the terminal where the app is built, and publish waits for it (CLI-1)', () => {
    const { jobs } = releaseWorkflow()
    const { terminal, build, publish, prepare } = jobs
    expect((prepare.steps as Array<Record<string, any>>).find(step => step.id === 'matrix')!.run).toContain('--edition "$EDITION"')
    expect(terminal.if).toBe("needs.prepare.outputs.terminal == 'true'")
    // The same machines, so the same certificates; and the same environment, so the same approval
    for (const key of ['runs-on', 'environment', 'strategy', 'permissions'] as const) expect(terminal[key]).toEqual(build[key])
    const made = (terminal.steps as Array<Record<string, any>>).find(step => String(step.run).includes('apps/terminal/scripts/build.ts'))!
    expect(made.run).toContain('if [ "$RELEASE" = "true" ]; then args+=(--release); fi')
    const signed = (build.steps as Array<Record<string, any>>).find(step => step.env?.WIN_CSC_LINK)!
    const signing = (env: Record<string, string>) => Object.entries(env).filter(([name]) => /^(?:CSC_|APPLE_|NEXGILE_(?:WIN|AZURE)|AZURE_|WIN_CSC)/.test(name))
    expect(signing(made.env)).toEqual(signing(signed.env))
    const names = (terminal.steps as Array<Record<string, any>>).map(step => step.name)
    expect(names.indexOf('Try the packed program')).toBeLessThan(names.indexOf('Keep the archive'))
    // publish takes every artifact with this beginning
    const taken = (publish.steps as Array<Record<string, any>>).find(step => step.with?.pattern)!
    expect(taken.with.pattern).toBe('build-*')
    expect((terminal.steps as Array<Record<string, any>>).at(-1)!.with.name).toBe('build-terminal-${{ matrix.platform }}-${{ matrix.arch }}')
    expect(publish.needs).toContain('terminal')
    expect(publish.if).toContain("needs.terminal.result == 'success'")
    expect(publish.if).toContain("needs.terminal.result == 'skipped' && needs.prepare.outputs.terminal != 'true'")
  })
})

describe('release notes (DSK-04 step 3)', () => {
  const notesDir = () => join(work, 'release-notes')
  const writeNotes = (version: string, text: string) => {
    mkdirSync(notesDir(), { recursive: true })
    writeFileSync(join(notesDir(), `${version}.md`), text)
  }

  it('a prerelease uses the notes file of its version', () => {
    expect(notesVersion('0.16.0-rc.1')).toBe('0.16.0')
    expect(notesVersion('v0.16.0-beta.2')).toBe('0.16.0')
    expect(notesVersion('0.16.0')).toBe('0.16.0')
    expect(() => notesVersion('0.16')).toThrow(/is not a version/)
    expect(() => notesVersion('next')).toThrow(/is not a version/)
  })

  it('reads only bullets under a heading, outside code blocks', () => {
    expect(bulletsUnderHeadings([
      '- before any heading',
      '# Nexgile Code 0.16.0',
      '',
      '## Features',
      '- **One** — first',
      '* **Two** — second',
      '  - nested, not a bullet of its own',
      '```',
      '- in a code block',
      '```',
      'text',
    ].join('\n'))).toEqual(['**One** — first', '**Two** — second'])
    expect(bulletsUnderHeadings('just text\n- a bullet\n')).toEqual([])
    expect(bulletsUnderHeadings('#NoSpace\n- x\n')).toEqual([])
  })

  it('summarizes the bold titles in one line of at most 200 characters', () => {
    expect(summarize(['**Faster start** — the app opens in 1 s', '**Fixes** — many', 'A plain bullet. With more text'])).toBe('Faster start; Fixes; A plain bullet.')
    expect(summarize(['**`code` and _style_**  stripped'])).toBe('code and style')
    const long = summarize(Array.from({ length: 30 }, (_, i) => `**Feature number ${i}** — text`))
    expect(long.length).toBeLessThanOrEqual(SUMMARY_MAX)
    expect(long.length).toBeGreaterThan(SUMMARY_MAX - 5)
    expect(long.endsWith('…')).toBe(true)
  })

  it('fails naming the file when it is missing or has no bullet under a heading', () => {
    expect(() => releaseNotesFor('0.16.0-rc.1', notesDir())).toThrow(/0\.16\.0\.md is missing: write the release notes of 0\.16\.0-rc\.1 there/)
    writeNotes('0.16.0', '# 0.16.0\n\nNothing yet.\n')
    expect(() => releaseNotesFor('0.16.0-rc.1', notesDir())).toThrow(/0\.16\.0\.md has no bullet under a heading/)
    writeNotes('0.16.0', '## Features\n\n- **Projects** — threads in a project\n- **Releases** — one tag, every system\n')
    const notes = releaseNotesFor('0.16.0-rc.1', notesDir())
    expect(notes.summary).toBe('Projects; Releases')
    expect(notes.markdown).toContain('threads in a project')
    expect(notes.file).toBe(join(notesDir(), '0.16.0.md'))
  })

  it("the repository's notes files all give a summary", () => {
    const dir = join(REPO, 'apps', 'electron', 'resources', 'release-notes')
    const versions = readdirSync(dir).filter(name => /^\d+\.\d+\.\d+\.md$/.test(name)).map(name => name.slice(0, -3))
    expect(versions.length).toBeGreaterThan(0)
    for (const version of versions) {
      const notes = releaseNotesFor(version)
      expect(notes.file).toBe(join('apps', 'electron', 'resources', 'release-notes', `${version}.md`))
      expect(notes.summary.length).toBeGreaterThan(0)
      expect(notes.summary.length).toBeLessThanOrEqual(SUMMARY_MAX)
    }
  })

  it('the command prints the summary or the whole file', () => {
    const out: string[] = []
    expect(notesMain(['summary', '0.15.11'], text => out.push(text))).toBe(0)
    expect(out[0]).toBe(`${releaseNotesFor('0.15.11').summary}\n`)
    expect(notesMain(['markdown', '0.15.11'], text => out.push(text))).toBe(0)
    expect(out[1]).toBe(readFileSync(join(REPO, 'apps', 'electron', 'resources', 'release-notes', '0.15.11.md'), 'utf-8'))
    expect(notesMain(['summary', '0.0.1-rc.1'], () => {})).toBe(1)
    expect(notesMain(['title', '0.15.11'], () => {})).toBe(2)
  })

  it('publish passes the summary as --notes when the input is empty', () => {
    const run = stepNamed(releaseWorkflow().jobs.publish, 'Publish to the update feed').run as string
    expect(run).toContain('if [ -z "$NOTES" ]; then NOTES="$(bun scripts/release/notes.ts summary "$VERSION")"; fi')
    expect(run).toContain('if [ -n "$NOTES" ]; then args+=(--notes "$NOTES"); fi')
  })
})

describe('the version policy (DSK-04 step 2a)', () => {
  const fakeRepo = (version: string, notes = true): string => {
    const root = join(work, 'policy-repo')
    for (const dir of ['.', 'apps/electron']) {
      mkdirSync(join(root, dir), { recursive: true })
      writeFileSync(join(root, dir, 'package.json'), JSON.stringify({ name: dir, version }))
    }
    if (notes) {
      mkdirSync(join(root, 'apps/electron/resources/release-notes'), { recursive: true })
      writeFileSync(join(root, 'apps/electron/resources/release-notes', `${version.split('-')[0]}.md`), '## Features\n\n- **Something** — new\n')
    }
    return root
  }
  const feed = (body: unknown, status = 200): typeof fetch =>
    (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as unknown as typeof fetch
  const published = (...versions: Array<string | { version: string; channel?: 'beta' }>) =>
    feed({ versions: versions.map(v => (typeof v === 'string' ? { version: v } : v)) })
  const offline: typeof fetch = (async () => { throw new Error('getaddrinfo ENOTFOUND code.nexgile.com') }) as unknown as typeof fetch

  it('accepts v + MAJOR.MINOR.PATCH with an optional -rc.N or -beta.N', () => {
    for (const tag of ['v0.16.0', 'v0.16.0-rc.1', 'v0.16.0-beta.2', 'v1.0.0-rc.10', 'v10.20.30', 'refs/tags/v0.16.0']) {
      expect([tag, releaseTagProblem(tag)]).toEqual([tag, undefined])
    }
  })

  it('refuses v0.16, v0.16.0.1, release-0.16.0 and every other shape', () => {
    for (const tag of ['v0.16', 'v0.16.0.1', 'release-0.16.0', '0.16.0', 'V0.16.0', 'v01.16.0', 'v0.16.0-rc.0', 'v0.16.0-rc', 'v0.16.0-alpha.1', 'v0.16.0-rc.1.2', 'v0.16.0-RC.1', 'v0.16.0 ', 'upstream-tags/v0.16.2']) {
      expect([tag, releaseTagProblem(tag)]).toEqual([tag, expect.stringContaining('is not a release tag')])
    }
    expect(releaseTagProblem('v0.16')).toBe('"v0.16" is not a release tag: use v<MAJOR>.<MINOR>.<PATCH>, optionally with -rc.<N> or -beta.<N>, for example v0.16.0 or v0.16.0-rc.1 (docs/release.md "Versions")')
  })

  it('a version must be newer than every published version of its line', () => {
    const index = { versions: [{ version: '0.16.0-rc.2', channel: 'beta' }, { version: '0.15.11' }, { version: '0.15.9' }] }
    expect(releaseLine('0.16.0-rc.2')).toBe('0.16')
    expect(notNewerProblem('0.16.0-rc.1', index)).toBe('0.16.0-rc.1 is not newer than 0.16.0-rc.2, already in versions.json (the 0.16 line): use a version after 0.16.0-rc.2')
    expect(notNewerProblem('0.16.0-beta.9', index)).toContain('is not newer than 0.16.0-rc.2')
    expect(notNewerProblem('0.16.0-rc.3', index)).toBeUndefined()
    expect(notNewerProblem('0.16.0', index)).toBeUndefined()
    expect(notNewerProblem('0.15.10', index)).toContain('is not newer than 0.15.11')
    // A hotfix of an older line, and a new line, are fine
    expect(notNewerProblem('0.15.12', index)).toBeUndefined()
    expect(notNewerProblem('0.14.9', index)).toBeUndefined()
    // rc.10 comes after rc.9 (numbers compare as numbers)
    expect(notNewerProblem('0.17.0-rc.10', { versions: ['0.17.0-rc.9'] })).toBeUndefined()
    expect(notNewerProblem('0.17.0-rc.9', { versions: ['0.17.0-rc.10'] })).toContain('is not newer than 0.17.0-rc.10')
    // The same version: only with the force input
    expect(notNewerProblem('0.16.0-rc.2', index)).toContain('0.16.0-rc.2 is already in versions.json')
    expect(notNewerProblem('0.16.0-rc.2', index, { allowRepublish: true })).toBeUndefined()
    expect(notNewerProblem('0.16.0', { versions: [] })).toBeUndefined()
  })

  it("reads the edition's versions.json; a 404 is an empty list", async () => {
    const urls: string[] = []
    const record = (status: number, body = '{"versions":[]}'): typeof fetch =>
      (async (url: string) => { urls.push(url); return new Response(body, { status }) }) as unknown as typeof fetch
    expect(await readPublishedVersions('https://code.nexgile.com/', 'standard', record(404))).toEqual({ url: 'https://code.nexgile.com/releases/versions.json', index: { versions: [] } })
    expect(await readPublishedVersions('https://code.nexgile.com', 'taa', record(200, '{"versions":["1.0.0"]}'))).toEqual({ url: 'https://code.nexgile.com/releases/taa/versions.json', index: { versions: ['1.0.0'] } })
    expect(await readPublishedVersions('https://x.test', 'standard', record(503))).toMatchObject({ unreachable: 'HTTP 503' })
    expect(await readPublishedVersions('https://x.test', 'standard', record(200, '<html>'))).toMatchObject({ unreachable: 'the answer is not valid JSON' })
    expect(await readPublishedVersions('https://x.test', 'standard', offline)).toMatchObject({ unreachable: expect.stringContaining('ENOTFOUND') })
    expect(urls).toEqual(['https://code.nexgile.com/releases/versions.json', 'https://code.nexgile.com/releases/taa/versions.json', 'https://x.test/releases/versions.json', 'https://x.test/releases/versions.json'])
  })

  it('a tag push passes with notes, a release tag and a newer version', async () => {
    const root = fakeRepo('1.2.0-rc.1')
    expect(await checkRelease({ root, tag: 'v1.2.0-rc.1', fetchImpl: feed('', 404) })).toEqual({ version: '1.2.0-rc.1', problems: [], warnings: [] })
    expect(await checkRelease({ root, tag: 'v1.2.0-rc.1', fetchImpl: published('1.1.0', '1.2.0-beta.3') })).toMatchObject({ problems: [] })
  })

  it('a tag whose version has no notes file fails, naming the file', async () => {
    const root = fakeRepo('1.2.0', false)
    const { problems } = await checkRelease({ root, tag: 'v1.2.0', fetchImpl: feed('', 404) })
    expect(problems).toEqual([`${join(root, 'apps/electron/resources/release-notes/1.2.0.md')} is missing: write the release notes of 1.2.0 there (from next.md) before tagging (docs/release.md "Cutting a release")`])
    // A dry run checks the notes too
    expect((await checkRelease({ root, dryRun: true, fetchImpl: feed('', 404) })).problems).toHaveLength(1)
  })

  it('a tag outside the policy or older than a published version fails; a dry run only warns about the feed', async () => {
    const root = fakeRepo('1.2.0')
    expect((await checkRelease({ root, tag: 'v1.2', fetchImpl: feed('', 404) })).problems).toEqual([
      'Tag v1.2 does not match the app version 1.2.0',
      expect.stringContaining('Tag "v1.2" is not a release tag'),
    ])
    const older = await checkRelease({ root, tag: 'v1.2.0', fetchImpl: published('1.2.1') })
    expect(older.problems).toEqual(['1.2.0 is not newer than 1.2.1, already in versions.json (the 1.2 line): use a version after 1.2.1'])
    const dry = await checkRelease({ root, dryRun: true, fetchImpl: published('1.2.1') })
    expect(dry).toMatchObject({ problems: [], warnings: [expect.stringContaining('is not newer than 1.2.1')] })
    const unreachable = await checkRelease({ root, tag: 'v1.2.0', fetchImpl: offline })
    expect(unreachable.problems).toEqual([expect.stringMatching(/^Could not read https:\/\/code\.nexgile\.com\/releases\/versions\.json \(.*ENOTFOUND.*\), so 1\.2\.0 was not compared/)])
    expect((await checkRelease({ root, dryRun: true, fetchImpl: offline })).warnings).toHaveLength(1)
    expect((await checkRelease({ root, tag: 'v1.2.0', fetchImpl: published('1.2.0'), allowRepublish: true })).problems).toEqual([])
    expect((await checkRelease({ root, tag: 'v1.2.0', fetchImpl: published('1.2.0'), edition: 'taa', siteUrl: 'https://mirror.test' })).problems).toEqual([expect.stringContaining('1.2.0 is already in versions.json')])
  })

  it('a by-hand release checks the app version as its tag', async () => {
    const root = fakeRepo('1.2.0-alpha.1')
    const { problems } = await checkRelease({ root, fetchImpl: feed('', 404) })
    expect(problems).toEqual([expect.stringMatching(/^The app version 1\.2\.0-alpha\.1 cannot be released: "v1\.2\.0-alpha\.1" is not a release tag/)])
  })

  it('the command runs the release checks only with --tag or --release', async () => {
    const env = { NEXGILE_SITE_URL: 'https://mirror.test' }
    const calls: string[] = []
    const fetchImpl = (async (url: string) => { calls.push(url); return new Response('', { status: 404 }) }) as unknown as typeof fetch
    expect(await checkVersionMain([], env, fetchImpl)).toBe(0)
    expect(calls).toEqual([])
    const version = JSON.parse(readFileSync(join(REPO, 'apps/electron/package.json'), 'utf-8')).version as string
    expect(await checkVersionMain(['--release', '--dry-run'], env, fetchImpl)).toBe(0)
    expect(calls).toEqual(['https://mirror.test/releases/versions.json'])
    expect(await checkVersionMain([`--tag=v${version}`, '--edition', 'taa'], env, fetchImpl)).toBe(0)
    expect(calls.at(-1)).toBe('https://mirror.test/releases/taa/versions.json')
    expect(await checkVersionMain(['--tag', 'v0.16'], env, fetchImpl)).toBe(1)
    expect(await checkVersionMain(['--release', '--edition', 'gov'], env, fetchImpl)).toBe(2)
  })

  it('prepare runs the checks with the tag, or as a by-hand release', () => {
    const step = stepNamed(releaseWorkflow().jobs.prepare, 'Check the version, its release notes and the published versions')
    expect(step.run).toContain('bun scripts/check-version.ts "${args[@]}"')
    expect(step.run).toContain('args+=(--tag "$GITHUB_REF_NAME")')
    expect(step.run).toContain('args+=(--release)')
    expect(step.run).toContain('if [ "$RELEASE" != "true" ]; then args+=(--dry-run); fi')
    expect(step.run).toContain('if [ "$FORCE" = "true" ]; then args+=(--allow-republish); fi')
    // A real release runs from its tag, so the GitHub Release has one to point at
    expect(step.run).toContain('if [ "$RELEASE" = "true" ] && [ "$GITHUB_REF_TYPE" != "tag" ]; then')
    expect(step.env.NEXGILE_SITE_URL).toBe('${{ vars.NEXGILE_SITE_URL }}')
  })
})

describe('the release gate (DSK-04 step 2b)', () => {
  const SHA = 'a'.repeat(40)
  const run = (over: Partial<WorkflowRun>): WorkflowRun => ({
    id: 1, path: '.github/workflows/validate.yml', event: 'push', status: 'completed', conclusion: 'success',
    created_at: '2026-11-30T10:00:00Z', html_url: 'https://github.com/o/r/actions/runs/1', run_number: 7, ...over,
  })
  const [validate, tests] = GATE_WORKFLOWS as [typeof GATE_WORKFLOWS[0], typeof GATE_WORKFLOWS[0]]
  const linuxJob = (name: string, conclusion: string | null = 'success', status = 'completed'): RunJob => ({ name, status, conclusion, labels: ['ubuntu-latest'] })
  const otherJob = (name: string, os: string, conclusion: string | null = 'failure'): RunJob => ({ name, status: 'completed', conclusion, labels: [os] })

  it('reads the newest push or by-hand run of each workflow', () => {
    const runs = [
      run({ id: 1, created_at: '2026-11-30T10:00:00Z', conclusion: 'failure' }),
      run({ id: 2, created_at: '2026-11-30T11:00:00Z' }),
      run({ id: 3, created_at: '2026-11-30T12:00:00Z', event: 'pull_request', conclusion: 'failure' }),
      run({ id: 4, created_at: '2026-11-30T13:00:00Z', path: '.github/workflows/test.yml' }),
      run({ id: 5, created_at: '2026-11-30T14:00:00Z', path: '.github/workflows/validate.yml@refs/heads/main', event: 'workflow_dispatch' }),
    ]
    expect(newestRun(runs, validate)!.id).toBe(5)
    expect(newestRun(runs.slice(0, 4), validate)!.id).toBe(2)
    expect(newestRun(runs, tests)!.id).toBe(4)
    expect(newestRun([run({ event: 'pull_request' })], validate)).toBeUndefined()
  })

  it('Validate must have ended in success, naming the run that did not', () => {
    expect(judgeRun(validate, SHA, run({})).problem).toBeUndefined()
    expect(judgeRun(validate, SHA, run({ conclusion: 'failure' })).problem).toBe('Validate run #7 (https://github.com/o/r/actions/runs/1) ended in failure')
    expect(judgeRun(validate, SHA, run({ conclusion: 'cancelled' })).problem).toContain('ended in cancelled')
    expect(judgeRun(validate, SHA, run({ status: 'in_progress', conclusion: null })).problem).toContain('has not finished (in_progress)')
    expect(judgeRun(validate, SHA, undefined).problem).toBe(`No Validate run of ${SHA.slice(0, 12)} on a push or by hand: run it (gh workflow run validate.yml --ref <branch>), wait for it to pass, then re-run this release`)
  })

  it('Tests: only the Linux jobs count while Windows and macOS are not required', () => {
    const testsRun = run({ path: '.github/workflows/test.yml', conclusion: 'failure', html_url: 'https://github.com/o/r/actions/runs/9', run_number: 12 })
    const jobs = [linuxJob('Unit tests (ubuntu-latest)'), linuxJob('End-to-end (ubuntu-latest, shard 1/4)'), linuxJob('Performance report', 'skipped'), otherJob('Unit tests (windows-latest)', 'windows-latest'), otherJob('Unit tests (macos-latest)', 'macos-latest')]
    const verdict = judgeRun(tests, SHA, testsRun, jobs)
    expect(verdict.problem).toBeUndefined()
    // The Windows and macOS jobs that did not pass do not stop the release, but are named, never reported as passed
    expect(verdict.warning).toBe('Tests run #12 (https://github.com/o/r/actions/runs/9) has Windows or macOS jobs that did not pass: Unit tests (windows-latest) (failure), Unit tests (macos-latest) (failure). They do not stop a release until they are required checks (docs/ci.md "Required checks")')
    expect(verdict.note).toBe('3 Linux jobs passed; 2 of 2 Windows and macOS jobs did not pass (Unit tests (windows-latest) (failure), Unit tests (macos-latest) (failure)), which is allowed while they are not required (docs/ci.md)')
    const running = judgeRun(tests, SHA, testsRun, [linuxJob('Unit tests (ubuntu-latest)'), { name: 'Unit tests (macos-latest)', status: 'in_progress', conclusion: null, labels: ['macos-latest'] }])
    expect(running.problem).toBeUndefined()
    expect(running.warning).toContain('did not pass: Unit tests (macos-latest) (in_progress)')
    const allGreen = judgeRun(tests, SHA, testsRun, [linuxJob('Unit tests (ubuntu-latest)'), otherJob('Unit tests (windows-latest)', 'windows-latest', 'success'), otherJob('Unit tests (macos-latest)', 'macos-latest', 'skipped')])
    expect(allGreen.warning).toBeUndefined()
    expect(allGreen.note).toBe('1 Linux jobs passed; Windows and macOS jobs are not required yet (docs/ci.md), and their 2 passed')
    expect(judgeRun(tests, SHA, testsRun, [linuxJob('Unit tests (ubuntu-latest)')]).note).toBe('1 Linux jobs passed; Windows and macOS jobs are not required yet (docs/ci.md)')

    const failed = judgeRun(tests, SHA, testsRun, [...jobs, linuxJob('End-to-end (ubuntu-latest, shard 2/4)', 'failure')])
    expect(failed.problem).toBe('Tests run #12 (https://github.com/o/r/actions/runs/9) has failed Linux jobs: End-to-end (ubuntu-latest, shard 2/4) (failure)')
    expect(judgeRun(tests, SHA, testsRun, [linuxJob('Unit tests (ubuntu-latest)', null, 'in_progress')]).problem).toContain('has Linux jobs that have not finished: Unit tests (ubuntu-latest)')
    expect(judgeRun(tests, SHA, testsRun, [otherJob('Unit tests (windows-latest)', 'windows-latest', 'success')]).problem).toContain('has no Linux job')
    expect(judgeRun(tests, SHA, undefined).problem).toContain('No Tests run of')
  })

  it('tells Linux jobs by their runner labels, or their name when they got no runner', () => {
    expect(isLinuxJob({ name: 'x', status: 'completed', conclusion: 'success', labels: ['ubuntu-24.04-arm'] })).toBe(true)
    expect(isLinuxJob({ name: 'Unit tests (ubuntu-latest)', status: 'completed', conclusion: 'skipped', labels: [] })).toBe(true)
    expect(isLinuxJob({ name: 'Unit tests (windows-latest)', status: 'completed', conclusion: 'failure', labels: ['windows-latest'] })).toBe(false)
    expect(isLinuxJob({ name: 'ubuntu in the name', status: 'completed', conclusion: 'failure', labels: ['macos-latest'] })).toBe(false)
  })

  it('the commit must be on main or a release/* branch', () => {
    expect(branchProblem(SHA, ['origin/main'])).toBeUndefined()
    expect(branchProblem(SHA, ['origin/feature', 'origin/release/0.16'])).toBeUndefined()
    expect(branchProblem(SHA, ['origin/claude/try-it'])).toBe(`Commit ${SHA} is not on main or a release/* branch (it is on origin/claude/try-it): tag a commit of main or of a release/* branch`)
    expect(branchProblem(SHA, [])).toBe(`Commit ${SHA} is not on main or a release/* branch: tag a commit of main or of a release/* branch`)
    expect(branchProblem(SHA, ['origin/mainline', 'origin/release', 'origin/releases/1'])).toContain('is not on main or a release/* branch')
  })

  const io = (runs: WorkflowRun[], jobs: RunJob[], branches = ['origin/main']): GateIo & { paths: string[] } => {
    const paths: string[] = []
    return {
      paths,
      api(path) {
        paths.push(path)
        if (path.includes('/jobs')) return { jobs }
        return { workflow_runs: runs }
      },
      remoteBranchesContaining: () => branches,
    }
  }
  const greenRuns = [run({ id: 11 }), run({ id: 12, path: '.github/workflows/test.yml', html_url: 'https://github.com/o/r/actions/runs/12', run_number: 3 })]

  it('passes a green commit of main, and writes the summary', () => {
    const gate = io(greenRuns, [linuxJob('Unit tests (ubuntu-latest)'), otherJob('Unit tests (macos-latest)', 'macos-latest')])
    const result = runGate(SHA, 'o/r', gate)
    expect(result.problems).toEqual([])
    expect(gate.paths).toEqual([`repos/o/r/actions/runs?head_sha=${SHA}&per_page=100`, 'repos/o/r/actions/runs/12/jobs?per_page=100&filter=latest'])
    expect(result.summary).toContain(`Commit \`${SHA.slice(0, 12)}\` is on origin/main.`)
    expect(result.summary).toContain('| Tests | [#3](https://github.com/o/r/actions/runs/12) | ⚠️ 1 Linux jobs passed; 1 of 1 Windows and macOS jobs did not pass (Unit tests (macos-latest) (failure))')
    expect(result.summary).toContain('The commit may be released.')
    expect(result.warnings).toEqual(['Tests run #3 (https://github.com/o/r/actions/runs/12) has Windows or macOS jobs that did not pass: Unit tests (macos-latest) (failure). They do not stop a release until they are required checks (docs/ci.md "Required checks")'])
    expect(result.summary).toContain('**Not required yet, but did not pass:** Tests run #3')
    const green = runGate(SHA, 'o/r', io(greenRuns, [linuxJob('Unit tests (ubuntu-latest)'), otherJob('Unit tests (macos-latest)', 'macos-latest', 'success')]))
    expect(green.warnings).toEqual([])
    expect(green.summary).toContain('| Tests | [#3](https://github.com/o/r/actions/runs/12) | ✅ 1 Linux jobs passed; Windows and macOS jobs are not required yet (docs/ci.md), and their 1 passed |')
    expect(green.summary).not.toContain('Not required yet, but did not pass')
  })

  it('stops a commit whose Tests failed, naming the run, and one on no release branch, naming the commit', () => {
    const failing = runGate(SHA, 'o/r', io(greenRuns, [linuxJob('Unit tests (ubuntu-latest)', 'failure')], ['origin/experiment']))
    expect(failing.problems).toEqual([
      `Commit ${SHA} is not on main or a release/* branch (it is on origin/experiment): tag a commit of main or of a release/* branch`,
      'Tests run #3 (https://github.com/o/r/actions/runs/12) has failed Linux jobs: Unit tests (ubuntu-latest) (failure)',
    ])
    expect(failing.summary).toContain('**Stopped:** 2 problems')
    const broken: GateIo = { api: () => { throw new Error('HTTP 403: Resource not accessible by integration') }, remoteBranchesContaining: () => ['origin/main'] }
    expect(runGate(SHA, 'o/r', broken).problems[0]).toBe(`Could not read the workflow runs of ${SHA}: HTTP 403: Resource not accessible by integration`)
  })

  it('the command fails with ::error lines and checks its arguments', () => {
    const summary = join(work, 'summary.md')
    const out: string[] = []
    expect(gateMain(['--sha', SHA, '--repo', 'o/r', '--summary', summary], io([greenRuns[0]!], []), line => out.push(line))).toBe(1)
    expect(out).toEqual([expect.stringMatching(/^::error title=Release gate::No Tests run of /)])
    expect(readFileSync(summary, 'utf-8')).toContain('### Release gate')
    const passed: string[] = []
    expect(gateMain(['--sha', SHA, '--repo', 'o/r'], io(greenRuns, [linuxJob('Unit tests (ubuntu-latest)')]), line => passed.push(line))).toBe(0)
    expect(passed).toEqual([`Release gate: ${SHA.slice(0, 12)} is on main or a release/* branch, its newest Validate run passed and so did the Linux jobs of its newest Tests run`])
    // A Windows or macOS failure passes the gate with a ::warning naming it, and the pass line points at it
    const warned: string[] = []
    expect(gateMain(['--sha', SHA, '--repo', 'o/r'], io(greenRuns, [linuxJob('Unit tests (ubuntu-latest)'), otherJob('Unit tests (macos-latest)', 'macos-latest')]), line => warned.push(line))).toBe(0)
    expect(warned).toEqual([
      expect.stringMatching(/^::warning title=Release gate::Tests run #3 \(https:\/\/github\.com\/o\/r\/actions\/runs\/12\) has Windows or macOS jobs that did not pass: Unit tests \(macos-latest\) \(failure\)\./),
      `Release gate: ${SHA.slice(0, 12)} is on main or a release/* branch, its newest Validate run passed and so did the Linux jobs of its newest Tests run (its Windows or macOS jobs did not all pass: see the warning above)`,
    ])
    expect(gateMain(['--sha', 'HEAD', '--repo', 'o/r'], io([], []), () => {})).toBe(2)
    expect(gateMain(['--sha', SHA, '--repo', 'o/r; rm -rf /'], io([], []), () => {})).toBe(2)
  })

  it('prepare runs it for a real release only, with actions: read and every branch', () => {
    const prepare = releaseWorkflow().jobs.prepare
    expect(prepare.permissions).toEqual({ contents: 'read', actions: 'read', packages: 'read' })
    expect(prepare.steps[0].with).toEqual({ 'fetch-depth': 0 })
    const gate = stepNamed(prepare, 'Release gate')
    expect(gate.if).toBe("env.RELEASE == 'true'")
    expect(gate.run).toBe('bun scripts/release/gate.ts --sha "$GITHUB_SHA" --repo "$GITHUB_REPOSITORY" --summary "$GITHUB_STEP_SUMMARY"')
    expect(gate.env).toEqual({ GH_TOKEN: '${{ github.token }}' })
  })
})

describe('the kept copy, the result line and the summary of a publish (DSK-04 steps 4 and 6)', () => {
  it('parses --copy-to, --github-output and --summary', () => {
    expect(parseArgs(['--artifacts', 'a', '--copy-to', 'dist/release-copy', '--github-output', '/tmp/out', '--summary=/tmp/sum'])).toMatchObject({
      copyTo: 'dist/release-copy', githubOutput: '/tmp/out', summary: '/tmp/sum',
    })
  })

  it('copies the files of releases/<version>/ that SHA256SUMS describes, flat', async () => {
    const builds = join(work, 'builds')
    fakeAllBuilds(builds, '1.2.0-rc.1')
    const release = await prepareRelease(builds, { version: '1.2.0-rc.1', releasesUrl: RELEASES_URL, require: ALL })
    const copy = join(work, 'copy')
    const names = await copyRelease(release, copy)
    expect(names.sort()).toEqual(readdirSync(copy).sort())
    expect(names).toContain('Nexgile-Code-x64.AppImage')
    expect(names).toContain('SHA256SUMS')
    expect(names).toContain('manifest.json')
    expect(folderProblems(listReleaseFolder(copy))).toEqual([])

    const site = new DirectoryStore(join(work, 'site'))
    const result = await publishRelease(site, release, { channel: 'beta' })
    // The copy holds exactly what the version folder on the site holds
    expect(readdirSync(join(work, 'site', 'releases', '1.2.0-rc.1')).sort()).toEqual(names.sort())
    for (const name of names) {
      expect(readFileSync(join(copy, name)).equals(readFileSync(join(work, 'site', 'releases', '1.2.0-rc.1', name)))).toBe(true)
    }

    const report = publishReport(result, release, { edition: 'standard', signingKey: null, dryRun: false })
    expect(report).toMatchObject({ version: '1.2.0-rc.1', edition: 'standard', channel: 'beta', movedLatest: false, movedBeta: true, root: 'releases', signingKey: null, dryRun: false })
    expect(report.files).toEqual([...names].sort())
    expect(report.sha256sums).toBe(createHash('sha256').update(readFileSync(join(copy, 'SHA256SUMS'))).digest('hex'))
    // What the GitHub Release job reads from it
    expect(parsePublishOutcome(JSON.stringify(report))).toEqual({ version: '1.2.0-rc.1', edition: 'standard', channel: 'beta', movedLatest: false, dryRun: false })

    const summary = publishSummary({ ...report, signingKey: 'ABCD1234' })
    expect(summary).toContain('### Published Nexgile Code 1.2.0-rc.1')
    expect(summary).toContain('| Channel | beta |')
    expect(summary).toContain('| `releases/latest/` | unchanged |')
    expect(summary).toContain('| `releases/beta/` | moved to this version |')
    expect(summary).toContain(`| Files in \`releases/1.2.0-rc.1/\` | ${names.length} |`)
    expect(summary).toContain(`| SHA-256 of SHA256SUMS | \`${report.sha256sums}\` |`)
    expect(summary).toContain('| Signing key | `ABCD1234` |')
    expect(publishSummary(report)).toContain('| Signing key | not signed |')
  })

  it('the command writes the copy, the result output and the summary', () => {
    const builds = join(work, 'builds')
    fakeAllBuilds(builds, '1.3.0')
    const output = join(work, 'github-output')
    const summary = join(work, 'summary.md')
    const env = { ...process.env }
    delete env.NEXGILE_LINUX_GPG_PRIVATE_KEY
    delete env.NEXGILE_UPDATE_SIGNING_KEY
    const result = spawnSync('bun', [join(REPO, 'scripts/release/publish.ts'), '--artifacts', builds, '--version', '1.3.0', '--require', ALL.join(','),
      '--notes', 'Faster; Fixes', '--dry-run', join(work, 'site'), '--copy-to', join(work, 'copy'), '--github-output', output, '--summary', summary], { encoding: 'utf-8', env })
    expect(result.status).toBe(0)
    const line = result.stdout.trim().split('\n').at(-1)!
    expect(line.startsWith('result {')).toBe(true)
    const report = JSON.parse(line.slice('result '.length))
    expect(report).toMatchObject({ version: '1.3.0', channel: 'stable', movedLatest: true, movedBeta: true, dryRun: true, signingKey: null })
    expect(readFileSync(output, 'utf-8')).toBe(`result=${JSON.stringify(report)}\n`)
    expect(readFileSync(summary, 'utf-8')).toContain('### Dry run: would publish Nexgile Code 1.3.0')
    expect(readdirSync(join(work, 'copy')).sort()).toEqual(report.files)
    expect(JSON.parse(readFileSync(join(work, 'site', 'releases', 'versions.json'), 'utf-8')).versions[0]).toMatchObject({ version: '1.3.0', notes: 'Faster; Fixes' })
  })

  it('release.yml keeps the copy as release-<version> for 14 days, and passes the force input', () => {
    const publish = releaseWorkflow().jobs.publish
    const step = stepNamed(publish, 'Publish to the update feed')
    expect(step.id).toBe('publish')
    expect(step.run).toContain('--copy-to dist/release-copy')
    expect(step.run).toContain('--github-output "$GITHUB_OUTPUT" --summary "$GITHUB_STEP_SUMMARY"')
    expect(step.run).toContain('if [ "$FORCE" = "true" ]; then args+=(--force); fi')
    expect(step.env.FORCE).toBe('${{ inputs.force }}')
    expect(publish.outputs).toEqual({ result: '${{ steps.publish.outputs.result }}' })
    const keep = stepNamed(publish, 'Keep the published release')
    expect(keep.if).toBe("env.RELEASE == 'true'")
    expect(keep.with).toEqual({
      name: "release-${{ needs.prepare.outputs.version }}${{ env.EDITION == 'taa' && '-taa' || '' }}",
      path: 'dist/release-copy',
      'if-no-files-found': 'error',
      'retention-days': 14,
    })
    expect(releaseWorkflow().on.workflow_dispatch.inputs.force).toMatchObject({ type: 'boolean', default: false })
  })
})

describe('the GitHub Release (DSK-04 step 5)', () => {
  const beta: PublishOutcome = { version: '0.16.0-rc.1', edition: 'standard', channel: 'beta', movedLatest: false }

  function releaseFolder(files: Record<string, string>): string {
    const dir = join(work, 'release-copy')
    mkdirSync(dir, { recursive: true })
    for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body)
    const sums = Object.entries(files).filter(([name]) => !/\.(yml|json|asc)$/.test(name))
      .map(([name, body]) => `${createHash('sha256').update(body).digest('hex')}  ${name}`).sort((a, b) => a.split('  ')[1]!.localeCompare(b.split('  ')[1]!))
    writeFileSync(join(dir, 'SHA256SUMS'), `${sums.join('\n')}\n`)
    return dir
  }
  const FILES = { 'Nexgile-Code-x64.AppImage': 'appimage', 'Nexgile-Code-x64.deb': 'deb!', 'latest-linux.yml': 'feed', 'manifest.json': '{}', 'SHA256SUMS.asc': 'sig' }

  /** A GitHub that keeps one release per tag, for the gh calls the script makes. */
  function fakeGitHub(options: { dropUpload?: string; existing?: { isDraft: boolean; assets: ReleaseAsset[] } } = {}) {
    const calls: string[][] = []
    let release: { isDraft: boolean; isPrerelease: boolean; assets: ReleaseAsset[]; url: string } | undefined = options.existing
      ? { ...options.existing, isPrerelease: false, url: 'https://github.com/o/r/releases/tag/v0.16.0-rc.1' }
      : undefined
    const gh: GhRunner = args => {
      calls.push(args)
      const [, verb] = args
      if (verb === 'view') {
        if (!release) return { code: 1, stdout: '', stderr: 'release not found' }
        return { code: 0, stdout: JSON.stringify(release), stderr: '' }
      }
      if (verb === 'create') {
        release = { isDraft: true, isPrerelease: false, assets: [], url: 'https://github.com/o/r/releases/tag/untagged-1' }
        return { code: 0, stdout: '', stderr: '' }
      }
      if (verb === 'upload') {
        for (const path of args.slice(4)) {
          const name = basename(path)
          if (name === options.dropUpload) continue
          release!.assets = [...release!.assets.filter(asset => asset.name !== name), { name, size: readFileSync(path).length, state: 'uploaded' }]
        }
        return { code: 0, stdout: '', stderr: '' }
      }
      if (verb === 'edit') {
        release = { ...release!, isDraft: !args.includes('--draft=false'), isPrerelease: args.includes('--prerelease'), url: 'https://github.com/o/r/releases/tag/v0.16.0-rc.1' }
        return { code: 0, stdout: '', stderr: '' }
      }
      return { code: 1, stdout: '', stderr: `unexpected gh ${args.join(' ')}` }
    }
    return { gh, calls, state: () => release }
  }

  it('publishes a beta as a prerelease and marks latest only when releases/latest/ moved', () => {
    expect(publishFlags(beta)).toEqual(['--draft=false', '--prerelease', '--latest=false'])
    expect(publishFlags({ ...beta, version: '0.16.0', channel: 'stable', movedLatest: true })).toEqual(['--draft=false', '--prerelease=false', '--latest'])
    expect(publishFlags({ ...beta, version: '0.15.12', channel: 'stable', movedLatest: false })).toEqual(['--draft=false', '--prerelease=false', '--latest=false'])
    expect(createsGithubRelease(beta)).toBe(true)
    expect(createsGithubRelease({ ...beta, edition: 'taa' })).toBe(false)
  })

  it('reads the result line of publish and refuses anything else', () => {
    expect(() => parsePublishOutcome('')).toThrow(/not JSON/)
    expect(() => parsePublishOutcome('{"version":"0.16.0","edition":"standard","channel":"stable"}')).toThrow(/latest/)
    expect(() => parsePublishOutcome('{"version":"0.16","edition":"standard","channel":"stable","movedLatest":true}')).toThrow(/no version/)
    expect(() => parsePublishOutcome('{"version":"0.16.0","edition":"gov","channel":"stable","movedLatest":true}')).toThrow(/no edition/)
  })

  it('checks SHA256SUMS against the folder before uploading anything', () => {
    expect(parseSha256Sums(`${'0'.repeat(64)}  a.exe\n${'1'.repeat(64)} *b.zip\n`)).toEqual([{ sha256: '0'.repeat(64), name: 'a.exe' }, { sha256: '1'.repeat(64), name: 'b.zip' }])
    expect(() => parseSha256Sums('nonsense\n')).toThrow(/SHA256SUMS line 1/)
    expect(() => parseSha256Sums('\n')).toThrow(/lists no file/)
    const dir = releaseFolder(FILES)
    expect(folderProblems(listReleaseFolder(dir))).toEqual([])
    writeFileSync(join(dir, 'Nexgile-Code-x64.deb'), 'changed')
    rmSync(join(dir, 'Nexgile-Code-x64.AppImage'))
    expect(folderProblems(listReleaseFolder(dir))).toEqual([
      'Nexgile-Code-x64.AppImage is in SHA256SUMS but not in the release folder',
      'Nexgile-Code-x64.deb does not match its SHA-256 in SHA256SUMS',
    ])
    rmSync(join(dir, 'SHA256SUMS'))
    expect(folderProblems(listReleaseFolder(dir))).toEqual(['The release folder has no SHA256SUMS'])
  })

  it('uploads only what the release lacks, and finds missing or different assets', () => {
    const files = [{ name: 'a', path: '/a', size: 1 }, { name: 'b', path: '/b', size: 2 }, { name: 'c', path: '/c', size: 3 }]
    expect(assetsToUpload(files, [{ name: 'a', size: 1 }, { name: 'b', size: 5 }, { name: 'c', size: 3, state: 'starter' }]).map(f => f.name)).toEqual(['b', 'c'])
    expect(assetProblems([{ name: 'a' }, { name: 'd' }], files, [{ name: 'a', size: 1 }, { name: 'b', size: 5 }, { name: 'c', size: 3, state: 'starter' }])).toEqual([
      'b is 5 bytes on the release, 2 in the folder',
      'c is starter on the release',
      'd is not an asset of the release',
    ])
  })

  it('creates a draft, uploads every file, checks the assets, then publishes it as a prerelease', () => {
    const dir = releaseFolder(FILES)
    const github = fakeGitHub()
    const result = runGithubRelease({ dir, outcome: beta, notesFile: '/tmp/notes.md' }, github.gh)
    expect(github.calls.map(args => args.slice(0, 2).join(' '))).toEqual(['release view', 'release create', 'release view', 'release upload', 'release view', 'release edit', 'release view'])
    expect(github.calls[1]).toEqual(['release', 'create', 'v0.16.0-rc.1', '--draft', '--verify-tag', '--title', 'Nexgile Code 0.16.0-rc.1', '--notes-file', '/tmp/notes.md'])
    expect(github.calls[3]!.slice(0, 4)).toEqual(['release', 'upload', 'v0.16.0-rc.1', '--clobber'])
    expect(github.calls[5]).toEqual(['release', 'edit', 'v0.16.0-rc.1', '--verify-tag', '--title', 'Nexgile Code 0.16.0-rc.1', '--notes-file', '/tmp/notes.md', '--draft=false', '--prerelease', '--latest=false'])
    expect(result).toMatchObject({ created: true, assets: 6, url: 'https://github.com/o/r/releases/tag/v0.16.0-rc.1' })
    expect(result.uploaded.sort()).toEqual(readdirSync(dir).sort())
    expect(github.state()).toMatchObject({ isDraft: false, isPrerelease: true })

    const summary = githubReleaseSummary(beta, result, false)
    expect(summary).toContain('| Release | [Nexgile Code 0.16.0-rc.1](https://github.com/o/r/releases/tag/v0.16.0-rc.1) |')
    expect(summary).toContain('| Prerelease | yes (beta channel) |')
    expect(summary).toContain('| Marked latest | no |')
    expect(summary).toContain('| Assets | 6 (6 uploaded by this run) |')
  })

  it('a re-run reuses the release and adds no duplicate asset', () => {
    const dir = releaseFolder(FILES)
    const github = fakeGitHub()
    runGithubRelease({ dir, outcome: beta, notesFile: '/tmp/notes.md' }, github.gh)
    github.calls.length = 0
    const again = runGithubRelease({ dir, outcome: beta, notesFile: '/tmp/notes.md' }, github.gh)
    expect(github.calls.map(args => args[1])).toEqual(['view', 'view', 'edit', 'view'])
    expect(again).toMatchObject({ created: false, uploaded: [], assets: 6 })
    expect(github.state()!.assets.map(asset => asset.name).sort()).toEqual(readdirSync(dir).sort())
  })

  it('a re-run after a part-way upload uploads only what is missing or cut short', () => {
    const dir = releaseFolder(FILES)
    const github = fakeGitHub({ existing: { isDraft: true, assets: [{ name: 'Nexgile-Code-x64.AppImage', size: 8 }, { name: 'Nexgile-Code-x64.deb', size: 1 }] } })
    const result = runGithubRelease({ dir, outcome: beta, notesFile: '/tmp/notes.md' }, github.gh)
    expect(result.created).toBe(false)
    expect(result.uploaded.sort()).toEqual(['Nexgile-Code-x64.deb', 'SHA256SUMS', 'SHA256SUMS.asc', 'latest-linux.yml', 'manifest.json'])
  })

  it('leaves the draft when an asset is missing after the upload', () => {
    const dir = releaseFolder(FILES)
    const github = fakeGitHub({ dropUpload: 'SHA256SUMS.asc' })
    expect(() => runGithubRelease({ dir, outcome: beta, notesFile: '/tmp/notes.md' }, github.gh)).toThrow('The release v0.16.0-rc.1 is left as it is (a draft): its assets do not match the folder:\n  SHA256SUMS.asc is not an asset of the release')
    expect(github.calls.some(args => args[1] === 'edit')).toBe(false)
    expect(github.state()!.isDraft).toBe(true)
  })

  it('calls no gh for a folder that does not match SHA256SUMS, a TAA release or a dry run', () => {
    const dir = releaseFolder(FILES)
    const github = fakeGitHub()
    const taa = runGithubRelease({ dir, outcome: { ...beta, edition: 'taa' }, notesFile: '' }, github.gh)
    expect(taa.skipped).toContain('creates no GitHub Release')
    expect(githubReleaseSummary({ ...beta, edition: 'taa' }, taa, false)).toContain('releases/taa/ is its record')
    const dry = runGithubRelease({ dir, outcome: beta, notesFile: '/tmp/notes.md', dryRun: true }, github.gh)
    expect(dry.commands.map(args => args[1])).toEqual(['create', 'upload', 'edit'])
    expect(githubReleaseSummary(beta, dry, true)).toContain('gh release edit v0.16.0-rc.1 --verify-tag')
    writeFileSync(join(dir, 'Nexgile-Code-x64.deb'), 'tampered')
    expect(() => runGithubRelease({ dir, outcome: beta, notesFile: '/tmp/notes.md' }, github.gh)).toThrow(/Nexgile-Code-x64\.deb does not match its SHA-256/)
    expect(github.calls).toEqual([])
  })

  it('the command takes the notes file of the version and refuses a dry-run result for a real release', () => {
    const dir = releaseFolder(FILES)
    const github = fakeGitHub()
    const result = JSON.stringify({ version: '0.15.11', edition: 'standard', channel: 'stable', movedLatest: true, dryRun: false })
    expect(githubReleaseMain(['--dir', dir, '--result', result], github.gh)).toBe(0)
    const create = github.calls.find(args => args[1] === 'create')!
    const notesFile = create[create.indexOf('--notes-file') + 1]!
    expect(readFileSync(notesFile, 'utf-8')).toBe(readFileSync(join(REPO, 'apps/electron/resources/release-notes/0.15.11.md'), 'utf-8'))
    expect(github.calls.find(args => args[1] === 'edit')).toContain('--latest')
    expect(githubReleaseMain(['--dir', dir, '--result', JSON.stringify({ ...JSON.parse(result), dryRun: true })], github.gh)).toBe(1)
    expect(githubReleaseMain(['--dir', dir], github.gh)).toBe(2)
  })

  it('release.yml runs it after publish with contents: write and no secret', () => {
    const workflow = releaseWorkflow()
    const job = workflow.jobs['github-release']
    expect(job.needs).toEqual(['prepare', 'publish'])
    expect(job.if).toBe("${{ !cancelled() && needs.publish.result == 'success' && (inputs.edition || 'standard') == 'standard' }}")
    expect(job.permissions).toEqual({ contents: 'write' })
    expect(job.environment).toBeUndefined()
    expect(job['timeout-minutes']).toBe(20)
    expect(JSON.stringify(job)).not.toContain('secrets.')
    const step = stepNamed(job, 'Create or update the GitHub Release')
    expect(step.env).toEqual({
      GH_TOKEN: '${{ github.token }}',
      GH_REPO: '${{ github.repository }}',
      VERSION: '${{ needs.prepare.outputs.version }}',
      PUBLISH_RESULT: '${{ needs.publish.outputs.result }}',
    })
    expect(step.run).toContain('bun scripts/release/github-release.ts --dir dist/github-release --result "$PUBLISH_RESULT" --summary "$GITHUB_STEP_SUMMARY"')
    expect(step.run).toContain('--dry-run')
    // Only this job may write to the repository; update-e2e (DSK-05) may only start a workflow run
    for (const [name, other] of Object.entries(workflow.jobs as Record<string, any>)) {
      if (name === 'github-release') continue
      if (name === 'update-e2e') expect(other.permissions).toEqual({ actions: 'write' })
      else expect([name, JSON.stringify(other.permissions ?? {})]).toEqual([name, expect.not.stringContaining('write')])
    }
    expect(workflow.permissions).toEqual({ contents: 'read' })
  })
})

describe('release.yml hardening (DSK-04 step 2c)', () => {
  it('every job has a timeout and every action is pinned to a commit', () => {
    const text = readFileSync(join(REPO, '.github', 'workflows', 'release.yml'), 'utf-8')
    expect(checkWorkflow({ path: '.github/workflows/release.yml', text })).toEqual([])
    const jobs = releaseWorkflow().jobs as Record<string, any>
    for (const [name, job] of Object.entries(jobs)) {
      if (job.uses) continue // a called workflow sets its own job timeouts
      expect([name, typeof job['timeout-minutes']]).toEqual([name, 'number'])
    }
    expect(jobs.prepare['timeout-minutes']).toBe(10)
    expect(jobs.publish['timeout-minutes']).toBe(30)
    expect(jobs['github-release']['timeout-minutes']).toBe(20)
  })

  it('the check fails on a copy with a job without timeout-minutes and with oven-sh/setup-bun@v2', () => {
    const text = readFileSync(join(REPO, '.github', 'workflows', 'release.yml'), 'utf-8')
    const broken = text
      .replace('    timeout-minutes: 30\n', '')
      .replace(/oven-sh\/setup-bun@[0-9a-f]{40} # v2\.2\.0/, 'oven-sh/setup-bun@v2')
    expect(broken).not.toBe(text)
    const problems = checkWorkflow({ path: 'fixture/release.yml', text: broken })
    expect(problems.map(p => `${p.job} ${p.rule}`).sort()).toEqual(['prepare pinned-action', 'publish job-timeout'])
  })

  it('every script it runs exists', () => {
    const text = readFileSync(join(REPO, '.github', 'workflows', 'release.yml'), 'utf-8')
    const scripts = [...new Set([...text.matchAll(/\bbun(?: run)? (scripts\/[\w./-]+\.ts)/g)].map(m => m[1]!))]
    expect(scripts).toEqual(expect.arrayContaining(['scripts/check-version.ts', 'scripts/release/gate.ts', 'scripts/release/matrix.ts', 'scripts/release/notes.ts', 'scripts/release/publish.ts', 'scripts/release/github-release.ts']))
    for (const script of scripts) expect([script, existsSync(join(REPO, script))]).toEqual([script, true])
  })
})

describe('docs/release.md (DSK-04 step 9)', () => {
  const doc = () => readFileSync(join(REPO, 'docs', 'release.md'), 'utf-8')

  it('has the version policy and the runbook', () => {
    const text = doc()
    for (const heading of ['## Versions', '## When a release fails', '## Owner checklist']) expect(text).toContain(`\n${heading}\n`)
    expect(text).toContain('`X.Y.Z-rc.N`')
    expect(text).toContain('gh run rerun')
  })

  it('names the version folder <version>/, never v<version>/', () => {
    expect(doc()).not.toMatch(/v<version>\//)
  })
})

describe('staged rollout and the way back (DSK-05)', () => {
  type Edition = 'standard' | 'taa'
  const S3_SECRETS = ['NEXGILE_RELEASES_S3_BUCKET', 'NEXGILE_RELEASES_S3_ENDPOINT', 'NEXGILE_RELEASES_S3_REGION', 'NEXGILE_RELEASES_S3_PREFIX', 'NEXGILE_RELEASES_S3_ACCESS_KEY_ID', 'NEXGILE_RELEASES_S3_SECRET_ACCESS_KEY']
  const quiet = { out: () => {}, err: () => {} }

  /** Every platform's build, with the Linux arm64 feed too, so the channel has all four feeds. */
  async function publishVersion(site: DirectoryStore, version: string, options: { rollout?: number | null; edition?: Edition; linuxArm64?: boolean; signed?: boolean } = {}) {
    const builds = join(work, `builds-${version}-${options.edition ?? 'standard'}`)
    fakeAllBuilds(builds, version)
    if (options.linuxArm64 !== false) fakeBuild(join(builds, 'build-linux-arm64'), 'latest-linux-arm64.yml', version, ['Nexgile-Code-arm64.AppImage'])
    let release: PreparedRelease = await prepareRelease(builds, { version, releasesUrl: RELEASES_URL, require: ALL })
    if (options.signed) {
      release = { ...release, metadata: [...release.metadata, generated('SHA256SUMS.asc', `signature of the SHA256SUMS of ${version}\n`), generated(RELEASE_KEY_FILE, 'public key\n')] }
    }
    const result = await publishRelease(site, release, { channel: version.includes('-') ? 'beta' : 'stable', edition: options.edition, rollout: options.rollout })
    return { release, result }
  }

  /** Every file under `root` with the SHA-256 of its content, keyed like the bucket. */
  function tree(root: string): Map<string, string> {
    const out = new Map<string, string>()
    const walk = (dir: string, prefix: string) => {
      if (!existsSync(dir)) return
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const key = prefix ? `${prefix}/${entry.name}` : entry.name
        if (entry.isDirectory()) walk(join(dir, entry.name), key)
        else out.set(key, createHash('sha256').update(readFileSync(join(dir, entry.name))).digest('hex'))
      }
    }
    walk(root, '')
    return out
  }
  function changedKeys(before: Map<string, string>, after: Map<string, string>): string[] {
    return [...new Set([...before.keys(), ...after.keys()])].filter(key => before.get(key) !== after.get(key)).sort()
  }
  const at = (root: string, key: string) => join(root, ...key.split('/'))
  const feedAt = (root: string, key: string) => parseFeed(readFileSync(at(root, key), 'utf-8'), key)
  const feedKeys = (folder: string) => CHANNEL_FEEDS.map(name => `${folder}/${name}`).sort()

  it('publish --rollout puts the share in the latest/ and beta/ feeds only, never in releases/<version>/', async () => {
    const root = join(work, 'site')
    const site = new DirectoryStore(root)
    const { release, result } = await publishVersion(site, '1.2.0', { rollout: 10 })
    expect(result).toMatchObject({ movedLatest: true, movedBeta: true, rollout: 10 })
    for (const key of [...feedKeys('releases/latest'), ...feedKeys('releases/beta')]) {
      expect([key, feedAt(root, key).stagingPercentage]).toEqual([key, 10])
      expect(site.headers.get(key)).toEqual({ contentType: 'text/yaml; charset=utf-8', cacheControl: 'no-cache' })
      // Apart from the field, the channel's feed is the version folder's
      const name = key.split('/').at(-1)!
      expect(setStagingPercentage(feedAt(root, key), null)).toEqual(feedAt(root, `releases/1.2.0/${name}`))
    }
    for (const key of feedKeys('releases/1.2.0')) expect(readFileSync(at(root, key), 'utf-8')).not.toContain('stagingPercentage')
    for (const name of ['manifest.json', 'SHA256SUMS']) {
      expect(readFileSync(at(root, `releases/latest/${name}`)).equals(readFileSync(at(root, `releases/1.2.0/${name}`)))).toBe(true)
    }
    expect(channelMetadata(release, null)).toBe(release.metadata)
    expect(channelMetadata(release, 100)).toBe(release.metadata)

    const report = publishReport(result, release, { edition: 'standard', signingKey: null, dryRun: false })
    expect(report.rollout).toBe(10)
    expect(publishSummary(report)).toContain('| Rollout | 10% of installs (raise it with `bun run release:rollout 1.2.0 --percent <n>` or the Rollout workflow) |')
    expect(publishSummary({ ...report, rollout: null })).toContain('| Rollout | every install |')
    expect(publishSummary({ ...report, movedLatest: false, movedBeta: false, rollout: null })).toContain('| Rollout | no channel feed moved |')

    // The check of the live site expects the share in the channel folders and none in the version folder
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const file = at(root, decodeURIComponent(new URL(req.url).pathname).split('/').filter(Boolean).join('/'))
        return existsSync(file) ? new Response(Bun.file(file)) : new Response('not found', { status: 404 })
      },
    })
    try {
      const url = `http://127.0.0.1:${server.port}`
      await verifyPublished(url, release, { latest: true, beta: true, rollout: 10 })
      await expect(verifyPublished(url, release, { latest: true, beta: true })).rejects.toThrow(/releases\/latest\/latest.yml: content differs/)
    } finally {
      server.stop(true)
    }

    // A release older than the newest moves no channel feed, so it reports no share
    const older = await publishVersion(site, '1.1.9', { rollout: 10 })
    expect(older.result).toMatchObject({ movedLatest: false, movedBeta: false, rollout: null })
  })

  it('a release starts at the by-hand input, else the start share for stable and every install for beta', () => {
    // The command alone changes nothing: every install, as before DSK-05
    expect(rolloutPercentFor('stable', {})).toBeNull()
    expect(rolloutPercentFor('stable', { rolloutStart: DEFAULT_ROLLOUT_START_PERCENT })).toBe(10)
    expect(rolloutPercentFor('beta', { rolloutStart: 10 })).toBeNull()
    expect(rolloutPercentFor('stable', { rolloutStart: 10, rollout: 0 })).toBe(0)
    expect(rolloutPercentFor('beta', { rolloutStart: 10, rollout: 30 })).toBe(30)
    expect(rolloutPercentFor('stable', { rolloutStart: 10, rollout: 100 })).toBeNull()
    expect(parseArgs(['--artifacts', 'a', '--rollout', '25', '--rollout-start=5'])).toMatchObject({ rollout: 25, rolloutStart: 5 })
    expect(parseRolloutPercent('25%')).toBe(25)
    expect(parseRolloutPercent(' 0 ')).toBe(0)
    expect(parseRolloutPercent('100')).toBe(100)
    for (const bad of ['101', '-1', '12.5', 'ten', '1e2', '0x10', '1000']) expect(() => parseRolloutPercent(bad)).toThrow('must be a whole number from 0 to 100')
    expect(() => parseArgs(['--rollout-start', '150'])).toThrow('--rollout-start must be a whole number')
    expect(() => parseArgs(['--rollout', ''])).toThrow('--rollout needs a value')
  })

  it('release.yml starts a stable release at NEXGILE_ROLLOUT_START_PERCENT, else 10, and takes the by-hand input', () => {
    const workflow = releaseWorkflow()
    expect(workflow.on.workflow_dispatch.inputs.rollout_percent).toMatchObject({ type: 'string', default: '' })
    const step = stepNamed(workflow.jobs.publish, 'Publish to the update feed')
    expect(step.env.ROLLOUT).toBe('${{ inputs.rollout_percent }}')
    expect(step.env.ROLLOUT_START).toBe('${{ vars.NEXGILE_ROLLOUT_START_PERCENT }}')
    expect(step.run).toContain(`args+=(--rollout-start "\${ROLLOUT_START:-${DEFAULT_ROLLOUT_START_PERCENT}}")`)
    expect(step.run).toContain('if [ -n "$ROLLOUT" ]; then args+=(--rollout "$ROLLOUT"); fi')

    // What a stable and a beta release get from those flags, through the command itself
    const env = { ...process.env }
    delete env.NEXGILE_LINUX_GPG_PRIVATE_KEY
    delete env.NEXGILE_UPDATE_SIGNING_KEY
    for (const [version, share] of [['1.4.0', 10], ['1.5.0-beta.1', null]] as const) {
      const builds = join(work, `builds-${version}`)
      fakeAllBuilds(builds, version)
      fakeBuild(join(builds, 'build-linux-arm64'), 'latest-linux-arm64.yml', version, ['Nexgile-Code-arm64.AppImage'])
      const site = join(work, 'site')
      const run = spawnSync('bun', [join(REPO, 'scripts/release/publish.ts'), '--artifacts', builds, '--version', version, '--require', ALL.join(','),
        '--rollout-start', String(DEFAULT_ROLLOUT_START_PERCENT), '--dry-run', site], { encoding: 'utf-8', env })
      expect(run.status).toBe(0)
      const channel = version.includes('-') ? 'beta' : 'latest'
      for (const key of feedKeys(`releases/${channel}`)) expect([key, stagingPercentageOf(feedAt(site, key))]).toEqual([key, share])
      for (const key of feedKeys(`releases/${version}`)) expect(readFileSync(at(site, key), 'utf-8')).not.toContain('stagingPercentage')
      const report = JSON.parse(run.stdout.trim().split('\n').at(-1)!.slice('result '.length))
      expect(report.rollout).toBe(share)
    }
  })

  it('release:rollout <version> --percent 25 --dry-run changes only the four feeds of releases/latest/', async () => {
    const root = join(work, 'site')
    const site = new DirectoryStore(root)
    await publishVersion(site, '1.2.0', { rollout: 10 })
    await publishVersion(site, '1.3.0-beta.1') // releases/beta/ now serves the beta
    const before = tree(root)
    const lines: string[] = []
    const summary = join(work, 'summary.md')
    expect(await rolloutMain(['1.2.0', '--percent', '25', '--dry-run', root, '--summary', summary], {}, { out: line => lines.push(line), err: line => lines.push(line) })).toBe(0)

    expect(changedKeys(before, tree(root))).toEqual(feedKeys('releases/latest'))
    for (const key of feedKeys('releases/latest')) expect(feedAt(root, key).stagingPercentage).toBe(25)
    expect(lines).toContain('releases/latest/latest.yml (1.2.0): 10% -> 25%')
    expect(lines).toContain('releases/beta/ serves 1.3.0-beta.1; those feeds are left as they are')
    const text = readFileSync(summary, 'utf-8')
    expect(text).toContain('### Dry run: Nexgile Code 1.2.0 offered to 25% of installs on the stable channel')
    for (const key of feedKeys('releases/latest')) expect(text).toContain(`| \`${key}\` | 10% | 25% |`)
    // The job summary of rollout.yml is the same table ($GITHUB_STEP_SUMMARY)
    const fromEnv = join(work, 'step-summary.md')
    expect(await rolloutMain(['1.2.0', '--percent', '30', '--dry-run', root], { GITHUB_STEP_SUMMARY: fromEnv }, quiet)).toBe(0)
    expect(readFileSync(fromEnv, 'utf-8')).toContain('| `releases/latest/latest.yml` | 25% | 30% |')
  })

  it('refuses a version the channel does not serve, and then changes nothing', async () => {
    const root = join(work, 'site')
    const site = new DirectoryStore(root)
    const errors: string[] = []
    const capture = { out: () => {}, err: (line: string) => errors.push(line) }
    expect(await rolloutMain(['1.2.0', '--percent', '25', '--dry-run', root], {}, capture)).toBe(1)
    expect(errors.at(-1)).toBe('release:rollout refused: releases/latest/ has no update feed: nothing is published to the stable channel')

    await publishVersion(site, '1.2.0', { rollout: 10 })
    await publishVersion(site, '1.3.0-beta.1')
    const before = tree(root)
    expect(await rolloutMain(['1.1.0', '--percent', '25', '--dry-run', root], {}, capture)).toBe(1)
    expect(errors.at(-1)).toBe('release:rollout refused: A rollout applies only to the version the stable channel serves: releases/latest/ serves 1.2.0, not 1.1.0')
    expect(await rolloutMain(['1.2.0', '--percent', '25', '--channel', 'beta', '--dry-run', root], {}, capture)).toBe(1)
    expect(errors.at(-1)).toContain('the beta channel serves: releases/beta/ serves 1.3.0-beta.1, not 1.2.0')
    expect(changedKeys(before, tree(root))).toEqual([])

    // A channel whose feeds disagree (a publish cut short) is refused as a whole: no feed is written
    const mixed = parseFeed(readFileSync(at(root, 'releases/latest/latest.yml'), 'utf-8'), 'latest.yml')
    writeFileSync(at(root, 'releases/latest/latest.yml'), yaml.dump({ ...mixed, version: '1.1.9' }))
    const mixedBefore = tree(root)
    await expect(setRollout(site, { version: '1.2.0', percent: 50 })).rejects.toThrow('releases/latest/latest.yml serves 1.1.9, not 1.2.0')
    expect(changedKeys(mixedBefore, tree(root))).toEqual([])
    await expect(setRollout(site, { version: '1.2.0', percent: 12.5 })).rejects.toThrow('whole number from 0 to 100')
  })

  it('--percent 0 halts the release, and --percent 100 removes the field so the feed is the version folder\'s again', async () => {
    const root = join(work, 'site')
    const site = new DirectoryStore(root)
    await publishVersion(site, '1.2.0', { rollout: 10 })
    await publishVersion(site, '1.3.0-beta.1')
    expect(await rolloutMain(['1.2.0', '--percent', '0', '--dry-run', root], {}, quiet)).toBe(0)
    for (const key of feedKeys('releases/latest')) {
      expect(feedAt(root, key).stagingPercentage).toBe(0)
      expect(readFileSync(at(root, key), 'utf-8')).toContain('stagingPercentage: 0\n')
    }
    expect(await rolloutMain(['1.2.0', '--percent', '100', '--dry-run', root], {}, quiet)).toBe(0)
    for (const name of CHANNEL_FEEDS) {
      expect(readFileSync(at(root, `releases/latest/${name}`)).equals(readFileSync(at(root, `releases/1.2.0/${name}`)))).toBe(true)
    }
    // Again at 100: nothing to write
    const before = tree(root)
    const result = await setRollout(site, { version: '1.2.0', percent: 100 })
    expect(result.changes.every(change => !change.written && change.before === null && change.after === null)).toBe(true)
    expect(changedKeys(before, tree(root))).toEqual([])
    expect(rolloutSummary(result, false)).toContain('| `releases/latest/latest.yml` | 100% (no field) | 100% (no field) (unchanged) |')

    // A field electron-updater cannot read reaches everyone; the rollout rewrites it
    writeFileSync(at(root, 'releases/latest/latest.yml'), yaml.dump({ ...feedAt(root, 'releases/latest/latest.yml'), stagingPercentage: 'soon' }))
    expect(stagingPercentageOf(feedAt(root, 'releases/latest/latest.yml'))).toBeNull()
    await setRollout(site, { version: '1.2.0', percent: 100 })
    expect(readFileSync(at(root, 'releases/latest/latest.yml'), 'utf-8')).not.toContain('stagingPercentage')
  })

  it('on the stable channel, releases/beta/ follows while it serves the same version', async () => {
    const root = join(work, 'site')
    const site = new DirectoryStore(root)
    await publishVersion(site, '1.2.0', { rollout: 10 })
    const before = tree(root)
    const halt = await setRollout(site, { version: '1.2.0', percent: 0 })
    expect(halt.changes.map(c => c.key).sort()).toEqual([...feedKeys('releases/latest'), ...feedKeys('releases/beta')].sort())
    expect(halt.notes).toEqual([])
    expect(changedKeys(before, tree(root))).toEqual([...feedKeys('releases/beta'), ...feedKeys('releases/latest')].sort())
    // The beta channel alone changes beta/ only
    const betaOnly = await setRollout(site, { version: '1.2.0', percent: 40, channel: 'beta' })
    expect(betaOnly.changes.map(c => c.key).sort()).toEqual(feedKeys('releases/beta'))
    expect(feedAt(root, 'releases/latest/latest.yml').stagingPercentage).toBe(0)
  })

  it('the TAA edition has its own feeds, and a platform without a feed is left out', async () => {
    const root = join(work, 'site')
    const site = new DirectoryStore(root)
    await publishVersion(site, '1.2.0', { rollout: 10 })
    await publishVersion(site, '1.2.0', { rollout: 10, edition: 'taa', linuxArm64: false })
    const before = tree(root)
    const lines: string[] = []
    expect(await rolloutMain(['1.2.0', '--percent', '50', '--edition', 'taa', '--dry-run', root], {}, { out: line => lines.push(line), err: line => lines.push(line) })).toBe(0)
    const taaFeeds = (folder: string) => feedKeys(folder).filter(key => !key.endsWith('latest-linux-arm64.yml'))
    expect(changedKeys(before, tree(root))).toEqual([...taaFeeds('releases/taa/beta'), ...taaFeeds('releases/taa/latest')].sort())
    expect(lines).toContain('releases/taa/latest/latest-linux-arm64.yml is not published (no linux arm64 build), so there is nothing to change')
    expect(channelFolder('taa', 'beta')).toBe('releases/taa/beta')
    expect(channelFolder('standard', 'stable')).toBe('releases/latest')
  })

  it('reads its arguments strictly', () => {
    expect(parseRolloutArgs(['v1.2.0', '--percent=25%'])).toEqual({ version: '1.2.0', percent: 25, channel: 'stable', edition: 'standard' })
    expect(parseRolloutArgs(['1.2.0', '--point-latest-to', 'v1.1.0', '--channel', 'beta', '--edition', 'taa', '--dry-run', 'out'])).toEqual({
      version: '1.2.0', pointLatestTo: '1.1.0', channel: 'beta', edition: 'taa', dryRun: 'out',
    })
    const cases: Array<[string[], RegExp]> = [
      [[], /Name the version/],
      [['--percent', '25'], /Name the version/],
      [['1.2.0'], /either --percent/],
      [['1.2.0', '--percent', '25', '--point-latest-to', '1.1.0'], /either --percent/],
      [['1.2.0', '--percent', '150'], /--percent must be a whole number/],
      [['latest', '--percent', '25'], /The version must be a version/],
      [['1.2.0', '--point-latest-to', '../1.1.0'], /--point-latest-to must be a version/],
      [['1.2.0', '--percent', '25', '--bogus'], /Unknown option --bogus/],
      [['1.2.0', '1.3.0', '--percent', '5'], /Unknown option 1.3.0/],
      [['1.2.0', '--percent', '5', '--channel', 'nightly'], /stable or beta/],
      [['1.2.0', '--percent', '5', '--edition', 'pro'], /standard or taa/],
    ]
    for (const [argv, message] of cases) expect(() => parseRolloutArgs(argv)).toThrow(message)
  })

  it('a usage mistake exits 2 with the usage line, and a real run needs the bucket settings', async () => {
    const errors: string[] = []
    expect(await rolloutMain(['1.2.0'], {}, { out: () => {}, err: line => errors.push(line) })).toBe(2)
    expect(errors.at(-1)).toStartWith('usage: bun run release:rollout <version>')
    expect(await rolloutMain(['1.2.0', '--percent', '0'], {}, { out: () => {}, err: line => errors.push(line) })).toBe(1)
    expect(errors.at(-1)).toContain('Missing release upload settings: NEXGILE_RELEASES_S3_BUCKET')
  })

  it('--point-latest-to serves the earlier release byte for byte; the bad release keeps its own folder', async () => {
    const root = join(work, 'site')
    const site = new DirectoryStore(root)
    await publishVersion(site, '1.1.0', { signed: true })
    await publishVersion(site, '1.2.0', { rollout: 10, signed: true })
    // The runbook halts first, then points latest/ back
    expect(await rolloutMain(['1.2.0', '--percent', '0', '--dry-run', root], {}, quiet)).toBe(0)
    const before = tree(root)
    const summary = join(work, 'summary.md')
    expect(await rolloutMain(['1.2.0', '--point-latest-to', '1.1.0', '--dry-run', root, '--summary', summary], {}, quiet)).toBe(0)

    const previous = readdirSync(at(root, 'releases/1.1.0')).sort()
    expect(previous).toEqual(expect.arrayContaining(['manifest.json', 'SHA256SUMS', 'SHA256SUMS.asc', RELEASE_KEY_FILE, ...CHANNEL_FEEDS, 'Nexgile-Code-x64.exe']))
    for (const folder of ['latest', 'beta']) {
      for (const name of previous) {
        expect([folder, name, readFileSync(at(root, `releases/${folder}/${name}`)).equals(readFileSync(at(root, `releases/1.1.0/${name}`)))]).toEqual([folder, name, true])
      }
      // The earlier release reaches every install: no field
      for (const name of CHANNEL_FEEDS) expect(feedAt(root, `releases/${folder}/${name}`)).toMatchObject({ version: '1.1.0' })
      for (const name of CHANNEL_FEEDS) expect(stagingPercentageOf(feedAt(root, `releases/${folder}/${name}`))).toBeNull()
    }
    // Only the channel folders changed: both version folders and versions.json are as they were
    const changed = changedKeys(before, tree(root))
    expect(changed.length).toBeGreaterThan(0)
    expect(changed.filter(key => !key.startsWith('releases/latest/') && !key.startsWith('releases/beta/'))).toEqual([])
    const text = readFileSync(summary, 'utf-8')
    expect(text).toContain('### Dry run: the stable channel serves Nexgile Code 1.1.0 instead of 1.2.0')
    expect(text).toContain(`| \`releases/latest/\` | ${previous.length} |`)
    expect(text).toContain('Installs already on 1.2.0 stay on it')

    // Repeating it is harmless, and the release taken back can no longer be rolled out
    expect(await rolloutMain(['1.2.0', '--point-latest-to', '1.1.0', '--dry-run', root], {}, quiet)).toBe(0)
    expect(await rolloutMain(['1.2.0', '--percent', '50', '--dry-run', root], {}, quiet)).toBe(1)

    // Rolling forward: the fix, a higher version, moves latest/ again (at its start share)
    const fix = await publishVersion(site, '1.2.1', { rollout: 10 })
    expect(fix.result).toMatchObject({ movedLatest: true, movedBeta: true, rollout: 10 })
    expect(feedAt(root, 'releases/latest/latest.yml')).toMatchObject({ version: '1.2.1', stagingPercentage: 10 })
  })

  it('the way back copies installers first, halts a feed the earlier release lacks and drops a signature of another SHA256SUMS', async () => {
    const root = join(work, 'site')
    const site = new DirectoryStore(root)
    await publishVersion(site, '1.1.0', { linuxArm64: false })
    await publishVersion(site, '1.2.0', { rollout: 10, signed: true })
    const result = await pointChannelTo(site, { version: '1.2.0', target: '1.1.0' })
    expect(result.folders).toEqual(['releases/latest', 'releases/beta'])
    expect(result.halted).toEqual(['releases/latest/latest-linux-arm64.yml', 'releases/beta/latest-linux-arm64.yml'])
    expect(feedAt(root, 'releases/latest/latest-linux-arm64.yml')).toMatchObject({ version: '1.2.0', stagingPercentage: 0 })
    expect(result.removed).toEqual(['releases/latest/SHA256SUMS.asc', 'releases/beta/SHA256SUMS.asc'])
    expect(existsSync(at(root, 'releases/latest/SHA256SUMS.asc'))).toBe(false)
    expect(existsSync(at(root, 'releases/1.2.0/SHA256SUMS.asc'))).toBe(true)
    // Installers before the feeds that name them; moving pointers are never cached
    const order = result.copied
    expect(order.indexOf('releases/latest/Nexgile-Code-x64.AppImage')).toBeLessThan(order.indexOf('releases/latest/latest-linux.yml'))
    expect(order.indexOf('releases/latest/latest-linux.yml')).toBeLessThan(order.indexOf('releases/latest/manifest.json'))
    expect(site.headers.get('releases/latest/manifest.json')!.cacheControl).toBe('no-cache')
    expect(site.headers.get('releases/latest/latest-mac.yml')!.cacheControl).toBe('no-cache')
    expect(site.headers.get('releases/latest/Nexgile-Code-x64.exe')!.cacheControl).toBe('public, max-age=300')
    const text = pointSummary(result, false)
    expect(text).toContain('### The stable channel serves Nexgile Code 1.1.0 instead of 1.2.0')
    expect(text).toContain('`releases/latest/latest-linux-arm64.yml` still names 1.2.0 (1.1.0 has no such feed), halted at 0%')
    expect(text).toContain('`releases/latest/SHA256SUMS.asc` removed (1.1.0 is not signed)')
  })

  it('the way back refuses a release that is not a whole, listed release of the channel, and then changes nothing', async () => {
    const root = join(work, 'site')
    const site = new DirectoryStore(root)
    await publishVersion(site, '1.1.0')
    await publishVersion(site, '1.2.0', { rollout: 10 })
    await publishVersion(site, '1.3.0-beta.1')
    await publishVersion(site, '1.1.0', { edition: 'taa' })
    const before = tree(root)
    await expect(pointChannelTo(site, { version: '1.2.0', target: '1.2.0' })).rejects.toThrow('names 1.2.0 itself')
    await expect(pointChannelTo(site, { version: '1.2.0', target: '1.0.0' })).rejects.toThrow('1.0.0 is not listed in releases/versions.json')
    await expect(pointChannelTo(site, { version: '1.2.0', target: '1.3.0-beta.1' })).rejects.toThrow('1.3.0-beta.1 is a beta release: the stable channel cannot serve it')
    await expect(pointChannelTo(site, { version: '1.1.5', target: '1.1.0' })).rejects.toThrow('the stable channel does not serve 1.1.5: releases/latest/ serves 1.2.0')
    // The TAA tree is separate: its channel serves 1.1.0, and 1.2.0 is no TAA release
    await expect(pointChannelTo(site, { version: '1.1.0', target: '1.2.0', edition: 'taa' })).rejects.toThrow('1.2.0 is not listed in releases/taa/versions.json')
    rmSync(at(root, 'releases/1.1.0/Nexgile-Code-x64.exe'))
    const missing = tree(root)
    await expect(pointChannelTo(site, { version: '1.2.0', target: '1.1.0' })).rejects.toThrow('releases/1.1.0/ is not a whole release:\n  releases/1.1.0/Nexgile-Code-x64.exe is missing')
    expect(changedKeys(missing, tree(root))).toEqual([])
    expect(changedKeys(before, missing)).toEqual(['releases/1.1.0/Nexgile-Code-x64.exe'])
  })

  const rolloutText = () => readFileSync(join(REPO, '.github', 'workflows', 'rollout.yml'), 'utf-8')
  const rolloutWorkflow = () => yaml.load(rolloutText()) as Record<string, any>

  it('rollout.yml runs by hand in the release environment with contents: read, 10 minutes and the release group', () => {
    expect(checkWorkflow({ path: '.github/workflows/rollout.yml', text: rolloutText() })).toEqual([])
    const workflow = rolloutWorkflow()
    expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch'])
    expect(Object.keys(workflow.on.workflow_dispatch.inputs)).toEqual(['version', 'percent', 'point_latest_to', 'channel', 'edition'])
    expect(workflow.on.workflow_dispatch.inputs.version.required).toBe(true)
    expect(workflow.on.workflow_dispatch.inputs.channel.options).toEqual(['stable', 'beta'])
    expect(workflow.on.workflow_dispatch.inputs.edition.options).toEqual(['standard', 'taa'])
    expect(workflow.permissions).toEqual({ contents: 'read' })
    // The same group as release.yml: a rollout never changes a feed while a release publishes it
    expect(workflow.concurrency).toEqual({ group: 'release', 'cancel-in-progress': false })
    expect(workflow.concurrency.group).toBe(releaseWorkflow().concurrency.group)
    expect(Object.keys(workflow.jobs)).toEqual(['rollout'])
    const job = workflow.jobs.rollout
    expect(job['timeout-minutes']).toBe(10)
    expect(job.environment).toBe('release')
    expect(job.permissions).toEqual({ contents: 'read' })
    // The bucket secrets only (GITHUB_TOKEN is the run's own read-only token, for bun install)
    const secrets = new Set([...rolloutText().matchAll(/secrets\.([A-Z0-9_]+)/g)].map(m => m[1]!))
    expect([...secrets].sort()).toEqual([...S3_SECRETS, 'GITHUB_TOKEN'].sort())
    const step = stepNamed(job, 'Change the feeds')
    expect(step.run).not.toContain('${{')
    expect(step.run).toContain('bun run scripts/release/rollout.ts "${args[@]}"')
    expect(existsSync(join(REPO, 'scripts/release/rollout.ts'))).toBe(true)
  })

  const bash = Bun.which('bash')
  it.skipIf(!bash)('rollout.yml hands the inputs to the command as arguments, never as shell code', () => {
    const step = stepNamed(rolloutWorkflow().jobs.rollout, 'Change the feeds')
    const argsFile = join(work, 'args')
    const run = (inputs: Record<string, string>) => {
      const result = spawnSync(bash!, ['-c', `bun() { printf '%s\\n' "$@" > "$ARGS_FILE"; }\n${step.run}`], {
        encoding: 'utf-8',
        env: { PATH: process.env.PATH, ARGS_FILE: argsFile, GITHUB_STEP_SUMMARY: join(work, 'summary.md'), PERCENT: '', POINT_LATEST_TO: '', CHANNEL: 'stable', EDITION: 'standard', ...inputs },
      })
      expect(result.status).toBe(0)
      return readFileSync(argsFile, 'utf-8').trimEnd().split('\n')
    }
    expect(run({ VERSION: '0.16.0', PERCENT: '0' })).toEqual(['run', 'scripts/release/rollout.ts', '0.16.0', '--channel', 'stable', '--edition', 'standard', '--summary', join(work, 'summary.md'), '--percent', '0'])
    expect(run({ VERSION: '0.16.0', POINT_LATEST_TO: '0.15.11', CHANNEL: 'beta', EDITION: 'taa' })).toEqual(['run', 'scripts/release/rollout.ts', '0.16.0', '--channel', 'beta', '--edition', 'taa', '--summary', join(work, 'summary.md'), '--point-latest-to', '0.15.11'])
    // A hostile input stays one argument, which the command then refuses as no version
    const hostile = run({ VERSION: '0.16.0; touch pwned $(id)', PERCENT: '5' })
    expect(hostile[2]).toBe('0.16.0; touch pwned $(id)')
    expect(() => parseRolloutArgs(hostile.slice(2))).toThrow('The version must be a version')
    expect(existsSync(join(work, 'pwned'))).toBe(false)
  })
})

describe('update-e2e.yml: signed updates on macOS and Windows (DSK-05)', () => {
  const updateText = () => readFileSync(join(REPO, '.github', 'workflows', 'update-e2e.yml'), 'utf-8')
  const updateWorkflow = () => yaml.load(updateText()) as Record<string, any>
  const installedPackageTest = () => readFileSync(join(REPO, 'apps', 'electron', 'e2e', 'installed-package.e2e.ts'), 'utf-8')

  it('B is A with the patch raised and rc.<run>: newer than A and a release version bun run release accepts', () => {
    expect(updateTestVersion('0.16.0', 42)).toBe('0.16.1-rc.42')
    expect(updateTestVersion('0.16.0-rc.3', '7')).toBe('0.16.1-rc.7')
    expect(updateTestVersion('1.2.9', 1)).toBe('1.2.10-rc.1')
    for (const a of ['0.16.0', '0.16.0-rc.3', '0.16.0-beta.9', '1.2.9', '0.15.12-test.7']) {
      const b = updateTestVersion(a, 1234)
      expect([a, compareVersions(b, a) > 0]).toEqual([a, true])
      expect([b, releaseTagProblem(`v${b}`)]).toEqual([b, undefined])
    }
    expect(() => updateTestVersion('latest', 1)).toThrow('Not a version: latest')
    for (const run of ['0', '-1', '1.5', '', '1; rm -rf /']) {
      expect(() => updateTestVersion('0.16.0', run)).toThrow('Not a run number')
    }
  })

  it('runs on release.yml\'s macOS and Windows runners; wrong_publisher on Windows only', () => {
    const labels = (entries: { os: string; platform: string; arch: string; type: string }[]) => entries.map(e => `${e.os} ${e.platform}-${e.arch} ${e.type}`)
    expect(labels(updateE2eMatrix())).toEqual([
      'macos-15 darwin-arm64 mac-zip',
      'macos-15-intel darwin-x64 mac-zip',
      'windows-latest win32-x64 nsis',
      'windows-11-arm win32-arm64 nsis',
    ])
    // The same runners as the release builds, so A and B are built as a release builds them
    for (const entry of updateE2eMatrix()) {
      expect(BUILD_MATRIX).toContainEqual({ os: entry.os, platform: entry.platform, arch: entry.arch })
    }
    expect(labels(updateE2eMatrix({ only: 'darwin' }))).toEqual(['macos-15 darwin-arm64 mac-zip', 'macos-15-intel darwin-x64 mac-zip'])
    expect(labels(updateE2eMatrix({ only: 'win32' }))).toEqual(['windows-latest win32-x64 nsis', 'windows-11-arm win32-arm64 nsis'])
    expect(labels(updateE2eMatrix({ wrongPublisher: true }))).toEqual(['windows-latest win32-x64 nsis', 'windows-11-arm win32-arm64 nsis'])
    expect(() => updateE2eMatrix({ only: 'darwin', wrongPublisher: true })).toThrow('wrong_publisher runs on Windows only')
    expect(() => updateE2eMatrix({ only: 'linux' })).toThrow('only must be one of all, darwin, win32')
  })

  it('the command prints B and writes the matrix output; bad usage exits 2', () => {
    const lines: string[] = []
    expect(updateE2eMain(['version', '0.16.0', '42'], line => lines.push(line))).toBe(0)
    expect(lines).toEqual(['0.16.1-rc.42'])
    const output = join(work, 'github-output')
    expect(updateE2eMain(['matrix', '--only', 'win32', '--github-output', output], () => {})).toBe(0)
    const written = readFileSync(output, 'utf-8')
    expect(written.startsWith('matrix=')).toBe(true)
    expect(JSON.parse(written.slice('matrix='.length)).include.map((e: { type: string }) => e.type)).toEqual(['nsis', 'nsis'])
    expect(updateE2eMain(['version', '0.16.0'], () => {})).toBe(2)
    expect(updateE2eMain(['matrix', '--only', 'linux'], () => {})).toBe(2)
    expect(updateE2eMain(['matrix', '--bogus'], () => {})).toBe(2)
    expect(updateE2eMain([], () => {})).toBe(2)
  })

  it('update-e2e.yml builds signed A and B, installs A and runs the installed-package update test against B', () => {
    expect(checkWorkflow({ path: '.github/workflows/update-e2e.yml', text: updateText() })).toEqual([])
    const workflow = updateWorkflow()
    expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch'])
    const inputs = workflow.on.workflow_dispatch.inputs
    expect(Object.keys(inputs)).toEqual(['signed', 'wrong_publisher', 'only'])
    expect(inputs.signed).toMatchObject({ type: 'boolean', default: true })
    expect(inputs.wrong_publisher).toMatchObject({ type: 'boolean', default: false })
    expect(inputs.only.options).toEqual(['all', 'darwin', 'win32'])
    expect(workflow.permissions).toEqual({ contents: 'read' })
    // Its own group: an hour of update tests never holds the release group that rollout.yml's halt waits for
    expect(workflow.concurrency['cancel-in-progress']).toBe(false)
    expect(workflow.concurrency.group).not.toBe(releaseWorkflow().concurrency.group)
    expect(Object.keys(workflow.jobs)).toEqual(['plan', 'update'])

    const plan = workflow.jobs.plan
    expect(plan['timeout-minutes']).toBe(10)
    expect(plan.environment).toBeUndefined()
    expect(stepNamed(plan, 'Runners').run).toContain('bun scripts/release/update-e2e.ts matrix "${args[@]}"')

    const job = workflow.jobs.update
    expect(job.environment).toBe('release')
    expect(job['timeout-minutes']).toBe(180)
    expect(job.strategy['fail-fast']).toBe(false)
    expect(job.strategy.matrix).toBe('${{ fromJSON(needs.plan.outputs.matrix) }}')
    // The runner release.yml signs on (a hardware-token certificate is on NEXGILE_WIN_RUNNER)
    expect(job['runs-on']).toBe(releaseWorkflow().jobs.build['runs-on'])
    // Every macOS and Windows signing setting the release build gets, from the same secret or variable
    const releaseBuild = (releaseWorkflow().jobs.build.steps as Array<Record<string, any>>).find(step => String(step.run ?? '').includes('bun run scripts/build.ts'))!
    const releaseEnv = releaseBuild.env as Record<string, string>
    for (const [name, value] of Object.entries(releaseEnv)) {
      if (/SLACK|MICROSOFT|LINUX/.test(name)) continue
      if (name === 'NXGRAPH_VERSION' || name === 'NODE_AUTH_TOKEN') continue // these builds are not shipped: the repository's nxgraph
      if (name === 'NEXGILE_WIN_PUBLISHER_NAME') continue // set per build below
      expect([name, job.env[name]]).toEqual([name, value])
    }
    for (const step of job.steps as Array<Record<string, any>>) {
      if (typeof step.run === 'string') expect([step.name, step.run.includes('${{')]).toEqual([step.name, false])
    }

    const buildB = stepNamed(job, 'Build version B and lay it out as releases/latest/')
    expect(buildB.run).toContain('bun run release "$B"')
    expect(buildB.run).toContain('if [ "$SIGNED" = "true" ]; then args+=(--release); fi')
    expect(buildB.run).toContain('--version "$B" --channel stable')
    expect(buildB.run).toContain('--dry-run "$RUNNER_TEMP/update-site"')
    expect(buildB.run).toContain('git checkout -- .')
    expect(buildB.env.NEXGILE_WIN_PUBLISHER_NAME).toBe(releaseEnv.NEXGILE_WIN_PUBLISHER_NAME)
    // Only A's build may expect another publisher (wrong_publisher)
    const buildA = stepNamed(job, 'Build version A')
    expect(buildA.env.NEXGILE_WIN_PUBLISHER_NAME).toContain("inputs.wrong_publisher && 'Not The Nexgile Code Publisher'")
    expect(buildA.env.NEXGILE_WIN_PUBLISHER_NAME).toContain('vars.NEXGILE_WIN_PUBLISHER_NAME')
    const steps = (job.steps as Array<Record<string, any>>).map(step => step.name ?? step.uses)
    expect(steps.indexOf('Build version B and lay it out as releases/latest/')).toBeLessThan(steps.indexOf('Build version A'))
    expect(stepNamed(job, 'Install version A (macOS)').run).toContain('ditto -x -k "apps/electron/release/Nexgile-Code-$ARCH.zip" "$HOME/Applications"')
    expect(stepNamed(job, 'Install version A (Windows, per-user)').run).toContain("-ArgumentList '/S', '/currentuser'")

    const test = stepNamed(job, 'Update A to B (installed-package.e2e.ts)')
    expect(test.run).toContain('bun run test:e2e installed-package --retries=0 -g "$grep"')
    expect(test.env).toMatchObject({
      NEXGILE_E2E_PACKAGE_TYPE: '${{ matrix.type }}',
      NEXGILE_E2E_UPDATE_DIR: '${{ runner.temp }}/update-site/releases/latest',
      NEXGILE_E2E_UPDATE_VERSION: '${{ steps.versions.outputs.b }}',
      NEXGILE_E2E_UPDATE_CHECKS: "${{ !inputs.wrong_publisher && '1' || '' }}",
      NEXGILE_E2E_UPDATE_EXPECT: "${{ inputs.wrong_publisher && 'refused-publisher' || '' }}",
    })
    // The tests the step picks exist, under those titles
    const titles = [...test.run.matchAll(/grep="([^"]+)"/g)].map(match => match[1]!)
    expect(titles).toHaveLength(2)
    for (const title of titles) expect([title, installedPackageTest().includes(`test('${title}`)]).toEqual([title, true])
  })

  const bash = Bun.which('bash')
  it.skipIf(!bash)('the plan step refuses wrong_publisher without signing and passes the inputs as arguments', () => {
    const step = stepNamed(updateWorkflow().jobs.plan, 'Runners')
    const argsFile = join(work, 'plan-args')
    const run = (inputs: Record<string, string>) => {
      rmSync(argsFile, { force: true })
      const result = spawnSync(bash!, ['-c', `bun() { printf '%s\\n' "$@" > "$ARGS_FILE"; }\n${step.run}`], {
        encoding: 'utf-8',
        env: { PATH: process.env.PATH, ARGS_FILE: argsFile, GITHUB_OUTPUT: join(work, 'out'), ONLY: 'all', SIGNED: 'true', WRONG_PUBLISHER: 'false', ...inputs },
      })
      return { status: result.status, stdout: result.stdout, args: existsSync(argsFile) ? readFileSync(argsFile, 'utf-8').trimEnd().split('\n') : [] }
    }
    expect(run({}).args).toEqual(['scripts/release/update-e2e.ts', 'matrix', '--only', 'all', '--github-output', join(work, 'out')])
    expect(run({ ONLY: 'win32', WRONG_PUBLISHER: 'true' }).args).toEqual(['scripts/release/update-e2e.ts', 'matrix', '--only', 'win32', '--github-output', join(work, 'out'), '--wrong-publisher'])
    const unsigned = run({ WRONG_PUBLISHER: 'true', SIGNED: 'false' })
    expect(unsigned.status).toBe(1)
    expect(unsigned.stdout).toContain('wrong_publisher needs signed builds')
    expect(unsigned.args).toEqual([])
    const hostile = run({ ONLY: 'all; touch pwned $(id)' })
    expect(hostile.args[3]).toBe('all; touch pwned $(id)')
    expect(updateE2eMain(['matrix', '--only', hostile.args[3]!], () => {})).toBe(2)
    expect(existsSync(join(work, 'pwned'))).toBe(false)
  })

  it('a release candidate published by release.yml starts update-e2e.yml in a run of its own', () => {
    const release = releaseWorkflow()
    const job = release.jobs['update-e2e']
    expect(job.needs).toEqual(['prepare', 'publish'])
    expect(job.if).toContain("github.event_name == 'push'")
    expect(job.if).toContain("contains(needs.prepare.outputs.version, '-rc.')")
    expect(job.if).toContain("needs.publish.result == 'success'")
    expect(job['timeout-minutes']).toBe(5)
    expect(job.environment).toBeUndefined()
    expect(job.permissions).toEqual({ actions: 'write' })
    const step = stepNamed(job, 'Run update-e2e.yml on this tag')
    expect(step.run).not.toContain('${{')
    expect(step.run).toContain('repos/$GITHUB_REPOSITORY/actions/workflows/update-e2e.yml/dispatches')
    expect(step.run).toContain('-f ref="$GITHUB_REF_NAME" -f \'inputs[signed]=true\'')
    expect(existsSync(join(REPO, '.github', 'workflows', 'update-e2e.yml'))).toBe(true)
  })
})

describe('the rollout and update documentation (DSK-05)', () => {
  const read = (...path: string[]) => readFileSync(join(REPO, ...path), 'utf-8')

  it('docs/release.md has the staged rollout, the bad-release runbook and the update tests, with every input', () => {
    const text = read('docs', 'release.md')
    for (const heading of ['## Staged rollout', '## A bad release', '## Update tests on macOS and Windows']) expect(text).toContain(`\n${heading}\n`)
    // Every in-page link points at a heading of the page
    const anchors = new Set([...text.matchAll(/^#{2,3} (.+)$/gm)].map(m => m[1]!.toLowerCase().replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-')))
    for (const link of text.matchAll(/\]\(#([a-z0-9-]+)\)/g)) expect([link[1], anchors.has(link[1]!)]).toEqual([link[1], true])
    const runbook = text.slice(text.indexOf('\n## A bad release\n'), text.indexOf('\n## Update tests on macOS and Windows\n'))
    expect(runbook).toContain('the owner (Aryan)')
    expect(runbook).toContain('under 10 minutes from the decision')
    expect(runbook).toContain('-f percent=0')
    expect(runbook).toContain('--point-latest-to <previous>')
    expect(runbook).toContain('`autoInstallOnAppQuit`')
    expect(runbook).toContain('Roll forward')
    expect(text).toContain('`NEXGILE_ROLLOUT_START_PERCENT`')
    expect(text).toContain('| **rollout percent** (empty by default) |')
    const rolloutInputs = Object.keys((yaml.load(read('.github', 'workflows', 'rollout.yml')) as any).on.workflow_dispatch.inputs)
    for (const input of rolloutInputs) expect([input, text.includes(`| **${input.replace(/_/g, ' ')}**`)]).toEqual([input, true])
    const updateSection = text.slice(text.indexOf('\n## Update tests on macOS and Windows\n'))
    const updateInputs = Object.keys((yaml.load(read('.github', 'workflows', 'update-e2e.yml')) as any).on.workflow_dispatch.inputs)
    for (const input of updateInputs) expect([input, updateSection.includes(`**${input.replace(/_/g, ' ')}**`)]).toEqual([input, true])
  })

  it('docs/ci.md lists Rollout and Update end-to-end, and PRIVACY.md the updater ID', () => {
    const ci = read('docs', 'ci.md')
    expect(ci).toContain('| Rollout | `rollout.yml` |')
    expect(ci).toContain('| Update end-to-end | `update-e2e.yml` |')
    expect(ci).toContain('`rollout_percent`')
    const privacy = read('PRIVACY.md')
    const updates = privacy.slice(privacy.indexOf('\n## Updates\n'), privacy.indexOf('\n## Children\n'))
    expect(updates).toContain('`.updaterId`')
    expect(updates).toContain('`x-user-staging-id`')
  })
})

describe('the update signature the app checks (DSK-15)', () => {
  async function releaseOf(version: string): Promise<PreparedRelease> {
    const builds = join(work, `builds-${version}`)
    fakeAllBuilds(builds, version)
    return prepareRelease(builds, { version, releasesUrl: RELEASES_URL, require: ALL })
  }
  const fileOf = (release: PreparedRelease, name: string) => release.metadata.find(file => file.name === name)?.content
  const at = (root: string, key: string) => join(root, ...key.split('/'))

  it('addUpdateSignature signs the version and the exact bytes of SHA256SUMS; another version or list fails', async () => {
    const key = makeThrowawayKey()
    const release = await releaseOf('1.2.0')
    const { release: signed, keyId } = addUpdateSignature(release, updateSigningKey(key.privatePem))
    expect(keyId).toBe(key.id)
    const sums = fileOf(signed, 'SHA256SUMS')!
    const signature = fileOf(signed, 'SHA256SUMS.sig')!
    expect(signature).toMatch(/^[A-Za-z0-9+/]{86}==\n$/)
    const publicKey = updatePublicKey(key.publicPem)
    expect(verifyUpdateSums([publicKey], '1.2.0', sums, signature)).toBe(key.id)
    expect(verifyUpdateSums([publicKey], '1.2.1', sums, signature)).toBeNull()
    expect(verifyUpdateSums([publicKey], '1.2.0', `${sums}${'0'.repeat(64)}  extra.deb\n`, signature)).toBeNull()
    // Every installer is in the list the app reads, under its published name
    expect([...parseUpdateSums(sums).keys()]).toContain('Nexgile-Code-x64.AppImage')
    // Signing again replaces the signature; a release without SHA256SUMS cannot be signed
    expect(addUpdateSignature(signed, updateSigningKey(key.privatePem)).release.metadata.filter(file => file.name === 'SHA256SUMS.sig')).toHaveLength(1)
    expect(() => addUpdateSignature({ ...release, metadata: release.metadata.filter(file => file.name !== 'SHA256SUMS') }, updateSigningKey(key.privatePem))).toThrow('The release has no SHA256SUMS to sign')
  })

  it('a real release needs NEXGILE_UPDATE_SIGNING_KEY and its public key in the app; a dry run signs only when the key is set', async () => {
    const release = await releaseOf('1.3.0')
    const key = makeThrowawayKey()
    const keys = join(work, 'update-keys')
    mkdirSync(keys)
    writeFileSync(join(keys, 'README.md'), 'the folder')
    expect(() => signForApp(release, {}, { require: true, keysDir: keys })).toThrow('--require-signed-checksums: NEXGILE_UPDATE_SIGNING_KEY is not set')
    expect(() => signForApp(release, { NEXGILE_UPDATE_SIGNING_KEY: ' \n' }, { require: true, keysDir: keys })).toThrow('NEXGILE_UPDATE_SIGNING_KEY is not set')
    expect(signForApp(release, {}, { require: false, keysDir: keys })).toEqual({ release, keyId: null })
    expect(() => signForApp(release, { NEXGILE_UPDATE_SIGNING_KEY: key.privatePem }, { require: true, keysDir: keys }))
      .toThrow(`--require-signed-checksums: the update key ${key.id} is not in apps/electron/resources/update-keys (empty), so this release could not check the next one; commit its public key as ${key.id}.pem first`)
    // A dry run (or a test build) signs with a key the app does not hold
    const dry = signForApp(release, { NEXGILE_UPDATE_SIGNING_KEY: key.privatePem }, { require: false, keysDir: keys })
    expect(dry.keyId).toBe(key.id)
    expect(fileOf(dry.release, 'SHA256SUMS.sig')).toBeDefined()
    // With its public key committed, a release signs; a secret stored with \n escapes works too
    writeFileSync(join(keys, `${key.id}.pem`), key.publicPem)
    expect(updateKeyIdsIn(keys)).toEqual([key.id])
    const real = signForApp(release, { NEXGILE_UPDATE_SIGNING_KEY: key.privatePem.replace(/\n/g, '\\n') }, { require: true, keysDir: keys })
    expect(real.keyId).toBe(key.id)
    expect(verifyUpdateSums([updatePublicKey(key.publicPem)], '1.3.0', fileOf(real.release, 'SHA256SUMS')!, fileOf(real.release, 'SHA256SUMS.sig')!)).toBe(key.id)
    // A public key where the private one belongs is refused without quoting it
    expect(() => signForApp(release, { NEXGILE_UPDATE_SIGNING_KEY: key.publicPem }, { require: false, keysDir: keys })).toThrow('NEXGILE_UPDATE_SIGNING_KEY is not a PEM private key')
    // The default folder is the one the build copies into the app
    expect(UPDATE_KEYS_DIR).toBe(join(REPO, 'apps', 'electron', 'resources', 'update-keys'))
  })

  it('publishes SHA256SUMS.sig as text in releases/<version>/ and latest/, and the report names the key', async () => {
    const key = makeThrowawayKey()
    const { release } = addUpdateSignature(await releaseOf('1.4.0'), updateSigningKey(key.privatePem))
    const root = join(work, 'site')
    const site = new DirectoryStore(root)
    const result = await publishRelease(site, release, { channel: 'stable' })
    for (const folder of ['releases/1.4.0', 'releases/latest']) {
      expect(readFileSync(at(root, `${folder}/SHA256SUMS.sig`), 'utf-8')).toBe(fileOf(release, 'SHA256SUMS.sig'))
    }
    expect(site.headers.get('releases/1.4.0/SHA256SUMS.sig')!.contentType).toBe('text/plain; charset=utf-8')
    expect(contentTypeFor('SHA256SUMS.sig')).toBe('text/plain; charset=utf-8')
    const report = publishReport(result, release, { edition: 'standard', signingKey: null, updateKey: key.id, dryRun: false })
    expect(report.updateKey).toBe(key.id)
    expect(report.files).toContain('SHA256SUMS.sig')
    expect(publishSummary(report)).toContain(`| App update key | \`${key.id}\` (SHA256SUMS.sig) |`)
    expect(publishSummary({ ...report, updateKey: null })).toContain('| App update key | not signed: the app refuses this release\'s updates |')
  })

  it('a dry run with the key in the environment writes SHA256SUMS.sig; without it, none', () => {
    const key = makeThrowawayKey()
    for (const withKey of [true, false]) {
      const version = withKey ? '1.5.0' : '1.5.1'
      const builds = join(work, `builds-${version}`)
      fakeAllBuilds(builds, version)
      const env: Record<string, string | undefined> = { ...process.env }
      delete env.NEXGILE_LINUX_GPG_PRIVATE_KEY
      delete env.NEXGILE_UPDATE_SIGNING_KEY
      if (withKey) env.NEXGILE_UPDATE_SIGNING_KEY = key.privatePem
      const site = join(work, `site-${version}`)
      const run = spawnSync('bun', [join(REPO, 'scripts/release/publish.ts'), '--artifacts', builds, '--version', version, '--require', ALL.join(','), '--dry-run', site], { encoding: 'utf-8', env })
      expect([run.status, run.stderr.slice(0, 500)]).toEqual([0, run.stderr.slice(0, 500)])
      expect(run.stdout).not.toContain('PRIVATE KEY')
      const report = JSON.parse(run.stdout.trim().split('\n').at(-1)!.slice('result '.length))
      const sig = at(site, `releases/${version}/SHA256SUMS.sig`)
      if (withKey) {
        expect(run.stdout).toContain(`SHA256SUMS.sig: signed for the app with update key ${key.id}`)
        expect(report.updateKey).toBe(key.id)
        expect(verifyUpdateSums([updatePublicKey(key.publicPem)], version, readFileSync(at(site, `releases/${version}/SHA256SUMS`)), readFileSync(sig, 'utf-8'))).toBe(key.id)
      } else {
        expect(run.stdout).toContain('SHA256SUMS.sig is not made (NEXGILE_UPDATE_SIGNING_KEY is not set)')
        expect(report.updateKey).toBeNull()
        expect(existsSync(sig)).toBe(false)
      }
    }
  })

  it('the way back serves the earlier release\'s own SHA256SUMS.sig, or removes one that signed another release\'s list', async () => {
    const key = updateSigningKey(makeThrowawayKey().privatePem)
    const publish = async (site: DirectoryStore, version: string, signed: boolean) => {
      const release = await releaseOf(version)
      await publishRelease(site, signed ? addUpdateSignature(release, key).release : release, { channel: 'stable' })
    }
    const root = join(work, 'site-signed')
    const site = new DirectoryStore(root)
    await publish(site, '2.1.0', true)
    await publish(site, '2.2.0', true)
    const back = await pointChannelTo(site, { version: '2.2.0', target: '2.1.0' })
    expect(back.copied).toContain('releases/latest/SHA256SUMS.sig')
    expect(readFileSync(at(root, 'releases/latest/SHA256SUMS.sig'), 'utf-8')).toBe(readFileSync(at(root, 'releases/2.1.0/SHA256SUMS.sig'), 'utf-8'))
    expect(back.removed).toEqual([])

    const otherRoot = join(work, 'site-unsigned')
    const other = new DirectoryStore(otherRoot)
    await publish(other, '2.1.0', false)
    await publish(other, '2.2.0', true)
    const unsignedBack = await pointChannelTo(other, { version: '2.2.0', target: '2.1.0' })
    expect(unsignedBack.removed).toContain('releases/latest/SHA256SUMS.sig')
    expect(existsSync(at(otherRoot, 'releases/latest/SHA256SUMS.sig'))).toBe(false)
    expect(existsSync(at(otherRoot, 'releases/2.2.0/SHA256SUMS.sig'))).toBe(true)
  })
})

describe('update-key.ts: key ids, the key folder, throwaway keys and test signing (DSK-15)', () => {
  const quietErrors = <T>(fn: () => T): T => {
    const error = console.error
    console.error = () => {}
    try { return fn() } finally { console.error = error }
  }

  it('the committed key folder holds only Ed25519 public keys named by their id, and README.md', () => {
    const { problems, ids } = checkKeyFolder(UPDATE_KEYS_DIR)
    expect(problems).toEqual([])
    expect(ids).toEqual(updateKeyIdsIn(UPDATE_KEYS_DIR))
    expect(existsSync(join(UPDATE_KEYS_DIR, 'README.md'))).toBe(true)
  })

  it('check names every file that does not belong, and id gives the same id for either half of a key', () => {
    const key = makeThrowawayKey()
    const other = makeThrowawayKey()
    const dir = join(work, 'keys')
    mkdirSync(dir)
    writeFileSync(join(dir, `${key.id}.pem`), key.publicPem)
    writeFileSync(join(dir, 'README.md'), 'notes')
    expect(checkKeyFolder(dir)).toEqual({ ids: [key.id], problems: [] })
    const out: string[] = []
    expect(updateKeyMain(['check', dir], line => out.push(line))).toBe(0)
    expect(out).toEqual([key.id])

    writeFileSync(join(dir, 'release.pem'), other.publicPem)
    writeFileSync(join(dir, `${other.id}.pem`), other.privatePem)
    writeFileSync(join(dir, 'notes.txt'), 'x')
    const { problems } = checkKeyFolder(dir)
    expect(problems).toEqual([
      `${other.id}.pem: This is a private key; the app holds public keys only`,
      'notes.txt: only <key id>.pem files and README.md belong here',
      `release.pem: this key's id is ${other.id}, so the file must be ${other.id}.pem`,
    ])
    expect(quietErrors(() => updateKeyMain(['check', dir], () => {}))).toBe(1)
    expect(checkKeyFolder(join(work, 'missing')).problems).toEqual([`${join(work, 'missing')} does not exist`])

    const privateFile = join(work, 'private.pem')
    writeFileSync(privateFile, key.privatePem)
    const ids: string[] = []
    expect(updateKeyMain(['id', privateFile], line => ids.push(line))).toBe(0)
    expect(ids).toEqual([key.id])
    expect(keyIdOfPem(key.publicPem)).toBe(key.id)
    // An empty folder is reported (a build from it refuses every update) but is not an error
    const empty = join(work, 'empty')
    mkdirSync(empty)
    const said: string[] = []
    expect(updateKeyMain(['check', empty], line => said.push(line))).toBe(0)
    expect(said[0]).toContain('holds no update key')
  })

  it('throwaway: the public key goes into the folder, the private key masked line by line into $GITHUB_ENV or a 0600 file', () => {
    const keys = join(work, 'keys')
    const env = join(work, 'github-env')
    writeFileSync(env, 'EARLIER=1\n')
    const out: string[] = []
    expect(updateKeyMain(['throwaway', '--keys-dir', keys, '--github-env', env], line => out.push(line))).toBe(0)
    const { ids } = checkKeyFolder(keys)
    expect(ids).toHaveLength(1)
    const written = readFileSync(env, 'utf-8')
    expect(written.startsWith('EARLIER=1\nNEXGILE_UPDATE_SIGNING_KEY<<NEXGILE_THROWAWAY_UPDATE_KEY\n-----BEGIN PRIVATE KEY-----\n')).toBe(true)
    expect(written.endsWith('-----END PRIVATE KEY-----\nNEXGILE_THROWAWAY_UPDATE_KEY\n')).toBe(true)
    const privatePem = written.slice(written.indexOf('-----BEGIN'), written.indexOf('NEXGILE_THROWAWAY_UPDATE_KEY\n', written.indexOf('-----BEGIN')))
    expect(keyIdOfPem(privatePem)).toBe(ids[0]!)
    // Every line of the key is masked before anything else is printed, and only masks carry it
    const keyLines = privatePem.split('\n').filter(Boolean)
    const masks = out.filter(line => line.startsWith('::add-mask::'))
    expect(masks).toEqual(keyLines.map(line => `::add-mask::${line}`))
    expect(out.slice(0, masks.length)).toEqual(masks)
    for (const line of out.slice(masks.length)) for (const keyLine of keyLines.slice(1, -1)) expect(line).not.toContain(keyLine)
    expect(out.at(-1)).toBe(`Throwaway update key ${ids[0]}: public key in ${join(keys, `${ids[0]}.pem`)}, NEXGILE_UPDATE_SIGNING_KEY set for the next steps`)
    expect(githubEnvLines('a\r\nb\n\n').masks).toEqual(['::add-mask::a', '::add-mask::b'])

    const file = join(work, 'local-key.pem')
    expect(updateKeyMain(['throwaway', '--keys-dir', keys, '--private-out', file], () => {})).toBe(0)
    expect(checkKeyFolder(keys).ids).toContain(keyIdOfPem(readFileSync(file, 'utf-8')))
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(quietErrors(() => updateKeyMain(['throwaway', '--keys-dir', keys], () => {}))).toBe(2)
    expect(quietErrors(() => updateKeyMain(['throwaway', '--keys-dir'], () => {}))).toBe(2)
    expect(quietErrors(() => updateKeyMain(['throwaway', '--nope'], () => {}))).toBe(2)
  })

  it('sign lists the installers of a folder and signs the list for the version with NEXGILE_UPDATE_SIGNING_KEY', () => {
    const key = makeThrowawayKey()
    const folder = join(work, 'b')
    mkdirSync(folder)
    writeFileSync(join(folder, 'Nexgile-Code-x64.deb'), 'deb')
    writeFileSync(join(folder, 'Nexgile-Code-x64.rpm'), 'rpm')
    writeFileSync(join(folder, 'latest-linux.yml'), 'feed')
    writeFileSync(join(folder, 'VERSION'), '1.0.1-rc.7')
    const out: string[] = []
    expect(updateKeyMain(['sign', folder, '1.0.1-rc.7'], line => out.push(line), { NEXGILE_UPDATE_SIGNING_KEY: key.privatePem })).toBe(0)
    expect(out).toEqual([`${join(folder, 'SHA256SUMS')} (2 files) signed for 1.0.1-rc.7 with update key ${key.id}`])
    const sums = readFileSync(join(folder, 'SHA256SUMS'), 'utf-8')
    expect([...parseUpdateSums(sums).keys()].sort()).toEqual(['Nexgile-Code-x64.deb', 'Nexgile-Code-x64.rpm'])
    expect(parseUpdateSums(sums).get('Nexgile-Code-x64.deb')).toBe(createHash('sha256').update('deb').digest('hex'))
    expect(verifyUpdateSums([updatePublicKey(key.publicPem)], '1.0.1-rc.7', sums, readFileSync(join(folder, 'SHA256SUMS.sig'), 'utf-8'))).toBe(key.id)
    expect(signFolder(folder, '1.0.1-rc.7', key.privatePem).keyId).toBe(key.id)

    expect(quietErrors(() => updateKeyMain(['sign', folder, '1.0.1'], () => {}, {}))).toBe(2)
    const empty = join(work, 'empty')
    mkdirSync(empty)
    expect(() => signFolder(empty, '1.0.0', key.privatePem)).toThrow('holds no installer to list')
    expect(quietErrors(() => updateKeyMain(['sign', folder], () => {}, { NEXGILE_UPDATE_SIGNING_KEY: key.privatePem }))).toBe(2)
    expect(quietErrors(() => updateKeyMain([], () => {}))).toBe(2)
  })
})

describe('the workflows and the update key (DSK-15)', () => {
  const read = (...path: string[]) => readFileSync(join(REPO, ...path), 'utf-8')

  it('release.yml gives publish the update key from the release environment, and only publish', () => {
    const workflow = releaseWorkflow()
    const step = stepNamed(workflow.jobs.publish, 'Publish to the update feed')
    expect(step.env.NEXGILE_UPDATE_SIGNING_KEY).toBe('${{ secrets.NEXGILE_UPDATE_SIGNING_KEY }}')
    expect(step.run).toContain('--require-signed-checksums')
    expect(workflow.jobs.publish.environment).toBeDefined()
  })

  it('release.yml takes the release environment for a real release only: a dry run uses none, so it runs on main under the tag-only rule (DSK-04)', () => {
    const workflow = releaseWorkflow()
    const realReleaseOnly = "${{ (github.event_name == 'push' || inputs.dry_run == false) && 'release' || '' }}"
    const withEnvironment = Object.entries(workflow.jobs as Record<string, any>).filter(([, job]) => job.environment !== undefined).map(([name, job]) => [name, job.environment])
    expect(withEnvironment).toEqual([['build', realReleaseOnly], ['terminal', realReleaseOnly], ['publish', realReleaseOnly]])
    // What the expression gives for each way the workflow starts
    const environmentFor = (event: string, dryRun: boolean | null) => ((event === 'push' || dryRun === false) && 'release') || ''
    expect(environmentFor('push', null)).toBe('release')
    expect(environmentFor('workflow_dispatch', false)).toBe('release')
    expect(environmentFor('workflow_dispatch', true)).toBe('')
    const readers = Object.entries(workflow.jobs as Record<string, any>).filter(([, job]) => JSON.stringify(job).includes('NEXGILE_UPDATE_SIGNING_KEY')).map(([name]) => name)
    expect(readers).toEqual(['publish'])
  })

  it('update-e2e.yml makes a throwaway update key before building B and A, and never reads the release\'s', () => {
    const text = read('.github', 'workflows', 'update-e2e.yml')
    expect(text).not.toContain('secrets.NEXGILE_UPDATE_SIGNING_KEY')
    const steps = (yaml.load(text) as any).jobs.update.steps as Array<Record<string, any>>
    const names = steps.map(step => String(step.name ?? step.uses))
    const throwaway = names.indexOf('Make a throwaway update key')
    expect(throwaway).toBeGreaterThan(-1)
    expect(steps[throwaway]!.run).toBe('bun scripts/release/update-key.ts throwaway --keys-dir apps/electron/resources/update-keys --github-env "$GITHUB_ENV"')
    expect(throwaway).toBeLessThan(names.findIndex(name => name.startsWith('Build version B')))
    expect(throwaway).toBeLessThan(names.findIndex(name => name.startsWith('Build version A')))
  })

  it('docs/release.md says how updates are checked, how the owner makes and changes the key, and what to do when it is lost or exposed', () => {
    const text = read('docs', 'release.md')
    const section = text.slice(text.indexOf('\n## How updates are checked\n'), text.indexOf('\n## Electron\n'))
    expect(section.length).toBeGreaterThan(1000)
    for (const needle of [
      '`nexgile-update-v1\\n<version>\\n`', 'within 30 seconds', 'at most 64 KB', '`list-missing`', '`signature-invalid`', '`file-not-listed`', '`hash-mismatch`',
      'This update could not be verified, so it was not installed. Try again later or download it from code.nexgile.com.',
      '`update.reason`', '### The key folder', '`<key id>.pem`', 'openssl genpkey -algorithm ed25519 -out update-key.pem',
      'NEXGILE_UPDATE_SIGNING_KEY', '**Changing keys.**', '**If the private key is lost**', '**If the private key is exposed:**',
      '`no-debsig`', '`LocalFileSigLevel = Optional`', '**Earlier releases.**', '`NEXGILE_OAUTH_RELAY_URL`', 'Advisory',
    ]) expect([needle, section.includes(needle)]).toEqual([needle, true])
    expect(text).toContain('| `NEXGILE_UPDATE_SIGNING_KEY` | secret |')
    expect(read('docs', 'ci.md')).toContain('signs `SHA256SUMS.sig` with `NEXGILE_UPDATE_SIGNING_KEY`')
    // The English text in the docs is the app's own
    expect(JSON.parse(read('packages', 'shared', 'src', 'i18n', 'locales', 'en.json'))['settings.about.updateNotVerified'])
      .toBe('This update could not be verified, so it was not installed. Try again later or download it from code.nexgile.com.')
  })

  it('linux-packages.yml makes a throwaway update key, signs B with it, and expects the Release run\'s A to refuse B', () => {
    const text = read('.github', 'workflows', 'linux-packages.yml')
    expect(text).not.toContain('secrets.NEXGILE_UPDATE_SIGNING_KEY')
    const build = (yaml.load(text) as any).jobs.build.steps as Array<Record<string, any>>
    const names = build.map(step => String(step.name ?? step.uses))
    const throwaway = names.indexOf("Make a throwaway update key (the release's update key is never read here)")
    expect(build[throwaway]!.run).toBe('bun scripts/release/update-key.ts throwaway --keys-dir apps/electron/resources/update-keys --github-env "$GITHUB_ENV"')
    expect(throwaway).toBeLessThan(names.findIndex(name => name.startsWith('Build A')))
    const buildB = build.find(step => String(step.name).startsWith('Build B'))!
    expect(buildB.run).toContain('bun scripts/release/update-key.ts sign "$RUNNER_TEMP/pkgs/b" "$version_b"')
    const install = ((yaml.load(text) as any).jobs.install.steps as Array<Record<string, any>>).find(step => String(step.name).startsWith('Install, test, update and uninstall'))!
    expect(install.run).toContain('-e CELL_UPDATE_EXPECT')
    expect(install.env.CELL_UPDATE_EXPECT).toBe("${{ inputs.release-artifacts && 'refused-signature' || '' }}")
    const cell = read('scripts', 'ci', 'linux-package-cell.sh')
    expect(cell).toContain('NEXGILE_E2E_UPDATE_EXPECT="$update_expect"')
    expect(cell).toContain("case \"$update_expect\" in ''|refused-signature|refused-hash|refused-copied-list) ;;")
  })
})
