/**
 * Secrets of organisations and workspaces against PostgreSQL (PLT-09 steps 3 to 6, 9 to 11): the API, isolation,
 * limits, audit, `resolveForWorkspace`, `deleteWorkspaceSecrets`, the workspace protector keys and what is stored.
 * Workspace routes use the test resolver of test/helpers/test-workspace-grants.ts (workspaces without rows); PLT-07's
 * real `workspace` resolver is exercised through these routes by contract.integration.ts. Every value written
 * here is a guarded value (test/helpers/secret-guard.ts): the world's close() fails the file when one is in a log, an
 * answer, a job payload or an audit row.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { defineRoute, ROUTES, SECRETS_PER_ORG, SECRETS_PER_WORKSPACE, type RouteTable } from '@nexgile/platform-client'
import { z } from 'zod'
import { dbAuthorizer } from '../src/authz/authorize.ts'
import type { HandlerDef } from '../src/http/bind-routes.ts'
import { SECRET_WRITES_PER_ORG_HOUR } from '../src/modules/keys/handlers.ts'
import { KeyUnavailableError } from '../src/modules/keys/provider.ts'
import { WorkspaceKeyMissingError } from '../src/modules/keys/workspace-keys.ts'
import type { SecretScope } from '../src/modules/keys/secrets-service.ts'
import { guardedValue, guardedValuesIn } from './helpers/secret-guard.ts'
import { createOrg, orgsWorld, twoOrgs, type Answer, type OrgRef, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'sec')
})
afterAll(async () => {
  await w?.close()
})
// Each test starts a minute later, so per-minute limits of one test do not reach the next.
beforeEach(() => {
  if (w) w.clock.now += 61_000
})

const A = () => ctx.orgA.id
const B = () => ctx.orgB.id
let n = 0
const uniqueName = (prefix = 'S') => `${prefix}_${++n}_${Date.now().toString(36).toUpperCase()}`

const orgPath = (orgId: string, name?: string) => `/api/v1/orgs/${orgId}/secrets${name ? `/${name}` : ''}`
const wsPath = (orgId: string, wsId: string, name?: string) => `/api/v1/orgs/${orgId}/workspaces/${wsId}/secrets${name ? `/${name}` : ''}`

function put(who: Person, path: string, body: Record<string, unknown>, headers: Record<string, string> = {}, app: WorldApp = w): Promise<Answer> {
  return app.call(who, 'PUT', path, body, headers)
}

/** A secret written through the service (no HTTP, no rate limits): for quotas and setup. */
async function svcPut(orgId: string, actor: Person, scope: SecretScope, name: string, value: string, extra: { shareWithWorkspaces?: boolean; expiresAt?: string | null } = {}) {
  return w.t.db.withOrg(
    orgId,
    (tx) => w.deps.keys.secrets.put(tx, { userId: actor.userId, requestId: `svc-${++n}`, ip: '127.0.0.1', userAgent: null }, scope, name, { value, kind: 'env', ...extra }),
    { userId: actor.userId },
  )
}

async function rowOf(id: string) {
  const [row] = (await w.t.admin`select * from secrets where id = ${id}`) as Array<Record<string, any>>
  return row
}

async function decryptRow(orgId: string, id: string): Promise<string> {
  const row = await rowOf(id)
  const plain = await w.t.db.withOrg(orgId, (tx) =>
    w.deps.keys.decryptForOrg(tx, { label: 'secret', id }, { ciphertext: new Uint8Array(row?.ciphertext), iv: new Uint8Array(row?.iv), tag: new Uint8Array(row?.tag), keyVersion: Number(row?.key_version) }),
  )
  return new TextDecoder().decode(plain)
}

async function auditOf(orgId: string, action: string) {
  return (await w.t.admin`select * from audit_events where org_id = ${orgId} and action = ${action} order by occurred_at, id`) as Array<Record<string, any>>
}

describe('the secrets API', () => {
  test('PUT stores ciphertext only: no byte of the value in the row, metadata only in every answer and in the list', async () => {
    const value = guardedValue()
    const name = 'DEPLOY_TOKEN'
    const res = await put(ctx.members.A.owner, orgPath(A(), name), { value, kind: 'env' })
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(Object.keys(res.body.secret).sort()).toEqual(['createdAt', 'expiresAt', 'forBuilds', 'id', 'kind', 'lastUsedAt', 'name', 'shareWithWorkspaces', 'updatedAt', 'valueHint'])
    expect(res.body.secret).toMatchObject({ name, kind: 'env', shareWithWorkspaces: false, valueHint: value.slice(-4), lastUsedAt: null, expiresAt: null })
    expect(res.text).not.toContain(value)

    const row = await rowOf(res.body.secret.id)
    const valueBytes = Buffer.from(value)
    for (const col of ['ciphertext', 'iv', 'tag']) expect(Buffer.from(row?.[col]).includes(valueBytes)).toBe(false)
    expect(Buffer.from(row?.ciphertext).length).toBe(valueBytes.length)
    expect(row?.iv.length).toBe(12)
    expect(row?.tag.length).toBe(16)
    expect(row?.key_version).toBe(1)
    // nothing in any table of A holds the value as text
    const [dump] = (await w.t.admin`
      select string_agg(t, '|') as t from (
        select row_to_json(s)::text as t from secrets s
        union all select row_to_json(k)::text from org_keys k
        union all select row_to_json(a)::text from audit_events a
        union all select row_to_json(j)::text from jobs j) x`) as Array<{ t: string }>
    expect(dump?.t).not.toContain(value)
    expect(dump?.t).not.toContain(Buffer.from(value).toString('hex'))

    const list = await w.call(ctx.members.A.owner, 'GET', orgPath(A()))
    expect(list.status).toBe(200)
    expect(list.headers.get('cache-control')).toBe('no-store')
    expect(list.body.items).toContainEqual(res.body.secret)
    expect(list.text).not.toContain(value)
    expect(await decryptRow(A(), res.body.secret.id)).toBe(value)
  })

  test('PUT replaces (200, same id, new ciphertext); audit has secret.created and secret.updated with the name (as label), scope and kind only', async () => {
    const name = uniqueName('REPLACE')
    const first = await put(ctx.members.A.admin, orgPath(A(), name), { value: guardedValue(), kind: 'env', shareWithWorkspaces: true })
    expect(first.status).toBe(201)
    const before = await rowOf(first.body.secret.id)
    w.clock.now += 1000
    const second = guardedValue()
    const res = await put(ctx.members.A.admin, orgPath(A(), name), { value: second, kind: 'env' })
    expect(res.status).toBe(200)
    expect(res.body.secret.id).toBe(first.body.secret.id)
    // shareWithWorkspaces left out keeps it
    expect(res.body.secret.shareWithWorkspaces).toBe(true)
    expect(Date.parse(res.body.secret.updatedAt)).toBeGreaterThan(Date.parse(first.body.secret.updatedAt))
    const after = await rowOf(first.body.secret.id)
    expect(Buffer.from(after?.ciphertext).equals(Buffer.from(before?.ciphertext))).toBe(false)
    expect(await decryptRow(A(), first.body.secret.id)).toBe(second)

    const created = (await auditOf(A(), 'secret.created')).find((r) => r.target_id === first.body.secret.id)
    const updated = (await auditOf(A(), 'secret.updated')).find((r) => r.target_id === first.body.secret.id)
    for (const row of [created, updated]) {
      expect(row).toMatchObject({ actor_type: 'user', actor_id: ctx.members.A.admin.userId, target_type: 'secret', outcome: 'success' })
      // the name is `label` (PLT-10's catalogue allows no `name` key in details)
      expect(row?.details).toMatchObject({ label: name, scope: 'org', kind: 'env' })
      expect(Object.keys(row?.details ?? {}).sort()).toEqual(['kind', 'label', 'scope', 'share_with_workspaces'])
    }
    const logs = w.logs().filter((l) => l.event === 'secret_written' && l.name === name)
    expect(logs.map((l) => l.created)).toEqual([true, false])
    expect(logs[0]).toMatchObject({ org_id: A(), scope: 'org', kind: 'env' })
    expect(Object.keys(logs[0] ?? {})).not.toContain('value_hint')
  })

  test('DELETE answers 204, then 404; secret.deleted is audited', async () => {
    const name = uniqueName('GONE')
    const created = await put(ctx.members.A.owner, orgPath(A(), name), { value: guardedValue(), kind: 'env' })
    const del = await w.call(ctx.members.A.owner, 'DELETE', orgPath(A(), name))
    expect(del.status).toBe(204)
    expect(del.text).toBe('')
    expect(await rowOf(created.body.secret.id)).toBeUndefined()
    expect((await w.call(ctx.members.A.owner, 'DELETE', orgPath(A(), name))).status).toBe(404)
    const audit = (await auditOf(A(), 'secret.deleted')).find((r) => r.target_id === created.body.secret.id)
    expect(audit?.details).toMatchObject({ label: name, scope: 'org', kind: 'env' })
  })

  test('names NEXGILE_TOKEN, GH_TOKEN, PATH, LD_PRELOAD, lower-case (env) and a 65 KiB value answer 400 validation_failed', async () => {
    for (const name of ['NEXGILE_TOKEN', 'GH_TOKEN', 'PATH', 'LD_PRELOAD', 'lower-case', 'GITHUB_TOKEN', 'BUN_INSTALL', 'NODE_OPTIONS', 'HOME']) {
      const res = await put(ctx.members.A.owner, orgPath(A(), name), { value: guardedValue(), kind: 'env' })
      expect([name, res.status, res.body.error?.code]).toEqual([name, 400, 'validation_failed'])
      expect(JSON.stringify(res.body.error.details)).toContain('params.name')
    }
    const big = await put(ctx.members.A.owner, orgPath(A(), 'BIG_VALUE'), { value: 'x'.repeat(65 * 1024), kind: 'env' })
    expect([big.status, big.body.error?.code]).toEqual([400, 'validation_failed'])
    expect(JSON.stringify(big.body.error.details)).toContain('body.value')
    // the largest value is accepted
    const max = await put(ctx.members.A.owner, orgPath(A(), uniqueName('MAX')), { value: 'y'.repeat(65_536), kind: 'env' })
    expect(max.status).toBe(201)
    // other kinds take lower-case names
    expect((await put(ctx.members.A.owner, orgPath(A(), 'github.com'), { value: guardedValue(), kind: 'git_token' })).status).toBe(201)
    expect((await put(ctx.members.A.owner, orgPath(A(), 'UPPER'), { value: guardedValue(), kind: 'git_token' })).status).toBe(400)
    expect(await w.t.admin`select 1 from secrets where org_id = ${A()} and name in ('NEXGILE_TOKEN', 'GH_TOKEN', 'PATH', 'LD_PRELOAD', 'lower-case', 'BIG_VALUE')`).toHaveLength(0)
  })

  test('valueHint: null for a value of 10 characters, the last 4 of a value of at least 16', async () => {
    const short = await put(ctx.members.A.owner, orgPath(A(), uniqueName('SHORT')), { value: 'ten-chars!', kind: 'env' })
    expect(short.body.secret.valueHint).toBeNull()
    const manual = await put(ctx.members.A.owner, orgPath(A(), uniqueName('HINT')), { value: 'manual-secret-value-123456', kind: 'env' })
    expect(manual.body.secret.valueHint).toBe('3456')
    expect((await rowOf(manual.body.secret.id))?.value_hint).toBe('3456')
  })

  test('expiresAt must be in the future; a workspace secret cannot be shared', async () => {
    const past = await put(ctx.members.A.owner, orgPath(A(), uniqueName('PAST')), { value: guardedValue(), kind: 'env', expiresAt: new Date(w.clock.now - 1000).toISOString() })
    expect([past.status, past.body.error?.code]).toEqual([400, 'validation_failed'])
    const ws = w.workspaces.add(A(), ctx.members.A.owner.userId)
    const shared = await put(ctx.members.A.owner, wsPath(A(), ws, uniqueName('WS')), { value: guardedValue(), kind: 'env', shareWithWorkspaces: true })
    expect([shared.status, shared.body.error?.code]).toEqual([400, 'validation_failed'])
    expect(JSON.stringify(shared.body.error.details)).toContain('shareWithWorkspaces')
  })
})

describe('isolation and roles', () => {
  test('every member of B gets 404 on GET, PUT and DELETE of A secrets, and nothing of A changes', async () => {
    const name = uniqueName('ISO')
    const value = guardedValue()
    const created = await put(ctx.members.A.owner, orgPath(A(), name), { value, kind: 'env' })
    for (const role of ['owner', 'admin', 'editor', 'viewer'] as const) {
      const who = ctx.members.B[role]
      const list = await w.call(who, 'GET', orgPath(A()))
      const write = await put(who, orgPath(A(), name), { value: guardedValue(), kind: 'env' })
      const del = await w.call(who, 'DELETE', orgPath(A(), name))
      expect([role, list.status, write.status, del.status]).toEqual([role, 404, 404, 404])
      for (const r of [list, write, del]) expect(r.text).not.toContain(name)
    }
    expect(await decryptRow(A(), created.body.secret.id)).toBe(value)
  })

  test('an editor and a viewer of A get 403 on organisation secrets; admin and owner may manage them', async () => {
    const name = uniqueName('ROLE')
    for (const role of ['editor', 'viewer'] as const) {
      const who = ctx.members.A[role]
      expect((await w.call(who, 'GET', orgPath(A()))).status).toBe(403)
      expect((await put(who, orgPath(A(), name), { value: guardedValue(), kind: 'env' })).status).toBe(403)
      expect((await w.call(who, 'DELETE', orgPath(A(), name))).status).toBe(403)
    }
    expect((await put(ctx.members.A.admin, orgPath(A(), name), { value: guardedValue(), kind: 'env' })).status).toBe(201)
    expect((await w.call(ctx.members.A.owner, 'GET', orgPath(A()))).status).toBe(200)
    expect((await w.call(ctx.members.A.admin, 'DELETE', orgPath(A(), name))).status).toBe(204)
  })

  test('with the test resolver granting workspace.secret.manage on W1 to P, P manages W1 secrets and gets 403 on W2', async () => {
    const P = ctx.members.A.editor
    const W1 = w.workspaces.add(A(), P.userId)
    const W2 = w.workspaces.add(A(), ctx.members.A.admin.userId)
    const name = uniqueName('WS')
    const created = await put(P, wsPath(A(), W1, name), { value: guardedValue(), kind: 'env' })
    expect(created.status).toBe(201)
    expect((await put(P, wsPath(A(), W1, name), { value: guardedValue(), kind: 'env' })).status).toBe(200)
    const list = await w.call(P, 'GET', wsPath(A(), W1))
    expect(list.status).toBe(200)
    expect(list.body.items.map((s: { name: string }) => s.name)).toEqual([name])
    // W2 is not P's
    expect((await w.call(P, 'GET', wsPath(A(), W2))).status).toBe(403)
    expect((await put(P, wsPath(A(), W2, name), { value: guardedValue(), kind: 'env' })).status).toBe(403)
    expect((await w.call(P, 'DELETE', wsPath(A(), W2, name))).status).toBe(403)
    // the organisation's owner has no grant on W1 either (D11: the workspace owner manages its secrets)
    expect((await w.call(ctx.members.A.owner, 'GET', wsPath(A(), W1))).status).toBe(403)
    // A's workspace through B's organisation: no such workspace in B
    expect((await w.call(ctx.members.B.owner, 'GET', wsPath(B(), W1))).status).toBe(404)
    // a workspace id A does not have
    expect((await w.call(P, 'GET', wsPath(A(), Bun.randomUUIDv7()))).status).toBe(404)
    expect((await w.call(P, 'DELETE', wsPath(A(), W1, name))).status).toBe(204)
    const row = (await w.t.admin`select 1 from secrets where id = ${created.body.secret.id}`) as unknown[]
    expect(row).toHaveLength(0)
  })

  test("with the service's own resolver (PLT-07's workspace): only the workspace's owner manages its secrets; members 403, an unknown workspace and non-members 404", async () => {
    const plain = w.app({ deps: { authorizer: dbAuthorizer(w.t.db) } })
    const P = ctx.members.A.editor
    const W1 = Bun.randomUUIDv7()
    await w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider)
      values (${W1}, ${A()}, 'secrets-real-resolver', ${P.userId}, 'interactive', 'stopped', 'stopped', 'fake')`
    await w.t.admin`
      insert into workspace_access (workspace_id, org_id, user_id, role, added_by)
      values (${W1}, ${A()}, ${P.userId}, 'owner', ${P.userId}), (${W1}, ${A()}, ${ctx.members.A.viewer.userId}, 'viewer', ${P.userId})`
    const name = uniqueName('REALRES')
    expect((await put(P, wsPath(A(), W1, name), { value: guardedValue(), kind: 'env' }, {}, plain)).status).toBe(201)
    expect((await plain.call(P, 'GET', wsPath(A(), W1))).status).toBe(200)
    // A viewer of the workspace connects but does not manage secrets; organisation owners and admins were not added.
    for (const who of [ctx.members.A.viewer, ctx.members.A.owner, ctx.members.A.admin]) {
      expect((await plain.call(who, 'GET', wsPath(A(), W1))).status).toBe(403)
      expect((await put(who, wsPath(A(), W1, name), { value: guardedValue(), kind: 'env' }, {}, plain)).status).toBe(403)
      expect((await plain.call(who, 'DELETE', wsPath(A(), W1, name))).status).toBe(403)
    }
    // A workspace the organisation does not have (here one only the test resolver knows) is 404 for members.
    const unknown = w.workspaces.add(A(), P.userId)
    expect((await plain.call(P, 'GET', wsPath(A(), unknown))).status).toBe(404)
    for (const who of [ctx.members.B.owner, ctx.members.B.viewer]) {
      expect((await plain.call(who, 'GET', wsPath(A(), W1))).status).toBe(404)
      expect((await put(who, wsPath(A(), W1, name), { value: guardedValue(), kind: 'env' }, {}, plain)).status).toBe(404)
    }
    expect((await plain.call(P, 'DELETE', wsPath(A(), W1, name))).status).toBe(204)
  })
})

describe('If-None-Match: *', () => {
  test('creates (201) the first time and answers 412 precondition_failed the second, leaving the first value', async () => {
    const name = uniqueName('ONCE')
    const first = guardedValue()
    const a = await put(ctx.members.A.owner, orgPath(A(), name), { value: first, kind: 'env' }, { 'if-none-match': '*' })
    expect(a.status).toBe(201)
    const b = await put(ctx.members.A.owner, orgPath(A(), name), { value: guardedValue(), kind: 'env' }, { 'if-none-match': '*' })
    expect([b.status, b.body.error?.code]).toEqual([412, 'precondition_failed'])
    expect(b.body.error.details).toEqual({ reason: 'secret_exists' })
    expect(await decryptRow(A(), a.body.secret.id)).toBe(first)
    expect((await auditOf(A(), 'secret.updated')).filter((r) => r.target_id === a.body.secret.id)).toHaveLength(0)
    // another value of the header is refused
    const bad = await put(ctx.members.A.owner, orgPath(A(), name), { value: guardedValue(), kind: 'env' }, { 'if-none-match': '"abc"' })
    expect([bad.status, bad.body.error?.code]).toEqual([400, 'bad_request'])
  })

  test('pressed again after an answer that got lost: the first answer, and no 412 about the own secret (#2305)', async () => {
    const W = w.workspaces.add(A(), ctx.members.A.owner.userId)
    for (const path of [(name: string) => orgPath(A(), name), (name: string) => wsPath(A(), W, name)]) {
      const name = uniqueName('LOST')
      const value = guardedValue()
      const press = { 'if-none-match': '*', 'idempotency-key': `press-${name}` }
      const a = await put(ctx.members.A.owner, path(name), { value, kind: 'env' }, press)
      const b = await put(ctx.members.A.owner, path(name), { value, kind: 'env' }, press)
      expect([a.status, b.status, b.headers.get('idempotent-replayed')]).toEqual([201, 201, 'true'])
      expect(b.body).toEqual(a.body)
      // another value under the same key is another request
      expect((await put(ctx.members.A.owner, path(name), { value: guardedValue(), kind: 'env' }, press)).body.error?.details?.reason).toBe('idempotency_key_reused')
    }
  })

  test('two such requests at the same moment give one 201 and one 412 (five rounds, org and workspace)', async () => {
    const W = w.workspaces.add(A(), ctx.members.A.owner.userId)
    for (let round = 0; round < 5; round++) {
      const name = uniqueName('RACE')
      const path = round % 2 === 0 ? orgPath(A(), name) : wsPath(A(), W, name)
      const [x, y] = await Promise.all([
        put(ctx.members.A.owner, path, { value: guardedValue(), kind: 'env' }, { 'if-none-match': '*' }),
        put(ctx.members.A.owner, path, { value: guardedValue(), kind: 'env' }, { 'if-none-match': '*' }),
      ])
      expect([x.status, y.status].sort()).toEqual([201, 412])
      const rows = (await w.t.admin`select id from secrets where org_id = ${A()} and name = ${name}`) as unknown[]
      expect(rows).toHaveLength(1)
    }
  })
})

describe('limits', () => {
  test(`the ${SECRETS_PER_WORKSPACE + 1}st secret of a workspace and the ${SECRETS_PER_ORG + 1}st of an organisation answer 402 quota_exceeded`, async () => {
    const owner = ctx.members.B.owner
    const W = w.workspaces.add(B(), owner.userId)
    for (let i = 0; i < SECRETS_PER_WORKSPACE - 1; i++) await svcPut(B(), owner, { scope: 'workspace', workspaceId: W }, `WS_${i}`, guardedValue())
    expect((await put(owner, wsPath(B(), W, 'WS_LAST'), { value: guardedValue(), kind: 'env' })).status).toBe(201)
    const over = await put(owner, wsPath(B(), W, 'WS_OVER'), { value: guardedValue(), kind: 'env' })
    expect([over.status, over.body.error?.code, over.body.error?.details]).toEqual([402, 'quota_exceeded', { limit: 'secrets_per_workspace', max: SECRETS_PER_WORKSPACE }])
    // replacing one of the 200 is still fine
    expect((await put(owner, wsPath(B(), W, 'WS_LAST'), { value: guardedValue(), kind: 'env' })).status).toBe(200)

    for (let i = 0; i < SECRETS_PER_ORG - 1; i++) await svcPut(B(), owner, { scope: 'org' }, `ORG_${i}`, guardedValue())
    expect((await put(owner, orgPath(B(), 'ORG_LAST'), { value: guardedValue(), kind: 'env' })).status).toBe(201)
    const orgOver = await put(owner, orgPath(B(), 'ORG_OVER'), { value: guardedValue(), kind: 'env' })
    expect([orgOver.status, orgOver.body.error?.code, orgOver.body.error?.details]).toEqual([402, 'quota_exceeded', { limit: 'secrets_per_org', max: SECRETS_PER_ORG }])
    // the list holds all 500
    const list = await w.call(owner, 'GET', orgPath(B()))
    expect(list.body.items).toHaveLength(SECRETS_PER_ORG)
    // a workspace's 200 do not count against the organisation's 500 (another workspace still takes secrets)
    const W2 = w.workspaces.add(B(), owner.userId)
    expect((await put(owner, wsPath(B(), W2, 'OTHER_WS'), { value: guardedValue(), kind: 'env' })).status).toBe(201)
  }, 120_000)

  test('the 61st write of one person within a minute answers 429 rate_limited with Retry-After (PUT and DELETE together)', async () => {
    // the start of a minute window whose previous window is empty (the limit is a sliding window)
    w.clock.now = (Math.floor(w.clock.now / 60_000) + 2) * 60_000 + 1_000
    const who = ctx.members.A.admin
    for (let i = 0; i < 60; i++) {
      const res = await put(who, orgPath(A(), `RATE_${i % 5}`), { value: guardedValue(), kind: 'env' })
      expect([i, res.status === 201 || res.status === 200]).toEqual([i, true])
    }
    const over = await w.call(who, 'DELETE', orgPath(A(), 'RATE_0'))
    expect([over.status, over.body.error?.code]).toEqual([429, 'rate_limited'])
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0)
    // another person of A is not limited by it
    expect((await w.call(ctx.members.A.owner, 'DELETE', orgPath(A(), 'RATE_0'))).status).toBe(204)
    // workspace routes share the same count
    const W = w.workspaces.add(A(), who.userId)
    expect((await put(who, wsPath(A(), W, 'RATE_WS'), { value: guardedValue(), kind: 'env' })).status).toBe(429)
    // two minutes later the person may write again
    w.clock.now += 121_000
    expect((await w.call(who, 'DELETE', orgPath(A(), 'RATE_1'))).status).toBe(204)
  })

  test(`an organisation takes ${SECRET_WRITES_PER_ORG_HOUR} writes an hour; refused calls of outsiders do not count`, async () => {
    const owner = ctx.members.A.owner
    const org: OrgRef = await createOrg(w, owner, 'Quota org', `quota-${Date.now().toString(36)}`)
    // the start of an hour window (the limit is a sliding window), so all the writes below fall in one window
    w.clock.now = (Math.floor(w.clock.now / 3_600_000) + 1) * 3_600_000 + 1_000
    // B's owner hammers the organisation: 404 each time, and A's quota is untouched
    for (let i = 0; i < 30; i++) expect((await put(ctx.members.B.owner, orgPath(org.id, 'HAMMER'), { value: guardedValue(), kind: 'env' })).status).toBe(404)
    for (let i = 0; i < SECRET_WRITES_PER_ORG_HOUR; i++) {
      // one person writes 60 a minute at most: two minutes on after each 60 (the previous minute window then counts 0)
      if (i > 0 && i % 60 === 0) w.clock.now += 121_000
      const res = await put(owner, orgPath(org.id, `Q_${i % 20}`), { value: guardedValue(), kind: 'env' })
      if (res.status !== 201 && res.status !== 200) throw new Error(`write ${i + 1} answered ${res.status} ${res.text}`)
    }
    w.clock.now += 121_000
    const over = await put(owner, orgPath(org.id, 'Q_0'), { value: guardedValue(), kind: 'env' })
    expect([over.status, over.body.error?.code]).toEqual([429, 'rate_limited'])
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(60)
    // listing is not a write
    expect((await w.call(owner, 'GET', orgPath(org.id))).status).toBe(200)
    w.clock.now += 3_600_000
    expect((await put(owner, orgPath(org.id, 'Q_0'), { value: guardedValue(), kind: 'env' })).status).toBe(200)
  }, 120_000)
})

describe('resolveForWorkspace', () => {
  test('shared organisation secrets plus the workspace own; the workspace wins on equal names; unshared and other workspaces are left out', async () => {
    const owner = ctx.members.A.owner
    const W1 = w.workspaces.add(A(), owner.userId)
    const W2 = w.workspaces.add(A(), owner.userId)
    const v = { shared: guardedValue(), clashOrg: guardedValue(), clashWs: guardedValue(), unshared: guardedValue(), own: guardedValue(), other: guardedValue() }
    const p = uniqueName('R')
    await svcPut(A(), owner, { scope: 'org' }, `${p}_SHARED`, v.shared, { shareWithWorkspaces: true })
    await svcPut(A(), owner, { scope: 'org' }, `${p}_CLASH`, v.clashOrg, { shareWithWorkspaces: true })
    await svcPut(A(), owner, { scope: 'org' }, `${p}_UNSHARED`, v.unshared)
    await svcPut(A(), owner, { scope: 'workspace', workspaceId: W1 }, `${p}_CLASH`, v.clashWs)
    await svcPut(A(), owner, { scope: 'workspace', workspaceId: W1 }, `${p}_OWN`, v.own)
    await svcPut(A(), owner, { scope: 'workspace', workspaceId: W2 }, `${p}_OTHER`, v.other)
    const got = await w.deps.keys.resolveForWorkspace(A(), W1)
    const mine = Object.fromEntries(Object.entries(got).filter(([k]) => k.startsWith(p)))
    expect(mine).toEqual({ [`${p}_SHARED`]: v.shared, [`${p}_CLASH`]: v.clashWs, [`${p}_OWN`]: v.own })
    // last_used_at is set on what was returned, not on the rest
    const used = (await w.t.admin`select name, scope, last_used_at from secrets where org_id = ${A()} and name like ${`${p}_%`} order by name, scope`) as Array<{ name: string; scope: string; last_used_at: Date | null }>
    const usedNames = used.filter((r) => r.last_used_at !== null).map((r) => `${r.name}:${r.scope}`)
    expect(usedNames.sort()).toEqual([`${p}_CLASH:workspace`, `${p}_OWN:workspace`, `${p}_SHARED:org`].sort())
    expect(used.find((r) => r.name === `${p}_SHARED`)?.last_used_at?.getTime()).toBe(w.clock.now)
    // the other workspace gets its own and the shared ones (the organisation's clash value)
    const other = Object.fromEntries(Object.entries(await w.deps.keys.resolveForWorkspace(A(), W2)).filter(([k]) => k.startsWith(p)))
    expect(other).toEqual({ [`${p}_SHARED`]: v.shared, [`${p}_CLASH`]: v.clashOrg, [`${p}_OTHER`]: v.other })
    // B sees none of it
    expect(Object.keys(await w.deps.keys.resolveForWorkspace(B(), W1)).filter((k) => k.startsWith(p))).toEqual([])
    expect(w.deps.metrics.secretsDecrypt.get({ outcome: 'success' })).toBeGreaterThan(0)
  })

  test('a secret whose expiresAt has passed (fake clock) is left out, and listed with its expiresAt in the past', async () => {
    const owner = ctx.members.A.owner
    const W = w.workspaces.add(A(), owner.userId)
    const name = uniqueName('EXP')
    const expiresAt = new Date(w.clock.now + 3_600_000).toISOString()
    const res = await put(owner, wsPath(A(), W, name), { value: guardedValue(), kind: 'env', expiresAt })
    expect(res.status).toBe(201)
    expect(res.body.secret.expiresAt).toBe(expiresAt)
    expect(Object.keys(await w.deps.keys.resolveForWorkspace(A(), W))).toContain(name)
    w.clock.now += 2 * 3_600_000
    expect(Object.keys(await w.deps.keys.resolveForWorkspace(A(), W))).not.toContain(name)
    const list = await w.call(owner, 'GET', wsPath(A(), W))
    const entry = list.body.items.find((s: { name: string }) => s.name === name)
    expect(Date.parse(entry.expiresAt)).toBeLessThan(w.clock.now)
    // an expired workspace secret no longer hides the shared organisation secret of the same name
    const orgValue = guardedValue()
    await svcPut(A(), owner, { scope: 'org' }, name, orgValue, { shareWithWorkspaces: true })
    expect((await w.deps.keys.resolveForWorkspace(A(), W))[name]).toBe(orgValue)
    // a replace with expiresAt null removes the expiry
    const back = await put(owner, wsPath(A(), W, name), { value: guardedValue(), kind: 'env', expiresAt: null })
    expect(back.body.secret.expiresAt).toBeNull()
  })

  test('non-functional: 200 secrets of a workspace resolve in under 50 ms', async () => {
    const owner = ctx.members.B.owner
    const W = w.workspaces.add(B(), owner.userId)
    for (let i = 0; i < 200; i++) await svcPut(B(), owner, { scope: 'workspace', workspaceId: W }, `PERF_${i}`, guardedValue())
    await w.deps.keys.resolveForWorkspace(B(), W)
    const times: number[] = []
    for (let i = 0; i < 10; i++) {
      const started = performance.now()
      const got = await w.deps.keys.resolveForWorkspace(B(), W)
      times.push(performance.now() - started)
      expect(Object.keys(got).filter((k) => k.startsWith('PERF_'))).toHaveLength(200)
    }
    times.sort((a, b) => a - b)
    const median = times[5] as number
    console.info(`[secrets] resolveForWorkspace with 200 secrets: median ${median.toFixed(1)} ms, best ${times[0]?.toFixed(1)} ms, worst ${times[9]?.toFixed(1)} ms (PostgreSQL 16, 10 runs)`)
    expect(median).toBeLessThan(50)
  }, 60_000)
})

describe('encryption across rows and organisations', () => {
  test('ciphertext, iv and tag of a secret of A copied into a secret row of B fail authentication (AAD)', async () => {
    const value = guardedValue()
    const a = await svcPut(A(), ctx.members.A.owner, { scope: 'org' }, uniqueName('AAD'), value)
    const W = w.workspaces.add(B(), ctx.members.B.owner.userId)
    const bName = uniqueName('AADB')
    const b = await svcPut(B(), ctx.members.B.owner, { scope: 'workspace', workspaceId: W }, bName, guardedValue())
    const src = await rowOf(a.secret.id)
    await w.t.admin`update secrets set ciphertext = ${src?.ciphertext}, iv = ${src?.iv}, tag = ${src?.tag}, key_version = ${src?.key_version} where id = ${b.secret.id}`
    const err = await w.deps.keys.resolveForWorkspace(B(), W).catch((e) => e)
    expect(err).toBeInstanceOf(KeyUnavailableError)
    expect(err.reason).toBe('decrypt_failed')
    expect(String(err.message)).not.toContain(value)
    // and within A, into another row
    const other = await svcPut(A(), ctx.members.A.owner, { scope: 'org' }, uniqueName('AAD2'), guardedValue())
    await w.t.admin`update secrets set ciphertext = ${src?.ciphertext}, iv = ${src?.iv}, tag = ${src?.tag} where id = ${other.secret.id}`
    await expect(decryptRow(A(), other.secret.id)).rejects.toBeInstanceOf(KeyUnavailableError)
    // the original still opens
    expect(await decryptRow(A(), a.secret.id)).toBe(value)
    // clean up the broken rows so later tests resolve B's workspaces
    await w.t.admin`delete from secrets where id in (${b.secret.id}, ${other.secret.id})`
  })

  test('a secret whose tag changed answers 503 unavailable on delivery, with a secret_decrypt_failed line holding no part of the value or ciphertext', async () => {
    const deliverRoutes = {
      'test.deliver': defineRoute({
        id: 'test.deliver',
        method: 'GET',
        path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/test-deliver',
        params: z.strictObject({ orgId: z.uuid(), workspaceId: z.uuid() }),
        response: z.strictObject({ names: z.array(z.string()) }),
        auth: 'session',
        scope: 'org',
      }),
    } as const satisfies RouteTable
    let app: WorldApp | null = null
    const handlers: Record<string, HandlerDef> = {
      'test.deliver': {
        authz: { action: 'workspace.secret.manage', orgFrom: 'params.orgId', resource: (input: { params: { orgId: string; workspaceId: string } }) => ({ type: 'workspace', id: input.params.workspaceId, orgId: input.params.orgId }) },
        rateLimit: { key: 'user', limit: 100, windowSeconds: 60 },
        audit: null,
        async handle(_c, req) {
          const { orgId, workspaceId } = (req as { params: { orgId: string; workspaceId: string } }).params
          const values = await (app as WorldApp).deps.keys.resolveForWorkspace(orgId, workspaceId)
          return { names: Object.keys(values).sort() }
        },
      } as HandlerDef,
    }
    app = w.app({ routes: { ...ROUTES, ...deliverRoutes }, handlers })
    const owner = ctx.members.A.owner
    const W = w.workspaces.add(A(), owner.userId)
    const value = guardedValue()
    const s = await svcPut(A(), owner, { scope: 'workspace', workspaceId: W }, uniqueName('TAG'), value)
    const ok = await app.call(owner, 'GET', `/api/v1/orgs/${A()}/workspaces/${W}/test-deliver`)
    expect(ok.status).toBe(200)
    const row = await rowOf(s.secret.id)
    const tag = Buffer.from(row?.tag)
    tag[0] = (tag[0] as number) ^ 0xff
    await w.t.admin`update secrets set tag = ${tag} where id = ${s.secret.id}`
    const res = await app.call(owner, 'GET', `/api/v1/orgs/${A()}/workspaces/${W}/test-deliver`)
    expect([res.status, res.body.error?.code]).toEqual([503, 'unavailable'])
    const failed = app.logs().filter((l) => l.event === 'secret_decrypt_failed')
    expect(failed).toHaveLength(1)
    expect(failed[0]).toMatchObject({ org_id: A(), secret_id: s.secret.id, key_version: 1, reason: 'decrypt_failed' })
    const text = app.lines.join('\n')
    const ct = Buffer.from(row?.ciphertext)
    for (const part of [value, value.slice(0, 12), ct.toString('hex'), ct.toString('base64'), ct.toString('hex').slice(0, 16), tag.toString('hex'), Buffer.from(row?.tag).toString('hex')]) {
      expect(text).not.toContain(part)
    }
    expect(res.text).not.toContain(ct.toString('hex').slice(0, 16))
    await w.t.admin`delete from secrets where id = ${s.secret.id}`
  })

  test('encryptForOrg / decryptForOrg for another column: the label is part of the associated data', async () => {
    const value = guardedValue()
    const enc = await w.t.db.withOrg(A(), (tx) => w.deps.keys.encryptForOrg(tx, { label: 'user-token', id: 'row-1' }, value))
    const dec = await w.t.db.withOrg(A(), (tx) => w.deps.keys.decryptForOrg(tx, { label: 'user-token', id: 'row-1' }, enc))
    expect(new TextDecoder().decode(dec)).toBe(value)
    await expect(w.t.db.withOrg(A(), (tx) => w.deps.keys.decryptForOrg(tx, { label: 'access-token', id: 'row-1' }, enc))).rejects.toBeInstanceOf(KeyUnavailableError)
    await expect(w.t.db.withOrg(B(), (tx) => w.deps.keys.decryptForOrg(tx, { label: 'user-token', id: 'row-1' }, enc))).rejects.toBeInstanceOf(KeyUnavailableError)
  })

  test('each organisation has its own data key, created on first use, wrapped by the master key', async () => {
    const keys = (await w.t.admin`select org_id, version, kek_id, wrapped from org_keys where org_id in (${A()}, ${B()}) order by org_id`) as Array<Record<string, any>>
    expect(keys).toHaveLength(2)
    expect(keys.every((k) => k.version === 1 && k.kek_id === w.deps.keys.provider.currentKekId())).toBe(true)
    expect(Buffer.from(keys[0]?.wrapped).equals(Buffer.from(keys[1]?.wrapped))).toBe(false)
  })
})

describe('workspace protector keys and workspace deletion', () => {
  test('createWorkspaceKey is idempotent; rotation adds a version and hands the old key out as previous', async () => {
    const W = w.workspaces.add(A(), ctx.members.A.owner.userId)
    const k1 = await w.deps.keys.createWorkspaceKey(A(), W)
    expect(k1.key.length).toBe(32)
    expect(k1.keyId).toMatch(/^wk_v1_[0-9a-f]{8}$/)
    const again = await w.deps.keys.createWorkspaceKey(A(), W)
    expect(again.keyId).toBe(k1.keyId)
    expect(Buffer.from(again.key).equals(Buffer.from(k1.key))).toBe(true)
    expect(await w.deps.keys.workspaceProtectorKey(A(), W)).toMatchObject({ keyId: k1.keyId, previous: [] })
    const k2 = await w.deps.keys.workspaceKeys.rotateWorkspaceKey(A(), W)
    expect(k2.keyId).toMatch(/^wk_v2_/)
    const now = await w.deps.keys.workspaceProtectorKey(A(), W)
    expect(now.keyId).toBe(k2.keyId)
    expect(now.previous.map((p) => p.keyId)).toEqual([k1.keyId])
    expect(Buffer.from(now.previous[0]?.key as Uint8Array).equals(Buffer.from(k1.key))).toBe(true)
    // stored wrapped by the organisation's key
    const rows = (await w.t.admin`select wrapped from workspace_keys where workspace_id = ${W}`) as Array<{ wrapped: Uint8Array }>
    for (const r of rows) {
      expect(Buffer.from(r.wrapped).equals(Buffer.from(k1.key))).toBe(false)
      expect(Buffer.from(r.wrapped).equals(Buffer.from(k2.key))).toBe(false)
    }
    // another workspace has another key; another organisation cannot read this one
    const other = await w.deps.keys.createWorkspaceKey(A(), w.workspaces.add(A(), ctx.members.A.owner.userId))
    expect(Buffer.from(other.key).equals(Buffer.from(k1.key))).toBe(false)
    await expect(w.deps.keys.workspaceProtectorKey(B(), W)).rejects.toBeInstanceOf(WorkspaceKeyMissingError)
  })

  test('deleteWorkspaceSecrets removes W1 own secrets and keys, keeps W2 and the organisation, audits each, and is idempotent', async () => {
    const owner = ctx.members.A.owner
    const W1 = w.workspaces.add(A(), owner.userId)
    const W2 = w.workspaces.add(A(), owner.userId)
    const p = uniqueName('DEL')
    const s1 = await svcPut(A(), owner, { scope: 'workspace', workspaceId: W1 }, `${p}_ONE`, guardedValue())
    const s2 = await svcPut(A(), owner, { scope: 'workspace', workspaceId: W1 }, `${p}_TWO`, guardedValue())
    const keep = await svcPut(A(), owner, { scope: 'workspace', workspaceId: W2 }, `${p}_KEEP`, guardedValue())
    const shared = await svcPut(A(), owner, { scope: 'org' }, `${p}_SHARED`, guardedValue(), { shareWithWorkspaces: true })
    await w.deps.keys.createWorkspaceKey(A(), W1)
    await w.deps.keys.workspaceKeys.rotateWorkspaceKey(A(), W1)
    await w.deps.keys.createWorkspaceKey(A(), W2)

    expect(await w.deps.keys.deleteWorkspaceSecrets(A(), W1)).toEqual({ secrets: 2, keys: 2 })
    const left = (await w.t.admin`select id from secrets where id in (${s1.secret.id}, ${s2.secret.id}, ${keep.secret.id}, ${shared.secret.id})`) as Array<{ id: string }>
    expect(left.map((r) => r.id).sort()).toEqual([keep.secret.id, shared.secret.id].sort())
    expect(await w.t.admin`select 1 from workspace_keys where workspace_id = ${W1}`).toHaveLength(0)
    expect(await w.t.admin`select 1 from workspace_keys where workspace_id = ${W2}`).toHaveLength(1)
    await expect(w.deps.keys.workspaceProtectorKey(A(), W1)).rejects.toBeInstanceOf(WorkspaceKeyMissingError)

    const audit = (await auditOf(A(), 'secret.deleted')).filter((r) => r.details?.reason === 'workspace_deleted' && r.details?.workspace_id === W1)
    expect(audit.map((r) => r.target_id).sort()).toEqual([s1.secret.id, s2.secret.id].sort())
    for (const r of audit) expect(r).toMatchObject({ actor_type: 'system', outcome: 'success' })

    expect(await w.deps.keys.deleteWorkspaceSecrets(A(), W1)).toEqual({ secrets: 0, keys: 0 })
    expect((await auditOf(A(), 'secret.deleted')).filter((r) => r.details?.workspace_id === W1)).toHaveLength(2)
    // W2 still resolves
    expect(Object.keys(await w.deps.keys.resolveForWorkspace(A(), W2))).toContain(`${p}_KEEP`)
  })
})

describe('platform secrets and the log guard', () => {
  test('getPlatformSecret reads the OAuth client values of the environment; an unknown name throws', () => {
    const app = w.app({ config: { platformSecrets: { GOOGLE_OAUTH_CLIENT_ID: 'gid', GOOGLE_OAUTH_CLIENT_SECRET: 'gsecret', MICROSOFT_OAUTH_CLIENT_ID: null, SLACK_OAUTH_CLIENT_ID: null, SLACK_OAUTH_CLIENT_SECRET: null } } })
    expect(app.deps.keys.getPlatformSecret('GOOGLE_OAUTH_CLIENT_ID')).toBe('gid')
    expect(app.deps.keys.getPlatformSecret('GOOGLE_OAUTH_CLIENT_SECRET')).toBe('gsecret')
    expect(app.deps.keys.getPlatformSecret('SLACK_OAUTH_CLIENT_ID')).toBeNull()
    expect(() => app.deps.keys.getPlatformSecret('DATABASE_URL' as never)).toThrow('unknown platform secret')
  })

  test('no audit detail and no field of a secrets or keys log line was replaced by the redaction', async () => {
    expect((await w.t.admin`select action from audit_events where details::text like '%[REDACTED]%'`) as unknown[]).toEqual([])
    const events = new Set(['secret_written', 'secret_deleted', 'workspace_secrets_deleted', 'secret_decrypt_failed', 'key_unavailable'])
    const lines = w.logs().filter((l) => events.has(String(l.event)))
    expect(lines.length).toBeGreaterThan(10)
    expect(lines.filter((l) => JSON.stringify(l).includes('[REDACTED]'))).toEqual([])
  })

  test('the guard finds a value in a text (so a clean report means something)', () => {
    const v = 'Zq8xLr2mNw4vBp6tYk0sHc3jFg5dAe7uWi9oQl1n'
    expect(guardedValuesIn(`{"msg":"oops","value":"${v}"}`, [v])).toEqual([v])
    expect(guardedValuesIn('{"msg":"clean"}', [v])).toEqual([])
  })
})
