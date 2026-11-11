/**
 * The Browser panel's issues list (BRW-06): its heading and rows, drawn from the page's issues.
 * Opening rows, Copy, Send to chat and Clear all are checked in the running app
 * (e2e/browser-issues.e2e.ts). Without the app's i18n set up, t() gives the keys.
 */
import { describe, expect, it } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { BrowserDiagnostic } from '@nexgile/shared/protocol'
import { BrowserIssuesList } from '../BrowserIssuesList'

const PAGE = 'http://127.0.0.1:4780/broken'
const failed = (id: number, url: string, status: number): BrowserDiagnostic => ({
  id, level: 'error', kind: 'request', text: '', url, method: 'GET', status, pageUrl: PAGE, at: Date.UTC(2026, 10, 10, 12, 0, id),
})

const render = (issues: BrowserDiagnostic[]) => renderToStaticMarkup(createElement(BrowserIssuesList, { issues, onSendToChat: () => {}, onClear: () => {} }))

describe('BrowserIssuesList', () => {
  it('shows nothing when the page has no issues', () => {
    expect(render([])).toBe('')
  })

  it('says Browser issues when something is an error, and offers the heading actions', () => {
    const html = render([
      failed(1, 'http://127.0.0.1:4780/img.png', 502),
      failed(2, 'http://127.0.0.1:4780/img.png', 502),
      failed(3, 'http://127.0.0.1:4780/other.png', 502),
      { id: 4, level: 'warning', kind: 'console', text: 'deprecated', pageUrl: PAGE },
    ])
    expect(html).toContain('data-browser-issues')
    expect(html).toContain('>browser.diagnostics.issues<')
    expect(html).toContain('aria-label="browser.diagnostics.sendAll"')
    expect(html).toContain('aria-label="browser.diagnostics.copyAll"')
    expect(html).toContain('aria-label="browser.diagnostics.clearAll"')
    // Rows show when the list is opened
    expect(html).not.toContain('data-kind=')
  })

  it('names the list "Browser diagnostics" when nothing is an error', () => {
    const html = render([{ id: 1, level: 'warning', kind: 'console', text: 'deprecated', pageUrl: PAGE }])
    expect(html).toContain('>browser.diagnostics.title<')
    expect(html).not.toContain('browser.diagnostics.issues')
  })
})
