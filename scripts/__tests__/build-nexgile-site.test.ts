import { describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { buildNexgileSite, parseSiteArgs, DEFAULT_OUT_DIR } from '../build-nexgile-site'
import { DOCS, GET_HELP_PAGE, INSTALLING_PAGE, getDocTarget, type DocFeature } from '../../packages/shared/src/docs/doc-links'
import { DOWNLOAD_PAGE_CSP, installerFileName } from '../nexgile-site/download-site'
import { RELEASE_KEY_FINGERPRINT, RELEASE_KEY_NOT_MADE, formatFingerprint, isFullFingerprint } from '../release/release-key'
import { RELEASE_KEY_FILE } from '../release/publish'
import { requiredBuildsFor } from '../release/matrix'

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
      expect(installers).toEqual([join(outDir, 'install-app.sh'), join(outDir, 'install-app.ps1')])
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
      for (const key of requiredBuildsFor('all')) {
        const href = `/releases/${version}/${installerFileName(key)}`
        expect({ key, linked: html.includes(`data-key="${key}"`) && html.includes(`href="${href}"`) }).toEqual({ key, linked: true })
      }
      // Without a manifest there are no sizes or checksums to show
      expect(html).not.toContain('class="size"')
      expect(html).toContain(`href="/releases/${version}/SHA256SUMS"`)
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
      for (const page of [INSTALLING_PAGE, GET_HELP_PAGE, 'app-settings', 'index']) {
        const html = readFileSync(join(outDir, 'docs', page, 'index.html'), 'utf-8')
        for (const url of urls(html)) {
          if (/^(https?:|mailto:)/.test(url)) continue
          const [path, anchor] = url.split('#') as [string, string | undefined]
          const target = path === '' ? join(outDir, 'docs', page, 'index.html') : join(outDir, 'docs', page, path, 'index.html')
          expect({ page, url, exists: existsSync(target) }).toEqual({ page, url, exists: true })
          if (anchor) expect({ page, url, anchor: readFileSync(target, 'utf-8').includes(`id="${anchor}"`) }).toEqual({ page, url, anchor: true })
        }
      }
      const installing = readFileSync(join(outDir, 'docs', INSTALLING_PAGE, 'index.html'), 'utf-8')
      for (const section of ['supported-systems', 'download', 'checking-a-download', 'macos', 'windows', 'linux', 'updates', 'uninstall', 'remove-your-data', 'troubleshooting']) {
        expect({ section, present: installing.includes(`id="${section}"`) }).toEqual({ section, present: true })
      }
      const help = readFileSync(join(outDir, 'docs', GET_HELP_PAGE, 'index.html'), 'utf-8')
      expect(help).toContain('Export Logs')
      expect(help).toContain('[REDACTED]')
    })
  })
})
