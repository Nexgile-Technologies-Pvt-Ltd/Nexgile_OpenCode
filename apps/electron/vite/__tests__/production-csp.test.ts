/** Production renderer CSP (issue #9). */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { toProductionCspPolicy, toProductionHtml } from '../production-csp'

const RENDERER = join(import.meta.dir, '..', '..', '..', '..', 'packages', 'app-ui', 'src', 'renderer')
const cspOf = (html: string) => html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]*)"/)?.[1] ?? ''

describe('production CSP', () => {
  it('drops unsafe-eval and the React DevTools origin, keeps everything else', () => {
    expect(toProductionCspPolicy("default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' http://localhost:8097; connect-src 'self' ws://localhost:8097 https:"))
      .toBe("default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; connect-src 'self' https:;")
  })

  for (const page of ['index.html', 'playground.html', 'browser-toolbar.html', 'browser-empty-state.html']) {
    it(`${page}: production build has no unsafe-eval, no DevTools origin and no DevTools loader`, () => {
      const source = readFileSync(join(RENDERER, page), 'utf-8')
      const built = toProductionHtml(source)
      const csp = cspOf(built)
      expect(csp).toContain("default-src 'self'")
      expect(csp).not.toContain("'unsafe-eval'")
      expect(csp).not.toContain('localhost:8097')
      expect(built).not.toContain('http://localhost:8097')
      expect(built).not.toContain('dev-only')
      // wasm (syntax highlighting) keeps working
      if (cspOf(source).includes("'wasm-unsafe-eval'")) expect(csp).toContain("'wasm-unsafe-eval'")
    })
  }

  it('leaves the development CSP of index.html untouched (Vite HMR needs eval)', () => {
    const source = readFileSync(join(RENDERER, 'index.html'), 'utf-8')
    expect(cspOf(source)).toContain("'unsafe-eval'")
  })
})
