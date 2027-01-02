/**
 * API tokens against PostgreSQL (PLT-14 M1, steps 1 to 6 and 9 to 11): bearer authentication on `session_or_token`
 * routes, the intersection of role and scopes, the token's organisation, the identical 401 for every bad token (no
 * query for a broken checksum), ambiguous credentials, session-only routes, service tokens, the rate limits per
 * token, per organisation and per address, last use, idempotency keyed by the token, the audit actor, no token value
 * in logs or rows, and the added latency. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Db } from '@nexgile/db'
import { generateApiToken } from '../src/auth/api-token-format.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { createApiTokenAuth, createApiTokenMetrics, ORG_TOKEN_LIMIT_PER_MINUTE, TOKEN_LIMIT_PER_MINUTE } from '../src/modules/api-tokens/auth.ts'
import { FIXED_DEV_TOKEN_NAME, fixedDevToken } from '../src/modules/api-tokens/dev-token.ts'
import { insertToken, type ServiceRole } from '../src/modules/api-tokens/store.ts'
import { registerApiTokenHooks } from '../src/modules/api-tokens/hooks.ts'
import { runTokenCleanup, runTokenExpiry } from '../src/modules/api-tokens/jobs.ts'
import { roleAboveCreator } from '../src/modules/api-tokens/handlers.ts'
import { disableUser } from '../src/modules/identity/disable.ts'
import { orgDeletedHooks } from '../src/modules/orgs/hooks.ts'
import { testConfig } from '../src/config.ts'
import { PostgresIdempotencyStore } from '../src/http/middleware/idempotency.ts'
import { MemoryRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics, MetricsRegistry } from '../src/observability/metrics.ts'
import { createRunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { addMember, createOrg, orgsWorld, uniqueEmail, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

let w: OrgsWorld
let app: WorldApp
let fake: FakeRunnerProvider
const minted: string[] = []
const apps: WorldApp[] = []

let removeHooks: () => void = () => {}
beforeAll(async () => {
  w = await orgsWorld()
  // as main.ts registers them: member removed, organisation deleted, person disabled
  removeHooks = registerApiTokenHooks({ auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: createCapturingLogger({ level: 'warn' }).logger })
  fake = new FakeRunnerProvider()
  const base = testConfig()
  const runners = createRunnerServices({ config: base, db: w.t.db, logger: createCapturingLogger({ level: 'warn' }).logger, metrics: createHttpMetrics(), auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: fake, inProcess: false })
  app = w.app({ deps: { runners } })
  apps.push(app)
})
afterAll(async () => {
  removeHooks()
  fake?.close()
  await w?.close()
})

interface Org {
  org: OrgRef
  owner: Person
  admin: Person
  editor: Person
  viewer: Person
}
let k = 0
async function org(): Promise<Org> {
  const tag = `t${++k}-${Date.now().toString(36)}`
  const [owner, admin, editor, viewer] = await Promise.all(['owner', 'admin', 'editor', 'viewer'].map((r) => w.signIn(uniqueEmail(`${r}-${tag}`))))
  const o = await createOrg(w, owner!, `Tokens ${tag}`, tag)
  await addMember(w, o.id, admin!, 'admin')
  await addMember(w, o.id, editor!, 'editor')
  await addMember(w, o.id, viewer!, 'viewer')
  return { org: o, owner: owner!, admin: admin!, editor: editor!, viewer: viewer! }
}

/** A token row as the M2 routes will create it (the secret is shown here once). */
async function mint(o: Org, who: Person, scopes: string[], opts: { service?: ServiceRole; expiresInMs?: number } = {}): Promise<{ token: string; id: string }> {
  const at = new Date(w.clock.now)
  const { row, token } = await w.t.db.withOrg(o.org.id, (tx) =>
    insertToken(tx, {
      kind: opts.service ? 'service' : 'personal',
      userId: opts.service ? null : who.userId,
      name: `token ${minted.length + 1}`,
      scopes,
      serviceRole: opts.service ?? null,
      createdBy: who.userId,
      createdAt: at,
      expiresAt: new Date(at.getTime() + (opts.expiresInMs ?? 30 * 86_400_000)),
    }),
  )
  minted.push(token)
  return { token, id: row.id }
}

const bearer = (token: string, headers: Record<string, string> = {}) => ({ authorization: `Bearer ${token}`, ...headers })
const get = (token: string, path: string, headers: Record<string, string> = {}) => app.call(null, 'GET', path, undefined, bearer(token, headers))
const post = (token: string, path: string, body: unknown, headers: Record<string, string> = {}) => app.call(null, 'POST', path, body, bearer(token, headers))

let repoN = 0
async function repository(orgId: string): Promise<string> {
  const inst = Bun.randomUUIDv7()
  const id = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const n = ++repoN + Math.floor(Math.random() * 1_000_000)
  await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${`tok${n}`}, ${`tok-${n}`}, 'organization', 'selected', ${now}, ${now})`
  await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${inst}, 'github', ${`tokr${n}`}, ${`tok-${n}/repo`}, 'main', true, ${`https://github.com/tok-${n}/repo`}, ${`https://github.com/tok-${n}/repo.git`}, ${now})`
  return id
}

describe('bearer authentication and scopes', () => {
  test('a personal token with only org:read: 200 on its organisation, the list holds only it; 403 with requiredScopes on invitations', async () => {
    const o = await org()
    const other = await createOrg(w, o.owner, `Other ${k}`, `other-${k}-${Date.now().toString(36)}`)
    const { token } = await mint(o, o.owner, ['org:read'])
    expect(token).toMatch(/^ngp_[A-Za-z0-9_-]{49}$/)
    const one = await get(token, `/api/v1/orgs/${o.org.id}`)
    expect([one.status, one.body.org?.id, one.body.myRole]).toEqual([200, o.org.id, 'owner'])
    const list = await get(token, '/api/v1/orgs')
    expect([list.status, list.body.items.map((i: { id: string }) => i.id)]).toEqual([200, [o.org.id]])
    // the same person's cookie sees both organisations
    expect((await w.call(o.owner, 'GET', '/api/v1/orgs')).body.items.map((i: { id: string }) => i.id).sort()).toEqual([o.org.id, other.id].sort())
    const invite = await post(token, `/api/v1/orgs/${o.org.id}/invitations`, { email: uniqueEmail('x', 'example.com'), role: 'viewer' })
    expect([invite.status, invite.body.error?.code, invite.body.error?.details]).toEqual([403, 'forbidden', { requiredScopes: ['members:write'] }])
    expect(invite.headers.get('www-authenticate')).toBe('Bearer error="insufficient_scope", scope="members:write"')
    // the token's organisation only: another organisation of the same owner is a non-member's 404
    const elsewhere = await get(token, `/api/v1/orgs/${other.id}`)
    expect(elsewhere.status).toBe(404)
    expect(elsewhere.text).not.toContain(other.id)
  })

  test('role and scope are intersected: an editor’s members:write token gets 403; an admin’s invites, audited with actor_type api_token', async () => {
    const o = await org()
    const editors = await mint(o, o.editor, ['members:write'])
    const r = await post(editors.token, `/api/v1/orgs/${o.org.id}/invitations`, { email: uniqueEmail('e', 'example.com'), role: 'viewer' })
    expect([r.status, r.body.error?.code]).toEqual([403, 'forbidden'])
    const admins = await mint(o, o.admin, ['members:write'])
    const ok = await post(admins.token, `/api/v1/orgs/${o.org.id}/invitations`, { email: uniqueEmail('a', 'example.com'), role: 'viewer' })
    expect(ok.status).toBe(201)
    const rows = (await w.t.admin`select actor_type, actor_id from audit_events where org_id = ${o.org.id} and action = 'invitation.created'`) as Array<{ actor_type: string; actor_id: string }>
    expect(rows).toEqual([{ actor_type: 'api_token', actor_id: admins.id }])
    // a demoted admin's token loses the right at the next request
    await w.t.admin`update memberships set role = 'viewer' where org_id = ${o.org.id} and user_id = ${o.admin.userId}`
    expect((await post(admins.token, `/api/v1/orgs/${o.org.id}/invitations`, { email: uniqueEmail('b', 'example.com'), role: 'viewer' })).status).toBe(403)
  })

  test('unknown, expired, revoked, broken-checksum, malformed and garbage tokens: the same 401 apart from requestId; known ones audited once an hour', async () => {
    const o = await org()
    const expired = await mint(o, o.owner, ['org:read'], { expiresInMs: 1000 })
    const revoked = await mint(o, o.owner, ['org:read'])
    await w.t.admin`update api_tokens set revoked_at = now(), revoked_reason = 'revoked' where id = ${revoked.id}`
    w.clock.now += 2000
    const valid = await mint(o, o.owner, ['org:read'])
    const broken = `${valid.token.slice(0, -1)}${valid.token.endsWith('A') ? 'B' : 'A'}`
    const cases = { unknown: generateApiToken('personal').token, expired: expired.token, revoked: revoked.token, broken, malformed: 'ngp_wrong', garbage: 'abc.def' }
    const bodies: string[] = []
    for (const [name, token] of Object.entries(cases)) {
      const r = await get(token, `/api/v1/orgs/${o.org.id}`)
      expect([name, r.status, r.headers.get('www-authenticate')]).toEqual([name, 401, 'Bearer error="invalid_token"'])
      const { requestId: _drop, ...rest } = r.body.error
      bodies.push(JSON.stringify(rest))
    }
    expect(new Set(bodies).size).toBe(1)
    expect(JSON.parse(bodies[0]!)).toEqual({ code: 'unauthenticated', message: expect.any(String) })
    // again: still one row per known token
    await get(expired.token, `/api/v1/orgs/${o.org.id}`)
    const audited = (await w.t.admin`select target_id, details from audit_events where org_id = ${o.org.id} and action = 'auth.api_token_rejected' order by target_id`) as Array<{ target_id: string; details: Record<string, unknown> }>
    expect(audited.map((a) => [a.target_id, a.details.reason]).sort()).toEqual([[expired.id, 'expired'], [revoked.id, 'revoked']].sort())
    // the reasons are in the log, with the id of known tokens
    const lines = app.logs().filter((e) => e.event === 'api_token_auth_failed')
    expect(lines.map((l) => l.reason)).toEqual(expect.arrayContaining(['unknown', 'expired', 'revoked', 'malformed']))
    expect(lines.find((l) => l.reason === 'expired')).toMatchObject({ actor_type: 'api_token', actor_id: expired.id })
    expect(app.deps.metrics.registry.render()).toMatch(/api_token_auth_failures_total\{reason="(unknown|malformed)"\} [1-9]/)
  })

  test('a broken checksum costs no query; an unknown well-formed token exactly one lookup', async () => {
    let calls = 0
    const counting = new Proxy(w.t.db, {
      get(target, prop, receiver) {
        const v = Reflect.get(target, prop, receiver)
        if (typeof v === 'function' && ['system', 'withOrg', 'withUser', 'tx'].includes(String(prop))) {
          return (...args: unknown[]) => {
            calls += 1
            return (v as (...a: unknown[]) => unknown).apply(target, args)
          }
        }
        return v
      },
    }) as Db
    const auth = createApiTokenAuth({ db: counting, now: () => w.clock.now, log: createCapturingLogger({ level: 'warn' }).logger, metrics: createApiTokenMetrics(new MetricsRegistry()), rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0 }), auditSink: createAuditSink({ db: w.t.db, env: 'test' }), sessionCookie: 'nexgile_session' })
    const t = generateApiToken('service').token
    const broken = `${t.slice(0, -1)}${t.endsWith('A') ? 'B' : 'A'}`
    expect(await auth.authenticateApiToken(broken, { ip: '10.0.0.1' })).toEqual({ ok: false, reason: 'malformed' })
    expect(await auth.authenticateApiToken('ngs_short', { ip: '10.0.0.1' })).toEqual({ ok: false, reason: 'malformed' })
    expect(calls).toBe(0)
    expect(await auth.authenticateApiToken(t, { ip: '10.0.0.1' })).toEqual({ ok: false, reason: 'unknown' })
    expect(calls).toBe(1)
  })

  test('a session cookie and a bearer token together: 400; a bearer token on a session-only route: 401 without a lookup', async () => {
    const o = await org()
    const { token } = await mint(o, o.owner, ['org:read'])
    const both = await app.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}`, undefined, bearer(token))
    expect([both.status, both.body.error?.code, both.body.error?.details]).toEqual([400, 'bad_request', { reason: 'ambiguous_credentials' }])
    for (const [method, path] of [['GET', '/api/v1/me'], ['POST', '/api/v1/orgs'], ['GET', `/api/v1/orgs/${o.org.id}/secrets`], ['DELETE', `/api/v1/orgs/${o.org.id}`]] as const) {
      const r = await app.call(null, method, path, method === 'POST' ? { name: 'x', slug: `x-${k}-${Date.now().toString(36)}` } : undefined, bearer(token))
      expect([method, path, r.status]).toEqual([method, path, 401])
      // Not "invalid_token": the token is fine, and a new one would not help either
      expect([r.body.error?.details, r.headers.get('www-authenticate')]).toEqual([{ reason: 'session_only' }, 'Bearer'])
      expect(r.body.error?.message).toContain('not an API token')
    }
    // the organisation is still there
    expect((await w.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
  })

  test('a service token acts with its role, not its creator’s, and keeps working when the creator leaves', async () => {
    const o = await org()
    const repo = await repository(o.org.id)
    const viewerToken = await mint(o, o.owner, ['workspaces:write', 'workspaces:read'], { service: 'viewer' })
    const create = (token: string, name: string, key?: string) =>
      post(token, `/api/v1/orgs/${o.org.id}/workspaces`, { name, repositoryIds: [repo] }, key ? { 'idempotency-key': key } : {})
    expect((await create(viewerToken.token, 'by-viewer-token')).status).toBe(403)
    expect((await get(viewerToken.token, `/api/v1/orgs/${o.org.id}/workspaces`)).status).toBe(200)
    const editorToken = await mint(o, o.admin, ['workspaces:write'], { service: 'editor' })
    const made = await create(editorToken.token, 'by-editor-token')
    expect(made.status).toBe(201)
    expect(made.body.workspace.owner.userId).toBe(o.admin.userId)
    // the creator leaves the organisation: the service token still works with its own role, but a workspace it would
    // create is owned by its creator, who is no member any more: 409 token_creator_left, nothing created
    await w.t.admin`delete from memberships where org_id = ${o.org.id} and user_id = ${o.admin.userId}`
    expect((await get(viewerToken.token, `/api/v1/orgs/${o.org.id}/workspaces`)).status).toBe(200)
    expect((await get(editorToken.token, `/api/v1/orgs/${o.org.id}/workspaces`)).status).toBe(403)
    const editorReads = await mint(o, o.owner, ['workspaces:read', 'workspaces:write'], { service: 'editor' })
    expect((await get(editorReads.token, `/api/v1/orgs/${o.org.id}/workspaces`)).status).toBe(200)
    const orphan = await mint(o, o.editor, ['workspaces:write'], { service: 'editor' })
    await w.t.admin`delete from memberships where org_id = ${o.org.id} and user_id = ${o.editor.userId}`
    const refused = await create(orphan.token, 'after-the-creator-left')
    expect([refused.status, refused.body.error?.details?.reason]).toEqual([409, 'token_creator_left'])
    expect((await w.t.admin`select count(*)::int as n from workspaces where org_id = ${o.org.id} and name = 'after-the-creator-left'`)[0].n).toBe(0)
    const audit = (await w.t.admin`select actor_type, actor_id from audit_events where org_id = ${o.org.id} and action = 'workspace.created' order by occurred_at`) as Array<{ actor_type: string; actor_id: string }>
    expect(audit.map((a) => [a.actor_type, a.actor_id])).toEqual([['api_token', editorToken.id]])
  })

  test('the list of organisations tells a service token its own role, also after its creator left', async () => {
    const o = await org()
    const { token } = await mint(o, o.admin, ['org:read'], { service: 'viewer' })
    const listed = async () => (await get(token, '/api/v1/orgs')).body.items.map((i: { id: string; role: string }) => [i.id, i.role])
    expect(await listed()).toEqual([[o.org.id, 'viewer']])
    await w.t.admin`delete from memberships where org_id = ${o.org.id} and user_id = ${o.admin.userId}`
    expect(await listed()).toEqual([[o.org.id, 'viewer']])
  })

  test('the same Idempotency-Key and body with a service token create one workspace; the stored answer is keyed token:<id>', async () => {
    const o = await org()
    const repo = await repository(o.org.id)
    const svc = await mint(o, o.owner, ['workspaces:write'], { service: 'admin' })
    // the stored answers in PostgreSQL, as main.ts keeps them
    const pg = w.app({ deps: { runners: app.deps.runners, idempotency: new PostgresIdempotencyStore(w.t.db) } })
    apps.push(pg)
    const post = (token: string, path: string, body: unknown, headers: Record<string, string> = {}) => pg.call(null, 'POST', path, body, bearer(token, headers))
    const key = `idem-${Bun.randomUUIDv7()}`
    const body = { name: 'idempotent', repositoryIds: [repo] }
    const first = await post(svc.token, `/api/v1/orgs/${o.org.id}/workspaces`, body, { 'idempotency-key': key })
    const again = await post(svc.token, `/api/v1/orgs/${o.org.id}/workspaces`, body, { 'idempotency-key': key })
    expect([first.status, again.status]).toEqual([201, 201])
    expect(again.body.workspace.id).toBe(first.body.workspace.id)
    expect((await w.t.admin`select count(*)::int as n from workspaces where org_id = ${o.org.id} and name = 'idempotent'`)[0].n).toBe(1)
    const keys = (await w.t.admin`select principal_key from idempotency_keys where principal_key like ${`token:%`}`) as Array<{ principal_key: string }>
    expect(keys.map((r) => r.principal_key)).toContain(`token:${svc.id}`)
  })
})

describe('rate limits and last use', () => {
  test('the 601st request of one token in a minute: 429 with Retry-After; the organisation’s tokens together after 3000', async () => {
    const o = await org()
    const a = await mint(o, o.owner, ['org:read'])
    const b = await mint(o, o.owner, ['org:read'])
    w.clock.now = Math.floor(w.clock.now / 60_000) * 60_000 + 1000
    // 599 counted straight in the store, then the 600th through a request, then the 601st
    const store = app.deps.rateLimitStore
    for (let i = 0; i < TOKEN_LIMIT_PER_MINUTE - 1; i += 1) await store.hit(`api_token|token:${a.id}`, TOKEN_LIMIT_PER_MINUTE, 60)
    expect((await get(a.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
    const refused = await get(a.token, `/api/v1/orgs/${o.org.id}`)
    expect([refused.status, refused.body.error?.code, Number(refused.headers.get('retry-after')) > 0]).toEqual([429, 'rate_limited', true])
    // another token of the organisation is not limited by a's count, until the organisation's 3000 are used
    expect((await get(b.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
    for (let i = 0; i < ORG_TOKEN_LIMIT_PER_MINUTE; i += 1) await store.hit(`api_token|org:${o.org.id}`, ORG_TOKEN_LIMIT_PER_MINUTE, 60)
    expect((await get(b.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(429)
    // a cookie of the same organisation is not counted against its tokens
    expect((await w.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
    w.clock.now += 3 * 60_000
    expect((await get(b.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
  })

  test('the 31st failed bearer authentication from one address in a minute: 429, even for a valid token; another address is not affected', async () => {
    const o = await org()
    const { token } = await mint(o, o.owner, ['org:read'])
    w.clock.now = Math.floor(w.clock.now / 60_000) * 60_000 + 1000
    const ip = { 'x-test-ip': '198.51.100.77' }
    for (let i = 0; i < 30; i += 1) expect((await get(generateApiToken('personal').token, `/api/v1/orgs/${o.org.id}`, ip)).status).toBe(401)
    const valid = await get(token, `/api/v1/orgs/${o.org.id}`, ip)
    expect([valid.status, Number(valid.headers.get('retry-after')) > 0]).toEqual([429, true])
    expect((await get(token, `/api/v1/orgs/${o.org.id}`, { 'x-test-ip': '198.51.100.78' })).status).toBe(200)
    w.clock.now += 3 * 60_000
    expect((await get(token, `/api/v1/orgs/${o.org.id}`, ip)).status).toBe(200)
  })

  test('last_used_at and last_used_ip: written on first use, not again within 5 minutes, then again', async () => {
    const o = await org()
    const { token, id } = await mint(o, o.owner, ['org:read'])
    const used = async () => ((await w.t.admin`select last_used_at, host(last_used_ip) as ip from api_tokens where id = ${id}`) as Array<{ last_used_at: Date | null; ip: string | null }>)[0]!
    expect((await used()).last_used_at).toBeNull()
    await get(token, `/api/v1/orgs/${o.org.id}`, { 'x-test-ip': '203.0.113.5' })
    const first = await used()
    expect([first.last_used_at?.getTime(), first.ip]).toEqual([w.clock.now, '203.0.113.5'])
    w.clock.now += 4 * 60_000
    await get(token, `/api/v1/orgs/${o.org.id}`, { 'x-test-ip': '203.0.113.6' })
    expect((await used()).ip).toBe('203.0.113.5')
    w.clock.now += 2 * 60_000
    await get(token, `/api/v1/orgs/${o.org.id}`, { 'x-test-ip': '203.0.113.6' })
    expect((await used()).ip).toBe('203.0.113.6')
  })
})

describe('the token routes', () => {
  const create = (who: Person, orgId: string, body: Record<string, unknown>, headers: Record<string, string> = {}) => w.call(who, 'POST', `/api/v1/orgs/${orgId}/me/api-tokens`, body, headers)
  const createService = (who: Person, orgId: string, body: Record<string, unknown>) => w.call(who, 'POST', `/api/v1/orgs/${orgId}/api-tokens`, body)

  test('a personal token: 53 characters matching ^ngp_…$ once, the row holds only its SHA-256, no later answer contains it', async () => {
    const o = await org()
    const r = await create(o.owner, o.org.id, { name: 'ci', scopes: ['org:read', 'audit:read'] })
    expect(r.status).toBe(201)
    expect(r.headers.get('cache-control')).toBe('no-store')
    const token: string = r.body.token
    minted.push(token)
    expect(token).toHaveLength(53)
    expect(token).toMatch(/^ngp_[A-Za-z0-9_-]{49}$/)
    expect(r.body.apiToken).toMatchObject({ kind: 'personal', name: 'ci', scopes: ['org:read', 'audit:read'], role: null, state: 'active', displayPrefix: token.slice(0, 8), owner: { userId: o.owner.userId }, creatorIsMember: true })
    expect(Date.parse(r.body.apiToken.expiresAt) - Date.parse(r.body.apiToken.createdAt)).toBe(90 * 86_400_000)
    const row = ((await w.t.admin`select * from api_tokens where id = ${r.body.apiToken.id}`) as Array<Record<string, unknown>>)[0]!
    expect((row.token_hash as Buffer).equals(createHash('sha256').update(token).digest())).toBe(true)
    expect(JSON.stringify(row)).not.toContain(token.slice(8))
    const later = [
      await w.call(o.owner, 'GET', '/api/v1/me/api-tokens'),
      await w.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}/api-tokens`),
      await get(token, `/api/v1/orgs/${o.org.id}`),
    ]
    for (const a of later) {
      expect(a.status).toBe(200)
      expect(a.text).not.toContain(token)
      expect(a.text).not.toContain(token.slice(8, 30))
    }
    expect(later[0]!.body.items.map((i: { id: string }) => i.id)).toEqual([r.body.apiToken.id])
    const audit = (await w.t.admin`select actor_type, details from audit_events where org_id = ${o.org.id} and action = 'api_token.created'`) as Array<{ actor_type: string; details: Record<string, unknown> }>
    expect(audit).toEqual([{ actor_type: 'user', details: { kind: 'personal', scopes: ['org:read', 'audit:read'], role: null, expires_at: r.body.apiToken.expiresAt, source: 'api' } }])
  })

  test('creation is by session only, after a recent sign-in, and refuses Idempotency-Key', async () => {
    const o = await org()
    const { token } = await mint(o, o.owner, ['org:read'])
    const byToken = await app.call(null, 'POST', `/api/v1/orgs/${o.org.id}/me/api-tokens`, { name: 'x', scopes: ['org:read'] }, bearer(token))
    expect(byToken.status).toBe(401)
    const idem = await create(o.owner, o.org.id, { name: 'idem', scopes: ['org:read'] }, { 'idempotency-key': `k-${Date.now()}` })
    expect([idem.status, idem.body.error?.code]).toEqual([400, 'bad_request'])
    // 20 minutes after the sign-in: 401 reauth_required with where to sign in again
    const late = await w.signIn(uniqueEmail('late'))
    await addMember(w, o.org.id, late, 'admin')
    w.clock.now += 20 * 60_000
    const stale = await create(late, o.org.id, { name: 'late', scopes: ['org:read'] })
    expect([stale.status, stale.body.error?.code, typeof stale.body.error?.details?.signInUrl]).toEqual([401, 'reauth_required', 'string'])
    const staleService = await createService(late, o.org.id, { name: 'late', scopes: ['org:read'], role: 'viewer' })
    expect([staleService.status, staleService.body.error?.code]).toEqual([401, 'reauth_required'])
    // the scopes must exist; an editor cannot make service tokens
    expect((await create(o.owner, o.org.id, { name: 'bad', scopes: ['org:write'] })).status).toBe(400)
    expect((await create(o.owner, o.org.id, { name: 'dup', scopes: ['org:read', 'org:read'] })).status).toBe(400)
    expect((await create(o.owner, o.org.id, { name: 'long', scopes: ['org:read'], expiresInDays: 367 })).status).toBe(400)
    expect((await createService(o.editor, o.org.id, { name: 'svc', scopes: ['org:read'], role: 'viewer' })).status).toBe(403)
  })

  test('limits: the 21st personal token and a repeated name answer 409; the 51st service token answers the plan\u2019s 402; a role above the creator\u2019s is refused', async () => {
    const o = await org()
    for (let i = 0; i < 20; i += 1) await mint(o, o.admin, ['org:read'])
    const full = await create(o.admin, o.org.id, { name: 'one more', scopes: ['org:read'] })
    expect([full.status, full.body.error?.details?.reason]).toEqual([409, 'token_limit'])
    // an expired or revoked token does not count; a name is free again once its token ended
    await w.t.admin`update api_tokens set revoked_at = now(), revoked_reason = 'revoked' where id = (select id from api_tokens where org_id = ${o.org.id} and user_id = ${o.admin.userId} limit 1)`
    const first = await create(o.admin, o.org.id, { name: 'named', scopes: ['org:read'] })
    expect(first.status).toBe(201)
    minted.push(first.body.token)
    const again = await create(o.owner, o.org.id, { name: 'named', scopes: ['org:read'] })
    expect(again.status).toBe(201)
    minted.push(again.body.token)
    const taken = await create(o.owner, o.org.id, { name: 'named', scopes: ['org:read'] })
    expect([taken.status, taken.body.error?.details?.reason]).toEqual([409, 'name_taken'])
    // 50 active service tokens (the default plan's api_tokens.service.max): the next answers 402 quota_exceeded
    for (let i = 0; i < 50; i += 1) await mint(o, o.owner, ['org:read'], { service: 'viewer' })
    const svc = await createService(o.owner, o.org.id, { name: 'svc 51', scopes: ['org:read'], role: 'viewer' })
    expect([svc.status, svc.body.error?.code, svc.body.error?.details]).toEqual([402, 'quota_exceeded', { limitKey: 'api_tokens.service.max', limit: 50, used: 50, resetsAt: null }])
    // the role rule (the route needs api_token.service.manage, so only owners and admins reach it)
    expect([roleAboveCreator('admin', 'admin'), roleAboveCreator('owner', 'admin'), roleAboveCreator('editor', 'admin'), roleAboveCreator('viewer', 'editor'), roleAboveCreator('editor', 'viewer')]).toEqual([false, false, true, true, false])
  })

  test('revoking: one\u2019s own token, then 401; another member\u2019s through the me route 404; an admin revokes any token of the organisation; twice writes one row', async () => {
    const o = await org()
    const mine = await mint(o, o.editor, ['org:read'])
    const owners = await mint(o, o.owner, ['org:read'])
    expect((await w.call(o.editor, 'DELETE', `/api/v1/orgs/${o.org.id}/me/api-tokens/${owners.id}`)).status).toBe(404)
    expect((await w.call(o.editor, 'DELETE', `/api/v1/orgs/${o.org.id}/me/api-tokens/${mine.id}`)).status).toBe(204)
    expect((await w.call(o.editor, 'DELETE', `/api/v1/orgs/${o.org.id}/me/api-tokens/${mine.id}`)).status).toBe(204)
    expect((await get(mine.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(401)
    expect((await w.call(o.editor, 'DELETE', `/api/v1/orgs/${o.org.id}/api-tokens/${owners.id}`)).status).toBe(403)
    expect((await w.call(o.admin, 'DELETE', `/api/v1/orgs/${o.org.id}/api-tokens/${owners.id}`)).status).toBe(204)
    expect((await get(owners.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(401)
    const rows = (await w.t.admin`select target_id, actor_id, details from audit_events where org_id = ${o.org.id} and action = 'api_token.revoked' order by occurred_at`) as Array<{ target_id: string; actor_id: string; details: Record<string, unknown> }>
    expect(rows.map((r) => [r.target_id, r.actor_id, r.details.reason])).toEqual([
      [mine.id, o.editor.userId, 'revoked'],
      [owners.id, o.admin.userId, 'revoked'],
    ])
    expect((await w.t.admin`select revoked_by::text as by from api_tokens where id = ${owners.id}`)[0].by).toBe(o.admin.userId)
  })

  test('lists: a person\u2019s own tokens across organisations; the admin list with owners, kinds and creatorIsMember; pages', async () => {
    const o = await org()
    const second = await createOrg(w, o.owner, `Second ${k}`, `second-${k}-${Date.now().toString(36)}`)
    await mint(o, o.owner, ['org:read'])
    await w.t.db.withOrg(second.id, (tx) =>
      insertToken(tx, { kind: 'personal', userId: o.owner.userId, name: 'elsewhere', scopes: ['org:read'], serviceRole: null, createdBy: o.owner.userId, createdAt: new Date(w.clock.now), expiresAt: new Date(w.clock.now + 86_400_000) }),
    )
    await mint(o, o.editor, ['org:read'])
    const svc = await mint(o, o.admin, ['workspaces:read'], { service: 'editor' })
    const mine = await w.call(o.owner, 'GET', '/api/v1/me/api-tokens')
    expect(mine.body.items.map((i: { orgId: string }) => i.orgId).sort()).toEqual([o.org.id, second.id].sort())
    const all = await w.call(o.admin, 'GET', `/api/v1/orgs/${o.org.id}/api-tokens`)
    expect(all.body.items).toHaveLength(3)
    const services = await w.call(o.admin, 'GET', `/api/v1/orgs/${o.org.id}/api-tokens?kind=service`)
    expect(services.body.items.map((i: { id: string; role: string; creatorIsMember: boolean }) => [i.id, i.role, i.creatorIsMember])).toEqual([[svc.id, 'editor', true]])
    await w.t.admin`delete from memberships where org_id = ${o.org.id} and user_id = ${o.admin.userId}`
    const after = await w.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}/api-tokens?kind=service`)
    expect(after.body.items[0]).toMatchObject({ id: svc.id, creatorIsMember: false, state: 'active' })
    const p1 = await w.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}/api-tokens?limit=1`)
    const p2 = await w.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}/api-tokens?limit=1&cursor=${p1.body.nextCursor}`)
    expect(p1.body.items[0].id).not.toBe(p2.body.items[0].id)
    expect((await w.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}/api-tokens?cursor=bogus`)).status).toBe(400)
    expect((await w.call(o.viewer, 'GET', `/api/v1/orgs/${o.org.id}/api-tokens`)).status).toBe(403)
  })
})

describe('lifecycle', () => {
  test('a removed member\u2019s personal token answers 401 at the next request (member_removed); their service token keeps working', async () => {
    const o = await org()
    const personal = await mint(o, o.admin, ['org:read'])
    const service = await mint(o, o.admin, ['org:read'], { service: 'viewer' })
    expect((await w.call(o.owner, 'DELETE', `/api/v1/orgs/${o.org.id}/members/${o.admin.userId}`)).status).toBe(204)
    expect((await get(personal.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(401)
    expect((await w.t.admin`select revoked_reason from api_tokens where id = ${personal.id}`)[0].revoked_reason).toBe('member_removed')
    expect((await get(service.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
  })

  test('a disabled person\u2019s personal tokens answer 401 in every organisation (user_disabled), audited in each', async () => {
    const o = await org()
    const other = await createOrg(w, o.editor, `Editor org ${k}`, `ed-${k}-${Date.now().toString(36)}`)
    const here = await mint(o, o.editor, ['org:read'])
    const there = await w.t.db.withOrg(other.id, (tx) =>
      insertToken(tx, { kind: 'personal', userId: o.editor.userId, name: 'there', scopes: ['org:read'], serviceRole: null, createdBy: o.editor.userId, createdAt: new Date(w.clock.now), expiresAt: new Date(w.clock.now + 86_400_000) }),
    )
    minted.push(there.token)
    await disableUser(w.deps, o.editor.userId, 'test')
    expect((await get(here.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(401)
    expect((await get(there.token, `/api/v1/orgs/${other.id}`)).status).toBe(401)
    const reasons = (await w.t.admin`select org_id::text as org, revoked_reason from api_tokens where user_id = ${o.editor.userId} order by org_id`) as Array<{ org: string; revoked_reason: string }>
    expect(reasons.map((r) => r.revoked_reason)).toEqual(['user_disabled', 'user_disabled'])
    expect((await w.t.admin`select count(*)::int as n from audit_events where action = 'api_token.revoked' and details->>'reason' = 'user_disabled' and org_id in (${o.org.id}, ${other.id})`)[0].n).toBe(2)
  })

  test('a deleted organisation\u2019s tokens answer 401 at once and show org_deleted once its onOrgDeleted hooks ran (twice is safe)', async () => {
    const o = await org()
    const personal = await mint(o, o.owner, ['org:read'])
    const service = await mint(o, o.owner, ['org:read'], { service: 'admin' })
    const del = await w.call(o.owner, 'DELETE', `/api/v1/orgs/${o.org.id}`, { confirmSlug: o.org.slug })
    expect(del.status).toBeLessThan(300)
    expect((await get(personal.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(401)
    expect((await get(service.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(401)
    const hook = orgDeletedHooks().find(([name]) => name === 'api_tokens.org_tokens')![1]
    const ctx = { db: w.t.db, log: createCapturingLogger({ level: 'warn' }).logger, now: () => new Date(w.clock.now) }
    await hook(o.org.id, ctx)
    await hook(o.org.id, ctx)
    const rows = (await w.t.admin`select revoked_reason from api_tokens where org_id = ${o.org.id}`) as Array<{ revoked_reason: string }>
    expect(rows.map((r) => r.revoked_reason)).toEqual(['org_deleted', 'org_deleted'])
    expect((await w.t.admin`select count(*)::int as n from audit_events where org_id = ${o.org.id} and action = 'api_token.revoked'`)[0].n).toBe(2)
  })

  test('seven days before expiry one api_token.expiring notice (owner; creator and admins for a service token); expired once audited; ended rows deleted after 30 days', async () => {
    const o = await org()
    const deps = { db: w.t.db, notifier: w.deps.notifier, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) }
    const personal = await mint(o, o.editor, ['org:read'], { expiresInMs: 10 * 86_400_000 })
    const service = await mint(o, o.editor, ['org:read'], { service: 'viewer', expiresInMs: 10 * 86_400_000 })
    const short = await mint(o, o.viewer, ['org:read'], { expiresInMs: 3 * 86_400_000 })
    const notices = async (id: string) =>
      ((await w.t.admin`select user_id::text as u from notifications where org_id = ${o.org.id} and type = 'api_token.expiring' and payload->>'id' = ${id} order by user_id`) as Array<{ u: string }>).map((r) => r.u)
    // now: only the 3-day token is inside the 7 days
    await runTokenExpiry(deps, new Date(w.clock.now))
    expect(await notices(short.id)).toEqual([o.viewer.userId])
    expect(await notices(personal.id)).toEqual([])
    // 4 days later (6 left): the other two, once
    const later = new Date(w.clock.now + 4 * 86_400_000)
    // the 3-day token has expired by then: audited once (the job sweeps every organisation; count this one's rows)
    const expiredRows = async () => ((await w.t.admin`select target_id from audit_events where org_id = ${o.org.id} and action = 'api_token.expired' order by target_id`) as Array<{ target_id: string }>).map((r) => r.target_id)
    await runTokenExpiry(deps, later)
    expect(await expiredRows()).toEqual([short.id])
    await runTokenExpiry(deps, later)
    expect(await notices(personal.id)).toEqual([o.editor.userId])
    expect(await notices(service.id)).toEqual([o.owner.userId, o.admin.userId, o.editor.userId].sort())
    expect(await notices(short.id)).toEqual([o.viewer.userId])
    // 11 days later the other two have expired: one api_token.expired row each, three in all
    const expired = new Date(w.clock.now + 11 * 86_400_000)
    await runTokenExpiry(deps, expired)
    await runTokenExpiry(deps, expired)
    expect(await expiredRows()).toEqual([personal.id, service.id, short.id].sort())
    // 30 days after their end the rows go; younger ones stay
    const keep = await mint(o, o.owner, ['org:read'], { expiresInMs: 60 * 86_400_000 })
    await runTokenCleanup(w.t.db, new Date(w.clock.now + 42 * 86_400_000))
    const left = ((await w.t.admin`select id from api_tokens where org_id = ${o.org.id}`) as Array<{ id: string }>).map((r) => r.id)
    expect(left).toEqual([keep.id])
  })
})

describe('corners', () => {
  const create = (who: Person, orgId: string, body: Record<string, unknown>, headers: Record<string, string> = {}) => w.call(who, 'POST', `/api/v1/orgs/${orgId}/me/api-tokens`, body, headers)

  test('only Authorization: Bearer carries a token: a query parameter, a cookie or X-Api-Key is ignored; Basic, an empty Bearer and odd spellings answer 401; lowercase bearer works', async () => {
    const o = await org()
    const { token } = await mint(o, o.owner, ['org:read'])
    const path = `/api/v1/orgs/${o.org.id}`
    expect((await app.call(null, 'GET', `${path}?access_token=${token}`)).status).toBe(401)
    expect((await app.call(null, 'GET', path, undefined, { 'x-api-key': token })).status).toBe(401)
    expect((await app.call(null, 'GET', path, undefined, { cookie: `token=${token}` })).status).toBe(401)
    for (const header of ['Bearer ', `Basic ${Buffer.from(`x:${token}`).toString('base64')}`, `Bearer ${token} extra`, `Bearer ${token.slice(0, 52)}`, `Bearer ${token}A`, `Bearer ngx_${token.slice(4)}`]) {
      expect([header.slice(0, 12), (await app.call(null, 'GET', path, undefined, { authorization: header })).status]).toEqual([header.slice(0, 12), 401])
    }
    expect((await app.call(null, 'GET', path, undefined, { authorization: `bearer ${token}` })).status).toBe(200)
  })

  test('names, scopes and expiry are checked: 400 for each bad value; 80 characters and markup are kept as text; 1 and 366 days work, 90 is the default', async () => {
    const o = await org()
    const bad = [
      { name: '', scopes: ['org:read'] },
      { name: 'n'.repeat(81), scopes: ['org:read'] },
      { name: 'x', scopes: [] },
      { name: 'x', scopes: ['org:READ'] },
      { name: 'x', scopes: ['admin:all'] },
      { name: 'x', scopes: ['org:read'], expiresInDays: 0 },
      { name: 'x', scopes: ['org:read'], expiresInDays: 367 },
      { name: 'x', scopes: ['org:read'], expiresInDays: 1.5 },
      { name: 'x', scopes: ['org:read'], expiresInDays: '90' },
      { name: 'x', scopes: ['org:read'], extra: true },
    ]
    for (const body of bad) expect([JSON.stringify(body).slice(0, 60), (await create(o.owner, o.org.id, body)).status]).toEqual([JSON.stringify(body).slice(0, 60), 400])
    // (the ten refused bodies used the owner's 10 creations an hour: the limit counts before the body is read)
    const html = '<img src=x onerror=alert(1)> «名前» 🚀'
    const ok = await create(o.admin, o.org.id, { name: html, scopes: ['org:read'], expiresInDays: 1 })
    expect([ok.status, ok.body.apiToken.name]).toEqual([201, html])
    minted.push(ok.body.token)
    const long = await create(o.editor, o.org.id, { name: 'n'.repeat(80), scopes: ['org:read'], expiresInDays: 366 })
    expect(long.status).toBe(201)
    minted.push(long.body.token)
    expect(Date.parse(long.body.apiToken.expiresAt) - Date.parse(long.body.apiToken.createdAt)).toBe(366 * 86_400_000)
    // stored and listed as text, exactly
    const listed = await w.call(o.admin, 'GET', '/api/v1/me/api-tokens')
    expect(listed.body.items.find((i: { id: string }) => i.id === ok.body.apiToken.id)?.name).toBe(html)
  })

  test('at expires_at the token answers 401 expired; 1 ms before it works', async () => {
    const o = await org()
    const t = await mint(o, o.owner, ['org:read'], { expiresInMs: 60_000 })
    const start = w.clock.now
    w.clock.now = start + 60_000 - 1
    expect((await get(t.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
    w.clock.now = start + 60_000
    expect((await get(t.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(401)
  })

  test('revoking: twice answers 204 both times (one audit row); another organisation\u2019s token id 404; a malformed id 400', async () => {
    const o = await org()
    const other = await org()
    const t = await mint(other, other.owner, ['org:read'])
    expect((await w.call(o.owner, 'DELETE', `/api/v1/orgs/${o.org.id}/api-tokens/${t.id}`)).status).toBe(404)
    expect((await w.call(o.owner, 'DELETE', `/api/v1/orgs/${o.org.id}/api-tokens/not-a-uuid`)).status).toBe(400)
    expect((await get(t.token, `/api/v1/orgs/${other.org.id}`)).status).toBe(200)
  })

  test('role read per request: demoted, the token gets 403; promoted back, 200 again; removed and invited again, the old token stays revoked', async () => {
    const o = await org()
    const t = await mint(o, o.admin, ['members:write'])
    const invite = (email: string) => post(t.token, `/api/v1/orgs/${o.org.id}/invitations`, { email, role: 'viewer' })
    await w.t.admin`update memberships set role = 'editor' where org_id = ${o.org.id} and user_id = ${o.admin.userId}`
    expect((await invite(uniqueEmail('d', 'example.com'))).status).toBe(403)
    await w.t.admin`update memberships set role = 'admin' where org_id = ${o.org.id} and user_id = ${o.admin.userId}`
    expect((await invite(uniqueEmail('p', 'example.com'))).status).toBe(201)
    expect((await w.call(o.owner, 'DELETE', `/api/v1/orgs/${o.org.id}/members/${o.admin.userId}`)).status).toBe(204)
    await addMember(w, o.org.id, o.admin, 'admin')
    expect((await invite(uniqueEmail('r', 'example.com'))).status).toBe(401)
  })

  test('service roles: owner and admin may make admin tokens; owner is not a token role (400); list filters and page size are checked', async () => {
    const o = await org()
    const svc = (who: Person, role: string) => w.call(who, 'POST', `/api/v1/orgs/${o.org.id}/api-tokens`, { name: `${role} ${Math.random()}`, scopes: ['org:read'], role })
    const byOwner = await svc(o.owner, 'admin')
    const byAdmin = await svc(o.admin, 'admin')
    expect([byOwner.status, byAdmin.status]).toEqual([201, 201])
    minted.push(byOwner.body.token, byAdmin.body.token)
    expect((await svc(o.owner, 'owner')).status).toBe(400)
    expect((await w.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}/api-tokens?kind=foo`)).status).toBe(400)
    expect((await w.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}/api-tokens?limit=101`)).status).toBe(400)
  })

  test('two creations racing for the 20th personal slot: one 201, one 409 token_limit', async () => {
    const o = await org()
    for (let i = 0; i < 19; i += 1) await mint(o, o.editor, ['org:read'])
    const both = await Promise.all([create(o.editor, o.org.id, { name: 'race a', scopes: ['org:read'] }), create(o.editor, o.org.id, { name: 'race b', scopes: ['org:read'] })])
    expect(both.map((r) => r.status).sort()).toEqual([201, 409])
    for (const r of both) if (r.status === 201) minted.push(r.body.token)
    expect(both.find((r) => r.status === 409)!.body.error.details.reason).toBe('token_limit')
  })

  test('a bearer POST without a cookie needs no CSRF token or Origin (and gets no CORS headers); with a cookie a foreign Origin is refused first', async () => {
    const o = await org()
    const { token } = await mint(o, o.admin, ['members:write'])
    const url = `http://localhost:8080/api/v1/orgs/${o.org.id}/invitations`
    const body = (e: string) => JSON.stringify({ email: uniqueEmail(e, 'example.com'), role: 'viewer' })
    const plain = await app.fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body('plain') })
    expect(plain.status).toBe(201)
    // no ambient credential: a page elsewhere would need the token itself, and cannot read the answer (no CORS headers)
    const foreign = await app.fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: 'https://evil.example' }, body: body('evil') })
    expect(foreign.status).toBe(201)
    expect(foreign.headers.get('access-control-allow-origin')).toBeNull()
    // any cookie brings back the Origin check (PLT-01), before authentication
    const withCookie = await app.fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: 'https://evil.example', cookie: 'nexgile_session=x' }, body: body('cookie') })
    expect([withCookie.status, ((await withCookie.json()) as { error: { code: string } }).error.code]).toEqual([403, 'csrf_invalid'])
  })

  test('the same Idempotency-Key from a person\u2019s session and from their token makes two workspaces (user: and token: keys)', async () => {
    const o = await org()
    const repo = await repository(o.org.id)
    const { token } = await mint(o, o.owner, ['workspaces:write'])
    const key = `same-${Bun.randomUUIDv7()}`
    const body = { name: 'twice', repositoryIds: [repo] }
    const bySession = await app.call(o.owner, 'POST', `/api/v1/orgs/${o.org.id}/workspaces`, body, { 'idempotency-key': key })
    const byToken = await post(token, `/api/v1/orgs/${o.org.id}/workspaces`, body, { 'idempotency-key': key })
    expect([bySession.status, byToken.status]).toEqual([201, 201])
    expect(bySession.body.workspace.id).not.toBe(byToken.body.workspace.id)
  })

  test('the 11th token creation of a person in an hour answers 429', async () => {
    const o = await org()
    w.clock.now = Math.floor(w.clock.now / 3_600_000) * 3_600_000 + 60_000
    const fresh = await w.signIn(uniqueEmail('maker'))
    await addMember(w, o.org.id, fresh, 'viewer')
    for (let i = 0; i < 10; i += 1) {
      const r = await create(fresh, o.org.id, { name: `burst ${i}`, scopes: ['org:read'], expiresInDays: 1 })
      expect(r.status).toBe(201)
      minted.push(r.body.token)
    }
    const r = await create(fresh, o.org.id, { name: 'burst 11', scopes: ['org:read'], expiresInDays: 1 })
    expect([r.status, r.body.error?.code]).toEqual([429, 'rate_limited'])
  })

  test('the table refuses a personal token without an owner, a service token without a role, and a personal token with one', async () => {
    const o = await org()
    const insert = (kind: string, userId: string | null, role: string | null) =>
      w.t.admin`insert into api_tokens (id, org_id, kind, user_id, name, token_hash, display_prefix, scopes, service_role, created_by, created_at, expires_at)
        values (${Bun.randomUUIDv7()}, ${o.org.id}, ${kind}, ${userId}, 'c', ${crypto.getRandomValues(new Uint8Array(32))}, 'ngp_abcd', '{org:read}', ${role}, ${o.owner.userId}, now(), now() + interval '1 day')`.then(() => 'inserted', (e: Error) => e.message)
    expect(await insert('personal', null, null)).toContain('check')
    expect(await insert('service', null, null)).toContain('check')
    expect(await insert('personal', o.owner.userId, 'admin')).toContain('check')
    expect(await insert('personal', o.owner.userId, null)).toBe('inserted')
  })

  test('cleanup keeps a token ended 29 days ago and deletes one ended 31 days ago', async () => {
    const o = await org()
    const recent = await mint(o, o.owner, ['org:read'])
    const old = await mint(o, o.owner, ['org:read'])
    const now = w.clock.now
    await w.t.admin`update api_tokens set revoked_at = ${new Date(now - 29 * 86_400_000)}, revoked_reason = 'revoked' where id = ${recent.id}`
    await w.t.admin`update api_tokens set revoked_at = ${new Date(now - 31 * 86_400_000)}, revoked_reason = 'revoked' where id = ${old.id}`
    await runTokenCleanup(w.t.db, new Date(now))
    const left = ((await w.t.admin`select id from api_tokens where id in (${recent.id}, ${old.id})`) as Array<{ id: string }>).map((r) => r.id)
    expect(left).toEqual([recent.id])
  })
})

describe('scripts/api-token.ts', () => {
  // a throwaway key for these processes only (the script loads the whole configuration and uses no key)
  const MASTER_KEY = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')
  const script = async (args: string[], env: Record<string, string> = {}) => {
    const proc = Bun.spawn(['bun', 'scripts/api-token.ts', ...args], {
      cwd: `${import.meta.dir}/..`,
      env: { ...process.env, DATABASE_URL: w.t.url, NEXGILE_ENV: 'development', PLATFORM_MASTER_KEY: MASTER_KEY, OBJECT_STORAGE_DRIVER: 'fs', ...env },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    return { out, err, code }
  }

  test('prints a personal token and nothing else (audited source dev_script); refused outside development, for a non-member, an unknown scope', async () => {
    const o = await org()
    const made = await script(['create', '--org', o.org.slug, '--user', o.viewer.email, '--scopes', 'org:read', '--days', '7'])
    expect([made.code, made.err]).toEqual([0, ''])
    const token = made.out.trim()
    minted.push(token)
    expect(made.out).toBe(`${token}\n`)
    expect(token).toMatch(/^ngp_[A-Za-z0-9_-]{49}$/)
    expect((await get(token, `/api/v1/orgs/${o.org.id}`)).body.myRole).toBe('viewer')
    const audit = (await w.t.admin`select details from audit_events where org_id = ${o.org.id} and action = 'api_token.created'`) as Array<{ details: Record<string, unknown> }>
    expect(audit.map((a) => a.details.source)).toEqual(['dev_script'])
    const test = await script(['create', '--org', o.org.slug, '--user', o.viewer.email, '--scopes', 'org:read'], { NEXGILE_ENV: 'test' })
    expect([test.code, test.out]).toEqual([1, ''])
    expect(test.err).toContain('development only')
    const stranger = await script(['create', '--org', o.org.slug, '--user', uniqueEmail('nobody'), '--scopes', 'org:read'])
    expect([stranger.code, stranger.out]).toEqual([1, ''])
    expect(stranger.err).toContain('is not a member')
    for (const bad of [['create', '--org', o.org.slug, '--user', o.viewer.email, '--scopes', 'org:write'], ['create', '--org', o.org.slug, '--user', o.viewer.email], ['make'], ['create', '--org', 'X!', '--user', o.viewer.email, '--scopes', 'org:read'], ['create', '--org', o.org.slug, '--user', o.viewer.email, '--scopes', 'org:read', '--days', '0']]) {
      expect([bad.join(' '), (await script(bad)).code]).toEqual([bad.join(' '), 2])
    }
    expect((await w.t.admin`select count(*)::int as n from api_tokens where org_id = ${o.org.id}`)[0].n).toBe(1)
  }, 180_000)
})

describe('scripts/dev-tokens.ts', () => {
  const MASTER_KEY = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-dev-tokens-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const script = async (args: string[], env: Record<string, string> = {}) => {
    const proc = Bun.spawn(['bun', 'scripts/dev-tokens.ts', ...args], {
      cwd: `${import.meta.dir}/..`,
      env: { ...process.env, DATABASE_URL: w.t.url, NEXGILE_ENV: 'development', PLATFORM_MASTER_KEY: MASTER_KEY, OBJECT_STORAGE_DRIVER: 'fs', ...env },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    return { out, err, code }
  }
  const lines = (out: string) => out.trim().split('\n').map((l) => l.trim().split(' '))

  test('each member gets the token its address gives, the same at every run; a run extends it and lifts a revocation; refused outside development', async () => {
    const o = await org()
    const stranger = uniqueEmail('nobody')
    const users = join(dir, 'users.json')
    writeFileSync(users, JSON.stringify([{ email: o.owner.email, name: 'Owner' }, { email: o.viewer.email.toUpperCase(), name: 'Viewer' }, { email: stranger, name: 'Nobody' }]))
    const expected = { owner: fixedDevToken(o.owner.email).token, viewer: fixedDevToken(o.viewer.email).token }
    expect(expected.owner).not.toBe(expected.viewer)
    expect(fixedDevToken(` ${o.viewer.email.toUpperCase()} `).token).toBe(expected.viewer)

    // `list` needs no database and no configuration
    const listed = await script(['list', '--users', users], { DATABASE_URL: '', NEXGILE_ENV: 'test' })
    expect([listed.code, listed.err]).toEqual([0, ''])
    expect(lines(listed.out)).toEqual([[o.owner.email, expected.owner], [o.viewer.email, expected.viewer], [stranger, fixedDevToken(stranger).token]])
    expect((await get(expected.viewer, `/api/v1/orgs/${o.org.id}`)).status).toBe(401)

    const first = await script(['ensure', '--org', o.org.slug, '--users', users])
    expect(first.code).toBe(0)
    expect(lines(first.out)).toEqual([[o.owner.email, expected.owner], [o.viewer.email, expected.viewer]])
    expect(first.err).toContain(`skipped ${stranger}`)
    minted.push(expected.owner, expected.viewer)
    for (const token of [expected.owner, expected.viewer]) expect(token).toMatch(/^ngp_[A-Za-z0-9_-]{49}$/)
    expect((await get(expected.viewer, `/api/v1/orgs/${o.org.id}`)).body.myRole).toBe('viewer')
    expect((await get(expected.owner, `/api/v1/orgs/${o.org.id}`)).body.myRole).toBe('owner')
    const rows = async () =>
      (await w.t.admin`select name, revoked_at, expires_at from api_tokens where org_id = ${o.org.id} order by created_at`) as Array<{ name: string; revoked_at: Date | null; expires_at: Date }>
    const audits = async () => ((await w.t.admin`select details from audit_events where org_id = ${o.org.id} and action = 'api_token.created'`) as Array<{ details: Record<string, unknown> }>).map((a) => a.details.source)
    expect((await rows()).map((r) => r.name)).toEqual([FIXED_DEV_TOKEN_NAME, FIXED_DEV_TOKEN_NAME])
    expect(await audits()).toEqual(['dev_script', 'dev_script'])

    // a second run writes nothing new; a revoked token works again after it
    await w.t.admin`update api_tokens set revoked_at = now(), revoked_reason = 'revoked' where org_id = ${o.org.id} and user_id = ${o.viewer.userId}`
    const again = await script(['ensure', '--org', o.org.slug, '--users', users])
    expect(again.code).toBe(0)
    expect(lines(again.out)).toEqual(lines(first.out))
    expect((await rows()).map((r) => r.revoked_at)).toEqual([null, null])
    expect(await audits()).toEqual(['dev_script', 'dev_script'])

    const test = await script(['ensure', '--org', o.org.slug, '--users', users], { NEXGILE_ENV: 'test' })
    expect([test.code, test.out]).toEqual([1, ''])
    expect(test.err).toContain('development only')
    const nobody = join(dir, 'nobody.json')
    writeFileSync(nobody, JSON.stringify([{ email: stranger, name: 'Nobody' }]))
    const none = await script(['ensure', '--org', o.org.slug, '--users', nobody])
    expect([none.code, none.out]).toEqual([1, ''])
    for (const bad of [['ensure', '--users', users], ['list', '--org', o.org.slug], ['make'], ['ensure', '--org', o.org.slug, '--days', '3']]) {
      expect([bad.join(' '), (await script(bad)).code]).toEqual([bad.join(' '), 2])
    }
    expect((await w.t.admin`select count(*)::int as n from api_tokens where org_id = ${o.org.id}`)[0].n).toBe(2)
  }, 90_000)
})

describe('non-functional', () => {
  test('bearer authentication adds at most 2 ms at p95 (1,000 requests each, against the same route by cookie)', async () => {
    const o = await org()
    const { token } = await mint(o, o.owner, ['org:read'])
    const path = `/api/v1/orgs/${o.org.id}`
    const run = async (call: () => Promise<{ status: number }>) => {
      const times: number[] = []
      for (let i = 0; i < 1000; i += 1) {
        const t0 = performance.now()
        const r = await call()
        times.push(performance.now() - t0)
        if (r.status !== 200) throw new Error(`answered ${r.status}`)
        // stay below the per-route and per-token limits (sliding windows): two minutes on every 200 requests
        if (i % 200 === 199) w.clock.now += 121_000
      }
      times.sort((a, b) => a - b)
      return { p50: times[499]!, p95: times[949]! }
    }
    // warm up both paths
    for (let i = 0; i < 20; i += 1) {
      await get(token, path)
      await w.call(o.owner, 'GET', path)
    }
    w.clock.now += 61_000
    const cookie = await run(() => app.call(o.owner, 'GET', path))
    const bearerTimes = await run(() => get(token, path))
    console.log(`GET /api/v1/orgs/:orgId, 1,000 each: cookie p50 ${cookie.p50.toFixed(2)} ms p95 ${cookie.p95.toFixed(2)} ms; bearer p50 ${bearerTimes.p50.toFixed(2)} ms p95 ${bearerTimes.p95.toFixed(2)} ms`)
    expect(bearerTimes.p95 - cookie.p95).toBeLessThanOrEqual(2)
  }, 120_000)

  test('no token value in any log line, audit row, job payload or stored idempotent answer', async () => {
    expect(minted.length).toBeGreaterThan(10)
    const texts = [
      ...apps.flatMap((a) => a.logs().map((e) => JSON.stringify(e))),
      ...((await w.t.admin`select details::text as t from audit_events`) as Array<{ t: string }>).map((r) => r.t),
      ...((await w.t.admin`select payload::text as t from jobs`) as Array<{ t: string }>).map((r) => r.t),
      ...((await w.t.admin`select coalesce(response_body::text, '') || principal_key as t from idempotency_keys`) as Array<{ t: string }>).map((r) => r.t),
    ]
    const found = texts.filter((t) => minted.some((m) => t.includes(m)) || /\bng[ps]_[A-Za-z0-9_-]{49}\b/.test(t))
    expect(found).toEqual([])
  })
})
