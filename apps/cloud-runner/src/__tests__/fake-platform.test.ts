/**
 * RUN-01 step 12: the fake platform itself, so every runner issue can trust it. Its JWKS, the tokens
 * it mints (checked against PLT-09's and PLT-15's claim schemas), its routes and what it records.
 * RUN-01 adds no `/internal/v1/runner/*` default answers; each later issue adds its routes' defaults
 * here, parsed with the schemas of `@nexgile/platform-client/internal`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from 'jose'
import { createTokenVerifier } from '../auth.ts'
import { readRunnerConfig } from '../config.ts'
import { JwksCache } from '../jwks.ts'
import { setLogWriters } from '../log.ts'
import { PlatformCallClaims, PLATFORM_CALL_TOKEN_TYP, RUNNER_ACCESS_TOKEN_TYP, RunnerTokenClaims } from '../token-claims.ts'
import { clientTokenClaims, generateSigningKey, signToken, JWKS_PATH, startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'

let platform: FakePlatform
beforeAll(async () => { platform = await startFakePlatform() })
afterAll(async () => { await platform.stop() })

const jwks = async () => (await (await fetch(platform.jwksUrl)).json()) as { keys: Array<Record<string, unknown>> }

describe('fake platform', () => {
  it('listens on 127.0.0.1 and serves the JWKS at PLT-09 path with public Ed25519 keys only', async () => {
    expect(platform.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect(platform.jwksUrl).toBe(`${platform.url}${JWKS_PATH}`)
    const set = await jwks()
    expect(set.keys).toHaveLength(1)
    expect(set.keys[0]).toMatchObject({ kty: 'OKP', crv: 'Ed25519', alg: 'EdDSA', use: 'sig', kid: platform.currentKey().kid })
    expect(set.keys[0]!.d).toBeUndefined()
  })

  it('mints client tokens that verify against its JWKS and match RunnerTokenClaims', async () => {
    const sub = crypto.randomUUID()
    const token = await platform.mintClientToken({ sub, role: 'viewer', name: 'Viewer V' })
    expect(decodeProtectedHeader(token)).toMatchObject({ alg: 'EdDSA', typ: RUNNER_ACCESS_TOKEN_TYP, kid: platform.currentKey().kid })
    const { payload } = await jwtVerify(token, createLocalJWKSet(await jwks() as never), { issuer: platform.issuer, audience: `nexgile-runner:${platform.workspaceId}`, typ: RUNNER_ACCESS_TOKEN_TYP })
    const claims = RunnerTokenClaims.parse(payload)
    expect(claims).toMatchObject({ sub, role: 'viewer', name: 'Viewer V', ws: platform.workspaceId, rid: platform.runnerId, org: platform.orgId, scope: 'rpc' })
    expect(claims.exp - claims.iat).toBe(60)
  })

  it('mints platform-call tokens that match PlatformCallClaims', async () => {
    const act = crypto.randomUUID()
    const token = await platform.mintPlatformCall({ service: 'test', actSub: act })
    expect(decodeProtectedHeader(token).typ).toBe(PLATFORM_CALL_TOKEN_TYP)
    const { payload } = await jwtVerify(token, createLocalJWKSet(await jwks() as never), { typ: PLATFORM_CALL_TOKEN_TYP })
    expect(PlatformCallClaims.parse(payload)).toMatchObject({ sub: 'platform:test', act: { sub: act }, scope: 'platform_call' })
  })

  it("mints tokens the runner's own verifier accepts (createTokenVerifier), and one for another workspace it refuses", async () => {
    const lines: string[] = []
    const restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
    try {
      const cfg = readRunnerConfig({
        NEXGILE_RUNNER_MODE: 'platform', NEXGILE_ENV: 'test', HOME: '/data/home',
        NEXGILE_WORKSPACE_ID: platform.workspaceId, NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url, NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
      })
      const jwks = new JwksCache({ url: platform.jwksUrl })
      const verify = createTokenVerifier(cfg, { jwks })
      const sub = crypto.randomUUID()
      expect(await verify(await platform.mintClientToken({ sub, role: 'owner', name: 'Owner O' }))).toMatchObject({ sub, role: 'owner', name: 'Owner O', kind: 'person' })
      const act = crypto.randomUUID()
      expect(await verify(await platform.mintPlatformCall({ service: 'test', actSub: act }))).toMatchObject({ sub: 'platform:test', kind: 'platform', actingFor: { sub: act } })
      const ids = { issuer: platform.issuer, orgId: platform.orgId, workspaceId: platform.workspaceId, runnerId: platform.runnerId }
      const other = await signToken(platform.currentKey(), clientTokenClaims(ids, { sub, role: 'editor', workspaceId: crypto.randomUUID() }))
      expect(await verify(other)).toBeNull()
      expect(lines.at(-1)).toContain('"reason":"audience"')
      jwks.stop()
    } finally {
      restore()
    }
  })

  it('keeps the old key published after a rotation and signs with the new one', async () => {
    const before = platform.currentKey().kid
    const next = await platform.rotateKey()
    expect(platform.currentKey().kid).toBe(next.kid)
    expect((await jwks()).keys.map(k => k.kid)).toEqual([before, next.kid])
    const token = await platform.mintClientToken({ sub: crypto.randomUUID(), role: 'editor' })
    expect(decodeProtectedHeader(token).kid).toBe(next.kid)
  })

  it('reuses a given key (what dev-platform.ts keeps in key.json)', async () => {
    const key = await generateSigningKey()
    const again = await startFakePlatform({ key })
    try {
      expect(again.currentKey().kid).toBe(key.kid)
    } finally {
      await again.stop()
    }
  })

  it('answers 404 not_faked for runner routes it has no answer for, and 404 not_found elsewhere', async () => {
    const runner = await fetch(`${platform.url}/internal/v1/runner/register`, { method: 'POST', body: '{}' })
    expect(runner.status).toBe(404)
    expect(await runner.json()).toEqual({ error: 'not_faked' })
    const other = await fetch(`${platform.url}/api/v1/me`)
    expect(other.status).toBe(404)
    expect(await other.json()).toEqual({ error: 'not_found' })
  })

  it('routes and unroutes, and records every request without the Authorization header', async () => {
    platform.requests.length = 0
    platform.route('POST', '/internal/v1/runner/heartbeat', async req => Response.json({ got: await req.json(), auth: req.headers.get('authorization') !== null }))
    const res = await fetch(`${platform.url}/internal/v1/runner/heartbeat`, { method: 'POST', headers: { authorization: 'Bearer nrs_secret-value-123456', 'content-type': 'application/json' }, body: JSON.stringify({ n: 1 }) })
    expect(await res.json()).toEqual({ got: { n: 1 }, auth: true })
    expect(platform.requests).toEqual([{ method: 'POST', path: '/internal/v1/runner/heartbeat', body: { n: 1 } }])
    expect(JSON.stringify(platform.requests)).not.toContain('nrs_')
    platform.unroute('POST', '/internal/v1/runner/heartbeat')
    expect((await fetch(`${platform.url}/internal/v1/runner/heartbeat`, { method: 'POST' })).status).toBe(404)
  })

  it('writes the credential file with mode 0600 and an nrb_ token', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'cred-')), 'runner-credential')
    platform.writeCredentialFile(path)
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(readFileSync(path, 'utf8').trim()).toBe(platform.bootstrapToken)
    expect(platform.bootstrapToken).toMatch(/^nrb_[A-Za-z0-9_-]{43}$/)
  })

  it('gives each fake its own ids unless told otherwise', async () => {
    const a = await startFakePlatform()
    const b = await startFakePlatform({ workspaceId: platform.workspaceId })
    try {
      expect(a.workspaceId).not.toBe(platform.workspaceId)
      expect(b.workspaceId).toBe(platform.workspaceId)
      expect(a.runnerId).toMatch(/^[0-9a-f-]{36}$/)
    } finally {
      await a.stop()
      await b.stop()
    }
  })
})
