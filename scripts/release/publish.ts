/**
 * Publish a release to the Nexgile update feed (issue #5, feed from issue #1).
 *
 *   bun run release:publish --artifacts <dir> [--version X.Y.Z] [--notes "..."]
 *       [--require darwin-arm64,darwin-x64,win32-x64,linux-x64]
 *       [--site <dir>] [--dry-run <outDir>] [--verify-url <siteUrl>] [--force]
 *
 * --artifacts  Folder holding the electron-builder output of every build job
 *              (any nesting). See feed.ts for what is checked.
 * --version    Defaults to the version in apps/electron/package.json.
 * --site       Also upload a built site folder (bun run site:build) to the site root.
 * --dry-run    Write to a local folder laid out like the bucket instead of uploading.
 * --verify-url Afterwards, download the published feeds from this site and
 *              check them against what was uploaded.
 * --force      Re-publish a version that is already listed in versions.json.
 * --require-signed-checksums
 *              Fail unless SHA256SUMS can be signed (NEXGILE_LINUX_GPG_PRIVATE_KEY).
 *
 * With NEXGILE_LINUX_GPG_PRIVATE_KEY set (issue #88), SHA256SUMS.asc (a detached
 * OpenPGP signature of SHA256SUMS) and nexgile-code-release-key.asc (the public
 * key) are published in the release folder; see scripts/release/linux-signing.ts.
 *
 * Upload order keeps clients consistent: binaries before the feeds that point at
 * them, the version folder before releases/latest/, and versions.json last.
 * releases/latest/ only moves when this is the newest release.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join, relative, resolve } from 'path'
import {
  addToVersionsIndex,
  generated,
  isNewestRelease,
  prepareRelease,
  type PreparedRelease,
  type ReleaseFile,
} from './feed'
import { detachedSignature, exportPublicKey, hasLinuxSigningKey, openGpgSession, type GpgSession } from './linux-signing'
import { DirectoryStore, S3Store, s3ConfigFromEnv, type PutOptions, type ReleaseStore } from './store'
import { DEFAULT_NEXGILE_SITE_URL } from '../../packages/shared/src/nexgile-services'
import { parseVersionsIndex } from '../../packages/shared/src/version/manifest'

const REPO_ROOT = resolve(import.meta.dir, '..', '..')

const CACHE_IMMUTABLE = 'public, max-age=31536000, immutable'
const CACHE_SHORT = 'public, max-age=300'
const CACHE_NONE = 'no-cache'

export function contentTypeFor(name: string): string {
  if (name.endsWith('.yml') || name.endsWith('.yaml')) return 'text/yaml; charset=utf-8'
  if (name.endsWith('.json')) return 'application/json; charset=utf-8'
  if (name.endsWith('.html')) return 'text/html; charset=utf-8'
  if (name.endsWith('.css')) return 'text/css; charset=utf-8'
  if (name.endsWith('.js')) return 'text/javascript; charset=utf-8'
  if (name.endsWith('.sh') || name.endsWith('.ps1') || name === 'SHA256SUMS' || name.endsWith('.txt')) return 'text/plain; charset=utf-8'
  if (name.endsWith('.svg')) return 'image/svg+xml'
  if (name.endsWith('.png')) return 'image/png'
  if (name.endsWith('.dmg')) return 'application/x-apple-diskimage'
  if (name.endsWith('.zip')) return 'application/zip'
  if (name.endsWith('.exe')) return 'application/vnd.microsoft.portable-executable'
  if (name.endsWith('.deb')) return 'application/vnd.debian.binary-package'
  if (name.endsWith('.rpm')) return 'application/x-rpm'
  if (name.endsWith('.asc')) return 'application/pgp-signature'
  return 'application/octet-stream'
}

export interface PublishOptions {
  /** Move releases/latest/ even if a newer version is already published. */
  forceLatest?: boolean
  /** Re-publish an already published version. */
  force?: boolean
  log?: (line: string) => void
}

export interface PublishResult {
  version: string
  movedLatest: boolean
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

  const indexText = await store.read('releases/versions.json')
  let index: unknown = { versions: [] }
  if (indexText) {
    try {
      index = JSON.parse(indexText)
    } catch {
      throw new Error('releases/versions.json on the release host is not valid JSON; fix it before publishing')
    }
  }
  const alreadyListed = parseVersionsIndex(index).some(v => v.version === version)
  if (!options.force && (alreadyListed || await store.exists(`releases/${version}/manifest.json`))) {
    throw new Error(`Version ${version} is already published. Bump the version, or pass --force to replace it.`)
  }

  // 1. The version folder: binaries, then the metadata that points at them.
  log(`Uploading ${release.binaries.length} files to releases/${version}/`)
  for (const file of release.binaries) {
    await put(store, `releases/${version}/${file.name}`, file, { contentType: contentTypeFor(file.name), cacheControl: CACHE_IMMUTABLE }, keys)
    log(`  ${file.name} (${(file.size / 1024 / 1024).toFixed(1)} MB)`)
  }
  for (const file of release.metadata) {
    await put(store, `releases/${version}/${file.name}`, file, { contentType: contentTypeFor(file.name), cacheControl: CACHE_SHORT }, keys)
  }

  // 2. releases/latest/, only for the newest release.
  const movedLatest = options.forceLatest || isNewestRelease(index, version)
  if (movedLatest) {
    log('Updating releases/latest/')
    for (const file of release.binaries) {
      const options: PutOptions = { contentType: contentTypeFor(file.name), cacheControl: CACHE_SHORT }
      await store.copy(`releases/${version}/${file.name}`, `releases/latest/${file.name}`, options)
      keys.push(`releases/latest/${file.name}`)
    }
    for (const file of release.metadata) {
      await put(store, `releases/latest/${file.name}`, file, { contentType: contentTypeFor(file.name), cacheControl: CACHE_NONE }, keys)
    }
  } else {
    log(`A newer release is already published; releases/latest/ stays as it is`)
  }

  // 3. The index of releases, last.
  const nextIndex = addToVersionsIndex(index, {
    version,
    date: release.date.slice(0, 10),
    ...(release.notes ? { notes: release.notes } : {}),
  })
  await store.putText('releases/versions.json', JSON.stringify(nextIndex, null, 2) + '\n', { contentType: contentTypeFor('versions.json'), cacheControl: CACHE_NONE })
  keys.push('releases/versions.json')

  return { version, movedLatest, keys }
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
export async function verifyPublished(siteUrl: string, release: PreparedRelease, options: { latest: boolean; fetchImpl?: typeof fetch } = { latest: true }): Promise<void> {
  const fetchImpl = options.fetchImpl ?? fetch
  const base = siteUrl.replace(/\/+$/, '')
  const folders = [`releases/${release.version}`, ...(options.latest ? ['releases/latest'] : [])]
  const problems: string[] = []
  for (const folder of folders) {
    for (const file of release.metadata) {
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
  const index = await fetchImpl(`${base}/releases/versions.json`, { cache: 'no-store' } as RequestInit)
  if (!index.ok || !(await index.text()).includes(`"${release.version}"`)) {
    problems.push(`${base}/releases/versions.json does not list ${release.version}`)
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
}

export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { require: [], force: false, forceLatest: false, requireSignedChecksums: false }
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
      case '--require-signed-checksums': args.requireSignedChecksums = true; break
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
    releasesUrl: `${siteUrl}/releases`,
    notes: args.notes,
    require: args.require,
  })
  if (hasLinuxSigningKey(process.env)) {
    const session = openGpgSession(process.env)
    try {
      release = addChecksumSignature(release, session)
      console.log(`SHA256SUMS signed with key ${session.fingerprint}`)
    } finally {
      session.close()
    }
  } else if (args.requireSignedChecksums) {
    throw new Error('--require-signed-checksums: NEXGILE_LINUX_GPG_PRIVATE_KEY is not set (docs/release.md)')
  } else {
    console.log('SHA256SUMS is not signed (NEXGILE_LINUX_GPG_PRIVATE_KEY is not set)')
  }
  console.log(`Release ${version}: ${release.binaries.map(b => b.name).join(', ')}`)
  for (const [key, binary] of Object.entries(release.manifest.binaries)) {
    console.log(`  ${key}: ${binary.filename} sha256 ${binary.sha256}`)
  }

  const store: ReleaseStore = args.dryRun
    ? new DirectoryStore(resolve(args.dryRun))
    : new S3Store(s3ConfigFromEnv(process.env))
  console.log(`${args.dryRun ? 'Dry run: writing to' : 'Publishing to'} ${store.describe()}`)

  if (args.site) await publishSite(store, args.site, console.log)
  const result = await publishRelease(store, release, { force: args.force, forceLatest: args.forceLatest, log: console.log })
  console.log(`Published ${result.keys.length} objects${result.movedLatest ? ' (releases/latest/ now serves this release)' : ''}`)

  if (args.verifyUrl) {
    await verifyPublished(args.verifyUrl, release, { latest: result.movedLatest })
    console.log(`Verified: ${args.verifyUrl} serves ${version}`)
  }
}

if (import.meta.main) {
  main().catch(error => {
    console.error(`release:publish failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
