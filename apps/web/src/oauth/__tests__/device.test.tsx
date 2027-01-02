/** Signing in a program with a code (CLI-1): what the address says, what a refusal says, and what the consent page tells of whoever began it. */
import { describe, expect, test } from 'bun:test'
import type { OAuthConsentRequest } from '@nexgile/platform-client'
import { render } from '../../specs/__tests__/fixtures'
import { deviceProblem } from '../consent'
import { deviceAddress } from '../DevicePage'
import { AboutApp } from '../ToolConsent'

test('the address: a code is shown as people read it, anything else is no code', () => {
  expect(deviceAddress('?code=wdjbmjht')).toEqual({ code: 'WDJB-MJHT', done: null })
  expect(deviceAddress('?code=WDJB-MJHT&done=maybe')).toEqual({ code: 'WDJB-MJHT', done: null })
  expect(deviceAddress('?code=<script>')).toEqual({ code: '', done: null })
  expect(deviceAddress('')).toEqual({ code: '', done: null })
  expect(deviceAddress('?done=allowed').done).toBe('allowed')
  expect(deviceAddress('?done=refused').done).toBe('refused')
})

test('a refusal', () => {
  const refusal = (status: number, code: string) => ({ status, code, requestId: 'r-1' })
  expect(deviceProblem(refusal(404, 'not_found'))).toEqual({ kind: 'unknown' })
  expect(deviceProblem(refusal(403, 'feature_disabled'))).toEqual({ kind: 'off' })
  expect(deviceProblem(refusal(500, 'internal'))).toEqual({ kind: 'unexpected', words: { key: 'web.common.unexpectedWithId', values: { requestId: 'r-1' } } })
  expect(deviceProblem(new TypeError('fetch failed'))).toEqual({ kind: 'unexpected', words: { key: 'web.common.unexpected' } })
})

describe('what is known of the program', () => {
  const device = { userCode: 'WDJB-MJHT', askedFrom: '203.0.113.7', isHere: true, askedAt: new Date(Date.now() - 60_000).toISOString(), program: 'nexgile/1.2.3 (Linux)' }
  const shown = (more: Partial<typeof device> | { isHere: null } | { askedFrom: null; isHere: null } | { program: null }) =>
    render(<AboutApp email="editor@acme.test" request={{ client: { name: 'App', verified: true }, redirectHost: '', loopbackOnly: false, device: { ...device, ...more } } as unknown as OAuthConsentRequest} />)

  test('its code, its own name, when and from where it asks, and for whom', () => {
    const text = shown({})
    for (const words of ['WDJB-MJHT', 'nexgile/1.2.3 (Linux)', '203.0.113.7, the same place as this browser', 'only if you began the sign-in yourself', 'editor@acme.test']) expect(text).toContain(words)
    // Nothing goes to an address of the program, and nobody checked it
    expect(text).not.toContain('Your answer goes to')
    expect(text).not.toContain('Verified')
  })

  test('another place, one that cannot be compared, and none at all', () => {
    expect(shown({ isHere: false })).toContain('another place than this browser')
    expect(shown({ isHere: null })).toMatch(/>203\.0\.113\.7</)
    expect(shown({ askedFrom: null, isHere: null })).toContain('Not known')
    expect(shown({ program: null })).not.toContain('Its own name')
  })
})
