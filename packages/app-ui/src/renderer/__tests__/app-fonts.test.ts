/**
 * FND-02: the desktop's windows use the app's own Inter and JetBrains Mono (packages/ui's
 * styles/fonts.css, the web app's file), and no window asks Google Fonts or another host for a font.
 * A runner or a computer without Inter installed then draws the same text as one with it, and the
 * app makes no font request the person did not choose (PRIVACY.md).
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const RENDERER = resolve(import.meta.dir, '..')
const read = (file: string) => readFileSync(join(RENDERER, file), 'utf8')
const pages = readdirSync(RENDERER).filter(file => file.endsWith('.html')).sort()

/** The CSP of a page's meta tag, as directive name to its sources */
function policy(html: string): Map<string, string[]> {
  const content = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1] ?? ''
  return new Map(content.split(';').map(part => part.trim().split(/\s+/)).filter(([name]) => name).map(([name, ...sources]) => [name!, sources]))
}

describe('the desktop loads its own fonts', () => {
  test('the renderer stylesheet imports fonts.css after the tokens and base that name the families', () => {
    const css = read('index.css')
    const at = (path: string) => css.indexOf(`@import "../../../../packages/ui/src/styles/${path}"`)
    expect(at('fonts.css')).toBeGreaterThan(at('base.css'))
    expect(at('base.css')).toBeGreaterThan(at('tokens.css'))
    expect(at('tokens.css')).toBeGreaterThan(-1)
  })

  test('every window\'s entry loads that stylesheet', () => {
    // Each page's script, and the modules it goes through to the one that imports index.css
    const chain: Record<string, string[]> = {
      'main.tsx': ['AppRoot.tsx'],
      'artifact-web.tsx': ['artifact-web-app.tsx', 'artifact-web-view.tsx'],
    }
    expect(pages).toEqual(['artifact-web.html', 'browser-empty-state.html', 'browser-toolbar.html', 'crafty.html', 'index.html', 'playground.html'])
    for (const page of pages) {
      const entry = /<script type="module" src="\.\/([^"]+\.tsx)"/.exec(read(page))?.[1]
      expect(entry, page).toBeDefined()
      const files = [entry!, ...(chain[entry!] ?? [])]
      for (let i = 1; i < files.length; i++) expect(read(files[i - 1]!), page).toContain(`'./${files[i]!.replace(/\.tsx$/, '')}'`)
      // the playground, a page for developers, has its own stylesheet, which begins with the app's
      const own = page === 'playground.html'
      expect(read(files.at(-1)!), page).toContain(own ? "import './playground/playground.css'" : "import './index.css'")
      if (own) expect(read('playground/playground.css')).toContain('@import "../index.css";')
    }
  })

  test('no page links a font stylesheet or preconnects to another host, and no policy lets one in', () => {
    for (const page of pages) {
      const html = read(page)
      expect(html, page).not.toMatch(/fonts\.(googleapis|gstatic)\.com/)
      expect(html, page).not.toMatch(/<link[^>]+href="(https?:)?\/\//)
      const csp = policy(html)
      expect(csp.get('font-src'), page).toBeDefined()
      for (const directive of ['font-src', 'style-src']) {
        expect((csp.get(directive) ?? []).filter(source => /^(https?:)?\/\/|^https?:$/.test(source)), `${page} ${directive}`).toEqual([])
      }
    }
  })
})
