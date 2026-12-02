/**
 * Build the static Nexgile site that the desktop app's hosted links point at
 * (see packages/shared/src/nexgile-services.ts for the layout).
 *
 *   bun scripts/build-nexgile-site.ts [outDir] [--manifest <manifest.json>]     (default: dist/nexgile-site)
 *
 * Output:
 *   index.html                                The site's root page (download, docs, help)
 *   download/index.html, download.js, download.css
 *                                             The download page (DSK-09): the files of the app's version (or of
 *                                             --manifest, with sizes and checksums) as a plain list; its script
 *                                             shows the newest list from releases/latest/ (or releases/beta/)
 *   docs/index.html, docs/<page>/index.html   Product docs rendered from packages/agent-resources/resources/docs/*.md
 *   auth/callback/index.html                  OAuth relay page (Slack and self-hosted callbacks)
 *   install-app.sh, install-app.ps1           Command-line installers (read the releases/ feed)
 *   privacy/index.html, security/index.html   PRIVACY.md and SECURITY.md (DSK-08), linked from the app
 *   .well-known/security.txt                  RFC 9116: SECURITY.md's contact address, Expires within a year.
 *                                             Not written while SECURITY.md names no address (a warning says so)
 *   LICENSE.txt, NOTICE.txt                   The repository's LICENSE and NOTICE (OPS-14), linked from the footer
 *                                             of every docs and policy page ("Notices", "License")
 *
 * Upload the output folder to the static host behind https://code.nexgile.com.
 * The release pipeline adds the update feed under releases/.
 */

import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'fs'
import { basename, join, resolve } from 'path'
import { Marked } from 'marked'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'
import { DOWNLOAD_PAGE_CSS, downloadPageHtml, expectedManifest, rootIndexHtml } from './nexgile-site/download-site.ts'
import { SEMVER, type ManifestLike } from './nexgile-site/download-picker.ts'
import { RELEASE_KEY_FINGERPRINT, RELEASE_KEY_NOT_MADE, formatFingerprint } from './release/release-key.ts'
import { DEFAULT_NEXGILE_SITE_URL } from '@nexgile/shared/nexgile-services'

const REPO_ROOT = resolve(import.meta.dir, '..')
export const DEFAULT_DOCS_DIR = join(AGENT_RESOURCES_ROOT, 'resources', 'docs')
export const DEFAULT_OUT_DIR = join(REPO_ROOT, 'dist', 'nexgile-site')

/** GitHub-style heading slug (same rule the app uses to scroll to an anchor). */
export function headingSlug(text: string): string {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s/g, '-')
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** Rewrite a link between bundled docs (`./skills.md#x`) to its site URL, relative to a page folder. */
function rewriteDocLink(href: string, fromIndexRoot: boolean): string {
  const match = /^(?:\.\/)?([a-z0-9][a-z0-9-]*)\.md(#.*)?$/i.exec(href)
  if (!match) return href
  const prefix = fromIndexRoot ? './' : '../'
  return `${prefix}${match[1]}/${match[2] ?? ''}`
}

/** The page's title suffix and header link: the docs' by default */
interface PageChrome {
  site: string
  homeHref: string
}

/** OPS-14: the repository files the site publishes at its root, by their published names */
export const SITE_NOTICE_FILES = { 'LICENSE.txt': 'LICENSE', 'NOTICE.txt': 'NOTICE' } as const

function renderPage(markdown: string, page: string, fromIndexRoot: boolean, chrome?: PageChrome): string {
  const marked = new Marked({ gfm: true })
  marked.use({
    renderer: {
      heading({ tokens, depth, text }) {
        const html = this.parser.parseInline(tokens)
        return `<h${depth} id="${escapeHtml(headingSlug(text))}">${html}</h${depth}>\n`
      },
      link({ href, title, tokens }) {
        const html = this.parser.parseInline(tokens)
        const target = rewriteDocLink(href, fromIndexRoot)
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
        return `<a href="${escapeHtml(target)}"${titleAttr}>${html}</a>`
      },
    },
  })
  const body = marked.parse(markdown, { async: false }) as string
  const titleMatch = /^#\s+(.+)$/m.exec(markdown)
  const title = titleMatch ? titleMatch[1].trim() : page
  const home = chrome?.homeHref ?? (fromIndexRoot ? './' : '../')
  // The site's root, where SITE_NOTICE_FILES are: a policy page's home is the root, a docs page's is docs/
  const siteRoot = chrome ? chrome.homeHref : fromIndexRoot ? '../' : '../../'
  const site = chrome?.site ?? 'Nexgile Code Docs'
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · ${escapeHtml(site)}</title>
<style>
:root { color-scheme: light dark; --fg: #1b1b1f; --bg: #ffffff; --muted: #5d5d66; --line: #e3e3e8; --code: #f4f4f6; --link: #1f6f4a; }
@media (prefers-color-scheme: dark) { :root { --fg: #ececf1; --bg: #121214; --muted: #a0a0aa; --line: #2c2c31; --code: #1d1d21; --link: #6cc795; } }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
header, main, footer { max-width: 820px; margin: 0 auto; padding: 0 16px; }
header { padding-top: 20px; padding-bottom: 12px; border-bottom: 1px solid var(--line); }
header a { color: var(--muted); text-decoration: none; font-weight: 600; }
footer { margin-top: 32px; padding-top: 12px; padding-bottom: 24px; border-top: 1px solid var(--line); color: var(--muted); font-size: 0.875em; }
footer a { color: var(--muted); }
a { color: var(--link); }
pre, code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
pre { background: var(--code); padding: 12px; border-radius: 6px; overflow-x: auto; }
:not(pre) > code { background: var(--code); padding: 1px 4px; border-radius: 4px; }
table { border-collapse: collapse; display: block; overflow-x: auto; }
th, td { border: 1px solid var(--line); padding: 6px 10px; text-align: left; vertical-align: top; }
blockquote { margin: 0; padding-left: 12px; border-left: 3px solid var(--line); color: var(--muted); }
</style>
</head>
<body>
<header><a href="${home}">${escapeHtml(site)}</a></header>
<main>
${body}
</main>
<footer><a href="${siteRoot}NOTICE.txt">Notices</a> · <a href="${siteRoot}LICENSE.txt">License</a></footer>
</body>
</html>
`
}

export interface BuildSiteResult {
  outDir: string
  /** Page names written under docs/ (file name without .md) */
  pages: string[]
  /** The OAuth relay page */
  relayPage: string
  /** Command-line installers copied to the site root */
  installers: string[]
  /** The download page and its script and style */
  download: { page: string; script: string; style: string; version: string }
  /** The site's root page */
  rootPage: string
  /** privacy/index.html and security/index.html */
  policyPages: string[]
  /** .well-known/security.txt, or null when SECURITY.md names no contact address yet */
  securityTxt: string | null
  /** LICENSE.txt and NOTICE.txt at the site's root (OPS-14) */
  notices: string[]
  /** What the site still lacks (a placeholder contact, no security.txt) */
  warnings: string[]
}

/** What the download page is built with (DSK-09). */
export interface DownloadBuildOptions {
  /** The version the page lists (default: apps/electron/package.json's) */
  version?: string
  /** That version's manifest.json (default: the files every release has, without sizes) */
  manifest?: ManifestLike
  /** The release key's fingerprint (default: scripts/release/release-key.ts); null: not made yet */
  releaseKeyFingerprint?: string | null
}

/** The policies the site publishes (DSK-08): the app links the privacy page, security.txt the security page. */
export const POLICY_PAGES = [
  { page: 'privacy', source: 'PRIVACY.md', placeholder: '<privacy contact>' },
  { page: 'security', source: 'SECURITY.md', placeholder: '<security contact>' },
] as const

/** RFC 9116: Expires is at most a year ahead; the site is rebuilt well before it passes. */
export const SECURITY_TXT_VALID_DAYS = 360
/** A security.txt whose Expires is closer than this fails the check, so the site is rebuilt in time. */
export const SECURITY_TXT_MIN_DAYS_LEFT = 30
const DAY_MS = 24 * 60 * 60 * 1000

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/

/**
 * The address people report vulnerabilities to: the first email address in SECURITY.md's
 * "How to Report" section, or undefined while it holds only the `<security contact>` placeholder.
 */
export function securityContactOf(securityMarkdown: string): string | undefined {
  const section = /^#{2,4}\s+How to Report\s*$([\s\S]*?)(?=^#{1,4}\s)/m.exec(`${securityMarkdown}\n# end`)?.[1] ?? ''
  return EMAIL.exec(section)?.[0]
}

/** The `.well-known/security.txt` of the site (RFC 9116). */
export function securityTxt(options: { contact: string; now: Date; siteUrl?: string }): string {
  const site = (options.siteUrl ?? DEFAULT_NEXGILE_SITE_URL).replace(/\/+$/, '')
  const expires = new Date(options.now.getTime() + SECURITY_TXT_VALID_DAYS * DAY_MS)
  return [
    `Contact: mailto:${options.contact}`,
    `Expires: ${expires.toISOString()}`,
    `Policy: ${site}/security`,
    'Preferred-Languages: en',
    `Canonical: ${site}/.well-known/security.txt`,
    '',
  ].join('\n')
}

/**
 * Problems of a security.txt: a missing Contact, Expires, Policy or Preferred-Languages field, an
 * Expires that is not a date, under 30 days away, or more than a year ahead.
 */
export function checkSecurityTxt(text: string, now: Date): string[] {
  const fields = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Za-z-]+):\s*(.+)$/.exec(line.trim())
    if (match && !fields.has(match[1]!.toLowerCase())) fields.set(match[1]!.toLowerCase(), match[2]!.trim())
  }
  const problems: string[] = []
  for (const field of ['Contact', 'Expires', 'Policy', 'Preferred-Languages']) {
    if (!fields.get(field.toLowerCase())) problems.push(`security.txt has no ${field} field`)
  }
  const contact = fields.get('contact')
  if (contact && !/^(?:mailto:|https:\/\/)/.test(contact)) problems.push(`security.txt Contact must start with mailto: or https://, not "${contact}"`)
  const expires = fields.get('expires')
  if (expires) {
    const at = Date.parse(expires)
    if (Number.isNaN(at)) problems.push(`security.txt Expires is not a date: "${expires}"`)
    else {
      const daysLeft = Math.floor((at - now.getTime()) / DAY_MS)
      if (daysLeft < SECURITY_TXT_MIN_DAYS_LEFT) problems.push(`security.txt expires in ${daysLeft} days (${expires}): rebuild and publish the site`)
      if (at - now.getTime() > 365 * DAY_MS) problems.push(`security.txt Expires is more than a year ahead (${expires})`)
    }
  }
  return problems
}

const RELAY_PAGE_ENTRY = join(import.meta.dir, 'nexgile-site', 'oauth-relay-page.ts')
const DOWNLOAD_PAGE_ENTRY = join(import.meta.dir, 'nexgile-site', 'download-page.ts')

/** Bundle a page script into one browser file. */
async function bundlePageScript(entry: string, what: string): Promise<string> {
  const result = await Bun.build({ entrypoints: [entry], target: 'browser', format: 'iife', minify: true })
  if (!result.success) throw new Error(`${what} build failed: ${result.logs.map(l => String(l)).join('\n')}`)
  return result.outputs[0]!.text()
}

/** Bundle the relay page script (shared redirect rules from auth/oauth-relay.ts) into one inline script. */
async function bundleRelayScript(): Promise<string> {
  return (await bundlePageScript(RELAY_PAGE_ENTRY, 'Relay page')).replace(/<\/script/gi, '<\\/script')
}

function appVersion(): string {
  return (JSON.parse(readFileSync(join(REPO_ROOT, 'apps', 'electron', 'package.json'), 'utf-8')) as { version: string }).version
}

function relayPageHtml(script: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Signing in · Nexgile Code</title>
<style>
:root { color-scheme: light dark; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; background: Canvas; color: CanvasText; padding: 16px; box-sizing: border-box; }
</style>
</head>
<body>
<p id="status">Returning to Nexgile Code…</p>
<script>${script}</script>
</body>
</html>
`
}

/** The download page's HTML for these options; checks them before anything is written. */
function renderDownloadPage(options: DownloadBuildOptions = {}): { version: string; html: string } {
  const manifest = options.manifest
  const manifestVersion = manifest && typeof manifest.version === 'string' ? manifest.version : undefined
  const version = options.version ?? manifestVersion ?? appVersion()
  if (!SEMVER.test(version)) throw new Error(`Not a version: ${JSON.stringify(version)}`)
  if (manifestVersion !== undefined && manifestVersion !== version) {
    throw new Error(`The manifest is for ${manifestVersion}, not ${version}`)
  }
  const fingerprint = options.releaseKeyFingerprint === undefined ? RELEASE_KEY_FINGERPRINT : options.releaseKeyFingerprint
  const html = downloadPageHtml({
    version,
    manifest: manifest ?? expectedManifest(version),
    releaseKey: fingerprint ? { fingerprint: formatFingerprint(fingerprint) } : { notMade: RELEASE_KEY_NOT_MADE },
  })
  return { version, html }
}

/** Write download/ (page, script, style) and the root index.html. */
async function writeDownloadPage(outDir: string, rendered: { version: string; html: string }): Promise<BuildSiteResult['download'] & { rootPage: string }> {
  const dir = join(outDir, 'download')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const page = join(dir, 'index.html')
  const script = join(dir, 'download.js')
  const style = join(dir, 'download.css')
  writeFileSync(page, rendered.html)
  writeFileSync(script, await bundlePageScript(DOWNLOAD_PAGE_ENTRY, 'Download page'))
  writeFileSync(style, DOWNLOAD_PAGE_CSS)
  const rootPage = join(outDir, 'index.html')
  writeFileSync(rootPage, rootIndexHtml())
  return { page, script, style, version: rendered.version, rootPage }
}

export interface BuildSiteOptions {
  docsDir?: string
  outDir?: string
  download?: DownloadBuildOptions
  /** Where PRIVACY.md and SECURITY.md are (the repository root) */
  policiesDir?: string
  siteUrl?: string
  now?: Date
}

export async function buildNexgileSite(options: BuildSiteOptions = {}): Promise<BuildSiteResult> {
  const docsDir = options.docsDir ?? DEFAULT_DOCS_DIR
  const outDir = options.outDir ?? DEFAULT_OUT_DIR
  if (!existsSync(docsDir)) throw new Error(`Docs folder not found: ${docsDir}`)
  const downloadPage = renderDownloadPage(options.download)

  rmSync(join(outDir, 'docs'), { recursive: true, force: true })
  mkdirSync(join(outDir, 'docs'), { recursive: true })

  const pages: string[] = []
  for (const file of readdirSync(docsDir).filter(f => f.endsWith('.md')).sort()) {
    const page = basename(file, '.md')
    const markdown = readFileSync(join(docsDir, file), 'utf-8')
    mkdirSync(join(outDir, 'docs', page), { recursive: true })
    writeFileSync(join(outDir, 'docs', page, 'index.html'), renderPage(markdown, page, false))
    if (page === 'index') {
      writeFileSync(join(outDir, 'docs', 'index.html'), renderPage(markdown, page, true))
    }
    pages.push(page)
  }

  const relayDir = join(outDir, 'auth', 'callback')
  mkdirSync(relayDir, { recursive: true })
  const relayPage = join(relayDir, 'index.html')
  writeFileSync(relayPage, relayPageHtml(await bundleRelayScript()))

  const installers = ['install-app.sh', 'install-app.ps1'].map(name => {
    const target = join(outDir, name)
    copyFileSync(join(REPO_ROOT, 'scripts', name), target)
    return target
  })

  // DSK-08: the privacy and security policies, public, and security.txt pointing at the security one
  const policiesDir = options.policiesDir ?? REPO_ROOT
  const warnings: string[] = []
  const policyPages = POLICY_PAGES.map(({ page, source, placeholder }) => {
    const markdown = readFileSync(join(policiesDir, source), 'utf-8')
    if (markdown.includes(placeholder)) warnings.push(`${source} still has the ${placeholder} placeholder: the owner's address goes there (DSK-08)`)
    const target = join(outDir, page, 'index.html')
    mkdirSync(join(outDir, page), { recursive: true })
    writeFileSync(target, renderPage(markdown, page, false, { site: 'Nexgile Code', homeHref: '../' }))
    return target
  })
  const wellKnown = join(outDir, '.well-known', 'security.txt')
  rmSync(wellKnown, { force: true })
  const contact = securityContactOf(readFileSync(join(policiesDir, 'SECURITY.md'), 'utf-8'))
  let securityTxtPath: string | null = null
  if (!contact) {
    warnings.push('.well-known/security.txt not written: SECURITY.md "How to Report" names no contact address yet (DSK-08 step 6a)')
  } else {
    const now = options.now ?? new Date()
    const text = securityTxt({ contact, now, siteUrl: options.siteUrl })
    const problems = checkSecurityTxt(text, now)
    if (problems.length) throw new Error(problems.join('; '))
    mkdirSync(join(outDir, '.well-known'), { recursive: true })
    writeFileSync(wellKnown, text)
    securityTxtPath = wellKnown
  }


  const { rootPage, ...download } = await writeDownloadPage(outDir, downloadPage)

  // OPS-14: the licence and NOTICE (Nexgile Code is based on Craft Agents), as they are in the repository
  const notices = Object.entries(SITE_NOTICE_FILES).map(([name, source]) => {
    const target = join(outDir, name)
    copyFileSync(join(REPO_ROOT, source), target)
    return target
  })

  return { outDir, pages, relayPage, installers, download, rootPage, policyPages, securityTxt: securityTxtPath, notices, warnings }
}

/** `[outDir] [--manifest <file>]` */
export function parseSiteArgs(argv: string[]): { outDir: string; manifest?: string } {
  let outDir: string | undefined
  let manifest: string | undefined
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--manifest') {
      manifest = argv[++i]
      if (!manifest) throw new Error('--manifest needs a file')
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option ${arg}`)
    } else if (outDir === undefined) {
      outDir = resolve(arg)
    } else {
      throw new Error(`Unexpected argument ${arg}`)
    }
  }
  return { outDir: outDir ?? DEFAULT_OUT_DIR, ...(manifest ? { manifest: resolve(manifest) } : {}) }
}

if (import.meta.main) {
  const args = parseSiteArgs(process.argv.slice(2))
  const manifest = args.manifest ? JSON.parse(readFileSync(args.manifest, 'utf-8')) as ManifestLike : undefined
  const result = await buildNexgileSite({ outDir: args.outDir, download: { manifest } })
  console.log(`✓ Built ${result.pages.length} docs pages into ${join(result.outDir, 'docs')}`)
  console.log(`✓ Built the OAuth relay page at ${result.relayPage}`)
  console.log(`✓ Copied the installers: ${result.installers.join(', ')}`)
  console.log(`✓ Built the download page for ${result.download.version} at ${result.download.page}`)
  console.log(`✓ Built the policy pages: ${result.policyPages.join(', ')}`)
  if (result.securityTxt) console.log(`✓ Wrote ${result.securityTxt}`)
  console.log(`✓ Copied the notices: ${result.notices.join(', ')}`)
  for (const warning of result.warnings) console.warn(`⚠ ${warning}`)
}
