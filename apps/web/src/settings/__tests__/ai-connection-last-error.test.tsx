/**
 * WEB-17: the "Last error" cell of a shared AI connection, rendered on the server (no effects run), as
 * code-index-lines.test.tsx does: "None reported" for null, the words for the code with the workspace and the time,
 * "a deleted workspace" when it is gone, names as text, and never more than the code. The column in the page and who
 * sees it: apps/web/e2e/org-ai-settings.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { AI_CONNECTION_ERROR_CODES, type AiConnectionLastError } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { LastError } from '../AiConnectionLastError'
import { LAST_ERROR_KEYS } from '../ai-settings-org-model'
import { formatShortDateTime } from '../format'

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

const AT = '2026-12-09T22:40:00.000Z'
const WS = '0190a9b2-0000-7000-8000-00000000000a'
/**
 * "9 Dec 2026, 22:40" as this machine's Intl writes it: macOS's ICU joins the date and the time with " at " (as
 * general-page.test.ts found), so the words around it are pinned and the time is the formatter's own.
 */
const AT_SHOWN = formatShortDateTime(AT, 'en-GB', 'UTC')

function render(lastError: AiConnectionLastError | null): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <LastError lastError={lastError} locale="en-GB" timeZone="UTC" />
    </I18nextProvider>,
  )
}

/** What the cell reads as: the tags dropped and React's escapes undone. */
function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, '\'')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

describe('the Last error cell', () => {
  test('none reported', () => {
    const html = render(null)
    expect(text(html)).toBe('None reported')
    expect(html).toContain('data-ai-last-error=""')
  })

  test('a refused key: the words, the workspace and the time, in that order', () => {
    const html = render({ code: 'invalid_api_key', at: AT, workspaceId: WS, workspaceName: 'Docs' })
    expect(AT_SHOWN).toMatch(/^9 Dec 2026\b.*\b22:40$/)
    expect(text(html)).toBe(`The provider refused the key. Replace the key. In Docs, ${AT_SHOWN}`)
    expect(html).toContain('data-ai-last-error="invalid_api_key"')
    expect(html).toContain(`data-ai-last-error-at="${AT}"`)
  })

  test('every code renders its own words and no code itself', () => {
    for (const code of AI_CONNECTION_ERROR_CODES) {
      const shown = text(render({ code, at: AT, workspaceId: WS, workspaceName: 'Docs' }))
      expect(shown.startsWith(i18n.t(LAST_ERROR_KEYS[code]))).toBe(true)
      expect(shown).not.toContain(code)
    }
  })

  test('a workspace deleted since (its row gone, or deleted and kept): "a deleted workspace"', () => {
    expect(text(render({ code: 'rate_limited', at: AT, workspaceId: null, workspaceName: null }))).toBe(`The provider's rate limit was reached. In a deleted workspace, ${AT_SHOWN}`)
    expect(text(render({ code: 'rate_limited', at: AT, workspaceId: WS, workspaceName: null }))).toContain('In a deleted workspace,')
  })

  test('a workspace name is text, never markup', () => {
    const html = render({ code: 'network_error', at: AT, workspaceId: WS, workspaceName: '<img src=x onerror=alert(1)> & "Ops"' })
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Ops&quot;')
  })

  test('a time that does not parse shows no time rather than "Invalid Date"', () => {
    const shown = text(render({ code: 'billing_error', at: 'not a time', workspaceId: WS, workspaceName: 'Docs' }))
    expect(shown).toBe('The provider reported a billing problem on the account. In Docs,')
    expect(shown).not.toContain('Invalid')
  })
})
