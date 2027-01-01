import { describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import {
  buildNexgileSite,
  checkSecurityTxt,
  DEFAULT_OUT_DIR,
  parseSiteArgs,
  securityContactOf,
  securityTxt,
  SECURITY_TXT_MIN_DAYS_LEFT,
  SECURITY_TXT_VALID_DAYS,
  SITE_NOTICE_FILES,
} from '../build-nexgile-site'
import { DOCS, GET_HELP_PAGE, INSTALLING_PAGE, getDocTarget, type DocFeature } from '../../packages/shared/src/docs/doc-links'
import { DOWNLOAD_PAGE_CSP, installerFileName } from '../nexgile-site/download-site'
import { RELEASE_KEY_FINGERPRINT, RELEASE_KEY_NOT_MADE, formatFingerprint, isFullFingerprint } from '../release/release-key'
import { RELEASE_KEY_FILE } from '../release/publish'
import { requiredBuildsFor, requiredTerminalBuildsFor } from '../release/matrix'
import { terminalInstallCommand } from '../../packages/shared/src/nexgile-services'

const ROOT = join(import.meta.dir, '..', '..')
const DOCS_SOURCE = join(ROOT, 'packages', 'agent-resources', 'resources', 'docs')

/** Every `href` and `src` of a page. */
function urls(html: string): string[] {
  return [...html.matchAll(/\s(?:href|src)="([^"]*)"/g)].map(match => match[1]!)
}

/** A manifest as feed.ts writes it for `version`, every file with a size and a checksum. */
function releaseManifest(version: string) {
  const binaries: Record<string, unknown> = {}
  requiredBuildsFor('all').forEach((key, index) => {
    const filename = installerFileName(key)
    binaries[key] = { url: `https://code.nexgile.com/releases/${version}/${filename}`, sha256: String(index % 10).repeat(64), size: 300_000_000 + index * 1_000_000, filename }
  })
  return { version, build_time: '2026-11-30T00:00:00.000Z', build_timestamp: 1, binaries }
}

/** Every link of a published docs page leads to a file of the site, and every #anchor to a heading there. */
function expectLinksResolve(outDir: string, page: string): void {
  const html = readFileSync(join(outDir, 'docs', page, 'index.html'), 'utf-8')
  for (const url of urls(html)) {
    if (/^(https?:|mailto:)/.test(url)) continue
    const [path, anchor] = url.split('#') as [string, string | undefined]
    // A page is a folder's index.html; a file (OPS-14's NOTICE.txt and LICENSE.txt in the footer) is itself
    const target = path === '' ? join(outDir, 'docs', page, 'index.html') : /\.\w+$/.test(path) ? join(outDir, 'docs', page, path) : join(outDir, 'docs', page, path, 'index.html')
    expect({ page, url, exists: existsSync(target) }).toEqual({ page, url, exists: true })
    if (anchor) expect({ page, url, anchor: readFileSync(target, 'utf-8').includes(`id="${anchor}"`) }).toEqual({ page, url, anchor: true })
  }
}

/** OPS-09's Cloud help pages, step 2 of the issue. */
const CLOUD_PAGES = [
  'cloud-getting-started', 'cloud-workspaces', 'cloud-tasks', 'cloud-chats', 'cloud-company-map', 'cloud-repositories', 'cloud-ai-connections', 'cloud-differences', 'cloud-security',
  'cloud-admin', 'cloud-notifications', 'cloud-billing', 'cloud-sso', 'cloud-api', 'cloud-help',
] as const

/** OPS-09's Specs help pages, step 4 of the issue. */
const SPECS_PAGES = ['specs-getting-started', 'specs-places', 'specs-editing', 'specs-approvals', 'specs-work-items', 'specs-agents', 'specs-knowledge', 'specs-sharing', 'specs-mcp'] as const

async function withSite<T>(fn: (outDir: string) => Promise<T>): Promise<T> {
  const outDir = mkdtempSync(join(tmpdir(), 'nexgile-site-'))
  try {
    return await fn(outDir)
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
}

describe('buildNexgileSite', () => {
  it('publishes a docs page (and heading anchor) for every in-app doc link', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'nexgile-site-'))
    try {
      const result = await buildNexgileSite({ outDir })
      expect(result.pages).toContain('index')
      expect(existsSync(join(outDir, 'docs', 'index.html'))).toBe(true)

      for (const feature of Object.keys(DOCS) as DocFeature[]) {
        const target = getDocTarget(feature)
        const page = target.file.replace(/\.md$/, '')
        const html = join(outDir, 'docs', page, 'index.html')
        expect({ feature, exists: existsSync(html) }).toEqual({ feature, exists: true })
        if (target.anchor) {
          expect({ feature, anchor: readFileSync(html, 'utf-8').includes(`id="${target.anchor}"`) })
            .toEqual({ feature, anchor: true })
        }
      }

      const sources = readFileSync(join(outDir, 'docs', 'sources', 'index.html'), 'utf-8')
      expect(sources).toContain('href="../source-guides/"')
      expect(sources).not.toContain('thecraftagents.com/docs')
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  })
  it('publishes an OAuth relay page whose script forwards to the desktop callback', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'nexgile-site-'))
    try {
      const { relayPage } = await buildNexgileSite({ outDir })
      expect(relayPage).toBe(join(outDir, 'auth', 'callback', 'index.html'))
      const html = readFileSync(relayPage, 'utf-8')
      const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1]
      expect(script).toBeTruthy()
      expect(html).not.toContain('thecraftagents.com')

      // Run the page script against a stand-in window/document.
      const run = (search: string) => {
        const status = { textContent: '' }
        let replacedWith: string | null = null
        const window = { location: { search, replace: (url: string) => { replacedWith = url } } }
        const document = { getElementById: () => status }
        new Function('window', 'document', script!)(window, document)
        return { replacedWith: replacedWith as string | null, status: status.textContent }
      }

      expect(run('?port=6477&code=abc&state=s1').replacedWith).toBe('http://localhost:6477/callback?code=abc&state=s1')
      const rejected = run('?port=80&code=abc')
      expect(rejected.replacedWith).toBeNull()
      expect(rejected.status).toContain('not valid')
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  })

  it('publishes the command-line installers, which read the Nexgile release feed', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'nexgile-site-'))
    try {
      const { installers } = await buildNexgileSite({ outDir })
      expect(installers).toEqual(['install-app.sh', 'install-app.ps1', 'install-terminal.sh', 'install-terminal.ps1'].map(name => join(outDir, name)))
      for (const file of installers) {
        const text = readFileSync(file, 'utf-8')
        expect(text).toContain('https://code.nexgile.com/releases')
        expect(text).not.toContain('thecraftagents.com')
        expect(text).not.toMatch(/craft/i)
      }
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  })

  it('publishes the download page and a root page; the plain list links every file a release has, in its version folder', async () => {
    await withSite(async outDir => {
      const { download, rootPage } = await buildNexgileSite({ outDir })
      const version = (JSON.parse(readFileSync(join(ROOT, 'apps', 'electron', 'package.json'), 'utf-8')) as { version: string }).version
      expect(download).toEqual({
        page: join(outDir, 'download', 'index.html'),
        script: join(outDir, 'download', 'download.js'),
        style: join(outDir, 'download', 'download.css'),
        version,
      })
      expect(rootPage).toBe(join(outDir, 'index.html'))
      const html = readFileSync(download.page, 'utf-8')
      expect(html).toContain(`data-version="${version}"`)
      for (const key of [...requiredBuildsFor('all'), ...requiredTerminalBuildsFor('all')]) {
        const href = `/releases/${version}/${installerFileName(key)}`
        expect({ key, linked: html.includes(`data-key="${key}"`) && html.includes(`href="${href}"`) }).toEqual({ key, linked: true })
      }
      // Without a manifest there are no sizes or checksums to show
      expect(html).not.toContain('class="size"')
      expect(html).toContain(`href="/releases/${version}/SHA256SUMS"`)
    })
  })

  it('says how to install the program for the terminal only where the release has one', async () => {
    await withSite(async outDir => {
      const page = async (manifest?: ReturnType<typeof releaseManifest>) =>
        readFileSync((await buildNexgileSite({ outDir, ...(manifest ? { download: { manifest } } : {}) })).download.page, 'utf-8')
      const with_ = await page()
      expect(with_).toContain('<section id="terminal-program" aria-labelledby="terminal">')
      for (const os of ['linux', 'windows'] as const) expect(with_).toContain(terminalInstallCommand(os).replaceAll('&', '&amp;'))
      expect(with_.indexOf('<h3>Linux</h3>')).toBeLessThan(with_.indexOf('<h3>The program for the terminal</h3>'))
      expect(await page(releaseManifest('0.15.0'))).toContain('<section id="terminal-program" aria-labelledby="terminal" hidden>')
    })
  })

  it('shows the sizes and checksums of a release manifest given with --manifest', async () => {
    await withSite(async outDir => {
      const manifest = releaseManifest('0.16.0-rc.1')
      const { download } = await buildNexgileSite({ outDir, download: { manifest } })
      expect(download.version).toBe('0.16.0-rc.1')
      const html = readFileSync(download.page, 'utf-8')
      expect(html).toContain('<span class="size">300 MB</span>')
      expect(html).toContain(`<code>${'0'.repeat(64)}</code>`)
      expect(html).toContain('href="/releases/0.16.0-rc.1/Nexgile-Code-arm64.dmg"')
      // The manifest's absolute url is never used
      expect(html).not.toContain('https://code.nexgile.com/releases/0.16.0-rc.1/')
    })
    expect(parseSiteArgs(['out', '--manifest', 'm.json'])).toEqual({ outDir: join(process.cwd(), 'out'), manifest: join(process.cwd(), 'm.json') })
    expect(parseSiteArgs([])).toEqual({ outDir: DEFAULT_OUT_DIR })
    expect(() => parseSiteArgs(['--manifest'])).toThrow('--manifest needs a file')
    expect(() => parseSiteArgs(['--latest'])).toThrow('Unknown option --latest')
  })

  it('refuses a manifest whose file names are not plain names, or that is for another version', async () => {
    await withSite(async outDir => {
      for (const filename of ['<img src=x onerror=alert(1)>.exe', '../../etc/passwd', 'a/b.dmg']) {
        const manifest = releaseManifest('0.16.0') as { binaries: Record<string, { filename: string }> }
        manifest.binaries['win32-x64']!.filename = filename
        await expect(buildNexgileSite({ outDir, download: { manifest } })).rejects.toThrow('not plain file names: win32-x64')
      }
      await expect(buildNexgileSite({ outDir, download: { version: '0.16.1', manifest: releaseManifest('0.16.0') } })).rejects.toThrow('The manifest is for 0.16.0, not 0.16.1')
      await expect(buildNexgileSite({ outDir, download: { version: '0.16' } })).rejects.toThrow('Not a version')
    })
  })

  it('is safe by construction: the exact CSP, its own script and style only, no inline code, every link on the site', async () => {
    await withSite(async outDir => {
      const { download, rootPage } = await buildNexgileSite({ outDir })
      for (const page of [download.page, rootPage]) {
        const html = readFileSync(page, 'utf-8')
        const csp = [...html.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/g)].map(match => match[1])
        expect(csp).toEqual([DOWNLOAD_PAGE_CSP])
        expect(DOWNLOAD_PAGE_CSP).toBe("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'")
        // No inline script or style, no event handler attribute, no external resource
        expect([...html.matchAll(/<script\b([^>]*)>/g)].map(match => match[1]!.trim())).toEqual(page === download.page ? ['src="/download/download.js" defer'] : [])
        expect(html).not.toMatch(/<style\b|\sstyle="|\son[a-z]+="/i)
        for (const url of urls(html)) {
          expect({ page, url, onSite: url.startsWith('/') && !url.startsWith('//') }).toEqual({ page, url, onSite: true })
          if (!url.startsWith('/releases/')) {
            const path = url.split('#')[0]!
            const file = join(outDir, path, path.endsWith('/') ? 'index.html' : '')
            expect({ url, exists: existsSync(file) && statSync(file).isFile() }).toEqual({ url, exists: true })
          }
        }
      }
      // Every installer link is a relative /releases/ path
      const html = readFileSync(download.page, 'utf-8')
      const installerLinks = urls(html).filter(url => /\.(dmg|exe|AppImage|deb|rpm|pacman)$/.test(url))
      expect(installerLinks).toHaveLength(12)
      expect(installerLinks.every(url => /^\/releases\/[0-9][0-9A-Za-z.-]*\/Nexgile-Code-(x64|arm64)\.[A-Za-z]+$/.test(url))).toBe(true)

      // The script builds no markup from text and requests only its own site
      const script = readFileSync(download.script, 'utf-8')
      expect(script).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/)
      expect(script).not.toMatch(/https?:\/\//)
      expect(script).toContain('/releases/')
      expect(script).toContain('manifest.json')
    })
  })

  it('keeps the download page, its script and its style under 50 KB together', async () => {
    await withSite(async outDir => {
      const { download } = await buildNexgileSite({ outDir, download: { manifest: releaseManifest('0.16.0') } })
      const bytes = [download.page, download.script, download.style].reduce((sum, file) => sum + statSync(file).size, 0)
      expect(bytes).toBeLessThan(50 * 1024)
    })
  })

  it('shows the same release key fingerprint as installing.md and docs/release.md', async () => {
    const installing = readFileSync(join(DOCS_SOURCE, 'installing.md'), 'utf-8')
    const release = readFileSync(join(ROOT, 'docs', 'release.md'), 'utf-8')
    const keyTable = release.slice(release.indexOf('| Fingerprint | Made |'), release.indexOf('**If the key leaks:**'))
    await withSite(async outDir => {
      const { download } = await buildNexgileSite({ outDir })
      const html = readFileSync(download.page, 'utf-8')
      if (RELEASE_KEY_FINGERPRINT === null) {
        expect(html).toContain(`<p class="fingerprint-missing">${RELEASE_KEY_NOT_MADE}</p>`)
        expect(installing).toContain(`Release key fingerprint: ${RELEASE_KEY_NOT_MADE}`)
        expect(keyTable).toContain('*waiting for the owner*')
      } else {
        const formatted = formatFingerprint(RELEASE_KEY_FINGERPRINT)
        expect(html).toContain(`<code class="fingerprint">${formatted}</code>`)
        expect(installing).toContain(`Release key fingerprint: \`${formatted}\``)
        expect(keyTable).toContain(formatted)
      }
    })
    // With a key, the page shows its full fingerprint as gpg does
    const fingerprint = '7D8D0A1B2C3D4E5F60718293A4B5C6D7E8F9FC7C'
    expect(isFullFingerprint(fingerprint)).toBe(true)
    expect(formatFingerprint(fingerprint.toLowerCase())).toBe('7D8D 0A1B 2C3D 4E5F 6071  8293 A4B5 C6D7 E8F9 FC7C')
    expect(() => formatFingerprint('7D8D0A1B')).toThrow('Not a full fingerprint')
    await withSite(async outDir => {
      const { download } = await buildNexgileSite({ outDir, download: { releaseKeyFingerprint: fingerprint } })
      const html = readFileSync(download.page, 'utf-8')
      expect(html).toContain('<code class="fingerprint">7D8D 0A1B 2C3D 4E5F 6071  8293 A4B5 C6D7 E8F9 FC7C</code>')
      expect(html).toContain('gpg --verify SHA256SUMS.asc SHA256SUMS')
      expect(html).toContain('sha256sum --check --ignore-missing SHA256SUMS')
      expect(html).toContain(`data-release-file="${RELEASE_KEY_FILE}"`)
    })
  })

  it('publishes the install guide and Get help, and their links and anchors resolve', async () => {
    await withSite(async outDir => {
      const { pages } = await buildNexgileSite({ outDir })
      expect(pages).toContain(INSTALLING_PAGE)
      expect(pages).toContain(GET_HELP_PAGE)
      for (const page of [INSTALLING_PAGE, GET_HELP_PAGE, 'app-settings', 'index']) expectLinksResolve(outDir, page)
      const installing = readFileSync(join(outDir, 'docs', INSTALLING_PAGE, 'index.html'), 'utf-8')
      for (const section of ['supported-systems', 'download', 'checking-a-download', 'macos', 'windows', 'linux', 'updates', 'uninstall', 'remove-your-data', 'troubleshooting']) {
        expect({ section, present: installing.includes(`id="${section}"`) }).toEqual({ section, present: true })
      }
      const help = readFileSync(join(outDir, 'docs', GET_HELP_PAGE, 'index.html'), 'utf-8')
      expect(help).toContain('Export Logs')
      expect(help).toContain('[REDACTED]')
    })
  })

  it('publishes the fifteen Cloud help pages (OPS-09), listed on the docs home, each naming its product first, and their links and anchors resolve', async () => {
    const cloudPages = readdirSync(DOCS_SOURCE).filter(file => file.startsWith('cloud-') && file.endsWith('.md')).map(file => file.slice(0, -3))
    expect(cloudPages.toSorted()).toEqual([...CLOUD_PAGES].toSorted())
    await withSite(async outDir => {
      const { pages } = await buildNexgileSite({ outDir })
      const home = readFileSync(join(outDir, 'docs', 'index.html'), 'utf-8')
      for (const page of CLOUD_PAGES) {
        expect({ page, published: pages.includes(page), listed: home.includes(`href="./${page}/"`) }).toEqual({ page, published: true, listed: true })
        const source = readFileSync(join(DOCS_SOURCE, `${page}.md`), 'utf-8')
        const intro = source.split('\n\n').find(block => !block.startsWith('#') && !block.startsWith('<!--'))!
        expect({ page, intro: /^This page is for Nexgile Cloud\b/.test(intro) }).toEqual({ page, intro: true })
        if (page !== 'cloud-differences') expect({ page, screens: source.includes('**Screens on this page:**') }).toEqual({ page, screens: true })
        if (page !== 'cloud-differences' && page !== 'cloud-help') expect({ page, failures: source.includes('\n## When something goes wrong\n') }).toEqual({ page, failures: true })
        expectLinksResolve(outDir, page)
      }
    })
  })

  it('publishes the six Specs help pages (OPS-09), listed on the docs home, each naming its product first, and their links and anchors resolve', async () => {
    const specsPages = readdirSync(DOCS_SOURCE).filter(file => file.startsWith('specs-') && file.endsWith('.md')).map(file => file.slice(0, -3))
    expect(specsPages.toSorted()).toEqual([...SPECS_PAGES].toSorted())
    await withSite(async outDir => {
      const { pages } = await buildNexgileSite({ outDir })
      const home = readFileSync(join(outDir, 'docs', 'index.html'), 'utf-8')
      for (const page of SPECS_PAGES) {
        expect({ page, published: pages.includes(page), listed: home.includes(`href="./${page}/"`) }).toEqual({ page, published: true, listed: true })
        const source = readFileSync(join(DOCS_SOURCE, `${page}.md`), 'utf-8')
        const intro = source.split('\n\n').find(block => !block.startsWith('#') && !block.startsWith('<!--'))!
        expect({ page, intro: /^This page is for Nexgile Specs\b/.test(intro) }).toEqual({ page, intro: true })
        expect({ page, screens: source.includes('**Screens on this page:**') }).toEqual({ page, screens: true })
        expect({ page, failures: source.includes('\n## When something goes wrong\n') }).toEqual({ page, failures: true })
        expect({ page, reportsProblems: source.includes('**Help > Report a problem**') }).toEqual({ page, reportsProblems: true })
        expectLinksResolve(outDir, page)
      }
    })
  })

  it('publishes LICENSE.txt and NOTICE.txt as the repository has them, linked from the footer of every docs and policy page (OPS-14)', async () => {
    await withSite(async outDir => {
      const repo = join(import.meta.dir, '..', '..')
      const result = await buildNexgileSite({ outDir })
      expect(result.notices).toEqual([join(outDir, 'LICENSE.txt'), join(outDir, 'NOTICE.txt')])
      expect(Object.keys(SITE_NOTICE_FILES)).toEqual(['LICENSE.txt', 'NOTICE.txt'])
      for (const [name, source] of Object.entries(SITE_NOTICE_FILES)) {
        expect({ name, same: readFileSync(join(outDir, name)).equals(readFileSync(join(repo, source))) }).toEqual({ name, same: true })
      }
      expect(readFileSync(join(outDir, 'NOTICE.txt'), 'utf-8')).toContain('Craft Agents')
      const pages = [
        ...result.pages.map(page => join(outDir, 'docs', page, 'index.html')),
        join(outDir, 'docs', 'index.html'),
        ...result.policyPages,
      ]
      for (const file of pages) {
        const html = readFileSync(file, 'utf-8')
        const footer = /<footer>([\s\S]*?)<\/footer>/.exec(html)?.[1] ?? ''
        const links = [...footer.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(m => [m[2], m[1]] as const)
        expect({ file, names: links.map(([name]) => name) }).toEqual({ file, names: ['Notices', 'License'] })
        for (const [, href] of links) expect({ file, href, exists: existsSync(join(dirname(file), href)) }).toEqual({ file, href, exists: true })
        expect(join(dirname(file), links[0]![1])).toBe(join(outDir, 'NOTICE.txt'))
      }
    })
  })

  it('publishes the privacy and security policies, and no security.txt while SECURITY.md has no address (DSK-08)', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'nexgile-site-'))
    try {
      const repo = join(import.meta.dir, '..', '..')
      const securityMarkdown = readFileSync(join(repo, 'SECURITY.md'), 'utf-8')
      const result = await buildNexgileSite({ outDir })
      expect(result.policyPages).toEqual([join(outDir, 'privacy', 'index.html'), join(outDir, 'security', 'index.html')])
      const privacy = readFileSync(result.policyPages[0]!, 'utf-8')
      expect(privacy).toContain('<title>Nexgile Code Privacy Policy · Nexgile Code</title>')
      expect(privacy).toContain('Crash reports (opt-in)')
      expect(privacy).toContain('id="crash-reports-opt-in"')
      expect(privacy).toContain('<header><a href="../">Nexgile Code</a></header>')
      const security = readFileSync(result.policyPages[1]!, 'utf-8')
      expect(security).toContain('Reporting a Vulnerability')

      // The repository holds placeholders until the owner gives the addresses
      if (securityContactOf(securityMarkdown) === undefined) {
        expect(result.securityTxt).toBeNull()
        expect(existsSync(join(outDir, '.well-known', 'security.txt'))).toBe(false)
        expect(result.warnings.some(w => w.includes('security.txt not written'))).toBe(true)
      }
      if (securityMarkdown.includes('<security contact>')) {
        expect(result.warnings.some(w => w.includes('SECURITY.md still has the <security contact> placeholder'))).toBe(true)
      }
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  })

  it('writes security.txt with the RFC 9116 fields once SECURITY.md names an address, and removes a stale one when it does not', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'nexgile-site-'))
    const policiesDir = mkdtempSync(join(tmpdir(), 'nexgile-policies-'))
    try {
      const now = new Date('2026-11-30T12:00:00Z')
      writeFileSync(join(policiesDir, 'PRIVACY.md'), '# Privacy\n\nWrite to privacy@example.test.\n')
      writeFileSync(join(policiesDir, 'SECURITY.md'), [
        '# Security Policy', '', '## Reporting a Vulnerability', '', '### How to Report', '',
        'Email **security@example.test**. Members can also use the Security tab.', '',
        '### What to Expect', '', 'Write to other@example.test about anything else.', '',
      ].join('\n'))
      const result = await buildNexgileSite({ outDir, policiesDir, now, siteUrl: 'https://site.example.test/' })
      expect(result.securityTxt).toBe(join(outDir, '.well-known', 'security.txt'))
      const text = readFileSync(result.securityTxt!, 'utf-8')
      expect(text).toBe([
        'Contact: mailto:security@example.test',
        `Expires: ${new Date(now.getTime() + SECURITY_TXT_VALID_DAYS * 86_400_000).toISOString()}`,
        'Policy: https://site.example.test/security',
        'Preferred-Languages: en',
        'Canonical: https://site.example.test/.well-known/security.txt',
        '',
      ].join('\n'))
      expect(checkSecurityTxt(text, now)).toEqual([])
      expect(result.warnings).toEqual([])

      // The address goes again: the next build leaves no security.txt behind
      writeFileSync(join(policiesDir, 'SECURITY.md'), '# Security Policy\n\n### How to Report\n\nEmail **<security contact>**.\n')
      const again = await buildNexgileSite({ outDir, policiesDir, now })
      expect(again.securityTxt).toBeNull()
      expect(existsSync(join(outDir, '.well-known', 'security.txt'))).toBe(false)
    } finally {
      rmSync(outDir, { recursive: true, force: true })
      rmSync(policiesDir, { recursive: true, force: true })
    }
  })
})

describe('security.txt (DSK-08 step 6a)', () => {
  const now = new Date('2026-11-30T00:00:00Z')
  const day = 86_400_000
  const withExpires = (at: Date) => securityTxt({ contact: 'security@example.test', now }).replace(/^Expires: .*$/m, `Expires: ${at.toISOString()}`)

  it('fails when Expires is under 30 days away, passes from 30 days, and fails beyond a year', () => {
    expect(SECURITY_TXT_MIN_DAYS_LEFT).toBe(30)
    expect(checkSecurityTxt(withExpires(new Date(now.getTime() + 29 * day)), now)).toEqual([
      `security.txt expires in 29 days (${new Date(now.getTime() + 29 * day).toISOString()}): rebuild and publish the site`,
    ])
    expect(checkSecurityTxt(withExpires(new Date(now.getTime() - day)), now)[0]).toContain('expires in -1 days')
    expect(checkSecurityTxt(withExpires(new Date(now.getTime() + 30 * day)), now)).toEqual([])
    expect(checkSecurityTxt(withExpires(new Date(now.getTime() + 31 * day)), now)).toEqual([])
    expect(checkSecurityTxt(withExpires(new Date(now.getTime() + 365 * day)), now)).toEqual([])
    expect(checkSecurityTxt(withExpires(new Date(now.getTime() + 366 * day)), now)[0]).toContain('more than a year ahead')
  })

  it('names each missing field and a contact that is not mailto or https', () => {
    expect(checkSecurityTxt('', now)).toEqual([
      'security.txt has no Contact field',
      'security.txt has no Expires field',
      'security.txt has no Policy field',
      'security.txt has no Preferred-Languages field',
    ])
    const text = securityTxt({ contact: 'security@example.test', now })
    expect(checkSecurityTxt(text.replace('mailto:security@example.test', 'security@example.test'), now)).toEqual([
      'security.txt Contact must start with mailto: or https://, not "security@example.test"',
    ])
    expect(checkSecurityTxt(text.replace(/^Expires: .*$/m, 'Expires: soon'), now)).toEqual(['security.txt Expires is not a date: "soon"'])
  })

  it('takes the contact from the How to Report section only', () => {
    expect(securityContactOf('# S\n\n### How to Report\n\nEmail **<security contact>**.\n\n### Scope\n\nask@example.test\n')).toBeUndefined()
    expect(securityContactOf('# S\n\n### How to Report\n\nEmail [sec@example.test](mailto:sec@example.test).\n')).toBe('sec@example.test')
    expect(securityContactOf('# S\n\nsec@example.test\n')).toBeUndefined()
  })
})
