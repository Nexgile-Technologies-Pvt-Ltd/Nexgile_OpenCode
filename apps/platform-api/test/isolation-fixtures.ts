/**
 * Isolation fixtures (PLT-04 step 9): one entry for every route of ROUTES, which tenant-isolation.integration.ts
 * calls as members of organisation B with organisation A's ids. The type below makes a route without an entry a
 * compile error, and the suite fails naming any route of the running table that has none.
 *
 * Writing one for a new route:
 * - `setup(ctx)` creates what the route acts on in organisation A (through A's members and the API, `addMember`, or rows)
 *   and returns the request a caller would send for it, with A's ids: `input` (path parameters, query, body), `ids`
 *   (A's resource ids the request names, searched for in every answer), and `mixed`: the same request with B's
 *   `orgId` and A's resource ids, for each route that takes a resource id in its path or body;
 * - `expect` is the status a member of B gets (404 by default; 200 or 201 for a route about the caller's own data,
 *   which must still answer nothing of A);
 * - or `exempt: '<reason>'` when the route holds no organisation data (public routes, the caller's own session).
 * `setup` runs before every call, so each call has fresh data (an open invitation to revoke, a new slug to create).
 */
import type { RouteId } from '@nexgile/platform-client'
import { INVITATION_TTL_MS, newInvitationToken } from '../src/modules/orgs/invitation-token.ts'
import { guardedValue } from './helpers/secret-guard.ts'
import { uniqueEmail, type TwoOrgContext } from './helpers/two-orgs.ts'

export interface FixtureRequest {
  params?: Record<string, string>
  query?: Record<string, string>
  body?: unknown
}

export interface FixtureSetup {
  /** The request with A's ids (the cross-organisation pass). */
  input: FixtureRequest
  /** Ids of A's resources in the request (none may come back in an answer). */
  ids: string[]
  /** The request with B's organisation and A's resource ids (the mixed-ids pass), for routes that take a resource id. */
  mixed?: FixtureRequest
  /** What a member of B gets (default 404). */
  expect?: number
}

export type IsolationFixture = { setup(ctx: TwoOrgContext): Promise<FixtureSetup>; exempt?: never } | { exempt: string; setup?: never }

let n = 0
const freshSlug = () => `iso-new-${++n}-${Date.now().toString(36)}`

/**
 * An open invitation of A, as A's admin would make it (inserted directly: the suite makes a few dozen, more than the
 * 20 an inviter may send in an hour).
 */
async function aInvitation(ctx: TwoOrgContext): Promise<{ id: string; token: string; email: string }> {
  const email = uniqueEmail('invited', 'a.test')
  const { token, hash } = newInvitationToken()
  const id = Bun.randomUUIDv7()
  const now = ctx.world.clock.now
  await ctx.world.t.admin`
    insert into invitations (id, org_id, email, role, token_hash, invited_by, created_at, expires_at)
    values (${id}, ${ctx.orgA.id}, ${email}, 'viewer', ${Buffer.from(hash)}, ${ctx.members.A.admin.userId}, ${new Date(now)}, ${new Date(now + INVITATION_TTL_MS)})`
  return { id, token, email }
}

/**
 * A secret of A, written by A's owner through the secrets service (so it is encrypted with A's key). A workspace
 * secret belongs to a new workspace of A whose owner is none of A's four members, so the role matrix sees each of
 * them refused (403) like the other routes their role may not use.
 */
async function aSecret(ctx: TwoOrgContext, scope: 'org' | 'workspace'): Promise<{ id: string; name: string; workspaceId: string | null }> {
  const owner = ctx.members.A.owner.userId
  const workspaceId = scope === 'workspace' ? ctx.world.workspaces.add(ctx.orgA.id, Bun.randomUUIDv7()) : null
  const name = `ISO_A_${++n}_${Date.now().toString(36).toUpperCase()}`
  const actor = { userId: owner, requestId: `iso-${n}`, ip: '127.0.0.1', userAgent: null }
  const { secret } = await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    (tx) => ctx.world.deps.keys.secrets.put(tx, actor, workspaceId ? { scope: 'workspace', workspaceId } : { scope: 'org' }, name, { value: guardedValue(), kind: 'env' }),
    { userId: owner },
  )
  return { id: secret.id, name, workspaceId }
}

/** The body a member of B sends to overwrite one of A's secrets. */
const intruderValue = () => ({ value: guardedValue(), kind: 'env' })

const A = (ctx: TwoOrgContext) => ctx.orgA.id
const B = (ctx: TwoOrgContext) => ctx.orgB.id

export const ISOLATION_FIXTURES: Record<RouteId, IsolationFixture> = {
  'health.live': { exempt: 'public liveness check; no organisation data' },
  'health.ready': { exempt: 'public readiness check; no organisation data' },
  'auth.signIn': { exempt: 'public start of a sign-in; no organisation data' },
  'auth.callback': { exempt: "the identity provider's redirect back; no organisation data" },
  'auth.signOut': { exempt: "ends the caller's own session and takes no id (the signed-out pass covers it)" },
  'keys.jwks': { exempt: 'the public keys runners verify platform tokens with, on the internal listener; no organisation data' },
  'invitations.lookup': {
    exempt:
      'authorised by the invitation token, a secret only the invited person gets; whoever holds it sees the organisation and inviter names (invitations.integration.ts)',
  },

  'me.get': { setup: async () => ({ input: {}, ids: [], expect: 200 }) },
  'me.sessions.list': { setup: async () => ({ input: {}, ids: [], expect: 200 }) },
  'me.sessions.revoke': {
    // A session of a member of A: not the caller's, so 404, and A's session stays active.
    setup: async (ctx) => ({ input: { params: { sessionId: ctx.members.A.viewer.sessionId } }, ids: [ctx.members.A.viewer.sessionId] }),
  },
  'me.sessions.revokeOthers': { setup: async () => ({ input: {}, ids: [], expect: 200 }) },
  'me.currentOrg.set': { setup: async (ctx) => ({ input: { body: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.create': { setup: async () => ({ input: { body: { name: 'B side', slug: freshSlug() } }, ids: [], expect: 201 }) },
  'orgs.list': { setup: async () => ({ input: {}, ids: [], expect: 200 }) },
  'invitations.accept': {
    // A's invitation token in the hands of B's member: the email check refuses it, and nothing of A changes.
    setup: async (ctx) => {
      const inv = await aInvitation(ctx)
      return { input: { body: { token: inv.token } }, ids: [inv.id], expect: 403 }
    },
  },

  'orgs.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  // PLT-10. A's audit log, listed or exported, by B's members: 404 before anything is read (A's rows include its ids).
  'audit.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { limit: '100' } }, ids: [] }) },
  'activity.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { limit: '100' } }, ids: [] }) },
  'audit.export': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx) }, body: { format: 'jsonl', from: new Date(ctx.world.clock.now - 86_400_000).toISOString(), to: new Date(ctx.world.clock.now + 3_600_000).toISOString(), filters: {} } },
      ids: [],
    }),
  },
  'orgs.update': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { name: 'Taken over' } }, ids: [] }) },
  'orgs.egress.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.egress.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { allowedHosts: ['evil.example.com'] } }, ids: [] }) },
  'orgs.delete': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { confirmSlug: ctx.orgA.slug } }, ids: [] }) },
  'orgs.transfer': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx) }, body: { toUserId: ctx.members.A.viewer.userId } },
      ids: [ctx.members.A.viewer.userId],
      // B's organisation, a person who is only in A.
      mixed: { params: { orgId: B(ctx) }, body: { toUserId: ctx.members.A.viewer.userId } },
    }),
  },
  'orgs.members.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { limit: '100' } }, ids: [] }) },
  'orgs.members.update': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx), userId: ctx.members.A.editor.userId }, body: { role: 'viewer' } },
      ids: [ctx.members.A.editor.userId],
      mixed: { params: { orgId: B(ctx), userId: ctx.members.A.editor.userId }, body: { role: 'viewer' } },
    }),
  },
  'orgs.members.remove': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx), userId: ctx.members.A.editor.userId } },
      ids: [ctx.members.A.editor.userId],
      mixed: { params: { orgId: B(ctx), userId: ctx.members.A.editor.userId } },
    }),
  },
  'orgs.invitations.create': {
    setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { email: uniqueEmail('intruder', 'b.test'), role: 'admin' } }, ids: [] }),
  },
  'orgs.invitations.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.invitations.revoke': {
    setup: async (ctx) => {
      const inv = await aInvitation(ctx)
      return { input: { params: { orgId: A(ctx), invitationId: inv.id } }, ids: [inv.id], mixed: { params: { orgId: B(ctx), invitationId: inv.id } } }
    },
  },
  'orgs.invitations.resend': {
    setup: async (ctx) => {
      const inv = await aInvitation(ctx)
      return { input: { params: { orgId: A(ctx), invitationId: inv.id } }, ids: [inv.id], mixed: { params: { orgId: B(ctx), invitationId: inv.id } } }
    },
  },

  'secrets.org.list': {
    setup: async (ctx) => {
      const sec = await aSecret(ctx, 'org')
      return { input: { params: { orgId: A(ctx) } }, ids: [sec.id, sec.name] }
    },
  },
  'secrets.org.put': {
    setup: async (ctx) => {
      const sec = await aSecret(ctx, 'org')
      return { input: { params: { orgId: A(ctx), name: sec.name }, body: intruderValue() }, ids: [sec.id, sec.name] }
    },
  },
  'secrets.org.delete': {
    setup: async (ctx) => {
      const sec = await aSecret(ctx, 'org')
      return { input: { params: { orgId: A(ctx), name: sec.name } }, ids: [sec.id, sec.name] }
    },
  },
  'secrets.workspace.list': {
    setup: async (ctx) => {
      const sec = await aSecret(ctx, 'workspace')
      const ws = sec.workspaceId as string
      return { input: { params: { orgId: A(ctx), workspaceId: ws } }, ids: [sec.id, sec.name, ws], mixed: { params: { orgId: B(ctx), workspaceId: ws } } }
    },
  },
  'secrets.workspace.put': {
    setup: async (ctx) => {
      const sec = await aSecret(ctx, 'workspace')
      const ws = sec.workspaceId as string
      return {
        input: { params: { orgId: A(ctx), workspaceId: ws, name: sec.name }, body: intruderValue() },
        ids: [sec.id, sec.name, ws],
        // B's organisation, A's workspace: no such workspace in B, and nothing is written to either.
        mixed: { params: { orgId: B(ctx), workspaceId: ws, name: sec.name }, body: intruderValue() },
      }
    },
  },
  'secrets.workspace.delete': {
    setup: async (ctx) => {
      const sec = await aSecret(ctx, 'workspace')
      const ws = sec.workspaceId as string
      return { input: { params: { orgId: A(ctx), workspaceId: ws, name: sec.name } }, ids: [sec.id, sec.name, ws], mixed: { params: { orgId: B(ctx), workspaceId: ws, name: sec.name } } }
    },
  },
}
