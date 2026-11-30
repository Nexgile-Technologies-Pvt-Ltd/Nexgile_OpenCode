/**
 * The render check's seal (server-core `render-check-page.ts`, shared by the desktop and the runner, RUN-15):
 * the policy, the dialog guard and the refusal watcher first in the head, the watcher run without a browser.
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { NO_DIALOGS_SCRIPT } from '../hidden-page-guards'
import { CHECK_CSP, REFUSALS_KEY, ROWS_AT_REST_SCRIPT, sealPage, WATCH_REFUSALS_SCRIPT } from '../render-check-page'

type Listener = (event: Record<string, string>) => void

function runWatcher(window: Record<string, unknown>): { fire: Listener; capture: boolean | undefined; listeners: number } {
  const seen: { fire: Listener; capture: boolean | undefined; listeners: number } = { fire: () => {}, capture: undefined, listeners: 0 }
  const document = {
    addEventListener(type: string, listener: Listener, capture?: boolean) {
      expect(type).toBe('securitypolicyviolation')
      seen.fire = listener
      seen.capture = capture
      seen.listeners++
    },
  }
  new Function('window', 'document', WATCH_REFUSALS_SCRIPT)(window, document)
  return seen
}

describe('the refusal watcher', () => {
  test('keeps each refused load, its address and directive, where the check reads it', () => {
    const window: Record<string, unknown> = {}
    const { fire, capture } = runWatcher(window)
    expect(capture).toBe(true)
    fire({ blockedURI: 'https://example.com/pic.png', effectiveDirective: 'img-src', violatedDirective: 'img-src' })
    fire({ blockedURI: '', effectiveDirective: '', violatedDirective: 'script-src' })
    expect(window[REFUSALS_KEY]).toEqual([
      { url: 'https://example.com/pic.png', directive: 'img-src' },
      { url: 'inline', directive: 'script-src' },
    ])
    // Not enumerable, and the page cannot put another list in its place
    expect(Object.keys(window)).not.toContain(REFUSALS_KEY)
    expect(() => { 'use strict'; window[REFUSALS_KEY] = [] }).toThrow()
  })

  test('a page that took the name first keeps it, and nothing is listened to', () => {
    const window: Record<string, unknown> = {}
    Object.defineProperty(window, REFUSALS_KEY, { value: 'taken', configurable: false })
    expect(runWatcher(window).listeners).toBe(0)
    expect(window[REFUSALS_KEY]).toBe('taken')
  })
})

describe('the seal', () => {
  const first = `<meta http-equiv="Content-Security-Policy" content="${CHECK_CSP}"><script>${NO_DIALOGS_SCRIPT}</script><script>${WATCH_REFUSALS_SCRIPT}</script>`

  test('goes first in the page\'s own head, before anything the page has', () => {
    const page = sealPage('<!doctype html><html><head lang="en"><script>window.mine = 1</script></head><body></body></html>')
    expect(page.startsWith(`<!doctype html><html><head lang="en">${first}<script>window.mine = 1</script>`)).toBe(true)
  })

  test('makes a head when the page has none, and a whole page for a fragment', () => {
    expect(sealPage('<html><body>x</body></html>')).toBe(`<html><head>${first}</head><body>x</body></html>`)
    expect(sealPage('<p>x</p>')).toBe(`<!doctype html><html><head>${first}</head><body><p>x</p></body></html>`)
  })

  test('the rows stub only when asked, after the watcher', () => {
    expect(sealPage('<p>x</p>', true)).toContain(`${first}<script>${ROWS_AT_REST_SCRIPT}</script>`)
    expect(sealPage('<p>x</p>')).not.toContain(ROWS_AT_REST_SCRIPT)
  })
})

describe('the moved files stay on the server side (RUN-15)', () => {
  test('neither imports Electron, an app, the database or the DOM measures', () => {
    for (const file of ['render-check-page.ts', 'hidden-page-guards.ts']) {
      const source = readFileSync(join(import.meta.dir, '..', file), 'utf8')
      const specifiers = [...source.matchAll(/(?:from|import\(|require\()\s*['"]([^'"]+)['"]/g)].map(match => match[1]!)
      const offenders = specifiers.filter(specifier => /^electron($|\/)|^@nexgile\/(electron|web|cloud-runner|platform-api|db)($|\/)|(^|\/)apps\/|render-check-measure/.test(specifier))
      expect(offenders, file).toEqual([])
    }
  })
})
