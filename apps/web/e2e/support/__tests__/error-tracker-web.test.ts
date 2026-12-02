/**
 * OPS-07: the consent journey's fake error tracker. Its request log tells a Sentry envelope's items apart by their item
 * header lines (`event`, `session`), never by the payload's own JSON; it records every request and answers with CORS
 * headers, so the page logs nothing. The Vite part (a web app build with the tracker's address) runs only in the
 * journey, against the stack.
 */
import { describe, expect, it } from 'bun:test'
import { envelopeItemTypes, TRACKER_KEY, TRACKER_PROJECT } from '../error-tracker-web.ts'

const header = JSON.stringify({ event_id: '0'.repeat(32), sent_at: '2026-12-02T10:00:00.000Z', sdk: { name: 'sentry.javascript.react', version: '10.36.0' } })

describe('envelopeItemTypes', () => {
  it('reads the item headers, in order, and skips the envelope header and the payloads', () => {
    const body = [
      header,
      JSON.stringify({ type: 'session' }),
      JSON.stringify({ sid: 'a', status: 'ok', type: 'not-an-item-header' }),
      JSON.stringify({ type: 'event', length: 42 }),
      JSON.stringify({ exception: { values: [{ type: 'Error', value: 'nexgile-e2e-after-consent' }] } }),
    ].join('\n')
    expect(envelopeItemTypes(body)).toEqual(['session', 'event'])
  })

  it('an envelope that is not JSON lines, or has no items, has no types', () => {
    expect(envelopeItemTypes('')).toEqual([])
    expect(envelopeItemTypes(header)).toEqual([])
    expect(envelopeItemTypes(`${header}\nnot json\n{"type":7}`)).toEqual([])
  })

  it('the address names a project and a public key only', () => {
    expect(TRACKER_PROJECT).toMatch(/^\d+$/)
    expect(TRACKER_KEY).toMatch(/^[a-z0-9]+$/)
  })
})
