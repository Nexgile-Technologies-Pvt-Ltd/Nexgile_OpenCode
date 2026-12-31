/**
 * The download page (`download/index.html`, `download/download.css`) and the site's root page (`index.html`)
 * of code.nexgile.com (DSK-09), written by scripts/build-nexgile-site.ts. The page's script is
 * download-page.ts, bundled as `download/download.js`.
 *
 * The page works without JavaScript: it is built with the files of one version as a plain list, linked as
 * `/releases/<version>/<name>`. The script then shows the newest list instead (download-page.ts).
 */
import { archiveName, manifestKey, SYSTEMS, type System } from '../../apps/terminal/scripts/systems.ts'
import { terminalInstallCommand } from '../../packages/shared/src/nexgile-services.ts'
import { requiredBuildsFor, requiredTerminalBuildsFor } from '../release/matrix.ts'
import { RELEASE_KEY_FILE_NAME } from '../release/release-key.ts'
import {
  SEMVER,
  formatSize,
  installerEntries,
  groupName,
  releaseFileHref,
  type DownloadGroup,
  type InstallerEntry,
  type ManifestLike,
} from './download-picker.ts'

/** The page's Content-Security-Policy: its own script, style and requests, nothing else. */
export const DOWNLOAD_PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'"

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const TERMINAL_FILES = new Map(Object.keys(SYSTEMS).map(system => [manifestKey(system as System), archiveName(system as System)]))

/**
 * The installer a manifest key stands for, as electron-builder names it (`artifactName` in
 * apps/electron/electron-builder.yml and scripts/build/linux.ts): `Nexgile-Code-<arch>.<ext>`.
 */
export function installerFileName(key: string): string {
  const terminal = TERMINAL_FILES.get(key)
  if (terminal) return terminal
  const match = /^(darwin|win32|linux)-(x64|arm64)(?:-(deb|rpm|pacman))?$/.exec(key)
  if (!match) throw new Error(`Unknown manifest key: ${key}`)
  const [, platform, arch, format] = match
  const ext = format ?? (platform === 'darwin' ? 'dmg' : platform === 'win32' ? 'exe' : 'AppImage')
  return `Nexgile-Code-${arch}.${ext}`
}

/** The manifest a release of `version` has, without sizes: every key a release must hold (scripts/release/matrix.ts). */
export function expectedManifest(version: string): ManifestLike {
  const binaries: Record<string, { filename: string }> = {}
  for (const key of [...requiredBuildsFor('all'), ...requiredTerminalBuildsFor('all')]) binaries[key] = { filename: installerFileName(key) }
  return { version, binaries }
}

export interface DownloadPageOptions {
  /** The version the page is built for (named when the newest list cannot be loaded) */
  version: string
  /** The files of that version; sizes and checksums are shown when it has them */
  manifest: ManifestLike
  /** The key's fingerprint, or the sentence saying it is not published yet (scripts/release/release-key.ts) */
  releaseKey: { fingerprint: string } | { notMade: string }
}

/** One row of the plain list; the same markup download-page.ts `fileItem` builds. */
export function fileItemHtml(entry: InstallerEntry, folder: string): string {
  const data = [
    `data-key="${escapeHtml(entry.key)}"`,
    `data-filename="${escapeHtml(entry.filename)}"`,
    entry.size !== undefined ? `data-size="${entry.size}"` : '',
    entry.sha256 ? `data-sha256="${entry.sha256}"` : '',
  ].filter(Boolean).join(' ')
  const size = entry.size !== undefined ? ` <span class="size">${formatSize(entry.size)}</span>` : ''
  const sha = entry.sha256 ? ` <span class="sha">SHA-256 <code>${entry.sha256}</code></span>` : ''
  return `<li class="file" ${data}><span class="label">${escapeHtml(entry.label)}</span> <a href="${escapeHtml(releaseFileHref(folder, entry.filename))}">${escapeHtml(entry.filename)}</a>${size}${sha}</li>`
}

export function fileListHtml(entries: InstallerEntry[], folder: string): string {
  const groups = new Map<DownloadGroup | undefined, InstallerEntry[]>()
  for (const entry of entries) groups.set(entry.group, [...(groups.get(entry.group) ?? []), entry])
  return [...groups].map(([name, group]) =>
    `<h3>${groupName(name)}</h3>\n<ul class="files">\n${group.map(entry => fileItemHtml(entry, folder)).join('\n')}\n</ul>`,
  ).join('\n')
}

export function downloadPageHtml(options: DownloadPageOptions): string {
  if (!SEMVER.test(options.version)) throw new Error(`Not a version: ${JSON.stringify(options.version)}`)
  const folder = options.version
  const { entries, skipped } = installerEntries(options.manifest)
  if (skipped.length) throw new Error(`The manifest has entries that are not plain file names: ${skipped.join(', ')}`)
  const sums = releaseFileHref(folder, 'SHA256SUMS')
  const key = 'fingerprint' in options.releaseKey
    ? `<p>Release key fingerprint: <code class="fingerprint">${escapeHtml(options.releaseKey.fingerprint)}</code></p>`
    : `<p class="fingerprint-missing">${escapeHtml(options.releaseKey.notMade)}</p>`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${DOWNLOAD_PAGE_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Download · Nexgile Code</title>
<link rel="stylesheet" href="/download/download.css">
<script src="/download/download.js" defer></script>
</head>
<body>
<header><a href="/">Nexgile Code</a></header>
<main id="download" data-version="${escapeHtml(options.version)}" data-folder="${escapeHtml(folder)}">
<h1>Download Nexgile Code</h1>
<p id="download-status" role="status">Version ${escapeHtml(options.version)}.</p>
<section id="recommended" aria-label="For your computer" hidden></section>
<section aria-labelledby="all-downloads">
<h2 id="all-downloads">All downloads</h2>
<p>Pick the file for your computer. Which systems are supported, and how to install, update and remove the app: <a href="/docs/installing/">Installing Nexgile Code</a>.</p>
<div id="download-list">
${fileListHtml(entries, folder)}
</div>
</section>
<section aria-labelledby="check">
<h2 id="check">Check your download</h2>
<p>Each release folder has <a data-release-file="SHA256SUMS" href="${escapeHtml(sums)}">SHA256SUMS</a>, its signature <a data-release-file="SHA256SUMS.asc" href="${escapeHtml(releaseFileHref(folder, 'SHA256SUMS.asc'))}">SHA256SUMS.asc</a> and the release key <a data-release-file="${RELEASE_KEY_FILE_NAME}" href="${escapeHtml(releaseFileHref(folder, RELEASE_KEY_FILE_NAME))}">${RELEASE_KEY_FILE_NAME}</a>. Before you trust the key, check that <code>gpg --show-keys ${RELEASE_KEY_FILE_NAME}</code> shows this fingerprint:</p>
${key}
<p>Then, in the folder with your download and those three files:</p>
<pre><code>gpg --import ${RELEASE_KEY_FILE_NAME}
gpg --verify SHA256SUMS.asc SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS</code></pre>
<p>On macOS use <code>shasum -a 256 --check --ignore-missing SHA256SUMS</code>; on Windows compare <code>(Get-FileHash .\\Nexgile-Code-x64.exe).Hash</code> with the file's line in SHA256SUMS.</p>
</section>
<section aria-labelledby="scripts">
<h2 id="scripts">Install from the command line</h2>
<p>The install scripts pick the right file for your computer and check its checksum before installing it for your user.</p>
<pre><code>curl -fsSL https://code.nexgile.com/install-app.sh | bash</code></pre>
<p>macOS and Linux (the AppImage).</p>
<pre><code>irm https://code.nexgile.com/install-app.ps1 | iex</code></pre>
<p>Windows, in PowerShell.</p>
</section>
<section id="terminal-program" aria-labelledby="terminal"${entries.some(entry => entry.group === 'terminal') ? '' : ' hidden'}>
<h2 id="terminal">The program for the terminal</h2>
<p><code>nexgile</code> is the agent of the app without its window: a chat in the terminal, also over SSH, and <code>nexgile -p "task"</code> for scripts. On a computer with the app it works with the same chats, keys and settings. The script checks what it fetches, needs no administrator, and <code>nexgile update</code> does the updates.</p>
<pre><code>${escapeHtml(terminalInstallCommand('linux'))}</code></pre>
<p>macOS and Linux.</p>
<pre><code>${escapeHtml(terminalInstallCommand('windows'))}</code></pre>
<p>Windows, in PowerShell.</p>
</section>
<section aria-labelledby="help">
<h2 id="help">Help</h2>
<p><a href="/docs/installing/">Install guide</a> · <a href="/docs/">Documentation</a> · <a href="/docs/get-help/">Get help</a></p>
</section>
</main>
</body>
</html>
`
}

/** The site's root page: where to download, and the docs. */
export function rootIndexHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${DOWNLOAD_PAGE_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Nexgile Code</title>
<link rel="stylesheet" href="/download/download.css">
</head>
<body>
<main>
<h1>Nexgile Code</h1>
<p>A desktop app for working with AI agents on your own computer, for macOS, Windows and Linux.</p>
<p><a class="button" href="/download/">Download Nexgile Code</a></p>
<ul>
<li><a href="/docs/installing/">Install guide</a>: supported systems, installing, updates and removing the app</li>
<li><a href="/docs/">Documentation</a></li>
<li><a href="/docs/get-help/">Get help</a></li>
</ul>
</main>
</body>
</html>
`
}

/** Styles of the download and root pages (light and dark, readable at phone width). */
export const DOWNLOAD_PAGE_CSS = `:root { color-scheme: light dark; --fg: #1b1b1f; --bg: #ffffff; --muted: #55555e; --line: #d9d9df; --code: #f4f4f6; --link: #1f6f4a; --accent: #1f6f4a; --on-accent: #ffffff; --focus: #1a56db; }
@media (prefers-color-scheme: dark) { :root { --fg: #ececf1; --bg: #121214; --muted: #a8a8b2; --line: #34343a; --code: #1d1d21; --link: #6cc795; --accent: #6cc795; --on-accent: #0b1f14; --focus: #8ab4ff; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
header, main { max-width: 820px; margin: 0 auto; padding: 0 16px; }
header { padding-top: 20px; padding-bottom: 12px; border-bottom: 1px solid var(--line); }
header a { color: var(--muted); text-decoration: none; font-weight: 600; }
main { padding-bottom: 48px; }
a { color: var(--link); }
a:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; border-radius: 2px; }
h1 { font-size: 2rem; line-height: 1.25; margin: 24px 0 8px; }
h2 { font-size: 1.35rem; margin: 32px 0 8px; }
h3 { font-size: 1.05rem; margin: 20px 0 4px; }
code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
pre { background: var(--code); padding: 12px; border-radius: 6px; overflow-x: auto; }
:not(pre) > code { background: var(--code); padding: 1px 4px; border-radius: 4px; overflow-wrap: anywhere; }
.button { display: inline-block; background: var(--accent); color: var(--on-accent); padding: 10px 16px; border-radius: 6px; text-decoration: none; font-weight: 600; }
.button:hover { text-decoration: underline; }
#recommended { border: 1px solid var(--line); border-radius: 8px; padding: 4px 16px 12px; margin-top: 16px; }
ul.recommended, ul.files { list-style: none; padding: 0; margin: 0; }
ul.recommended li { margin: 12px 0; }
.details, .size, .sha, .hint, .note, #download-status { color: var(--muted); }
.note { font-weight: 600; }
ul.files li { padding: 8px 0; border-top: 1px solid var(--line); }
ul.files li:first-child { border-top: 0; }
.label { display: block; font-weight: 600; }
.sha { display: block; font-size: 0.85em; }
.sha code { overflow-wrap: anywhere; }
.fingerprint { font-weight: 600; }
`
