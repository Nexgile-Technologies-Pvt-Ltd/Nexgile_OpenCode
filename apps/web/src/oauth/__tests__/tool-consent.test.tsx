/** USE-8: the card on which a person agrees that another AI tool uses the company map, with the English sentences. Pressing it: `apps/web/e2e/company-map-from-other-tools.e2e.ts`. */
import { createRef } from 'react'
import { describe, expect, test } from 'bun:test'
import type { OAuthConsentRequest, OAuthScope } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { ToolConsent } from '../ToolConsent'

const MAP: OAuthScope[] = ['company_map:read', 'data:read', 'company_map:write']
const asks = (scopes: OAuthScope[], more: Partial<OAuthConsentRequest> = {}): OAuthConsentRequest => ({
  id: '0193a0a0-0000-7000-8000-000000000001', client: { id: 'c1', name: 'Desk <b>assistant</b>', kind: 'registered', host: null, verified: false }, redirectHost: '127.0.0.1', loopbackOnly: true,
  scopes: scopes.map((scope) => ({ scope, granted: false })), resources: ['/mcp'], expiresAt: '2027-01-01T10:00:00.000Z', ...more,
})
const card = (request: OAuthConsentRequest, busy = false) => render(<ToolConsent request={request} email="mia@acme.test" busy={busy} heading={createRef()} onDecide={() => {}} />)
const ticks = (html: string) => [...html.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].map(([input]) => ({ on: input.includes('checked=""'), off: input.includes('disabled=""') }))
const text = (html: string) => textOf(html).replaceAll(/\s+/g, ' ')

describe('another AI tool asks for the company map', () => {
  test('the page says who, where, and each right with a tick of its own; a name stays a name', () => {
    const html = card(asks(MAP, { mapIn: ['Acme Dev', 'Globex'] }))
    expect(text(html)).toContain('asks for these rights in Acme Dev and Globex.')
    for (const scope of ['companyMapRead', 'dataRead', 'companyMapWrite']) expect(text(html)).toContain(en(`web.oauth.scope.${scope}`))
    expect(ticks(html)).toEqual([{ on: true, off: false }, { on: true, off: false }, { on: true, off: false }])
    expect(text(html)).toContain(en('web.oauth.tool.never'))
    expect(html).not.toContain('<b>assistant</b>')
    expect(html).toContain('data-oauth-allow-read-only')
    expect(text(html)).not.toMatch(/web\.oauth|undefined|Cowork|Specs/)
  })

  test('only what it does not change: no "read only"; while an answer is on its way nothing can be turned', () => {
    const html = card(asks(['company_map:read', 'data:read'], { mapIn: ['Acme Dev'] }), true)
    expect(html).not.toContain('data-oauth-allow-read-only')
    expect(ticks(html)).toEqual([{ on: true, off: true }, { on: true, off: true }])
  })

  test('beside threads and Specs: three parts, each with its places, and ticks in the first one only', () => {
    const html = card(asks(['specs:read', 'cowork:read', ...MAP], { coworkIn: ['Acme Dev'], mapIn: ['Globex'] }))
    expect([...html.matchAll(/data-oauth-area="(\w+)"/g)].map(([, area]) => area)).toEqual(['map', 'cowork', 'specs'])
    expect(text(html)).toContain('In the company map, in Globex')
    expect(text(html)).toContain('In Cowork, in Acme Dev')
    expect(ticks(html)).toHaveLength(3)
  })

  test('the last press did not arrive: the card says why, before the buttons that are still there', () => {
    const html = render(<ToolConsent request={asks(MAP, { mapIn: ['Acme Dev'] })} email={null} busy={false} heading={createRef()} notice={<p>Nobody answered.</p>} onDecide={() => {}} />)
    expect(html.indexOf('Nobody answered.')).toBeGreaterThan(html.indexOf('data-oauth-client-verified'))
    expect(html.indexOf('data-oauth-allow')).toBeGreaterThan(html.indexOf('Nobody answered.'))
  })

  test('turned on nowhere: it says so, and there is nothing to allow', () => {
    for (const request of [asks(MAP, { mapIn: [] }), asks(['cowork:read', 'data:read'], { coworkIn: [], mapIn: [] })]) {
      const html = card(request)
      expect(html).toContain('data-oauth-tool-consent="nowhere"')
      expect(text(html)).toContain('asks for rights that are not turned on for you, so there is nothing to allow.')
      expect(ticks(html)).toEqual([])
      expect(html).not.toMatch(/data-oauth-allow/)
      expect(html).toContain('data-oauth-cancel')
    }
    expect(text(card(asks(['cowork:read'], { coworkIn: [] })))).toContain('asks to see and start threads in Cowork.')
  })
})
