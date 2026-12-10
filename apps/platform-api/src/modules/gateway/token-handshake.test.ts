/** HND-05: the pure parts of token connections (token.ts); the sockets are in test/gateway-token.integration.ts. */
import { describe, expect, test } from 'bun:test'
import { PROTOCOL_VERSION } from '@nexgile/shared/protocol'
import { cloudWorkspaceRpcUrl } from '@nexgile/shared/cloud/config'
import { VERIFY_OUTCOMES } from '../oauth/metrics.ts'
import { TOKEN_HANDSHAKE_FAILURES } from './metrics.ts'
import { hasTokenInQuery, msUntilExpiry, readTokenHandshake, TOKEN_HANDSHAKE_MAX_BYTES, tokenFailure, wantsTokenConnection } from './token.ts'

const handshake = (extra: Record<string, unknown> = {}) => JSON.stringify({ id: 'h-1', type: 'handshake', protocolVersion: PROTOCOL_VERSION, token: 'ngat_abc', ...extra })
const url = (q: string) => new URL(`https://cloud.example/api/v1/orgs/o/workspaces/w/rpc${q}`)

describe('the upgrade address', () => {
  test('?auth=token asks for a token connection; nothing else does', () => {
    expect(wantsTokenConnection(url('?auth=token'))).toBe(true)
    for (const q of ['', '?auth=cookie', '?auth=TOKEN', '?token=x', '?auth=']) expect([q, wantsTokenConnection(url(q))]).toEqual([q, false])
  })

  test('a token or access_token parameter is a token in the address, even empty', () => {
    for (const q of ['?token=abc', '?access_token=abc', '?auth=token&token=abc', '?token=', '?access_token']) expect([q, hasTokenInQuery(url(q))]).toEqual([q, true])
    for (const q of ['', '?auth=token', '?tokens=1', '?accessToken=1']) expect([q, hasTokenInQuery(url(q))]).toEqual([q, false])
  })
})

describe('readTokenHandshake', () => {
  test('a handshake with a token passes, with its envelope', () => {
    const r = readTokenHandshake(handshake({ clientCapabilities: ['x'] }))
    expect(r).toMatchObject({ ok: true, token: 'ngat_abc', envelope: { type: 'handshake', clientCapabilities: ['x'] } })
    expect(readTokenHandshake(Buffer.from(handshake())).ok).toBe(true)
  })

  test('over 8 KB is refused before it is parsed (4104 handshake_too_large), exactly 8 KB passes', () => {
    const base = handshake({ pad: '' })
    const fill = (n: number) => handshake({ pad: 'x'.repeat(n - Buffer.byteLength(base)) })
    expect(Buffer.byteLength(fill(TOKEN_HANDSHAKE_MAX_BYTES))).toBe(TOKEN_HANDSHAKE_MAX_BYTES)
    expect(readTokenHandshake(fill(TOKEN_HANDSHAKE_MAX_BYTES)).ok).toBe(true)
    expect(readTokenHandshake(fill(TOKEN_HANDSHAKE_MAX_BYTES + 1))).toEqual({ ok: false, close: 'protocol', reason: 'handshake_too_large' })
    expect(readTokenHandshake('{'.repeat(9 * 1024))).toEqual({ ok: false, close: 'protocol', reason: 'handshake_too_large' })
  })

  test("PLT-08's handshake rules give 4104: not JSON, not a handshake, another protocol major version", () => {
    expect(readTokenHandshake('nope')).toEqual({ ok: false, close: 'protocol', reason: 'not_json' })
    expect(readTokenHandshake(JSON.stringify({ type: 'request', token: 't' }))).toEqual({ ok: false, close: 'protocol', reason: 'not_handshake' })
    expect(readTokenHandshake(handshake({ protocolVersion: '999.0' }))).toEqual({ ok: false, close: 'protocol', reason: 'protocol_version' })
  })

  test('a handshake without a usable token is 4106 invalid_token', () => {
    for (const token of [undefined, '', 42, null, ['t'], 'x'.repeat(4097)]) {
      expect(readTokenHandshake(handshake({ token }))).toEqual({ ok: false, close: 'token', reason: 'invalid_token' })
    }
  })
})

describe('tokenFailure', () => {
  test('ok with workspaces:connect connects; a token of /mcp or /api is wrong_resource; without the scope missing_scope', () => {
    expect(tokenFailure('ok', ['workspaces:connect'])).toBeNull()
    expect(tokenFailure('ok', ['specs:read', 'workspaces:connect'])).toBeNull()
    expect(tokenFailure('wrong_resource', null)).toBe('wrong_resource')
    expect(tokenFailure('ok', ['specs:read', 'specs:write'])).toBe('missing_scope')
    expect(tokenFailure('ok', [])).toBe('missing_scope')
  })

  test('every other verifier outcome is invalid_token, and every failure is a label of the metric', () => {
    for (const outcome of VERIFY_OUTCOMES.filter((o) => o !== 'ok' && o !== 'wrong_resource')) {
      expect([outcome, tokenFailure(outcome, null)]).toEqual([outcome, 'invalid_token'])
    }
    expect(tokenFailure('ok', null)).toBe('invalid_token')
    for (const f of ['invalid_token', 'wrong_resource', 'missing_scope'] as const) expect(TOKEN_HANDSHAKE_FAILURES).toContain(f)
  })
})

test('msUntilExpiry: the token expiry in seconds, from now in milliseconds; never negative', () => {
  expect(msUntilExpiry(1_000, 940_000)).toBe(60_000)
  expect(msUntilExpiry(1_000, 1_000_000)).toBe(0)
  expect(msUntilExpiry(1_000, 2_000_000)).toBe(0)
})

describe("the desktop's gateway address (HND-05)", () => {
  test('asks for a token connection, carries no token, and is the cookie path with the marker', () => {
    const orgId = '01936f3c-7a2b-7c4d-8e5f-60718293a4b1'
    const workspaceId = '01936f3c-7a2b-7c4d-8e5f-60718293a4c1'
    const url = new URL(cloudWorkspaceRpcUrl('https://cloud.example/', orgId, workspaceId))
    expect(url.href).toBe(`wss://cloud.example/api/v1/orgs/${orgId}/workspaces/${workspaceId}/rpc?auth=token`)
    expect(wantsTokenConnection(url)).toBe(true)
    expect(hasTokenInQuery(url)).toBe(false)
    expect(cloudWorkspaceRpcUrl('http://localhost:5180', orgId, workspaceId)).toStartWith('ws://localhost:5180/api/v1/')
    expect(() => cloudWorkspaceRpcUrl('https://cloud.example', '../x', workspaceId)).toThrow('ids')
  })
})
