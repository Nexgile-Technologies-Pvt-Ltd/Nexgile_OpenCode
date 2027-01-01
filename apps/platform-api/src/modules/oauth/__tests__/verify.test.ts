/** HND-06 step 10: each case where `verifyAccessToken` answers null, the principal it gives, and `toMcpAuthInfo`. */
import { describe, expect, test } from 'bun:test'
import type { Db, Tx } from '@nexgile/db'
import { createLogger } from '../../../observability/logger.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { createOAuthMetrics } from '../metrics.ts'
import { newCredential } from '../tokens.ts'
import { createOAuthVerifier, expectedPath, GRANT_TOUCH_EVERY_MS, toMcpAuthInfo } from '../verify.ts'

const URL_ = 'https://nexgile.example'
const NOW = Date.parse('2026-12-02T10:00:00Z')

interface Row {
  kind: 'access' | 'refresh'
  resource: string | null
  scopes: string[]
  expires_at: Date
  revoked_at: Date | null
  grant_id: string
  family_id: string
  user_id: string
  client_id: string
  client_name: string
  grant_revoked_at: Date | null
  grant_last_used_at: Date | null
  client_disabled_at: Date | null
  user_inactive: boolean
}

const good = (over: Partial<Row> = {}): Row => ({
  kind: 'access',
  resource: '/mcp',
  scopes: ['specs:read'],
  expires_at: new Date(NOW + 3_600_000),
  revoked_at: null,
  grant_id: '0193a0a0-0000-7000-8000-000000000001',
  family_id: '0193a0a0-0000-7000-8000-000000000003',
  user_id: '0193a0a0-0000-7000-8000-000000000002',
  client_id: 'ngc_3q2Xc8bKpZ0aR1sT5uV7wA',
  client_name: 'Inspector',
  grant_revoked_at: null,
  grant_last_used_at: new Date(NOW - 60_000),
  client_disabled_at: null,
  user_inactive: false,
  ...over,
})

/** A Db whose `system` answers the verifier's lookup with `row` and records every query name. */
function scriptedDb(row: Row | null | Error) {
  const queries: string[] = []
  const tx = {
    named: (name: string) => async () => {
      queries.push(name)
      if (name === 'oauth.verify.lookup') {
        if (row instanceof Error) throw row
        return row ? [row] : []
      }
      return []
    },
  } as unknown as Tx
  const db = { system: async (_task: string, fn: (t: Tx) => Promise<unknown>) => fn(tx) } as unknown as Db
  return { db, queries }
}

function verifier(row: Row | null | Error, now = NOW) {
  const { db, queries } = scriptedDb(row)
  const metrics = createOAuthMetrics(new MetricsRegistry())
  const v = createOAuthVerifier({ db, now: () => now, publicUrl: `${URL_}/`, metrics, log: createLogger({ env: 'test', version: 't', format: 'json', level: 'error', write: () => {} }) })
  return { v, queries, metrics }
}

describe('verifyAccessToken', () => {
  test('a valid token for the expected resource gives the principal, by identifier or by path', async () => {
    const token = newCredential('access')
    const { v, metrics } = verifier(good())
    const p = await v.verifyAccessToken(token, `${URL_}/mcp`)
    expect(p).toEqual({
      kind: 'oauth',
      userId: '0193a0a0-0000-7000-8000-000000000002',
      clientId: 'ngc_3q2Xc8bKpZ0aR1sT5uV7wA',
      clientName: 'Inspector',
      grantId: '0193a0a0-0000-7000-8000-000000000001',
      familyId: '0193a0a0-0000-7000-8000-000000000003',
      identityProviderId: null,
      scopes: ['specs:read'],
      resource: `${URL_}/mcp`,
      expiresAt: Math.floor((NOW + 3_600_000) / 1000),
    })
    expect(await v.verifyAccessToken(token, '/mcp')).not.toBeNull()
    expect(await v.verifyAccessToken(token, `${URL_}/mcp/`)).not.toBeNull()
    expect(metrics.verify.get({ outcome: 'ok' })).toBe(3)
  })

  test('null for a string that is not an access token, without a query', async () => {
    const { v, queries, metrics } = verifier(good())
    for (const raw of ['', 'ngat_short', newCredential('refresh'), newCredential('code'), `ngat_${'x'.repeat(42)}+`, 'Bearer x']) {
      expect(await v.verifyAccessToken(raw, '/mcp')).toBeNull()
    }
    expect(queries).toEqual([])
    expect(metrics.verify.get({ outcome: 'malformed' })).toBe(6)
  })

  const cases: Array<[string, Row | null, string]> = [
    ['an unknown hash', null, 'unknown'],
    ['a refresh token row', good({ kind: 'refresh' }), 'not_access'],
    ['an expired token (fake clock, at the second it expires)', good({ expires_at: new Date(NOW) }), 'expired'],
    ['a revoked token', good({ revoked_at: new Date(NOW - 1000) }), 'revoked'],
    ['a revoked grant (Connected apps, refresh reuse)', good({ grant_revoked_at: new Date(NOW - 1000) }), 'grant_revoked'],
    ['a client turned off', good({ client_disabled_at: new Date(NOW - 1000) }), 'client_disabled'],
    ['a disabled, suspended or deleted person', good({ user_inactive: true }), 'user_inactive'],
    ['a token for /api checked for /mcp', good({ resource: '/api' }), 'wrong_resource'],
  ]
  for (const [name, row, outcome] of cases) {
    test(`null for ${name} (${outcome})`, async () => {
      const { v, metrics } = verifier(row)
      expect(await v.check(newCredential('access'), `${URL_}/mcp`)).toEqual({ principal: null, outcome: outcome as never })
      expect(metrics.verify.get({ outcome })).toBe(1)
    })
  }

  test('null for a resource of another server or one that is not a resource here', async () => {
    const token = newCredential('access')
    const { v } = verifier(good())
    for (const expected of ['https://other.example/mcp', `${URL_}/workspaces`, `${URL_}/mcp#x`, 'mcp', '']) {
      expect(await v.verifyAccessToken(token, expected)).toBeNull()
    }
  })

  test('HND-05: a /gateway token passes only for /gateway, and an /mcp or /api token never passes for /gateway', async () => {
    const token = newCredential('access')
    const gateway = verifier(good({ resource: '/gateway', scopes: ['workspaces:connect'] })).v
    expect(await gateway.verifyAccessToken(token, `${URL_}/gateway`)).toMatchObject({ resource: `${URL_}/gateway`, scopes: ['workspaces:connect'] })
    expect(await gateway.verifyAccessToken(token, '/mcp')).toBeNull()
    expect(await gateway.verifyAccessToken(token, '/api')).toBeNull()
    for (const resource of ['/mcp', '/api'] as const) {
      expect(await verifier(good({ resource, scopes: ['specs:read'] })).v.check(token, '/gateway')).toEqual({ principal: null, outcome: 'wrong_resource' })
    }
  })

  test('the expiry counts on every call: the same token stops working once the clock passes it', async () => {
    const token = newCredential('access')
    const row = good({ expires_at: new Date(NOW + 1000) })
    expect(await verifier(row, NOW + 999).v.verifyAccessToken(token, '/mcp')).not.toBeNull()
    expect(await verifier(row, NOW + 1000).v.verifyAccessToken(token, '/mcp')).toBeNull()
  })

  test("the grant's last use is written at most once per 5 minutes, with its client's", async () => {
    const fresh = verifier(good({ grant_last_used_at: new Date(NOW - GRANT_TOUCH_EVERY_MS + 1000) }))
    await fresh.v.verifyAccessToken(newCredential('access'), '/mcp')
    expect(fresh.queries).toEqual(['oauth.verify.lookup'])
    const stale = verifier(good({ grant_last_used_at: new Date(NOW - GRANT_TOUCH_EVERY_MS) }))
    await stale.v.verifyAccessToken(newCredential('access'), '/mcp')
    expect(stale.queries.sort()).toEqual(['oauth.client.touch', 'oauth.grant.touch', 'oauth.verify.lookup'])
    const never = verifier(good({ grant_last_used_at: null }))
    await never.v.verifyAccessToken(newCredential('access'), '/mcp')
    expect(never.queries).toContain('oauth.grant.touch')
  })

  test('a database failure is thrown and counted as error, never as a refusal', async () => {
    const { v, metrics } = verifier(new Error('connection refused'))
    await expect(v.verifyAccessToken(newCredential('access'), '/mcp')).rejects.toThrow('connection refused')
    expect(metrics.verify.get({ outcome: 'error' })).toBe(1)
  })

  test('expectedPath takes a path or an identifier of this server', () => {
    expect(expectedPath(URL_, '/mcp')).toBe('/mcp')
    expect(expectedPath(URL_, '/api')).toBe('/api')
    expect(expectedPath(URL_, `${URL_}/api`)).toBe('/api')
    expect(expectedPath(URL_, '/gateway')).toBe('/gateway')
    expect(expectedPath(URL_, '/workspaces')).toBeNull()
    expect(expectedPath(URL_, 'https://evil.example/mcp')).toBeNull()
  })
})

describe('toMcpAuthInfo', () => {
  test("gives the SDK's AuthInfo: token, client, scopes, expiry in seconds, the resource as a URL", async () => {
    const token = newCredential('access')
    const p = (await verifier(good({ scopes: ['specs:read', 'specs:write'] })).v.verifyAccessToken(token, '/mcp'))!
    const info = toMcpAuthInfo(p, token)
    expect(info).toMatchObject({ token, clientId: p.clientId, scopes: ['specs:read', 'specs:write'], expiresAt: p.expiresAt })
    expect(info.resource?.href).toBe(`${URL_}/mcp`)
    expect(info.extra).toEqual({ userId: p.userId, grantId: p.grantId, clientName: 'Inspector' })
  })
})
