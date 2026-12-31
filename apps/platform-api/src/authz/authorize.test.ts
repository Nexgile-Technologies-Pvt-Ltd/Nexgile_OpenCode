/**
 * `decide()`, `dbAuthorizer()`, the resource grant registry and `authorize(ctx, …)` without PostgreSQL: the
 * membership query is answered from a table in memory (test/authorize.integration.ts runs them on PostgreSQL).
 */
import { describe, expect, test } from 'bun:test'
import type { Db, OrgTx } from '@nexgile/db'
import type { OrgRole } from '@nexgile/platform-client'
import { fakeFileReader } from '../../test/helpers/fake-db.ts'
import type { Principal, RequestContext } from '../http/context.ts'
import type { Action } from './actions.ts'
import {
  authorize,
  AuthzRefusal,
  bindAuthorizer,
  decide,
  dbAuthorizer,
  memberIdOf,
  orgScope,
  ResourceGrantRegistry,
  scopesOf,
  type Decision,
  type ResourceGrantResolver,
} from './authorize.ts'

const ORG = '0190f0a0-0000-7000-8000-000000000001'
const OTHER = '0190f0a0-0000-7000-8000-000000000002'
const ALICE = '0190f0a0-0000-7000-8000-00000000000a'
const BOB = '0190f0a0-0000-7000-8000-00000000000b'

const user = (userId: string): Principal => ({ kind: 'user', userId, sessionId: 's' })
const token = (userId: string, scopes: string[]): Principal => ({ kind: 'api_token', tokenId: 't1', orgId: ORG, tokenKind: 'personal', userId, scopes, serviceRole: null }) as unknown as Principal

/** A transaction of `orgId` whose membership query reads `members` (`userId` → role; a deleted org has none). */
function memTx(orgId: string, members: Record<string, OrgRole>, queries: string[] = []): OrgTx {
  const tag = (name: string) =>
    ((strings: TemplateStringsArray, ...values: unknown[]) => {
      queries.push(name)
      const text = strings.join('?')
      if (!text.includes('from memberships m join organizations o')) throw new Error(`unexpected query ${text}`)
      // the first value is whether the organisation has own roles (CTL-3; own-roles.integration.ts): not here
      const [ownRoles, org, userId] = values as [boolean, string, string]
      if (ownRoles !== false) throw new Error('own roles count only where their switch is on')
      const role = org === orgId ? members[userId] : undefined
      return Promise.resolve(role ? [{ role }] : [])
    }) as unknown as OrgTx['sql']
  return { orgId, sql: tag('tx'), named: tag, fragment: (() => {
    throw new Error('this test transaction builds no fragments')
  }) as unknown as OrgTx['fragment'], ...fakeFileReader }
}

function grants(...resolvers: ResourceGrantResolver[]): ResourceGrantRegistry {
  const r = new ResourceGrantRegistry()
  for (const x of resolvers) r.register(x)
  return r
}

const workspaces = (byId: Record<string, { org: string; grants: Record<string, Action[]> }>): ResourceGrantResolver => ({
  type: 'workspace',
  async resolve(tx, principal, ref) {
    const w = byId[ref.id]
    if (!w || w.org !== tx.orgId) return null
    return new Set(w.grants[memberIdOf(principal) ?? ''] ?? [])
  },
})

describe('decide()', () => {
  const tx = memTx(ORG, { [ALICE]: 'editor' })

  test('a member whose role has the action is allowed, with that role', async () => {
    expect(await decide(tx, user(ALICE), 'workspace.create', { orgId: ORG })).toEqual({ allow: true, role: 'editor', standing: { role: 'editor' } })
  })

  test("a member whose role does not have it gets 403 'role'", async () => {
    expect(await decide(tx, user(ALICE), 'org.update', { orgId: ORG })).toEqual({ allow: false, reason: 'role', status: 403 })
  })

  test("someone outside the organisation gets 404 'not_member', for every action", async () => {
    for (const action of ['org.read', 'org.delete', 'workspace.connect'] as const) {
      expect(await decide(tx, user(BOB), action, { orgId: ORG })).toEqual({ allow: false, reason: 'not_member', status: 404 })
    }
  })

  test('callers that are not a person are never members, and no query runs', async () => {
    const queries: string[] = []
    const t = memTx(ORG, { [ALICE]: 'owner' }, queries)
    for (const p of [{ kind: 'anonymous' }, { kind: 'operator', name: 'ops' }, { kind: 'runner', userId: 7 }] as unknown as Principal[]) {
      expect(await decide(t, p, 'org.read', { orgId: ORG })).toMatchObject({ allow: false, reason: 'not_member', status: 404 })
    }
    expect(queries).toEqual([])
  })

  test('the membership is read with its own query name, in the given transaction', async () => {
    const queries: string[] = []
    await decide(memTx(ORG, { [ALICE]: 'viewer' }, queries), user(ALICE), 'org.read', { orgId: ORG })
    expect(queries).toEqual(['authz.membership'])
  })

  test('a transaction of another organisation than the target is a programming error', async () => {
    await expect(decide(memTx(OTHER, {}), user(ALICE), 'org.read', { orgId: ORG })).rejects.toThrow('another organisation')
  })

  test("an API token needs a scope that covers the action ('scope', 403), on top of its owner's role", async () => {
    const t = memTx(ORG, { [ALICE]: 'admin' })
    expect(await decide(t, token(ALICE, ['org:read']), 'org.read', { orgId: ORG })).toEqual({ allow: true, role: 'admin', standing: { role: 'admin' } })
    expect(await decide(t, token(ALICE, ['org:read']), 'org.update', { orgId: ORG })).toEqual({ allow: false, reason: 'scope', status: 403 })
    // an action name is not a scope
    expect(await decide(t, token(ALICE, ['org.read']), 'org.read', { orgId: ORG })).toEqual({ allow: false, reason: 'scope', status: 403 })
    // a scope does not lift the role: an editor's members:write token may not invite
    const e = memTx(ORG, { [ALICE]: 'editor' })
    expect(await decide(e, token(ALICE, ['members:write']), 'member.invite', { orgId: ORG })).toEqual({ allow: false, reason: 'role', status: 403 })
    // a token of someone outside is a non-member first
    expect(await decide(t, token(BOB, ['org:read']), 'org.read', { orgId: ORG })).toMatchObject({ reason: 'not_member' })
    // a token is bound to its organisation: another organisation's path is a non-member (404), whatever the role
    expect(await decide(t, { ...token(ALICE, ['org:read']), orgId: OTHER } as unknown as Principal, 'org.read', { orgId: ORG })).toMatchObject({ reason: 'not_member', status: 404 })
    expect(scopesOf(token(ALICE, ['x']))).toEqual(['x'])
    expect(scopesOf({ kind: 'api_token', userId: ALICE } as unknown as Principal)).toEqual([])
    expect(scopesOf(user(ALICE))).toBeNull()
  })

  test("a resource-only action without a resource is 'resource' (403)", async () => {
    expect(await decide(tx, user(ALICE), 'workspace.connect', { orgId: ORG })).toEqual({ allow: false, reason: 'resource', status: 403 })
  })

  test('a resource grant gives the action; no grant is 403; a resource the organisation does not have is 404', async () => {
    const g = grants(workspaces({ w1: { org: ORG, grants: { [ALICE]: ['workspace.connect'] } }, w2: { org: OTHER, grants: { [ALICE]: ['workspace.connect'] } } }))
    const ref = (id: string, orgId = ORG) => ({ orgId: ORG, resource: { type: 'workspace', id, orgId } })
    expect(await decide(tx, user(ALICE), 'workspace.connect', ref('w1'), g)).toEqual({ allow: true, role: 'editor', standing: { role: 'editor' } })
    expect(await decide(tx, user(ALICE), 'workspace.secret.manage', ref('w1'), g)).toEqual({ allow: false, reason: 'resource', status: 403 })
    expect(await decide(tx, user(ALICE), 'workspace.connect', ref('nope'), g)).toEqual({ allow: false, reason: 'resource', status: 404 })
    // the resolver reads in this organisation's transaction: another organisation's workspace is not found
    expect(await decide(tx, user(ALICE), 'workspace.connect', ref('w2'), g)).toEqual({ allow: false, reason: 'resource', status: 404 })
    // a reference that names another organisation is refused before any resolver runs
    expect(await decide(tx, user(ALICE), 'workspace.connect', ref('w1', OTHER), g)).toEqual({ allow: false, reason: 'resource', status: 404 })
    // a role that has the action does not need the grant (workspace.manage for an admin)
    const admin = memTx(ORG, { [ALICE]: 'admin' })
    expect(await decide(admin, user(ALICE), 'workspace.manage', ref('nope'), g)).toEqual({ allow: true, role: 'admin', standing: { role: 'admin' } })
    // a non-member is refused before the resolver
    expect(await decide(tx, user(BOB), 'workspace.connect', ref('w1'), g)).toMatchObject({ reason: 'not_member', status: 404 })
  })

  test('a resource type without a registered resolver refuses every member (403) and non-members first (404)', async () => {
    // PLT-09's workspace secret routes before PLT-07 registers the workspace resolver: the safe default.
    const ref = { orgId: ORG, resource: { type: 'workspace', id: 'w1', orgId: ORG } }
    expect(await decide(tx, user(ALICE), 'workspace.secret.manage', ref, grants())).toEqual({ allow: false, reason: 'resource', status: 403 })
    expect(await decide(tx, user(BOB), 'workspace.secret.manage', ref, grants())).toMatchObject({ reason: 'not_member', status: 404 })
    // an admin's role still gives what the role has, resolver or not
    const admin = memTx(ORG, { [ALICE]: 'admin' })
    expect(await decide(admin, user(ALICE), 'workspace.manage', { orgId: ORG, resource: { type: 'spec', id: 'x', orgId: ORG } }, grants())).toEqual({ allow: true, role: 'admin', standing: { role: 'admin' } })
  })
})

describe('ResourceGrantRegistry', () => {
  test('one resolver per type; types are lower snake case', () => {
    const r = new ResourceGrantRegistry()
    r.register(workspaces({}))
    expect(() => r.register(workspaces({}))).toThrow('already registered')
    for (const type of ['', 'Workspace', 'spec-doc', '1spec', 'a'.repeat(64)]) {
      expect(() => r.register({ type, resolve: async () => null })).toThrow('lower snake case')
    }
    r.register({ type: 'spec_document', resolve: async () => null })
    expect(r.types()).toEqual(['spec_document', 'workspace'])
    expect(r.get('workspace')?.type).toBe('workspace')
    expect(r.get('nope')).toBeUndefined()
  })
})

/** A Db whose withOrg runs `fn` on memTx and records what it was asked. */
function memDb(members: Record<string, Record<string, OrgRole>>) {
  const calls: Array<{ orgId: string; userId: string | undefined; name: string | undefined }> = []
  const db = {
    async withOrg<T>(orgId: string, fn: (tx: OrgTx) => Promise<T>, opts: { userId?: string; name?: string } = {}) {
      calls.push({ orgId, userId: opts.userId, name: opts.name })
      return fn(memTx(orgId, members[orgId] ?? {}))
    },
  } as unknown as Db
  return { db, calls }
}

describe('dbAuthorizer()', () => {
  test('allowed: runs fn in the organisation transaction with the role, and reports the decision', async () => {
    const { db, calls } = memDb({ [ORG]: { [ALICE]: 'admin' } })
    const seen: Array<[Action, Decision]> = []
    const a = dbAuthorizer(db, { onDecision: (action, d) => seen.push([action, d]) })
    const out = await a.inOrg(user(ALICE), 'org.update', { orgId: ORG }, async (scope) => ({ role: scope.role, org: scope.orgId, tx: scope.tx.orgId }), { name: 'route.orgs.update' })
    expect(out).toEqual({ allowed: true, value: { role: 'admin', org: ORG, tx: ORG } })
    expect(calls).toEqual([{ orgId: ORG, userId: ALICE, name: 'route.orgs.update' }])
    expect(seen).toEqual([['org.update', { allow: true, role: 'admin', standing: { role: 'admin' } }]])
  })

  test('denied: fn does not run, and the decision comes back', async () => {
    const { db } = memDb({ [ORG]: { [ALICE]: 'viewer' } })
    let ran = false
    const a = dbAuthorizer(db)
    const denied = await a.inOrg(user(ALICE), 'org.delete', { orgId: ORG }, async () => {
      ran = true
    })
    expect(denied).toEqual({ allowed: false, decision: { allow: false, reason: 'role', status: 403 } })
    expect(await a.inOrg(user(BOB), 'org.read', { orgId: ORG }, async () => (ran = true))).toEqual({
      allowed: false,
      decision: { allow: false, reason: 'not_member', status: 404 },
    })
    expect(ran).toBe(false)
  })

  test('a caller that is not a person opens no transaction', async () => {
    const { db, calls } = memDb({})
    const seen: Decision[] = []
    const out = await dbAuthorizer(db, { onDecision: (_a, d) => seen.push(d) }).inOrg({ kind: 'anonymous' }, 'org.read', { orgId: ORG }, async () => 1)
    expect(out).toMatchObject({ allowed: false, decision: { reason: 'not_member' } })
    expect(calls).toEqual([])
    expect(seen).toHaveLength(1)
  })

  test('check() decides on a transaction already open', async () => {
    const { db } = memDb({})
    const a = dbAuthorizer(db)
    expect(await a.check(memTx(ORG, { [ALICE]: 'owner' }), user(ALICE), 'billing.manage', { orgId: ORG })).toEqual({ allow: true, role: 'owner', standing: { role: 'owner' } })
  })
})

describe('authorize(ctx) and orgScope(ctx)', () => {
  const ctxOf = (org?: RequestContext['org']) => ({ principal: user(ALICE), route: { id: 'orgs.test' }, org }) as unknown as RequestContext

  test('only inside an organisation route that runs in its transaction', async () => {
    const tx = memTx(ORG, { [ALICE]: 'editor' })
    await expect(authorize(ctxOf(), 'org.read', { orgId: ORG })).rejects.toThrow('only for the handler of an organisation route')
    const noBinding = ctxOf({ orgId: ORG, role: 'editor', tx })
    await expect(authorize(noBinding, 'org.read', { orgId: ORG })).rejects.toThrow('only for the handler')
    const authzOnly = ctxOf({ orgId: ORG, role: 'editor' })
    bindAuthorizer(authzOnly, dbAuthorizer(memDb({}).db))
    await expect(authorize(authzOnly, 'org.read', { orgId: ORG })).rejects.toThrow('only for the handler')
    expect(() => orgScope(authzOnly)).toThrow("transaction: 'authz-only'")
    expect(() => orgScope(ctxOf())).toThrow('route orgs.test has no organisation transaction')
  })

  test("a second check on the route's own transaction; another organisation is refused", async () => {
    const tx = memTx(ORG, { [ALICE]: 'editor' })
    const ctx = ctxOf({ orgId: ORG, role: 'editor', tx })
    bindAuthorizer(ctx, dbAuthorizer(memDb({}).db))
    expect(await authorize(ctx, 'workspace.create', { orgId: ORG })).toEqual({ allow: true, role: 'editor', standing: { role: 'editor' } })
    expect(await authorize(ctx, 'member.remove', { orgId: ORG })).toEqual({ allow: false, reason: 'role', status: 403 })
    await expect(authorize(ctx, 'org.read', { orgId: OTHER })).rejects.toThrow('another organisation')
    expect(orgScope(ctx).tx).toBe(tx)
  })
})

describe('AuthzRefusal', () => {
  test('is an ApiError with the action, the reason and the audit target', () => {
    const r = new AuthzRefusal('member.remove', 'owner_protected', 'forbidden', { message: 'Only an owner can do that.', details: { a: 1 }, target: { user_id: BOB } })
    expect(r.status).toBe(403)
    expect(r.code).toBe('forbidden')
    expect(r.details).toEqual({ a: 1 })
    expect(r.auditTarget).toEqual({ user_id: BOB })
    expect([r.action, r.reason]).toEqual(['member.remove', 'owner_protected'])
    const nf = new AuthzRefusal('invitation.accept', 'gone', 'not_found')
    expect(nf.status).toBe(404)
    expect(nf.auditTarget).toBeUndefined()
  })
})

describe('memberIdOf()', () => {
  test('a person, or the person who owns a token', () => {
    expect(memberIdOf(user(ALICE))).toBe(ALICE)
    expect(memberIdOf(token(BOB, []))).toBe(BOB)
    expect(memberIdOf({ kind: 'anonymous' })).toBeNull()
    expect(memberIdOf({ kind: 'operator', name: 'x' })).toBeNull()
  })
})
