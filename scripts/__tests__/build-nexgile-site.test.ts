import { describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { buildNexgileSite } from '../build-nexgile-site'
import { DOCS, getDocTarget, type DocFeature } from '../../packages/shared/src/docs/doc-links'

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
})
