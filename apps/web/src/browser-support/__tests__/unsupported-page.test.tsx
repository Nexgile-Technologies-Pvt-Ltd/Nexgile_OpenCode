/**
 * WEB-12 steps 1 and 2: the unsupported-browser page, the "Continue anyway" choice for the tab, the breadcrumbs, the
 * policy table against docs/cloud/supported-browsers.md, and the static fallback notice in index.html.
 *
 * The page is rendered on the server (no effects run), as ai-settings-roles.test.tsx does. The page in a real browser,
 * with a feature stubbed off, and its axe scan: apps/web/e2e/browsers.e2e.ts (M4).
 */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { browserBreadcrumb, browserFamily, CONTINUE_ANYWAY_KEY, continuedAnyway, rememberContinueAnyway, showsUnsupportedPage } from '../gate'
import { SUPPORTED_BROWSERS } from '../policy'
import { BrowserSupportGate } from '../BrowserSupportGate'
import UnsupportedBrowserPage from '../UnsupportedBrowserPage'

// As ai-settings-roles.test.tsx: the renderer of the React build another file may have loaded first
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()

const ROOT = join(import.meta.dir, '../../../../..')
const words = en as Record<string, string>
const html = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
const render = (node: React.ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)

/** A `sessionStorage` stand-in */
function tabStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial))
  return { items, getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) }
}

const FIREFOX_115 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:115.0) Gecko/20100101 Firefox/115.0'
const SAFARI_15 = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Safari/605.1.15'

describe('the policy', () => {
  test('has the five rows of the issue, each with words in en.json', () => {
    expect(SUPPORTED_BROWSERS.map(b => b.id)).toEqual(['chrome', 'edge', 'firefox', 'safari-macos', 'safari-ios'])
    for (const browser of SUPPORTED_BROWSERS) {
      expect(words[browser.nameKey]).toBeTruthy()
      expect(words[browser.versionsKey]).toBeTruthy()
    }
  })

  test('docs/cloud/supported-browsers.md has the same table, row for row', () => {
    const doc = readFileSync(join(ROOT, 'docs/cloud/supported-browsers.md'), 'utf8')
    const table = doc.split('## The policy')[1]!.split('\n## ')[0]!
    const rows = table.split('\n').filter(line => line.startsWith('| ') && !line.startsWith('| Browser') && !line.startsWith('|---'))
    const cells = rows.map(row => row.split('|').slice(1, 3).map(cell => cell.trim()))
    expect(cells).toEqual(SUPPORTED_BROWSERS.map(b => [words[b.nameKey]!, words[b.versionsKey]!]))
  })
})

describe('the unsupported page', () => {
  test('says the browser is not supported, lists the policy and keeps the missing ids in a closed Details section', () => {
    const markup = render(<UnsupportedBrowserPage missing={['css-has', 'css-oklch']} onContinue={() => {}} />)
    expect(markup).toContain('<main id="main"')
    expect(markup).toMatch(new RegExp(`<h1[^>]*tabindex="-1"[^>]*>${html(words['web.browser.unsupported.title']!)}</h1>`))
    for (const browser of SUPPORTED_BROWSERS) {
      expect(markup).toContain(html(words[browser.nameKey]!))
      expect(markup).toContain(html(words[browser.versionsKey]!))
    }
    // Closed: no `open` attribute
    expect(markup).toMatch(/<details class="[^"]*"><summary[^>]*>Details<\/summary>/)
    expect(markup).toContain('<li><code>css-has</code></li><li><code>css-oklch</code></li>')
    expect(markup).toContain(`>${html(words['web.browser.unsupported.continue']!)}</button>`)
    expect(markup).toContain(html(words['web.browser.unsupported.continueHint']!))
    // No raw key on the page
    expect(markup).not.toMatch(/\bweb\.[A-Za-z]+\.[A-Za-z.]+\b/)
  })

  test('the gate shows the shell when nothing required is missing, else the page, which it fetches then', async () => {
    const shell = <p>the shell</p>
    expect(render(<BrowserSupportGate missing={[]}>{shell}</BrowserSupportGate>)).toBe('<p>the shell</p>')
    const gate = <BrowserSupportGate missing={['css-has']}>{shell}</BrowserSupportGate>
    expect(render(gate)).not.toContain('the shell')
    while (!render(gate).includes('<main')) await new Promise(resolve => setTimeout(resolve, 5))
    const page = render(gate)
    expect(page).toContain('data-testid="unsupported-browser"')
    expect(page).not.toContain('the shell')
  })
})

describe('Continue anyway', () => {
  test('is kept for the tab: a tab that chose it shows the shell, a new tab (empty storage) asks again', () => {
    const tab = tabStorage()
    expect(continuedAnyway(tab)).toBe(false)
    expect(showsUnsupportedPage(['css-has'], continuedAnyway(tab))).toBe(true)
    rememberContinueAnyway(tab)
    expect(tab.items.get(CONTINUE_ANYWAY_KEY)).toBe('1')
    expect(showsUnsupportedPage(['css-has'], continuedAnyway(tab))).toBe(false)
    expect(continuedAnyway(tabStorage())).toBe(false)
  })

  test('storage that is missing or throws never stops the page', () => {
    expect(continuedAnyway(null)).toBe(false)
    const throwing = { getItem: () => { throw new Error('SecurityError') }, setItem: () => { throw new Error('QuotaExceededError') } }
    expect(continuedAnyway(throwing)).toBe(false)
    expect(() => rememberContinueAnyway(throwing)).not.toThrow()
    expect(() => rememberContinueAnyway(null)).not.toThrow()
  })

  test('a browser with every required feature never shows the page, whatever the tab chose', () => {
    expect(showsUnsupportedPage([], false)).toBe(false)
    expect(showsUnsupportedPage([], true)).toBe(false)
  })
})

describe('the breadcrumbs', () => {
  test('carry only the missing ids and the browser family', () => {
    expect(browserBreadcrumb('browser_unsupported', ['css-has', 'array-find-last'], FIREFOX_115)).toEqual({
      category: 'browser',
      message: 'browser_unsupported',
      data: { missing: 'css-has,array-find-last', family: 'Firefox' },
    })
    const crumb = browserBreadcrumb('browser_continue_anyway', ['css-has'], SAFARI_15)
    expect(crumb).toEqual({ category: 'browser', message: 'browser_continue_anyway', data: { missing: 'css-has', family: 'Safari' } })
    // Not the version, the OS or the user agent
    expect(JSON.stringify(crumb)).not.toMatch(/15\.6|Macintosh|Mozilla/)
  })

  test('an unknown or empty user agent is "Other"', () => {
    expect(browserFamily('SomeBrowser/1.0')).toBe('Other')
    expect(browserFamily('')).toBe('Other')
    expect(browserFamily(undefined)).toBe('Other')
  })
})

describe('the fallback notice in index.html', () => {
  const page = readFileSync(join(ROOT, 'apps/web/src/index.html'), 'utf8')
  const root = page.slice(page.indexOf('<div id="root">'), page.indexOf('<script type="module"'))

  test('is inside #root after the loader, so React removes it with the loader when the app renders', () => {
    expect(root.indexOf('id="_loader"')).toBeGreaterThan(-1)
    expect(root.indexOf('id="_unsupported"')).toBeGreaterThan(root.indexOf('id="_loader"'))
    expect(root).toMatch(/<p id="_unsupported">[^<]*Chrome, Microsoft Edge, Firefox or Safari\.<\/p>/)
  })

  test('is hidden until a 15 second CSS animation shows it, with no script of its own', () => {
    expect(root).toMatch(/#_unsupported \{[^}]*visibility:hidden;[^}]*animation:_late 0s 15s forwards;/)
    expect(root).toContain('@keyframes _late { to { visibility:visible } }')
    expect(root).not.toContain('<script')
    // The only inline script of the page is still the theme's (WEB-10 hashes it)
    expect(page.match(/<script>/g)?.length).toBe(1)
  })
})
