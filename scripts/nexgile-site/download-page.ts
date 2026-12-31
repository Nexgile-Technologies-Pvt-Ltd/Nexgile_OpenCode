/**
 * Script of the download page (code.nexgile.com/download/, DSK-09). Bundled into `download/download.js` by
 * scripts/build-nexgile-site.ts; the page's Content-Security-Policy allows only scripts, styles and requests
 * from the site itself.
 *
 * The page is built with the files of one version as a plain list, which is all it shows without JavaScript.
 * This script reads the newest list, `/releases/latest/manifest.json` (before the first stable release that
 * answers 404, or 403 from a host that does not list its files, and the page reads `/releases/beta/` instead,
 * saying these are release candidates), replaces the plain list, and offers the files for the visitor's system
 * first. When no list can be loaded it keeps the plain list and says so.
 *
 * Markup is built with createElement and textContent only, never innerHTML, and a file is linked only by a plain
 * name in its own folder (download-picker.ts), so nothing in a manifest can add markup or point elsewhere.
 */
import {
  MAC_HINT,
  PICK_MESSAGES,
  SEMVER,
  formatSize,
  isReleaseFolder,
  groupName,
  pickInstallers,
  releaseFileHref,
  type DownloadGroup,
  type InstallerEntry,
  type ManifestLike,
  type VisitorSystem,
} from './download-picker.ts'

interface UserAgentData {
  platform?: string
  mobile?: boolean
  getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string; bitness?: string }>
}

export const LOAD_FAILED = (version: string) => `Could not load the newest list; showing the files of ${version}.`
export const RELEASE_CANDIDATE_NOTE = 'No stable release is published yet. These are release-candidate builds, for trying out before the first stable release.'

async function visitorSystem(): Promise<VisitorSystem> {
  const uaData = (navigator as Navigator & { userAgentData?: UserAgentData }).userAgentData
  const system: VisitorSystem = {
    userAgent: navigator.userAgent,
    platform: uaData?.platform || navigator.platform,
    mobile: uaData?.mobile,
  }
  try {
    const values = await uaData?.getHighEntropyValues?.(['architecture', 'bitness'])
    if (values) {
      system.architecture = values.architecture
      system.bitness = values.bitness
    }
  } catch {
    // Some browsers refuse high-entropy hints; the user agent string is used instead
  }
  return system
}

async function fetchManifest(folder: 'latest' | 'beta'): Promise<{ status: number; manifest?: ManifestLike }> {
  const response = await fetch(`/releases/${folder}/manifest.json`, { cache: 'no-cache', credentials: 'same-origin', redirect: 'error' })
  if (!response.ok) return { status: response.status }
  const manifest = await response.json() as unknown
  return { status: response.status, manifest: typeof manifest === 'object' && manifest !== null ? manifest as ManifestLike : {} }
}

/** The newest list: stable, else (no stable release yet) the beta channel's. Null when neither loads. */
export async function loadNewestList(): Promise<{ manifest: ManifestLike; folder: 'latest' | 'beta' } | null> {
  try {
    const latest = await fetchManifest('latest')
    if (latest.manifest) return { manifest: latest.manifest, folder: 'latest' }
    if (latest.status !== 404 && latest.status !== 403) return null
    const beta = await fetchManifest('beta')
    if (beta.manifest) return { manifest: beta.manifest, folder: 'beta' }
  } catch {
    // Offline, blocked, or not JSON: keep the list the page was built with
  }
  return null
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (className) node.className = className
  return node
}

/** One row of the full list, the same markup the site build writes (build-nexgile-site.ts `fileItemHtml`). */
export function fileItem(entry: InstallerEntry, folder: string): HTMLLIElement {
  const item = element('li', undefined, 'file')
  item.dataset.key = entry.key
  item.dataset.filename = entry.filename
  if (entry.size !== undefined) item.dataset.size = String(entry.size)
  if (entry.sha256) item.dataset.sha256 = entry.sha256
  item.append(element('span', entry.label, 'label'), ' ')
  const link = element('a', entry.filename)
  link.href = releaseFileHref(folder, entry.filename)
  item.append(link)
  if (entry.size !== undefined) item.append(' ', element('span', formatSize(entry.size), 'size'))
  if (entry.sha256) {
    const sha = element('span', 'SHA-256 ', 'sha')
    sha.append(element('code', entry.sha256))
    item.append(' ', sha)
  }
  return item
}

/** The full list, in its groups. */
export function fileList(entries: InstallerEntry[], folder: string): DocumentFragment {
  const fragment = document.createDocumentFragment()
  const groups = new Map<DownloadGroup | undefined, InstallerEntry[]>()
  for (const entry of entries) groups.set(entry.group, [...(groups.get(entry.group) ?? []), entry])
  for (const [name, group] of groups) {
    fragment.append(element('h3', groupName(name)))
    const list = element('ul', undefined, 'files')
    for (const entry of group) list.append(fileItem(entry, folder))
    fragment.append(list)
  }
  return fragment
}

/** The entries of the plain list the page was built with, read back from its data attributes. */
export function builtManifest(list: Element): ManifestLike {
  const binaries: Record<string, unknown> = {}
  for (const item of Array.from(list.querySelectorAll<HTMLElement>('li[data-key]'))) {
    const { key, filename, size, sha256 } = item.dataset
    if (!key) continue
    binaries[key] = { filename, ...(size ? { size: Number(size) } : {}), ...(sha256 ? { sha256 } : {}) }
  }
  return { binaries }
}

function showRecommended(section: HTMLElement, entries: InstallerEntry[], folder: string, message: string | undefined, macHint: boolean): void {
  section.replaceChildren()
  section.append(element('h2', 'For your computer'))
  if (message) section.append(element('p', message, 'note'))
  if (entries.length > 0) {
    const list = element('ul', undefined, 'recommended')
    for (const entry of entries) {
      const item = element('li')
      const link = element('a', `Download for ${entry.label}`, 'button')
      link.href = releaseFileHref(folder, entry.filename)
      item.append(link)
      const details = [entry.filename, entry.size !== undefined ? formatSize(entry.size) : ''].filter(Boolean).join(', ')
      item.append(' ', element('span', details, 'details'))
      list.append(item)
    }
    section.append(list)
  }
  if (macHint) section.append(element('p', MAC_HINT, 'hint'))
  section.hidden = false
}

function pointChecksumLinks(folder: string): void {
  for (const link of Array.from(document.querySelectorAll<HTMLAnchorElement>('a[data-release-file]'))) {
    const name = link.dataset.releaseFile
    if (name) link.href = releaseFileHref(folder, name)
  }
}

export async function run(): Promise<void> {
  const root = document.getElementById('download')
  const list = document.getElementById('download-list')
  const status = document.getElementById('download-status')
  const recommended = document.getElementById('recommended')
  if (!root || !list || !status || !recommended) return
  const builtVersion = root.dataset.version ?? ''
  const builtFolder = root.dataset.folder ?? ''
  const [system, newest] = await Promise.all([visitorSystem(), loadNewestList()])

  if (newest) {
    const pick = pickInstallers(system, newest.manifest)
    if (pick.all.length > 0) {
      const version = typeof newest.manifest.version === 'string' && SEMVER.test(newest.manifest.version) ? newest.manifest.version : null
      list.replaceChildren(fileList(pick.all, newest.folder))
      pointChecksumLinks(newest.folder)
      // A release from before there was one has no program for the terminal, so its script would find nothing
      const terminal = document.getElementById('terminal-program')
      if (terminal) terminal.hidden = !pick.all.some(entry => entry.group === 'terminal')
      status.replaceChildren()
      if (newest.folder === 'beta') status.append(element('strong', RELEASE_CANDIDATE_NOTE), ' ')
      if (version) status.append(`Version ${version}.`)
      root.dataset.folder = newest.folder
      root.dataset.loaded = 'true'
      showRecommended(recommended, pick.recommended, newest.folder, pick.message ? PICK_MESSAGES[pick.message] : undefined, pick.macHint)
      return
    }
  }

  // No list could be loaded (or it held no file the page may link): keep the built one and say so
  status.textContent = LOAD_FAILED(builtVersion)
  root.dataset.loaded = 'false'
  if (!isReleaseFolder(builtFolder)) return
  const pick = pickInstallers(system, builtManifest(list))
  showRecommended(recommended, pick.recommended, builtFolder, pick.message ? PICK_MESSAGES[pick.message] : undefined, pick.macHint)
}

if (typeof document !== 'undefined') void run()
