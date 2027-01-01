/**
 * Publish a release to the Nexgile update feed (issue #5, feed from issue #1).
 *
 *   bun run release:publish --artifacts <dir> [--version X.Y.Z] [--notes "..."]
 *       [--require darwin-arm64,darwin-x64,win32-x64,linux-x64]
 *       [--site <dir>] [--dry-run <outDir>] [--verify-url <siteUrl>] [--force]
 *       [--copy-to <dir>] [--github-output <file>] [--summary <file>]
 *
 * --artifacts  Folder holding the electron-builder output of every build job
 *              (any nesting). See feed.ts for what is checked.
 * --version    Defaults to the version in apps/electron/package.json.
 * --site       Also upload a built site folder (bun run site:build) to the site root.
 * --dry-run    Write to a local folder laid out like the bucket instead of uploading.
 * --verify-url Afterwards, download the published feeds from this site and
 *              check them against what was uploaded.
 * --force      Re-publish a version that is already listed in versions.json.
 * --channel    stable or beta (issue #79). Defaults to beta for a prerelease version
 *              (1.3.0-beta.1), else stable. See PublishOptions.channel.
 * --require-signed-checksums
 *              Fail unless SHA256SUMS can be signed for people (NEXGILE_LINUX_GPG_PRIVATE_KEY) and for the
 *              app (NEXGILE_UPDATE_SIGNING_KEY, DSK-15), and the app holds the update key's public key.
 * --edition    standard (default) or taa (PRV-07). A TAA build's installers go to
 *              releases/taa/ (its own latest/, beta/, <version>/ and versions.json),
 *              the only tree a TAA install reads updates from.
 * --copy-to    Also write the files of releases/<version>/ (installers, feeds, manifest.json,
 *              SHA256SUMS and its signature, the public key) to this folder, which the
 *              workflow keeps as the artifact release-<version> for the GitHub Release (DSK-04).
 * --github-output
 *              Append `result=<JSON>` (PublishReport: channel, whether latest/ and beta/
 *              moved, files, the SHA-256 of SHA256SUMS, the signing key) to this file
 *              ($GITHUB_OUTPUT). The same JSON is printed on the last line, after `result `.
 * --summary    Append a Markdown summary of the publish to this file ($GITHUB_STEP_SUMMARY).
 * --rollout    Share of installs (0 to 100) the releases/latest/ and releases/beta/ feeds offer the release to
 *              (`stagingPercentage`, DSK-05); 100 writes no field. releases/<version>/ never gets the field, so
 *              Settings > install a different version is never held back. Raise or halt it later with
 *              `bun run release:rollout` (scripts/release/rollout.ts, docs/release.md "Staged rollout").
 * --rollout-start
 *              Without --rollout: the share a stable release starts at, while a beta release goes to every
 *              install. release.yml passes the repository variable NEXGILE_ROLLOUT_START_PERCENT, else 10.
 *              With neither flag every install is offered the release (no field), as before DSK-05.
 *
 * With NEXGILE_LINUX_GPG_PRIVATE_KEY set (issue #88), SHA256SUMS.asc (a detached
 * OpenPGP signature of SHA256SUMS) and nexgile-code-release-key.asc (the public
 * key) are published in the release folder; see scripts/release/linux-signing.ts.
 * With NEXGILE_UPDATE_SIGNING_KEY set (DSK-15), SHA256SUMS.sig: the Ed25519
 * signature of the version and SHA256SUMS that the app checks every update
 * against before installing it (packages/shared version/update-signature.ts).
 *
 * Upload order keeps clients consistent: binaries before the feeds that point at
 * them, the version folder before releases/latest/ and releases/beta/, and
 * versions.json last. releases/latest/ only moves for the newest stable release,
 * releases/beta/ for the newest release of any channel.
 */

import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { createHash, type KeyObject } from 'crypto'
import { join, relative, resolve } from 'path'
import {
  addToVersionsIndex,
  FEED_FILES,
  generated,
  isNewestRelease,
  prepareRelease,
  setStagingPercentage,
  stringifyFeed,
  type PreparedRelease,
  type ReleaseFile,
} from './feed'
import { detachedSignature, exportPublicKey, hasLinuxSigningKey, openGpgSession, type GpgSession } from './linux-signing'
import { DirectoryStore, S3Store, s3ConfigFromEnv, type PutOptions, type ReleaseStore } from './store'
import { DEFAULT_NEXGILE_SITE_URL, editionReleasesFolder } from '../../packages/shared/src/nexgile-services'
import type { NexgileEdition } from '../../packages/shared/src/config/taa'
import { parseVersionsIndex } from '../../packages/shared/src/version/manifest'
import { signUpdateSums, updateKeyId, updateSigningKey, UPDATE_SIGNATURE_FILE } from '../../packages/shared/src/version/update-signature'

const REPO_ROOT = resolve(import.meta.dir, '..', '..')

export const CACHE_IMMUTABLE = 'public, max-age=31536000, immutable'
export const CACHE_SHORT = 'public, max-age=300'
export const CACHE_NONE = 'no-cache'

export function contentTypeFor(name: string): string {
  if (name.endsWith('.yml') || name.endsWith('.yaml')) return 'text/yaml; charset=utf-8'
  if (name.endsWith('.json')) return 'application/json; charset=utf-8'
  if (name.endsWith('.html')) return 'text/html; charset=utf-8'
  if (name.endsWith('.css')) return 'text/css; charset=utf-8'
  if (name.endsWith('.js')) return 'text/javascript; charset=utf-8'
  if (name.endsWith('.sh') || name.endsWith('.ps1') || name === 'SHA256SUMS' || name === 'SHA256SUMS.sig' || name.endsWith('.txt')) return 'text/plain; charset=utf-8'
  if (name.endsWith('.svg')) return 'image/svg+xml'
  if (name.endsWith('.png')) return 'image/png'
  if (name.endsWith('.dmg')) return 'application/x-apple-diskimage'
  if (name.endsWith('.zip')) return 'application/zip'
  if (name.endsWith('.tar.gz')) return 'application/gzip'
  if (name.endsWith('.exe')) return 'application/vnd.microsoft.portable-executable'
  if (name.endsWith('.deb')) return 'application/vnd.debian.binary-package'
  if (name.endsWith('.rpm')) return 'application/x-rpm'
  if (name.endsWith('.asc')) return 'application/pgp-signature'
  return 'application/octet-stream'
}

/** Update channel a release is published to (issue #79). */
export type ReleaseChannel = 'stable' | 'beta'

/** A version with a prerelease tag (1.3.0-beta.1) goes to beta unless --channel says otherwise. */
export function defaultChannelFor(version: string): ReleaseChannel {
  return version.includes('-') ? 'beta' : 'stable'
}

/** The share release.yml starts a stable release at while the variable NEXGILE_ROLLOUT_START_PERCENT is unset (DSK-05). */
export const DEFAULT_ROLLOUT_START_PERCENT = 10

/** A rollout share: a whole number from 0 to 100. */
export function parseRolloutPercent(value: string, flag = '--rollout'): number {
  const text = value.trim().replace(/%$/, '')
  if (!/^\d{1,3}$/.test(text) || Number(text) > 100) throw new Error(`${flag} must be a whole number from 0 to 100 (got ${JSON.stringify(value)})`)
  return Number(text)
}

/**
 * The share the channel feeds offer a new release to: `--rollout` when given; else, with `--rollout-start`, that share
 * for a stable release and every install for a beta one (beta users take part in testing it). null = every install
 * (no field), also when neither is given.
 */
export function rolloutPercentFor(channel: ReleaseChannel, options: { rollout?: number; rolloutStart?: number }): number | null {
  const percent = options.rollout ?? (channel === 'beta' ? 100 : options.rolloutStart ?? 100)
  return percent >= 100 ? null : percent
}

export interface PublishOptions {
  /**
   * stable (default): releases/<version>/, releases/latest/ when it is the newest
   * stable release, and releases/beta/ when it is the newest release of all
   * (beta users get stable releases too). beta: releases/<version>/ and
   * releases/beta/ only; versions.json marks it `channel: "beta"`.
   */
  channel?: ReleaseChannel
  /** Move releases/latest/ (or releases/beta/ for a beta) even if a newer version is already published. */
  forceLatest?: boolean
  /** Re-publish an already published version. */
  force?: boolean
  /** Which edition's tree to publish to (PRV-07): releases/ or releases/taa/. */
  edition?: NexgileEdition
  /**
   * `stagingPercentage` of the latest/ and beta/ feeds (DSK-05): the share of installs offered the release.
   * null or undefined = every install. Never written into releases/<version>/.
   */
  rollout?: number | null
  log?: (line: string) => void
}

export interface PublishResult {
  version: string
  channel: ReleaseChannel
  movedLatest: boolean
  movedBeta: boolean
  /** The tree published to: releases or releases/taa. */
  root: string
  /** `stagingPercentage` written into the latest/ and beta/ feeds that moved; null = every install. */
  rollout: number | null
  keys: string[]
}

async function put(store: ReleaseStore, key: string, file: ReleaseFile, options: PutOptions, keys: string[]): Promise<void> {
  if (file.content !== undefined) {
    await store.putText(key, file.content, options)
  } else {
    await store.putFile(key, file.path!, options)
  }
  keys.push(key)
}

/** Upload a prepared release. See the file header for the order. */
export async function publishRelease(store: ReleaseStore, release: PreparedRelease, options: PublishOptions = {}): Promise<PublishResult> {
  const log = options.log ?? (() => {})
  const { version } = release
  const keys: string[] = []
  const root = editionReleasesFolder(options.edition ?? 'standard')

  const indexText = await store.read(`${root}/versions.json`)
  let index: unknown = { versions: [] }
  if (indexText) {
    try {
      index = JSON.parse(indexText)
    } catch {
      throw new Error(`${root}/versions.json on the release host is not valid JSON; fix it before publishing`)
    }
  }
  const alreadyListed = parseVersionsIndex(index).some(v => v.version === version)
  if (!options.force && (alreadyListed || await store.exists(`${root}/${version}/manifest.json`))) {
    throw new Error(`Version ${version} is already published. Bump the version, or pass --force to replace it.`)
  }

  // 1. The version folder: binaries, then the metadata that points at them.
  log(`Uploading ${release.binaries.length} files to ${root}/${version}/`)
  for (const file of release.binaries) {
    await put(store, `${root}/${version}/${file.name}`, file, { contentType: contentTypeFor(file.name), cacheControl: CACHE_IMMUTABLE }, keys)
    log(`  ${file.name} (${(file.size / 1024 / 1024).toFixed(1)} MB)`)
  }
  for (const file of release.metadata) {
    await put(store, `${root}/${version}/${file.name}`, file, { contentType: contentTypeFor(file.name), cacheControl: CACHE_SHORT }, keys)
  }

  const channel: ReleaseChannel = options.channel ?? 'stable'
  const rollout = options.rollout ?? null
  const copyTo = async (folder: string) => {
    log(`Updating ${root}/${folder}/${rollout === null ? '' : ` (offered to ${rollout}% of installs)`}`)
    for (const file of release.binaries) {
      const options: PutOptions = { contentType: contentTypeFor(file.name), cacheControl: CACHE_SHORT }
      await store.copy(`${root}/${version}/${file.name}`, `${root}/${folder}/${file.name}`, options)
      keys.push(`${root}/${folder}/${file.name}`)
    }
    for (const file of channelMetadata(release, rollout)) {
      await put(store, `${root}/${folder}/${file.name}`, file, { contentType: contentTypeFor(file.name), cacheControl: CACHE_NONE }, keys)
    }
  }

  // 2. releases/latest/ (stable channel): only for the newest stable release.
  const stableIndex = { versions: parseVersionsIndex(index).filter(v => v.channel !== 'beta') }
  const movedLatest = channel === 'stable' && (!!options.forceLatest || isNewestRelease(stableIndex, version))
  if (movedLatest) {
    await copyTo('latest')
  } else if (channel === 'stable') {
    log(`A newer stable release is already published; ${root}/latest/ stays as it is`)
  }

  // releases/beta/ (beta channel): the newest release of any channel.
  const movedBeta = (channel === 'beta' && !!options.forceLatest) || isNewestRelease(index, version)
  if (movedBeta) {
    await copyTo('beta')
  } else {
    log(`A newer release is already published; ${root}/beta/ stays as it is`)
  }

  // 3. The index of releases, last.
  const nextIndex = addToVersionsIndex(index, {
    version,
    date: release.date.slice(0, 10),
    ...(release.notes ? { notes: release.notes } : {}),
    ...(channel === 'beta' ? { channel: 'beta' as const } : {}),
  })
  await store.putText(`${root}/versions.json`, JSON.stringify(nextIndex, null, 2) + '\n', { contentType: contentTypeFor('versions.json'), cacheControl: CACHE_NONE })
  keys.push(`${root}/versions.json`)

  return { version, channel, movedLatest, movedBeta, root, rollout: movedLatest || movedBeta ? rollout : null, keys }
}

/**
 * The metadata a channel folder (latest/, beta/) gets: the release's, with `stagingPercentage` in each feed when the
 * release is rolled out to a share of installs (DSK-05).
 */
export function channelMetadata(release: PreparedRelease, rollout: number | null): ReleaseFile[] {
  if (rollout === null || rollout >= 100) return release.metadata
  return release.metadata.map(file => {
    const feed = FEED_FILES[file.name] ? release.feeds[file.name] : undefined
    return feed ? generated(file.name, stringifyFeed(setStagingPercentage(feed, rollout))) : file
  })
}

/** Name of the public key file published next to each release (issue #88). */
export const RELEASE_KEY_FILE = 'nexgile-code-release-key.asc'

/**
 * Sign the release's SHA256SUMS: adds SHA256SUMS.asc and the public key to the
 * release's metadata (uploaded with the feeds).
 */
export function addChecksumSignature(release: PreparedRelease, session: GpgSession): PreparedRelease {
  const sums = release.metadata.find(file => file.name === 'SHA256SUMS')
  if (!sums?.content) throw new Error('The release has no SHA256SUMS to sign')
  const metadata = release.metadata.filter(file => file.name !== 'SHA256SUMS.asc' && file.name !== RELEASE_KEY_FILE)
  metadata.push(generated('SHA256SUMS.asc', detachedSignature(session, sums.content)))
  metadata.push(generated(RELEASE_KEY_FILE, exportPublicKey(session)))
  return { ...release, metadata }
}

/** Where the app's public update keys live; the build copies them into the app (DSK-15). */
export const UPDATE_KEYS_DIR = join(REPO_ROOT, 'apps', 'electron', 'resources', 'update-keys')

/**
 * Sign the release's SHA256SUMS for the app (DSK-15): adds SHA256SUMS.sig, the Ed25519 signature of
 * `nexgile-update-v1\n<version>\n` and the exact bytes of SHA256SUMS. In memory: the key is never written to disk.
 * Returns the release and the key's id.
 */
export function addUpdateSignature(release: PreparedRelease, privateKey: KeyObject): { release: PreparedRelease; keyId: string } {
  const sums = release.metadata.find(file => file.name === 'SHA256SUMS')
  if (sums?.content === undefined) throw new Error('The release has no SHA256SUMS to sign')
  const metadata = release.metadata.filter(file => file.name !== UPDATE_SIGNATURE_FILE)
  metadata.push(generated(UPDATE_SIGNATURE_FILE, signUpdateSums(privateKey, release.version, sums.content)))
  return { release: { ...release, metadata }, keyId: updateKeyId(privateKey) }
}

/** The ids of the public keys in a key folder (`<id>.pem` names, as docs/release.md says to commit them). */
export function updateKeyIdsIn(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter(name => /^[0-9a-f]{16}\.pem$/.test(name)).map(name => name.slice(0, -'.pem'.length)).sort()
}

/**
 * Sign for the app when NEXGILE_UPDATE_SIGNING_KEY is set. A real release (`--require-signed-checksums`) needs the key,
 * and its public key in apps/electron/resources/update-keys: the build of this release must be able to check the next.
 */
export function signForApp(release: PreparedRelease, env: Record<string, string | undefined>, options: { require: boolean; keysDir?: string }): { release: PreparedRelease; keyId: string | null } {
  const pem = env.NEXGILE_UPDATE_SIGNING_KEY
  if (!pem || !pem.trim()) {
    if (options.require) throw new Error('--require-signed-checksums: NEXGILE_UPDATE_SIGNING_KEY is not set, so the app could not check this release (docs/release.md "How updates are checked")')
    return { release, keyId: null }
  }
  const signed = addUpdateSignature(release, updateSigningKey(pem))
  const known = updateKeyIdsIn(options.keysDir ?? UPDATE_KEYS_DIR)
  if (options.require && !known.includes(signed.keyId)) {
    throw new Error(`--require-signed-checksums: the update key ${signed.keyId} is not in apps/electron/resources/update-keys (${known.length ? known.join(', ') : 'empty'}), so this release could not check the next one; commit its public key as ${signed.keyId}.pem first (docs/release.md "How updates are checked")`)
  }
  return signed
}

/**
 * Write the files of the release folder (`releases/<version>/`) to a local folder, flat, as published (`--copy-to`):
 * what the GitHub Release job uploads. Returns the file names.
 */
export async function copyRelease(release: PreparedRelease, dir: string): Promise<string[]> {
  const store = new DirectoryStore(resolve(dir))
  const names: string[] = []
  for (const file of [...release.binaries, ...release.metadata]) {
    await put(store, file.name, file, { contentType: contentTypeFor(file.name), cacheControl: CACHE_IMMUTABLE }, names)
  }
  return names
}

/** What a publish did, as one line of JSON for the workflow (`--github-output`) and its summary. */
export interface PublishReport {
  version: string
  edition: NexgileEdition
  channel: ReleaseChannel
  movedLatest: boolean
  movedBeta: boolean
  /** The tree published to: releases or releases/taa. */
  root: string
  /** The file names of `<root>/<version>/`. */
  files: string[]
  /** SHA-256 of the SHA256SUMS file. */
  sha256sums: string
  /** Fingerprint of the key that signed SHA256SUMS, or null when it is not signed. */
  signingKey: string | null
  /** Id of the update key that signed SHA256SUMS.sig for the app (DSK-15), or null when it is not signed. */
  updateKey?: string | null
  /** `stagingPercentage` of the latest/ and beta/ feeds that moved (DSK-05); null = every install. */
  rollout: number | null
  dryRun: boolean
}

export function publishReport(result: PublishResult, release: PreparedRelease, options: { edition: NexgileEdition; signingKey: string | null; updateKey?: string | null; dryRun: boolean }): PublishReport {
  const sums = release.metadata.find(file => file.name === 'SHA256SUMS')
  return {
    version: result.version,
    edition: options.edition,
    channel: result.channel,
    movedLatest: result.movedLatest,
    movedBeta: result.movedBeta,
    root: result.root,
    files: [...release.binaries, ...release.metadata].map(file => file.name).sort(),
    sha256sums: sums?.content !== undefined ? createHash('sha256').update(sums.content).digest('hex') : '',
    signingKey: options.signingKey,
    updateKey: options.updateKey ?? null,
    rollout: result.rollout,
    dryRun: options.dryRun,
  }
}

/** The job summary of a publish (DSK-04 step 6). */
export function publishSummary(report: PublishReport): string {
  const yesNo = (moved: boolean) => (moved ? 'moved to this version' : 'unchanged')
  return [
    `### ${report.dryRun ? 'Dry run: would publish' : 'Published'} Nexgile Code ${report.version}`,
    '',
    '| | |',
    '|---|---|',
    `| Version | ${report.version} |`,
    `| Edition | ${report.edition} |`,
    `| Channel | ${report.channel} |`,
    `| \`${report.root}/latest/\` | ${yesNo(report.movedLatest)} |`,
    `| \`${report.root}/beta/\` | ${yesNo(report.movedBeta)} |`,
    `| Files in \`${report.root}/${report.version}/\` | ${report.files.length} |`,
    `| SHA-256 of SHA256SUMS | \`${report.sha256sums}\` |`,
    `| Signing key | ${report.signingKey ? `\`${report.signingKey}\`` : 'not signed'} |`,
    `| App update key | ${report.updateKey ? `\`${report.updateKey}\` (SHA256SUMS.sig)` : 'not signed: the app refuses this release\'s updates'} |`,
    `| Rollout | ${rolloutLine(report)} |`,
    '',
  ].join('\n')
}

function rolloutLine(report: PublishReport): string {
  if (!report.movedLatest && !report.movedBeta) return 'no channel feed moved'
  if (report.rollout === null) return 'every install'
  return `${report.rollout}% of installs (raise it with \`bun run release:rollout ${report.version} --percent <n>\` or the Rollout workflow)`
}

function listFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listFiles(full))
    else if (entry.isFile()) out.push(full)
  }
  return out
}

/** Upload a built site folder (docs, OAuth relay page, install scripts) to the site root. Never touches releases/. */
export async function publishSite(store: ReleaseStore, siteDir: string, log: (line: string) => void = () => {}): Promise<string[]> {
  const keys: string[] = []
  for (const file of listFiles(siteDir)) {
    const key = relative(siteDir, file).split(/[\\/]/).join('/')
    if (key.startsWith('releases/')) throw new Error(`The site folder must not contain releases/ (found ${key})`)
    await store.putFile(key, file, { contentType: contentTypeFor(key), cacheControl: CACHE_SHORT })
    keys.push(key)
  }
  log(`Uploaded ${keys.length} site files`)
  return keys
}

/**
 * Download what the site now serves for this release and compare it with what
 * was uploaded: the feeds and manifest must match byte for byte and every
 * binary must be reachable with the right size.
 */
export async function verifyPublished(siteUrl: string, release: PreparedRelease, options: { latest: boolean; beta?: boolean; edition?: NexgileEdition; rollout?: number | null; fetchImpl?: typeof fetch } = { latest: true }): Promise<void> {
  const fetchImpl = options.fetchImpl ?? fetch
  const base = siteUrl.replace(/\/+$/, '')
  const root = editionReleasesFolder(options.edition ?? 'standard')
  const folders = [`${root}/${release.version}`, ...(options.latest ? [`${root}/latest`] : []), ...(options.beta ? [`${root}/beta`] : [])]
  const problems: string[] = []
  for (const folder of folders) {
    // The channel folders carry the rollout share in their feeds; the version folder never does
    const metadata = folder === `${root}/${release.version}` ? release.metadata : channelMetadata(release, options.rollout ?? null)
    for (const file of metadata) {
      const url = `${base}/${folder}/${file.name}`
      const response = await fetchImpl(url, { cache: 'no-store' } as RequestInit)
      if (!response.ok) { problems.push(`${url}: HTTP ${response.status}`); continue }
      const body = await response.text()
      if (body !== file.content) problems.push(`${url}: content differs from what was published`)
    }
    for (const file of release.binaries) {
      const url = `${base}/${folder}/${encodeURIComponent(file.name)}`
      const response = await fetchImpl(url, { method: 'HEAD' })
      if (!response.ok) { problems.push(`${url}: HTTP ${response.status}`); continue }
      const length = Number(response.headers.get('content-length'))
      if (length && length !== file.size) problems.push(`${url}: size ${length}, expected ${file.size}`)
    }
  }
  const index = await fetchImpl(`${base}/${root}/versions.json`, { cache: 'no-store' } as RequestInit)
  if (!index.ok || !(await index.text()).includes(`"${release.version}"`)) {
    problems.push(`${base}/${root}/versions.json does not list ${release.version}`)
  }
  if (problems.length) throw new Error(`The site does not serve the release correctly:\n  ${problems.join('\n  ')}`)
}

interface CliArgs {
  artifacts?: string
  version?: string
  notes?: string
  require: string[]
  site?: string
  dryRun?: string
  verifyUrl?: string
  force: boolean
  forceLatest: boolean
  requireSignedChecksums: boolean
  channel?: ReleaseChannel
  edition: NexgileEdition
  copyTo?: string
  githubOutput?: string
  summary?: string
  rollout?: number
  rolloutStart?: number
}

export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { require: [], force: false, forceLatest: false, requireSignedChecksums: false, edition: 'standard' }
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i]!
    const [flag, inline] = raw.includes('=') ? [raw.slice(0, raw.indexOf('=')), raw.slice(raw.indexOf('=') + 1)] : [raw, undefined]
    const value = () => {
      const v = inline ?? argv[++i]
      if (v === undefined || v === '') throw new Error(`${flag} needs a value`)
      return v
    }
    switch (flag) {
      case '--artifacts': args.artifacts = value(); break
      case '--version': args.version = value().replace(/^v/, ''); break
      case '--notes': args.notes = value(); break
      case '--require': args.require = value().split(',').map(s => s.trim()).filter(Boolean); break
      case '--site': args.site = value(); break
      case '--dry-run': args.dryRun = value(); break
      case '--verify-url': args.verifyUrl = value(); break
      case '--force': args.force = true; break
      case '--force-latest': args.forceLatest = true; break
      case '--copy-to': args.copyTo = value(); break
      case '--github-output': args.githubOutput = value(); break
      case '--summary': args.summary = value(); break
      case '--require-signed-checksums': args.requireSignedChecksums = true; break
      case '--rollout': args.rollout = parseRolloutPercent(value(), '--rollout'); break
      case '--rollout-start': args.rolloutStart = parseRolloutPercent(value(), '--rollout-start'); break
      case '--channel': {
        const channel = value()
        if (channel !== 'stable' && channel !== 'beta') throw new Error('--channel must be stable or beta')
        args.channel = channel
        break
      }
      case '--edition': {
        const edition = value()
        if (edition !== 'standard' && edition !== 'taa') throw new Error('--edition must be standard or taa')
        args.edition = edition
        break
      }
      default: throw new Error(`Unknown option ${raw}`)
    }
  }
  return args
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  if (!args.artifacts) throw new Error('--artifacts <dir> is required')
  if (!existsSync(args.artifacts) || !statSync(args.artifacts).isDirectory()) throw new Error(`${args.artifacts} is not a folder`)
  const version = args.version
    ?? (JSON.parse(readFileSync(join(REPO_ROOT, 'apps', 'electron', 'package.json'), 'utf-8')) as { version: string }).version
  const siteUrl = (process.env.NEXGILE_SITE_URL || DEFAULT_NEXGILE_SITE_URL).replace(/\/+$/, '')

  let release = await prepareRelease(args.artifacts, {
    version,
    releasesUrl: `${siteUrl}/${editionReleasesFolder(args.edition)}`,
    notes: args.notes,
    require: args.require,
  })
  let signingKey: string | null = null
  if (hasLinuxSigningKey(process.env)) {
    const session = openGpgSession(process.env)
    try {
      release = addChecksumSignature(release, session)
      signingKey = session.fingerprint
      console.log(`SHA256SUMS signed with key ${session.fingerprint}`)
    } finally {
      session.close()
    }
  } else if (args.requireSignedChecksums) {
    throw new Error('--require-signed-checksums: NEXGILE_LINUX_GPG_PRIVATE_KEY is not set (docs/release.md)')
  } else {
    console.log('SHA256SUMS is not signed (NEXGILE_LINUX_GPG_PRIVATE_KEY is not set)')
  }
  // The signature the app checks every update against (DSK-15)
  const forApp = signForApp(release, process.env, { require: args.requireSignedChecksums })
  release = forApp.release
  console.log(forApp.keyId
    ? `SHA256SUMS.sig: signed for the app with update key ${forApp.keyId}`
    : 'SHA256SUMS.sig is not made (NEXGILE_UPDATE_SIGNING_KEY is not set): installed apps will refuse this release as an update')
  console.log(`Release ${version}: ${release.binaries.map(b => b.name).join(', ')}`)
  for (const [key, binary] of Object.entries(release.manifest.binaries)) {
    console.log(`  ${key}: ${binary.filename} sha256 ${binary.sha256}`)
  }

  const store: ReleaseStore = args.dryRun
    ? new DirectoryStore(resolve(args.dryRun))
    : new S3Store(s3ConfigFromEnv(process.env))
  console.log(`${args.dryRun ? 'Dry run: writing to' : 'Publishing to'} ${store.describe()}`)

  if (args.site) await publishSite(store, args.site, console.log)
  const channel = args.channel ?? defaultChannelFor(version)
  const rollout = rolloutPercentFor(channel, args)
  const result = await publishRelease(store, release, { channel, force: args.force, forceLatest: args.forceLatest, edition: args.edition, rollout, log: console.log })
  const moved = [result.movedLatest ? `${result.root}/latest/` : null, result.movedBeta ? `${result.root}/beta/` : null].filter(Boolean)
  console.log(`Published ${result.keys.length} objects to the ${args.edition} edition's ${channel} channel${moved.length ? ` (${moved.join(' and ')} now serve this release)` : ''}`)

  if (args.verifyUrl) {
    await verifyPublished(args.verifyUrl, release, { latest: result.movedLatest, beta: result.movedBeta, edition: args.edition, rollout })
    console.log(`Verified: ${args.verifyUrl} serves ${version}`)
  }

  if (args.copyTo) {
    const names = await copyRelease(release, args.copyTo)
    console.log(`Copied the ${names.length} files of ${result.root}/${version}/ to ${args.copyTo}`)
  }
  const report = publishReport(result, release, { edition: args.edition, signingKey, updateKey: forApp.keyId, dryRun: !!args.dryRun })
  if (args.summary) appendFileSync(args.summary, publishSummary(report))
  if (args.githubOutput) appendFileSync(args.githubOutput, `result=${JSON.stringify(report)}\n`)
  console.log(`result ${JSON.stringify(report)}`)
}

if (import.meta.main) {
  main().catch(error => {
    console.error(`release:publish failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
