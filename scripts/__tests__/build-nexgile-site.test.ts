import { describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { buildNexgileSite } from '../build-nexgile-site'
import { DOCS, getDocTarget, type DocFeature } from '../../packages/shared/src/docs/doc-links'

describe('buildNexgileSite', () => {
  it('publishes a docs page (and heading anchor) for every in-app doc link', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'nexgile-site-'))
    try {
      const result = buildNexgileSite({ outDir })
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
})
