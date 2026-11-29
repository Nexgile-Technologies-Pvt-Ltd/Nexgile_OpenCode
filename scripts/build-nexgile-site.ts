/**
 * Build the static Nexgile site that the desktop app's hosted links point at
 * (see packages/shared/src/nexgile-services.ts for the layout).
 *
 *   bun scripts/build-nexgile-site.ts [outDir]     (default: dist/nexgile-site)
 *
 * Output:
 *   docs/index.html, docs/<page>/index.html   Product docs rendered from packages/agent-resources/resources/docs/*.md
 *   auth/callback/index.html                  OAuth relay page (Slack and self-hosted callbacks)
 *   install-app.sh, install-app.ps1           Command-line installers (read the releases/ feed)
 *
 * Upload the output folder to the static host behind https://code.nexgile.com.
 * The release pipeline adds the update feed under releases/.
 */

import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'fs'
import { basename, join, resolve } from 'path'
import { Marked } from 'marked'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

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

function renderPage(markdown: string, page: string, fromIndexRoot: boolean): string {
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
  const home = fromIndexRoot ? './' : '../'
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · Nexgile Code Docs</title>
<style>
:root { color-scheme: light dark; --fg: #1b1b1f; --bg: #ffffff; --muted: #5d5d66; --line: #e3e3e8; --code: #f4f4f6; --link: #1f6f4a; }
@media (prefers-color-scheme: dark) { :root { --fg: #ececf1; --bg: #121214; --muted: #a0a0aa; --line: #2c2c31; --code: #1d1d21; --link: #6cc795; } }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
header, main { max-width: 820px; margin: 0 auto; padding: 0 16px; }
header { padding-top: 20px; padding-bottom: 12px; border-bottom: 1px solid var(--line); }
header a { color: var(--muted); text-decoration: none; font-weight: 600; }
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
<header><a href="${home}">Nexgile Code Docs</a></header>
<main>
${body}
</main>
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
}

const RELAY_PAGE_ENTRY = join(import.meta.dir, 'nexgile-site', 'oauth-relay-page.ts')

/** Bundle the relay page script (shared redirect rules from auth/oauth-relay.ts) into one inline script. */
async function bundleRelayScript(): Promise<string> {
  const result = await Bun.build({ entrypoints: [RELAY_PAGE_ENTRY], target: 'browser', format: 'iife', minify: true })
  if (!result.success) throw new Error(`Relay page build failed: ${result.logs.map(l => String(l)).join('\n')}`)
  return (await result.outputs[0]!.text()).replace(/<\/script/gi, '<\\/script')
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

export async function buildNexgileSite(options: { docsDir?: string; outDir?: string } = {}): Promise<BuildSiteResult> {
  const docsDir = options.docsDir ?? DEFAULT_DOCS_DIR
  const outDir = options.outDir ?? DEFAULT_OUT_DIR
  if (!existsSync(docsDir)) throw new Error(`Docs folder not found: ${docsDir}`)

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

  return { outDir, pages, relayPage, installers }
}

if (import.meta.main) {
  const outDir = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_OUT_DIR
  const result = await buildNexgileSite({ outDir })
  console.log(`✓ Built ${result.pages.length} docs pages into ${join(result.outDir, 'docs')}`)
  console.log(`✓ Built the OAuth relay page at ${result.relayPage}`)
  console.log(`✓ Copied the installers: ${result.installers.join(', ')}`)
}
