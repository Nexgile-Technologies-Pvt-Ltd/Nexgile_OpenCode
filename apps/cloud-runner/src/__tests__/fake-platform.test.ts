/**
 * RUN-01 step 12: the fake platform itself, so every runner issue can trust it. Its JWKS, the tokens
 * it mints (checked against PLT-09's and PLT-15's claim schemas), its routes and what it records.
 * Each issue adds its routes' default answers here, parsed with the schemas of
 * `@nexgile/platform-client/internal` (RUN-04: register, refresh, protector-key, secrets, heartbeat; RUN-03:
 * workspace and git-credentials, with and without the fake GitHub; RUN-19: GitLab and generic hosts; WEB-16:
 * source-sign-ins; WEB-17: ai-settings; SAG-03: library-skills and its bundle route).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from 'jose'
import { createTokenVerifier } from '../auth.ts'
import { readRunnerConfig } from '../config.ts'
import { JwksCache } from '../jwks.ts'
import { setLogWriters } from '../log.ts'
import { PlatformCallClaims, PLATFORM_CALL_TOKEN_TYP, RUNNER_ACCESS_TOKEN_TYP, RunnerTokenClaims } from '../token-claims.ts'
import { CONTENT_SHA256_HEADER, GitCredentialsRequest, GitCredentialsResponse, ProtectorKeyResponse, RunnerAiSettingsResponse, RunnerEventsRequest, RunnerEventsResponse, RunnerHeartbeat, RunnerHeartbeatResponse, RunnerLibrarySkillList, RunnerRefreshRequest, RunnerRefreshResponse, RunnerRegisterRequest, RunnerRegisterResponse, SourceSignInRecordRequest, SourceSignInRecordResponse, WorkspaceInfo, WorkspaceSecretsResponse } from '@nexgile/platform-client/internal'
import { startFakeGitHub } from '../../../../infra/dev/fake-github/server.ts'
import { clientTokenClaims, FAKE_LIBRARY_ORGANISATION, generateSigningKey, signToken, JWKS_PATH, startFakePlatform, TEST_DATA_KEY, type FakePlatform } from './helpers/fake-platform.ts'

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
    // A platform of its own: rotating the shared one left two keys for the tests after it in a random order (DSK-13)
    const rotating = await startFakePlatform()
    try {
      const before = rotating.currentKey().kid
      const next = await rotating.rotateKey()
      expect(rotating.currentKey().kid).toBe(next.kid)
      const set = (await (await fetch(rotating.jwksUrl)).json()) as { keys: Array<Record<string, unknown>> }
      expect(set.keys.map(k => k.kid)).toEqual([before, next.kid])
      const token = await rotating.mintClientToken({ sub: crypto.randomUUID(), role: 'editor' })
      expect(decodeProtectedHeader(token).kid).toBe(next.kid)
    } finally {
      await rotating.stop()
    }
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
    // A runner route no issue has given a default answer
    const runner = await fetch(`${platform.url}/internal/v1/runner/not-a-route`, { method: 'POST', body: '{}' })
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
    // The default answer is back: it wants a session token from register
    const back = await fetch(`${platform.url}/internal/v1/runner/heartbeat`, { method: 'POST' })
    expect(back.status).toBe(401)
    expect(await back.json()).toEqual({ error: 'token_invalid' })
  })

  it('writes the credential file with mode 0600 and an nrb_ token', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'cred-')), 'runner-credential')
    platform.writeCredentialFile(path)
    // Windows has no POSIX file modes
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600)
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

describe("fake platform: RUN-04's default answers, in PLT-15's shapes", () => {
  const call = (p: FakePlatform, method: 'GET' | 'POST', route: string, token: string, body?: unknown) =>
    fetch(`${p.url}/internal/v1/runner/${route}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  const heartbeat = {
    state: 'ready', busy: false, busyReasons: [], idleSince: null, activeClients: 0, busySessions: 0, lastActivityAt: null,
    uptimeSeconds: 1, nextWakeAt: null, watchedPullRequests: [], githubTriggers: [], diskFull: false, credentialKeyId: null, version: '0.0.0',
  }

  it('register takes the bootstrap token once and answers RunnerRegisterResponse; the other routes need its session token', async () => {
    const p = await startFakePlatform({ heartbeatSeconds: 5 })
    try {
      const body = RunnerRegisterRequest.parse({ runnerVersion: '1.2.3', protocolVersion: 1 })
      expect((await call(p, 'POST', 'register', 'nrb_wrong', body)).status).toBe(401)
      const res = await call(p, 'POST', 'register', p.bootstrapToken, body)
      expect(res.status).toBe(200)
      const reg = RunnerRegisterResponse.parse(await res.json())
      expect(reg).toMatchObject({ runnerInstanceId: p.runnerId, workspace: { id: p.workspaceId, orgId: p.orgId, repositories: [] }, platform: { issuer: p.issuer, jwksUrl: p.jwksUrl, audience: `nexgile-runner:${p.workspaceId}` }, settings: { heartbeatSeconds: 5 } })
      expect(Date.parse(reg.expiresAt) - Date.now()).toBeGreaterThan(23 * 3600_000)
      // RUN-01 AC11b: the bootstrap token is single use
      const again = await call(p, 'POST', 'register', p.bootstrapToken, body)
      expect(again.status).toBe(401)
      expect(await again.json()).toEqual({ error: 'token_used' })

      for (const [method, route] of [['GET', 'protector-key'], ['GET', 'secrets'], ['POST', 'refresh'], ['POST', 'heartbeat']] as const) {
        expect((await call(p, method, route, p.bootstrapToken, method === 'POST' ? {} : undefined)).status).toBe(401)
      }
      const keys = ProtectorKeyResponse.parse(await (await call(p, 'GET', 'protector-key', reg.sessionToken)).json())
      expect(keys).toEqual({ keyId: TEST_DATA_KEY.keyId, key: TEST_DATA_KEY.key, previous: [] })
      expect(Buffer.from(keys.key, 'base64')).toHaveLength(32)
      expect(WorkspaceSecretsResponse.parse(await (await call(p, 'GET', 'secrets', reg.sessionToken)).json())).toEqual({ env: {}, platformEnv: {}, version: '1' })
      const refreshed = RunnerRefreshResponse.parse(await (await call(p, 'POST', 'refresh', reg.sessionToken, RunnerRefreshRequest.parse({}))).json())
      expect(refreshed.sessionToken).not.toBe(reg.sessionToken)
      const answer = RunnerHeartbeatResponse.parse(await (await call(p, 'POST', 'heartbeat', refreshed.sessionToken, RunnerHeartbeat.parse(heartbeat))).json())
      expect(answer).toEqual({ desiredState: 'running', secretsVersion: '1', repositoriesVersion: '1', protectorKeyId: TEST_DATA_KEY.keyId, aiSettingsVersion: 0 })
      expect(p.heartbeats()).toEqual([heartbeat as never])
      // The recorded requests never hold a token or a key
      const recorded = JSON.stringify(p.requests)
      for (const secret of [p.bootstrapToken, reg.sessionToken, refreshed.sessionToken, TEST_DATA_KEY.key]) expect(recorded).not.toContain(secret)
    } finally {
      await p.stop()
    }
  })

  it('RUN-08: register carries idleStopMinutes; setHeartbeatAnswer adds a drain and disabledFeatures to every answer until taken off', async () => {
    const p = await startFakePlatform({ idleStopMinutes: 45 })
    try {
      const reg = RunnerRegisterResponse.parse(await (await call(p, 'POST', 'register', p.bootstrapToken, { runnerVersion: '1', protocolVersion: 1 })).json())
      expect(reg.settings).toEqual({ heartbeatSeconds: 30, idleStopMinutes: 45 })
      const beat = async () => RunnerHeartbeatResponse.parse(await (await call(p, 'POST', 'heartbeat', reg.sessionToken, RunnerHeartbeat.parse(heartbeat))).json())
      const stopBy = new Date(Date.now() + 60_000).toISOString()
      p.setHeartbeatAnswer({ desiredState: 'stopped', stopBy, disabledFeatures: ['cloud.tasks.start'] })
      expect(await beat()).toMatchObject({ desiredState: 'stopped', stopBy, disabledFeatures: ['cloud.tasks.start'] })
      expect(await beat()).toMatchObject({ desiredState: 'stopped', stopBy })
      p.setHeartbeatAnswer(null)
      expect(await beat()).toEqual({ desiredState: 'running', secretsVersion: '1', repositoriesVersion: '1', protectorKeyId: TEST_DATA_KEY.keyId, aiSettingsVersion: 0 })
      expect(p.heartbeats()).toHaveLength(3)
    } finally {
      await p.stop()
    }
  })

  it('RUN-05: events needs the session token, judges each event as PLT-15 does and records the accepted ones in order', async () => {
    const p = await startFakePlatform()
    try {
      const reg = RunnerRegisterResponse.parse(await (await call(p, 'POST', 'register', p.bootstrapToken, { runnerVersion: '1', protocolVersion: 1 })).json())
      const events = RunnerEventsRequest.parse({
        events: [
          { id: crypto.randomUUID(), type: 'repository.trusted', at: new Date().toISOString(), userId: 'usr_1', data: { repository: 'acme/app', commitSha: 'a'.repeat(40) } },
          { id: crypto.randomUUID(), type: 'later.type', at: new Date().toISOString(), data: {} },
        ],
      })
      expect((await call(p, 'POST', 'events', p.bootstrapToken, events)).status).toBe(401)
      const answer = RunnerEventsResponse.parse(await (await call(p, 'POST', 'events', reg.sessionToken, events)).json())
      // RUN-08: a type PLT-15 does not know, or data off its schema, is rejected and not recorded
      expect(answer).toEqual({ accepted: 1, rejected: [{ id: events.events[1]!.id, reason: 'unknown_type' }] })
      expect(p.runnerEvents()).toEqual([events.events[0]] as never)
      const drifted = RunnerEventsRequest.parse({ events: [{ id: crypto.randomUUID(), type: 'thread.finished', at: new Date().toISOString(), data: { kind: 'finished' } }] })
      expect(RunnerEventsResponse.parse(await (await call(p, 'POST', 'events', reg.sessionToken, drifted)).json())).toEqual({ accepted: 0, rejected: [{ id: drifted.events[0]!.id, reason: 'invalid_data' }] })
      expect(p.runnerEvents()).toHaveLength(1)
    } finally {
      await p.stop()
    }
  })

  it("WEB-17: ai-settings needs the session token and answers RunnerAiSettingsResponse; the heartbeat carries its version", async () => {
    const p = await startFakePlatform()
    try {
      const reg = RunnerRegisterResponse.parse(await (await call(p, 'POST', 'register', p.bootstrapToken, { runnerVersion: '1', protocolVersion: 1 })).json())
      expect((await call(p, 'GET', 'ai-settings', p.bootstrapToken)).status).toBe(401)
      const first = await call(p, 'GET', 'ai-settings', reg.sessionToken)
      expect(first.headers.get('cache-control')).toBe('no-store')
      expect(RunnerAiSettingsResponse.parse(await first.json())).toEqual({ version: 0, connections: [], policy: { allowWorkspaceConnections: true } })
      const answer = RunnerAiSettingsResponse.parse({
        version: 4,
        connections: [{ slug: 'org-acme', name: 'Acme', providerType: 'pi', presetId: 'deepseek', models: ['deepseek-chat'], defaultModel: 'deepseek-chat', apiKey: 'k'.repeat(12) }],
        policy: { allowedModels: ['deepseek-*'], allowWorkspaceConnections: false, defaultConnectionSlug: 'org-acme' },
      })
      p.setAiSettings(answer)
      expect(RunnerAiSettingsResponse.parse(await (await call(p, 'GET', 'ai-settings', reg.sessionToken)).json())).toEqual(answer)
      const beat = RunnerHeartbeatResponse.parse(await (await call(p, 'POST', 'heartbeat', reg.sessionToken, RunnerHeartbeat.parse(heartbeat))).json())
      expect(beat.aiSettingsVersion).toBe(4)
    } finally {
      await p.stop()
    }
  })

  it('SAG-03: library-skills needs the session token and answers RunnerLibrarySkillList; its bundle route streams a listed tar', async () => {
    const p = await startFakePlatform()
    try {
      const reg = RunnerRegisterResponse.parse(await (await call(p, 'POST', 'register', p.bootstrapToken, { runnerVersion: '1', protocolVersion: 1 })).json())
      expect((await call(p, 'GET', 'library-skills', p.bootstrapToken)).status).toBe(401)
      const first = await call(p, 'GET', 'library-skills', reg.sessionToken)
      expect(first.headers.get('cache-control')).toBe('no-store')
      // No skill: the revision of the empty list, as platform-api's libraryRevision([]) is
      expect(RunnerLibrarySkillList.parse(await first.json())).toEqual({
        revision: createHash('sha256').update('').digest('hex'),
        skills: [],
        organisation: { ...FAKE_LIBRARY_ORGANISATION },
      })
      const tar = new Uint8Array([1, 2, 3, 4])
      p.setLibrarySkills([{ name: 'pdf-forms', version: 2, tar }], { organisation: { name: 'Acme', path: '/o/acme/specs/skills-library' } })
      const list = RunnerLibrarySkillList.parse(await (await call(p, 'GET', 'library-skills', reg.sessionToken)).json())
      const sha256 = createHash('sha256').update(tar).digest('hex')
      expect(list.skills).toEqual([{ skillId: expect.any(String), name: 'pdf-forms', version: 2, sha256, sizeBytes: 4 }])
      expect(list.revision).toBe(createHash('sha256').update(`pdf-forms:${sha256}`).digest('hex'))
      expect(list.organisation).toEqual({ name: 'Acme', path: '/o/acme/specs/skills-library' })
      expect(p.librarySkillList()).toEqual(list)

      expect((await call(p, 'GET', 'library-skills/pdf-forms/versions/2/bundle', p.bootstrapToken)).status).toBe(401)
      const bundle = await call(p, 'GET', 'library-skills/pdf-forms/versions/2/bundle', reg.sessionToken)
      expect(bundle.status).toBe(200)
      expect(bundle.headers.get('content-type')).toBe('application/x-tar')
      expect(bundle.headers.get(CONTENT_SHA256_HEADER)).toBe(sha256)
      expect(new Uint8Array(await bundle.arrayBuffer())).toEqual(tar)
      for (const route of ['library-skills/pdf-forms/versions/1/bundle', 'library-skills/other/versions/2/bundle']) {
        const missing = await call(p, 'GET', route, reg.sessionToken)
        expect(missing.status).toBe(404)
        expect(await missing.json()).toEqual({ error: 'not_found' })
      }

      // The kill switch: revision disabled, no skill, and no bundle
      p.setLibrarySkills([{ name: 'pdf-forms', version: 2, tar }], { disabled: true })
      expect(RunnerLibrarySkillList.parse(await (await call(p, 'GET', 'library-skills', reg.sessionToken)).json())).toEqual({ revision: 'disabled', skills: [], organisation: { ...FAKE_LIBRARY_ORGANISATION } })
      expect((await call(p, 'GET', 'library-skills/pdf-forms/versions/2/bundle', reg.sessionToken)).status).toBe(404)
    } finally {
      await p.stop()
    }
  })

  it('WEB-16: source-sign-ins needs the session token, parses the record as platform-api does and answers SourceSignInRecordResponse', async () => {
    const p = await startFakePlatform()
    try {
      const reg = RunnerRegisterResponse.parse(await (await call(p, 'POST', 'register', p.bootstrapToken, { runnerVersion: '1', protocolVersion: 1 })).json())
      const record = SourceSignInRecordRequest.parse({ stateHash: 'a'.repeat(43), flowId: crypto.randomUUID(), sourceSlug: 'docs', userId: crypto.randomUUID(), expiresAt: new Date(Date.now() + 300_000).toISOString() })
      expect((await call(p, 'POST', 'source-sign-ins', p.bootstrapToken, record)).status).toBe(401)
      const res = await call(p, 'POST', 'source-sign-ins', reg.sessionToken, record)
      expect(res.status).toBe(201)
      expect(SourceSignInRecordResponse.parse(await res.json())).toEqual({ recorded: true })
      // A state instead of its hash, or a field PLT-15's strict schema does not take, is refused and not recorded
      expect((await call(p, 'POST', 'source-sign-ins', reg.sessionToken, { ...record, stateHash: 'the-state' })).status).toBe(400)
      expect((await call(p, 'POST', 'source-sign-ins', reg.sessionToken, { ...record, state: 'x' })).status).toBe(400)
      expect(p.sourceSignIns()).toEqual([record])
    } finally {
      await p.stop()
    }
  })

  it('RUN-03 without a fake GitHub: GET workspace lists no repository, git-credentials answers no credential', async () => {
    const p = await startFakePlatform()
    try {
      const reg = RunnerRegisterResponse.parse(await (await call(p, 'POST', 'register', p.bootstrapToken, { runnerVersion: '1', protocolVersion: 1 })).json())
      expect((await call(p, 'GET', 'workspace', p.bootstrapToken)).status).toBe(401)
      expect((await call(p, 'POST', 'git-credentials', p.bootstrapToken, {})).status).toBe(401)
      const info = WorkspaceInfo.parse(await (await call(p, 'GET', 'workspace', reg.sessionToken)).json())
      expect(info).toMatchObject({ id: p.workspaceId, orgId: p.orgId, repositories: [], repositoriesVersion: '1' })
      expect(GitCredentialsResponse.parse(await (await call(p, 'POST', 'git-credentials', reg.sessionToken, GitCredentialsRequest.parse({}))).json())).toEqual({ credentials: [] })
    } finally {
      await p.stop()
    }
  })

  it('RUN-03 with the fake GitHub: register and GET workspace list the repositories, git-credentials mints a real installation token', async () => {
    const gh = await startFakeGitHub({ port: 0, lazyRepos: true })
    let seen: Array<{ token: string; expiresAt: number }> = []
    const p = await startFakePlatform({
      github: { apiUrl: gh.apiUrl, webUrl: gh.webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem, installationId: 1001, repositories: ['acme-dev/hello-world'], mountRoot: '/data/workspace', tokenTtlSeconds: 360, onToken: (token, expiresAt) => seen.push({ token, expiresAt }) },
    })
    try {
      const reg = RunnerRegisterResponse.parse(await (await call(p, 'POST', 'register', p.bootstrapToken, { runnerVersion: '1', protocolVersion: 1 })).json())
      expect(reg.workspace.repositories).toEqual([{ id: 'repo-acme-dev-hello-world', fullName: 'acme-dev/hello-world', cloneUrl: `${gh.webUrl}/acme-dev/hello-world.git`, defaultBranch: 'main', mountPath: '/data/workspace/acme-dev/hello-world' }])
      const answer = GitCredentialsResponse.parse(await (await call(p, 'POST', 'git-credentials', reg.sessionToken, {})).json())
      expect(answer.credentials).toHaveLength(1)
      const credential = answer.credentials[0]!
      expect(credential).toMatchObject({ provider: 'github', host: new URL(gh.webUrl).host, apiUrl: gh.apiUrl, username: 'x-access-token', repositories: ['acme-dev/hello-world'], botLogin: 'nexgile-dev[bot]', commitIdentity: { name: 'nexgile-dev[bot]', email: '100001001+nexgile-dev[bot]@users.noreply.github.com' } })
      expect(credential.token).toMatch(/^ghs_/)
      // At most tokenTtlSeconds away, and the same token the fake GitHub knows
      const left = Date.parse(credential.expiresAt ?? '') - Date.now()
      expect(left).toBeGreaterThan(355_000)
      expect(left).toBeLessThanOrEqual(360_000)
      expect(seen.map(s => s.token)).toEqual([credential.token])
      expect(p.gitTokens().map(t => t.token)).toEqual([credential.token])
      expect(gh.state.installationToken(credential.token)).toBeTruthy()
      expect(JSON.stringify(p.requests)).not.toContain(credential.token)

      // A new list raises repositoriesVersion, which GET workspace and the heartbeat answer carry
      p.setRepositories(['acme-dev/hello-world', 'acme-dev/specs-demo'])
      const info = WorkspaceInfo.parse(await (await call(p, 'GET', 'workspace', reg.sessionToken)).json())
      expect(info.repositories.map(r => r.fullName)).toEqual(['acme-dev/hello-world', 'acme-dev/specs-demo'])
      expect(info.repositoriesVersion).toBe('2')
      expect(RunnerHeartbeatResponse.parse(await (await call(p, 'POST', 'heartbeat', reg.sessionToken, heartbeat)).json()).repositoriesVersion).toBe('2')
      // One repository by id; an id outside the workspace is refused
      const one = GitCredentialsResponse.parse(await (await call(p, 'POST', 'git-credentials', reg.sessionToken, { repositoryIds: [info.repositories[1]!.id] })).json())
      expect(one.credentials[0]!.repositories).toEqual(['acme-dev/specs-demo'])
      expect((await call(p, 'POST', 'git-credentials', reg.sessionToken, { repositoryIds: ['repo-elsewhere'] })).status).toBe(403)
      // The fake GitHub is down: 502
      const undo = gh.fault({ method: 'POST', path: /access_tokens$/, status: 500, body: { message: 'boom' } })
      expect((await call(p, 'POST', 'git-credentials', reg.sessionToken, {})).status).toBe(502)
      undo()
    } finally {
      await p.stop()
      await gh.stop()
      seen = []
    }
  })

  it('RUN-19 with GitLab and generic hosts beside the fake GitHub: register lists them with provider; git-credentials answers each token, an invalid host in unavailable', async () => {
    const gh = await startFakeGitHub({ port: 0, lazyRepos: true })
    const token = `fake-gitlab-${'t'.repeat(20)}`
    const p = await startFakePlatform({
      github: { apiUrl: gh.apiUrl, webUrl: gh.webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem, installationId: 1001, repositories: ['acme-dev/hello-world'] },
      gitHosts: [
        { provider: 'gitlab', baseUrl: 'http://127.0.0.1:4111/gitlab', repositories: ['acme/platform/api'], token, expiresAt: Date.parse('2027-01-01T00:00:00Z') },
        { provider: 'generic', baseUrl: 'https://git.example.com', repositories: ['srv/tools'], token: 'generic-token-1', invalid: true },
      ],
    })
    try {
      const reg = RunnerRegisterResponse.parse(await (await call(p, 'POST', 'register', p.bootstrapToken, { runnerVersion: '1', protocolVersion: 1 })).json())
      expect(reg.workspace.repositories.slice(1)).toEqual([
        { id: 'repo-gitlab-acme-platform-api', fullName: 'acme/platform/api', cloneUrl: 'http://127.0.0.1:4111/gitlab/acme/platform/api.git', defaultBranch: 'main', mountPath: '/data/workspace/acme/platform/api', provider: 'gitlab' },
        { id: 'repo-generic-srv-tools', fullName: 'srv/tools', cloneUrl: 'https://git.example.com/srv/tools.git', defaultBranch: 'main', mountPath: '/data/workspace/srv/tools', provider: 'generic' },
      ])
      const answer = GitCredentialsResponse.parse(await (await call(p, 'POST', 'git-credentials', reg.sessionToken, {})).json())
      expect(answer.credentials.map(c => c.provider)).toEqual(['github', 'gitlab'])
      expect(answer.credentials[0]!.repositories).toEqual(['acme-dev/hello-world'])
      expect(answer.credentials[1]).toEqual({ provider: 'gitlab', host: '127.0.0.1:4111', username: 'nexgile', token, expiresAt: '2027-01-01T00:00:00.000Z', repositories: ['acme/platform/api'], baseUrl: 'http://127.0.0.1:4111/gitlab', scopes: ['api', 'read_repository', 'write_repository'] })
      expect(answer.unavailable).toEqual([{ provider: 'generic', host: 'git.example.com', repositories: ['srv/tools'], reason: 'credential_invalid', message: 'The access token of the Git connection to git.example.com is not valid: an owner or admin must replace it.' }])
      // One GitLab repository by id: no GitHub token is minted for it
      const minted = p.gitTokens().length
      const one = GitCredentialsResponse.parse(await (await call(p, 'POST', 'git-credentials', reg.sessionToken, { repositoryIds: ['repo-gitlab-acme-platform-api'] })).json())
      expect(one).toEqual({ credentials: [answer.credentials[1]!] })
      expect(p.gitTokens()).toHaveLength(minted)
      // A token replaced in PLT-06 is answered from then on; the repository list stays
      p.setGitHosts([{ provider: 'gitlab', baseUrl: 'http://127.0.0.1:4111/gitlab', repositories: ['acme/platform/api'], token: 'replaced-token-2', scopes: ['read_repository', 'write_repository'] }])
      const again = GitCredentialsResponse.parse(await (await call(p, 'POST', 'git-credentials', reg.sessionToken, { repositoryIds: ['repo-gitlab-acme-platform-api'] })).json())
      expect(again.credentials[0]).toMatchObject({ token: 'replaced-token-2', expiresAt: null, scopes: ['read_repository', 'write_repository'] })
      expect(p.repositories()).toHaveLength(3)
    } finally {
      await p.stop()
      await gh.stop()
    }
  })

  it('RUN-19 with a GitLab host alone: no fake GitHub is needed', async () => {
    const p = await startFakePlatform({ gitHosts: [{ provider: 'gitlab', baseUrl: 'https://gitlab.example.com', repositories: ['g/p'], token: 'only-gitlab-token' }] })
    try {
      const reg = RunnerRegisterResponse.parse(await (await call(p, 'POST', 'register', p.bootstrapToken, { runnerVersion: '1', protocolVersion: 1 })).json())
      expect(reg.workspace.repositories.map(r => r.provider)).toEqual(['gitlab'])
      const answer = GitCredentialsResponse.parse(await (await call(p, 'POST', 'git-credentials', reg.sessionToken, {})).json())
      expect(answer.credentials).toEqual([expect.objectContaining({ provider: 'gitlab', host: 'gitlab.example.com', token: 'only-gitlab-token', repositories: ['g/p'] })])
      expect(answer.unavailable).toBeUndefined()
    } finally {
      await p.stop()
    }
  })

  it('rotates the data key (the old one first in previous), sets the secrets and keeps the heartbeat answer in step', async () => {
    const p = await startFakePlatform()
    try {
      const reg = RunnerRegisterResponse.parse(await (await call(p, 'POST', 'register', p.bootstrapToken, { runnerVersion: '1', protocolVersion: 1 })).json())
      const v2 = p.rotateDataKey()
      const v3 = p.rotateDataKey()
      expect(v2.keyId).toMatch(/^wk_v2_[0-9a-f]{8}$/)
      expect(v3.keyId).toMatch(/^wk_v3_[0-9a-f]{8}$/)
      const keys = ProtectorKeyResponse.parse(await (await call(p, 'GET', 'protector-key', reg.sessionToken)).json())
      expect(keys.keyId).toBe(v3.keyId)
      expect(keys.previous.map(k => k.keyId)).toEqual([v2.keyId, TEST_DATA_KEY.keyId])
      p.setSecrets({ DEPLOY_TOKEN: 'x' }, '2', { SLACK_OAUTH_CLIENT_ID: 'platform-id' })
      expect(WorkspaceSecretsResponse.parse(await (await call(p, 'GET', 'secrets', reg.sessionToken)).json())).toEqual({ env: { DEPLOY_TOKEN: 'x' }, platformEnv: { SLACK_OAUTH_CLIENT_ID: 'platform-id' }, version: '2' })
      const answer = RunnerHeartbeatResponse.parse(await (await call(p, 'POST', 'heartbeat', reg.sessionToken, heartbeat)).json())
      expect(answer).toMatchObject({ secretsVersion: '2', protectorKeyId: v3.keyId })
      // route() replaces a default (a key service that is down), unroute() brings it back
      p.route('GET', '/internal/v1/runner/protector-key', () => new Response('down', { status: 500 }))
      expect((await call(p, 'GET', 'protector-key', reg.sessionToken)).status).toBe(500)
      p.unroute('GET', '/internal/v1/runner/protector-key')
      expect((await call(p, 'GET', 'protector-key', reg.sessionToken)).status).toBe(200)
    } finally {
      await p.stop()
    }
  })

  it('reissues a bootstrap token after each register when asked (dev-platform.ts)', async () => {
    const issued: string[] = []
    const p = await startFakePlatform({ onBootstrapReissued: t => issued.push(t) })
    try {
      const first = p.bootstrapToken
      expect((await call(p, 'POST', 'register', first, { runnerVersion: '1', protocolVersion: 1 })).status).toBe(200)
      expect(issued).toHaveLength(1)
      expect(issued[0]).toMatch(/^nrb_[A-Za-z0-9_-]{43}$/)
      expect(p.bootstrapToken).toBe(issued[0]!)
      expect((await call(p, 'POST', 'register', first, { runnerVersion: '1', protocolVersion: 1 })).status).toBe(401)
      expect((await call(p, 'POST', 'register', issued[0]!, { runnerVersion: '1', protocolVersion: 1 })).status).toBe(200)
    } finally {
      await p.stop()
    }
  })
})
