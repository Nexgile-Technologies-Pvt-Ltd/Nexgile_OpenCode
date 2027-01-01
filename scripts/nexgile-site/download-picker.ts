/**
 * Which installers the download page (code.nexgile.com/download/) offers, for the page script
 * (download-page.ts) and the site build (build-nexgile-site.ts) alike (DSK-09). Pure: no DOM, no Node.
 *
 * A release's `manifest.json` (scripts/release/feed.ts) lists each platform's main installer as
 * `<platform>-<arch>` (`darwin-arm64`, `win32-x64`, `linux-x64` = the AppImage) and the other Linux packages as
 * `linux-<arch>-deb`, `-rpm` and `-pacman`; the program for the terminal as `terminal-<platform>-<arch>`, a group of
 * its own that is never offered first. The page links a file only by its name, and only when the name is
 * a plain file name (`isSafeFileName`), as a relative path in the folder the list came from, so a changed
 * manifest can neither inject markup nor send people to another host. Its `url` field is never used.
 */

export type DownloadOs = 'macos' | 'windows' | 'linux'
export type DownloadArch = 'x64' | 'arm64'
/** The page's groups: the app for each system, then the program for the terminal */
export type DownloadGroup = DownloadOs | 'terminal'

/** One file the page can offer. */
export interface InstallerEntry {
  /** The manifest key, e.g. `linux-x64-deb` */
  key: string
  filename: string
  /** Bytes, when the manifest gives a whole number */
  size?: number
  /** SHA-256 in hex, when the manifest gives one */
  sha256?: string
  /** The app's system. Absent for the program for the terminal and for a key the page does not know */
  os?: DownloadOs
  /** Absent for a key the page does not know (listed under "Other files") */
  group?: DownloadGroup
  arch?: DownloadArch
  /** `dmg`, `exe`, `AppImage`, `deb`, `rpm`, `pacman`, or the file's extension for other keys */
  format: string
  /** What the page calls it, e.g. "Linux x64, .deb (Ubuntu, Debian)" */
  label: string
}

/** What the browser says about the visitor's computer. Every field may be missing. */
export interface VisitorSystem {
  /** `navigator.userAgentData.platform` ("Windows", "macOS", "Linux"), else `navigator.platform` ("Win32", "MacIntel", "Linux x86_64") */
  platform?: string
  /** `navigator.userAgentData` high-entropy `architecture` ("x86", "arm") */
  architecture?: string
  /** `navigator.userAgentData` high-entropy `bitness` ("64", "32") */
  bitness?: string
  /** `navigator.userAgentData.mobile` */
  mobile?: boolean
  userAgent?: string
}

export interface DetectedSystem {
  os: DownloadOs
  /** Absent when the browser does not say (macOS: it cannot tell Apple silicon from Intel reliably) */
  arch?: DownloadArch
  /** A processor no build is made for (32-bit x86 or ARM) */
  unsupportedArch?: string
}

export type PickMessage =
  /** The list has no file for the visitor's system */
  | 'missing'
  /** The visitor's processor has no build (32-bit) */
  | 'unsupported'
  /** The page cannot tell the visitor's system: nothing is preselected */
  | 'unknown'

export interface InstallerPick {
  detected: DetectedSystem | null
  /** The files for the visitor's system, best first; empty when nothing fits */
  recommended: InstallerEntry[]
  /** Every file the list may link, in the page's order */
  all: InstallerEntry[]
  /** Keys left out because their entry is not a plain file name or is malformed */
  skipped: string[]
  message?: PickMessage
  /** Show the one line on telling Apple silicon from Intel */
  macHint: boolean
}

/** A manifest entry as it comes from the network: nothing in it is trusted. */
export interface ManifestLike {
  version?: unknown
  binaries?: unknown
}

const SAFE_FILE_NAME = /^[A-Za-z0-9._-]+$/
const SHA256 = /^[0-9a-f]{64}$/i
export const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

/** A plain file name: letters, digits, `.`, `_` and `-` only, not only dots, at most 255 characters. */
export function isSafeFileName(name: unknown): name is string {
  return typeof name === 'string' && name.length <= 255 && SAFE_FILE_NAME.test(name) && !/^\.+$/.test(name)
}

/** A release folder the page reads: `latest`, `beta` or a version (`0.16.0`, `0.16.0-rc.1`). */
export function isReleaseFolder(folder: string): boolean {
  return folder === 'latest' || folder === 'beta' || SEMVER.test(folder)
}

/** The relative link to a file of a release folder: `/releases/<folder>/<name>`. Throws on an unsafe name. */
export function releaseFileHref(folder: string, filename: string): string {
  if (!isReleaseFolder(folder)) throw new Error(`Not a release folder: ${JSON.stringify(folder)}`)
  if (!isSafeFileName(filename)) throw new Error(`Not a plain file name: ${JSON.stringify(filename)}`)
  return `/releases/${folder}/${filename}`
}

const KEY = /^(darwin|win32|linux)-(x64|arm64)(?:-(deb|rpm|pacman))?$/
const TERMINAL_KEY = /^terminal-(darwin|win32|linux)-(x64|arm64)$/
const OS_OF: Record<string, DownloadOs> = { darwin: 'macos', win32: 'windows', linux: 'linux' }
const OS_ORDER: DownloadOs[] = ['macos', 'windows', 'linux']
/** macOS lists Apple silicon first; Windows and Linux list x64 first (the common case). */
const ARCH_ORDER: Record<DownloadOs, DownloadArch[]> = { macos: ['arm64', 'x64'], windows: ['x64', 'arm64'], linux: ['x64', 'arm64'] }
const LINUX_FORMAT_ORDER = ['AppImage', 'deb', 'rpm', 'pacman']
const GROUP_NAME: Record<DownloadGroup, string> = { macos: 'macOS', windows: 'Windows', linux: 'Linux', terminal: 'The program for the terminal' }
const LINUX_FORMAT_LABEL: Record<string, string> = {
  AppImage: '.AppImage (any distribution)',
  deb: '.deb (Ubuntu, Debian, Linux Mint)',
  rpm: '.rpm (Fedora, RHEL, openSUSE)',
  pacman: '.pacman (Arch Linux)',
}

/** The page's name for a file of a known key. */
export function installerLabel(os: DownloadOs, arch: DownloadArch, format: string): string {
  if (os === 'macos') return arch === 'arm64' ? 'macOS, Apple silicon (.dmg)' : 'macOS, Intel (.dmg)'
  if (os === 'windows') return arch === 'arm64' ? 'Windows on Arm (.exe)' : 'Windows x64 (.exe)'
  return `Linux ${arch}, ${LINUX_FORMAT_LABEL[format] ?? `.${format}`}`
}

/** The page's name for an archive of the program for the terminal. */
export function terminalLabel(os: DownloadOs, arch: DownloadArch): string {
  if (os === 'macos') return arch === 'arm64' ? 'macOS, Apple silicon (.tar.gz)' : 'macOS, Intel (.tar.gz)'
  if (os === 'windows') return arch === 'arm64' ? 'Windows on Arm (.zip)' : 'Windows x64 (.zip)'
  return `Linux ${arch} (.tar.gz)`
}

/** The manifest's entries the page may link, in the page's order, and the keys it left out. */
export function installerEntries(manifest: ManifestLike | null | undefined): { entries: InstallerEntry[]; skipped: string[] } {
  const binaries = manifest && typeof manifest.binaries === 'object' && manifest.binaries !== null && !Array.isArray(manifest.binaries)
    ? manifest.binaries as Record<string, unknown>
    : {}
  const entries: InstallerEntry[] = []
  const skipped: string[] = []
  for (const [key, value] of Object.entries(binaries)) {
    const info = typeof value === 'object' && value !== null ? value as Record<string, unknown> : null
    const filename = info?.filename
    if (!info || !isSafeFileName(filename)) {
      skipped.push(key)
      continue
    }
    const size = typeof info.size === 'number' && Number.isSafeInteger(info.size) && info.size >= 0 ? info.size : undefined
    const sha256 = typeof info.sha256 === 'string' && SHA256.test(info.sha256) ? info.sha256.toLowerCase() : undefined
    const match = KEY.exec(key)
    const terminal = TERMINAL_KEY.exec(key)
    if (terminal) {
      const os = OS_OF[terminal[1]!]!
      const arch = terminal[2] as DownloadArch
      entries.push({ key, filename, size, sha256, arch, group: 'terminal', format: os === 'windows' ? 'zip' : 'tar.gz', label: terminalLabel(os, arch) })
    } else if (match) {
      const os = OS_OF[match[1]!]!
      const arch = match[2] as DownloadArch
      const format = match[3] ?? (os === 'macos' ? 'dmg' : os === 'windows' ? 'exe' : 'AppImage')
      entries.push({ key, filename, size, sha256, os, group: os, arch, format, label: installerLabel(os, arch, format) })
    } else {
      const dot = filename.lastIndexOf('.')
      entries.push({ key, filename, size, sha256, format: dot > 0 ? filename.slice(dot + 1) : '', label: filename })
    }
  }
  return { entries: entries.sort(compareEntries), skipped: skipped.sort() }
}

function rank(entry: InstallerEntry): number[] {
  const terminal = TERMINAL_KEY.exec(entry.key)
  if (terminal) {
    const os = OS_OF[terminal[1]!]!
    return [OS_ORDER.length, OS_ORDER.indexOf(os), ARCH_ORDER[os].indexOf(terminal[2] as DownloadArch)]
  }
  if (!entry.os || !entry.arch) return [OS_ORDER.length + 1, 0, 0]
  const format = entry.os === 'linux' ? LINUX_FORMAT_ORDER.indexOf(entry.format) : 0
  return [OS_ORDER.indexOf(entry.os), ARCH_ORDER[entry.os].indexOf(entry.arch), format < 0 ? LINUX_FORMAT_ORDER.length : format]
}

function compareEntries(a: InstallerEntry, b: InstallerEntry): number {
  const ra = rank(a)
  const rb = rank(b)
  for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i]! - rb[i]!
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
}

/** The visitor's OS and processor, as far as the browser tells; null for phones, tablets, ChromeOS and the rest. */
export function detectSystem(system: VisitorSystem): DetectedSystem | null {
  const ua = system.userAgent ?? ''
  // Phones and tablets have no build; ChromeOS reports "Linux x86_64" as its platform, but is not a Linux desktop
  if (system.mobile || /Android|iPhone|iPad|iPod|Mobile|CrOS/i.test(ua)) return null
  const platform = (system.platform ?? '').trim()
  let os: DownloadOs | null = null
  if (/^(Windows|Win32|Win64)$/i.test(platform)) os = 'windows'
  else if (/^(macOS|MacIntel|MacPPC|Macintosh)$/i.test(platform)) os = 'macos'
  else if (/^Linux/i.test(platform)) os = 'linux'
  else if (!platform || platform === 'Unknown') {
    if (/Windows NT/.test(ua)) os = 'windows'
    else if (/Macintosh|Mac OS X/.test(ua)) os = 'macos'
    else if (/Linux/.test(ua)) os = 'linux'
  }
  if (!os) return null

  // The browser's own answer first; it is the only one that tells Windows on Arm from x64.
  const architecture = (system.architecture ?? '').toLowerCase()
  const bitness = system.bitness ?? ''
  if (architecture === 'arm' || architecture === 'x86') {
    if (bitness === '32') return os === 'macos' ? { os } : { os, unsupportedArch: architecture === 'arm' ? 'arm (32-bit)' : 'x86 (32-bit)' }
    if (os === 'macos') return { os }
    return { os, arch: architecture === 'arm' ? 'arm64' : 'x64' }
  }
  if (os === 'macos') return { os }

  const text = `${platform} ${ua}`
  if (/aarch64|arm64|armv8/i.test(text)) return { os, arch: 'arm64' }
  if (/x86_64|x86-64|amd64|Win64|WOW64|\bx64\b/i.test(text)) return { os, arch: 'x64' }
  if (/armv7|armv6|armhf|\barm\b/i.test(text)) return { os, unsupportedArch: 'arm (32-bit)' }
  if (/i[3-6]86/i.test(text)) return { os, unsupportedArch: 'x86 (32-bit)' }
  // Windows browsers that hide the processor: x64 also runs on Windows on Arm (emulated)
  return os === 'windows' ? { os, arch: 'x64' } : { os }
}

/**
 * The files to offer a visitor: those of their system first (both macOS files, Apple silicon first; every
 * Linux package of their processor, the AppImage first), then the whole list. Nothing is preselected for a
 * system the page cannot tell, and a list without the visitor's file says so.
 */
export function pickInstallers(system: VisitorSystem, manifest: ManifestLike | null | undefined): InstallerPick {
  const { entries, skipped } = installerEntries(manifest)
  const detected = detectSystem(system)
  const base = { detected, all: entries, skipped, macHint: false }
  if (!detected) return { ...base, recommended: [], message: 'unknown' }
  if (detected.unsupportedArch) return { ...base, recommended: [], message: 'unsupported' }

  let recommended: InstallerEntry[]
  if (detected.os === 'macos') {
    recommended = entries.filter(entry => entry.os === 'macos' && entry.format === 'dmg')
  } else if (detected.os === 'windows') {
    recommended = entries.filter(entry => entry.os === 'windows' && entry.arch === detected.arch && entry.format === 'exe')
  } else {
    const arch = detected.arch ?? 'x64'
    recommended = entries.filter(entry => entry.os === 'linux' && entry.arch === arch)
  }
  const macHint = detected.os === 'macos' && recommended.length > 0
  if (recommended.length === 0) return { ...base, recommended, message: 'missing' }
  return { ...base, recommended, macHint }
}

/** A file size for people: "391 MB", "1.2 GB", "840 KB". */
export function formatSize(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`
  if (bytes >= 1e3) return `${Math.round(bytes / 1e3)} KB`
  return `${bytes} bytes`
}

/** The page's heading for one group of the full list. */
export function groupName(group: DownloadGroup | undefined): string {
  return group ? GROUP_NAME[group] : 'Other files'
}

/** The words of each message, shared by the page and its tests. */
export const PICK_MESSAGES: Record<PickMessage, string> = {
  missing: 'This list has no installer for your system. Pick a file from the full list below, or check the supported systems in the install guide.',
  unsupported: 'Nexgile Code is built for 64-bit processors (x64 and arm64) only. The full list is below.',
  unknown: 'Pick the file for your computer from the list below.',
}

/** The one line on telling the two macOS files apart. */
export const MAC_HINT = 'To tell which Mac you have, open the Apple menu > About This Mac: "Chip" means Apple silicon, "Processor" means Intel.'
