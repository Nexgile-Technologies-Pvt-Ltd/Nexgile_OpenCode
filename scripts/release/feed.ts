/**
 * Release feed assembly (issue #5).
 *
 * Each platform build (scripts/build.ts) leaves electron-builder output in
 * apps/electron/release: the installers, their .blockmap files and one
 * electron-updater feed file (latest-mac.yml, latest.yml or latest-linux.yml).
 * The release workflow gathers the output of every build job into one folder;
 * this module turns that folder into what the Nexgile release area serves
 * (layout in packages/shared/src/nexgile-services.ts):
 *
 *   releases/<version>/   installers, blockmaps, latest*.yml, manifest.json, SHA256SUMS
 *   releases/latest/      the same files for the newest release
 *   releases/versions.json  index of published releases (Settings > install a different version)
 *
 * The macOS arm64 and x64 builds run on separate runners and each writes its own
 * latest-mac.yml; they are merged here into one feed listing both. The Windows
 * x64 and arm64 builds are merged into one latest.yml the same way (issue #88).
 * Linux has one feed per architecture, as electron-updater expects:
 * latest-linux.yml (x64) and latest-linux-arm64.yml, each listing the AppImage,
 * .deb, .rpm and .pacman. electron-updater picks the file for the running
 * architecture and package format. Every feed entry gets an `arch` field, which
 * scripts/install-app.sh and install-app.ps1 use to pick the right download
 * (electron-updater ignores it).
 *
 * The program for the terminal (apps/terminal) has no feed: `nexgile update` reads manifest.json. Its archives
 * (nexgile-<system>.tar.gz or .zip) come with a note of their version, size and checksum (nexgile-<system>.json),
 * which is checked as a feed is, and stand in the manifest as `terminal-<system>`.
 *
 * Everything here is pure or reads local files only; uploading is in publish.ts.
 */

import { createHash } from 'crypto'
import { createReadStream, readdirSync, readFileSync, statSync } from 'fs'
import { basename, join } from 'path'
import * as yaml from 'js-yaml'
import { archiveName, isSystem, manifestKey, type ArchiveNote } from '../../apps/terminal/scripts/systems'
import { compareVersions, parseVersionsIndex, type PublishedVersion } from '../../packages/shared/src/version/manifest'

export type FeedPlatform = 'darwin' | 'win32' | 'linux'

/**
 * electron-updater feed files, with the platform (and, for Linux, the single
 * architecture) each one serves. electron-updater reads latest-linux-<arch>.yml
 * on Linux except for x64, and one file for every architecture on macOS and Windows.
 */
export const FEED_FILES: Record<string, { platform: FeedPlatform; arch?: string }> = {
  'latest-mac.yml': { platform: 'darwin' },
  'latest.yml': { platform: 'win32' },
  'latest-linux.yml': { platform: 'linux', arch: 'x64' },
  'latest-linux-arm64.yml': { platform: 'linux', arch: 'arm64' },
}

/** electron-updater feed file of a Linux architecture. */
export function linuxFeedFileName(arch: string): string {
  return arch === 'x64' ? 'latest-linux.yml' : `latest-linux-${arch}.yml`
}

/** File extensions that are published next to the feeds. */
export const PUBLISHED_EXTENSIONS = ['.dmg', '.zip', '.exe', '.AppImage', '.deb', '.rpm', '.pacman', '.blockmap', '.tar.gz']

/**
 * Installers listed in manifest.json, per platform. The first is the default
 * download (key `<platform>-<arch>`); the others get `<platform>-<arch>-<format>`.
 */
const MANIFEST_INSTALLERS: Record<FeedPlatform, string[]> = {
  darwin: ['.dmg'],
  win32: ['.exe'],
  linux: ['.AppImage', '.deb', '.rpm', '.pacman'],
}

export const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

export interface FeedFile {
  url: string
  sha512: string
  size: number
  arch?: string
  [key: string]: unknown
}

export interface UpdateFeed {
  version: string
  files: FeedFile[]
  path?: string
  sha512?: string
  releaseDate?: string
  [key: string]: unknown
}

export interface ReleaseFile {
  /** File name inside the release folder. */
  name: string
  /** Local path of the file, or its content when generated here. */
  path?: string
  content?: string
  size: number
  sha256: string
}

export interface BinaryInfo {
  url: string
  sha256: string
  size: number
  filename: string
}

/** Same shape as VersionManifest in packages/shared/src/version/manifest.ts. */
export interface ReleaseManifest {
  version: string
  build_time: string
  build_timestamp: number
  notes?: string
  binaries: Record<string, BinaryInfo>
}

export interface PreparedRelease {
  version: string
  date: string
  notes?: string
  /** Installers and blockmaps (large, uploaded as files). */
  binaries: ReleaseFile[]
  /** Feeds, manifest.json and SHA256SUMS (small, generated). Uploaded after the binaries. */
  metadata: ReleaseFile[]
  manifest: ReleaseManifest
  /** Merged feeds, keyed by feed file name (latest-mac.yml, latest-linux-arm64.yml, ...). */
  feeds: Record<string, UpdateFeed>
}

export interface PrepareOptions {
  /** Version being released; every feed must carry it. */
  version: string
  /** Base URL of the release area, used for absolute URLs in manifest.json. */
  releasesUrl: string
  /** Release date (ISO). Defaults to now. */
  date?: string
  notes?: string
  /** `<platform>-<arch>` keys that must be present, e.g. darwin-arm64. */
  require?: string[]
}

/** Normalise electron-builder / OS arch names to Node's. */
export function normaliseArch(value: string): string | null {
  switch (value) {
    case 'x64':
    case 'x86_64':
    case 'amd64':
      return 'x64'
    case 'arm64':
    case 'aarch64':
      return 'arm64'
    default:
      return null
  }
}

/** Architecture encoded in an artifact name such as Nexgile-Code-arm64.dmg. */
export function archFromFileName(name: string): string | null {
  const match = /[-_.](x64|x86_64|amd64|arm64|aarch64)(?=[-_.])/i.exec(name)
  return match ? normaliseArch(match[1]!.toLowerCase()) : null
}

/** Parse and check one electron-updater feed file. */
export function parseFeed(text: string, source: string): UpdateFeed {
  const data = yaml.load(text) as Partial<UpdateFeed> | null
  if (!data || typeof data !== 'object') throw new Error(`${source}: not a YAML mapping`)
  const version = typeof data.version === 'string' ? data.version : String(data.version ?? '')
  if (!SEMVER.test(version)) throw new Error(`${source}: invalid version "${version}"`)
  if (!Array.isArray(data.files) || data.files.length === 0) throw new Error(`${source}: no files listed`)
  const files = data.files.map((file, index) => {
    if (!file || typeof file.url !== 'string' || typeof file.sha512 !== 'string' || typeof file.size !== 'number') {
      throw new Error(`${source}: files[${index}] needs url, sha512 and size`)
    }
    return { ...file }
  })
  return { ...data, version, files } as UpdateFeed
}

export function stringifyFeed(feed: UpdateFeed): string {
  return yaml.dump(feed, { lineWidth: -1, noRefs: true })
}

/**
 * Merge the feeds of one platform (macOS arm64 + x64 builds) into one.
 * Entries are keyed by url; the same url with different content is an error.
 * Zip entries come first because electron-updater installs the zip on macOS.
 */
export function mergeFeeds(feeds: UpdateFeed[], source: string): UpdateFeed {
  if (feeds.length === 0) throw new Error(`${source}: nothing to merge`)
  const version = feeds[0]!.version
  const byUrl = new Map<string, FeedFile>()
  for (const feed of feeds) {
    if (feed.version !== version) {
      throw new Error(`${source}: builds disagree on the version (${version} and ${feed.version})`)
    }
    for (const file of feed.files) {
      const existing = byUrl.get(file.url)
      if (existing && existing.sha512 !== file.sha512) {
        throw new Error(`${source}: two different builds both produced ${file.url}`)
      }
      byUrl.set(file.url, file)
    }
  }
  const files = [...byUrl.values()].sort((a, b) => {
    const rank = (f: FeedFile) => (f.url.endsWith('.zip') ? 0 : 1)
    return rank(a) - rank(b) || a.url.localeCompare(b.url)
  })
  const releaseDates = feeds.map(f => f.releaseDate).filter((d): d is string => typeof d === 'string').sort()
  const first = files[0]!
  return {
    ...feeds[0],
    version,
    files,
    path: first.url,
    sha512: first.sha512,
    ...(releaseDates.length ? { releaseDate: releaseDates[0] } : {}),
  }
}

/**
 * Add `arch` to every feed entry (from its file name; Windows defaults to x64 and
 * a Linux feed to its own architecture). A Linux feed must only list files of its
 * architecture, or electron-updater would install the wrong one.
 */
export function annotateArch(feed: UpdateFeed, platform: FeedPlatform, source: string, feedArch?: string): UpdateFeed {
  const files = feed.files.map(file => {
    const arch = archFromFileName(file.url) ?? (platform === 'win32' ? 'x64' : platform === 'linux' ? feedArch ?? null : null)
    if (!arch) throw new Error(`${source}: cannot tell the architecture of ${file.url}`)
    if (feedArch && arch !== feedArch) throw new Error(`${source} is the ${feedArch} feed but lists ${file.url} (${arch})`)
    return { ...file, arch }
  })
  return { ...feed, files }
}

export async function hashFile(path: string, algorithm: 'sha256' | 'sha512', encoding: 'hex' | 'base64'): Promise<string> {
  const hash = createHash(algorithm)
  await new Promise<void>((resolve, reject) => {
    createReadStream(path)
      .on('data', chunk => hash.update(chunk))
      .on('end', () => resolve())
      .on('error', reject)
  })
  return hash.digest(encoding)
}

function listFilesRecursive(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      // electron-builder's unpacked app folders (mac-arm64/, win-unpacked/, linux-unpacked/) are not published
      if (/^(mac|mac-arm64|mac-universal|win-unpacked|win-arm64-unpacked|linux-unpacked|linux-arm64-unpacked)$/.test(entry.name)) continue
      out.push(...listFilesRecursive(full))
    } else if (entry.isFile()) {
      out.push(full)
    }
  }
  return out
}

/** Parse and check the note beside an archive of the program for the terminal. */
export function parseTerminalNote(text: string, source: string): ArchiveNote {
  const note = JSON.parse(text) as Partial<ArchiveNote> | null
  if (!note || typeof note.version !== 'string' || !SEMVER.test(note.version)) throw new Error(`${source}: no valid version`)
  if (typeof note.system !== 'string' || !isSystem(note.system)) throw new Error(`${source}: unknown system ${JSON.stringify(note.system)}`)
  if (note.file !== archiveName(note.system)) throw new Error(`${source}: ${JSON.stringify(note.file)} is not the file of ${note.system}`)
  if (typeof note.size !== 'number' || typeof note.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(note.sha256)) throw new Error(`${source}: needs size and sha256`)
  return note as ArchiveNote
}

/** Gather feeds (keyed by feed file name), the notes of the terminal's archives and publishable binaries from a folder of build outputs (any nesting). */
export function collectArtifacts(dir: string): {
  feeds: Map<string, Array<{ feed: UpdateFeed; source: string }>>
  binaries: Map<string, string>
  terminal: Array<{ note: ArchiveNote; source: string }>
} {
  const feeds = new Map<string, Array<{ feed: UpdateFeed; source: string }>>()
  const binaries = new Map<string, string>()
  const terminal: Array<{ note: ArchiveNote; source: string }> = []
  for (const file of listFilesRecursive(dir)) {
    const name = basename(file)
    if (/^nexgile-(?:darwin|win32|linux)-[a-z0-9]+\.json$/.test(name)) {
      terminal.push({ note: parseTerminalNote(readFileSync(file, 'utf-8'), file), source: file })
      continue
    }
    if (FEED_FILES[name]) {
      const list = feeds.get(name) ?? []
      list.push({ feed: parseFeed(readFileSync(file, 'utf-8'), file), source: file })
      feeds.set(name, list)
      continue
    }
    if (!PUBLISHED_EXTENSIONS.some(ext => name.endsWith(ext))) continue
    const existing = binaries.get(name)
    if (existing && statSync(existing).size !== statSync(file).size) {
      throw new Error(`Two different files named ${name}: ${existing} and ${file}`)
    }
    binaries.set(name, file)
  }
  return { feeds, binaries, terminal }
}

/** Build the SHA256SUMS text (sha256sum format) for the given files. */
export function sha256Sums(files: ReleaseFile[]): string {
  return [...files]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(f => `${f.sha256}  ${f.name}`)
    .join('\n') + '\n'
}

/** A small generated file of a release folder (feeds, manifest.json, SHA256SUMS, signatures). */
export function generated(name: string, content: string): ReleaseFile {
  return {
    name,
    content,
    size: Buffer.byteLength(content),
    sha256: createHash('sha256').update(content).digest('hex'),
  }
}

/**
 * Validate a folder of build outputs and produce everything one release
 * folder holds. Fails when a feed lists a file that is missing or whose
 * checksum or size does not match, when the builds disagree on the version,
 * or when a required platform is missing.
 */
export async function prepareRelease(artifactsDir: string, options: PrepareOptions): Promise<PreparedRelease> {
  const { version } = options
  if (!SEMVER.test(version)) throw new Error(`Invalid release version "${version}"`)
  const date = options.date ?? new Date().toISOString()
  const releasesUrl = options.releasesUrl.replace(/\/+$/, '')

  const { feeds: rawFeeds, binaries: binaryPaths, terminal } = collectArtifacts(artifactsDir)
  if (rawFeeds.size === 0) {
    throw new Error(`No update feeds (${Object.keys(FEED_FILES).join(', ')}) found under ${artifactsDir}`)
  }

  const feeds: Record<string, UpdateFeed> = {}
  const referenced = new Set<string>()
  for (const [name, list] of [...rawFeeds].sort(([a], [b]) => a.localeCompare(b))) {
    const { platform, arch: feedArch } = FEED_FILES[name]!
    for (const { feed, source } of list) {
      if (feed.version !== version) {
        throw new Error(`${source} is for version ${feed.version}, but the release is ${version}`)
      }
    }
    const merged = annotateArch(mergeFeeds(list.map(l => l.feed), name), platform, name, feedArch)
    for (const file of merged.files) {
      const local = binaryPaths.get(file.url)
      if (!local) throw new Error(`${name} lists ${file.url}, which is not among the build outputs`)
      const size = statSync(local).size
      if (size !== file.size) throw new Error(`${file.url}: size ${size} does not match ${name} (${file.size})`)
      const sha512 = await hashFile(local, 'sha512', 'base64')
      if (sha512 !== file.sha512) throw new Error(`${file.url}: sha512 does not match ${name}`)
      referenced.add(file.url)
    }
    feeds[name] = merged
  }

  for (const { note, source } of terminal) {
    if (note.version !== version) throw new Error(`${source} is for version ${note.version}, but the release is ${version}`)
    if (!binaryPaths.has(note.file)) throw new Error(`${source} names ${note.file}, which is not among the build outputs`)
    if (referenced.has(note.file)) throw new Error(`Two builds both produced ${note.file}`)
    referenced.add(note.file)
  }

  // Publish the installers the feeds reference plus their blockmaps (used for differential updates).
  const binaries: ReleaseFile[] = []
  for (const [name, path] of [...binaryPaths].sort(([a], [b]) => a.localeCompare(b))) {
    const isBlockmapOfReferenced = name.endsWith('.blockmap') && referenced.has(name.slice(0, -'.blockmap'.length))
    if (!referenced.has(name) && !isBlockmapOfReferenced) continue
    binaries.push({ name, path, size: statSync(path).size, sha256: await hashFile(path, 'sha256', 'hex') })
  }

  const manifestBinaries: Record<string, BinaryInfo> = {}
  for (const [name, feed] of Object.entries(feeds)) {
    const { platform } = FEED_FILES[name]!
    const installers = MANIFEST_INSTALLERS[platform]
    for (const file of feed.files) {
      const index = installers.findIndex(ext => file.url.endsWith(ext))
      if (index < 0) continue
      const binary = binaries.find(b => b.name === file.url)!
      const key = index === 0 ? `${platform}-${file.arch}` : `${platform}-${file.arch}-${installers[index]!.slice(1).toLowerCase()}`
      manifestBinaries[key] = {
        url: `${releasesUrl}/${version}/${encodeURIComponent(file.url)}`,
        sha256: binary.sha256,
        size: binary.size,
        filename: file.url,
      }
    }
  }

  for (const { note, source } of terminal) {
    const binary = binaries.find(b => b.name === note.file)!
    if (binary.size !== note.size || binary.sha256 !== note.sha256) throw new Error(`${note.file}: size or sha256 does not match ${source}`)
    manifestBinaries[manifestKey(note.system)] = {
      url: `${releasesUrl}/${version}/${encodeURIComponent(note.file)}`,
      sha256: binary.sha256,
      size: binary.size,
      filename: note.file,
    }
  }

  const missing = (options.require ?? []).filter(key => !manifestBinaries[key])
  if (missing.length) {
    throw new Error(`The release is missing required builds: ${missing.join(', ')}`)
  }

  const timestamp = Date.parse(date)
  const manifest: ReleaseManifest = {
    version,
    build_time: new Date(timestamp).toISOString(),
    build_timestamp: timestamp,
    ...(options.notes ? { notes: options.notes } : {}),
    binaries: manifestBinaries,
  }

  const metadata: ReleaseFile[] = []
  for (const [name, feed] of Object.entries(feeds)) {
    metadata.push(generated(name, stringifyFeed(feed)))
  }
  metadata.push(generated('manifest.json', JSON.stringify(manifest, null, 2) + '\n'))
  metadata.push(generated('SHA256SUMS', sha256Sums(binaries)))

  return { version, date, notes: options.notes, binaries, metadata, manifest, feeds }
}

/** Add (or replace) a release in a versions.json document. Returns the new document, newest first. */
export function addToVersionsIndex(existing: unknown, entry: PublishedVersion): { versions: PublishedVersion[] } {
  const others = parseVersionsIndex(existing).filter(v => v.version !== entry.version)
  return { versions: parseVersionsIndex([...others, entry]) }
}

/** True when `version` is newer than (or equal to) every release in the index. */
export function isNewestRelease(index: unknown, version: string): boolean {
  return parseVersionsIndex(index).every(v => compareVersions(version, v.version) >= 0)
}

/**
 * The share of installs a feed offers its release to (DSK-05): electron-updater offers it only when the install's
 * random ID (`<userData>/.updaterId`) falls inside `stagingPercentage`. null = the field is absent, so every install.
 * A value electron-updater cannot read (it uses parseInt) also reaches every install.
 */
export function stagingPercentageOf(feed: UpdateFeed): number | null {
  const raw = feed.stagingPercentage
  if (raw === undefined || raw === null) return null
  const value = Number.parseInt(String(raw), 10)
  return Number.isNaN(value) ? null : value
}

/**
 * The feed with `stagingPercentage` set, or removed for null or 100: at 100 electron-updater would still leave out the
 * one install whose ID reads exactly 1 (`percentage < stagingPercentage`), so "everyone" is no field at all.
 */
export function setStagingPercentage(feed: UpdateFeed, percent: number | null): UpdateFeed {
  const next: UpdateFeed = { ...feed }
  delete next.stagingPercentage
  if (percent !== null && percent < 100) next.stagingPercentage = percent
  return next
}
