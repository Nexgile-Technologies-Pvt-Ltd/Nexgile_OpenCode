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
import { createHash } from 'node:crypto'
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

/**
 * A GitHub installation of A with one repository (rows written directly, as the install flow and the sync would),
 * and an open install attempt of A's admin whose state the caller knows.
 */
async function aInstallation(ctx: TwoOrgContext): Promise<{ id: string; login: string; repoId: string; fullName: string; externalId: string }> {
  const id = Bun.randomUUIDv7()
  const repoId = Bun.randomUUIDv7()
  const externalId = String(700_000 + ++n)
  const login = `acme-a-iso-${n}-${Date.now().toString(36)}`
  const fullName = `${login}/secret-repo-${n}`
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${id}, ${ctx.orgA.id}, 'github', ${externalId}, ${login}, 'organization', 'selected', ${{ metadata: 'read', contents: 'write' }}::jsonb, ${ctx.members.A.admin.userId}, ${now}, ${now})`
  await ctx.world.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${repoId}, ${ctx.orgA.id}, ${id}, 'github', ${String(900_000 + n)}, ${fullName}, 'main', true, ${`https://github.com/${fullName}`}, ${`https://github.com/${fullName}.git`}, ${now}, ${now})`
  return { id, login, repoId, fullName, externalId }
}

/** An open install attempt of A's admin; returns its state (only its hash is stored). */
async function aInstallAttempt(ctx: TwoOrgContext): Promise<string> {
  const state = `iso-state-${++n}-${Date.now().toString(36)}-${Bun.randomUUIDv7()}`
  const hash = createHash('sha256').update(state).digest()
  const now = ctx.world.clock.now
  await ctx.world.t.admin`
    insert into git_install_attempts (state_hash, org_id, user_id, created_at, expires_at)
    values (${hash}, ${ctx.orgA.id}, ${ctx.members.A.admin.userId}, ${new Date(now)}, ${new Date(now + 15 * 60_000)})`
  return state
}

/**
 * A stopped workspace of A owned by A's owner, with one repository of A (rows written directly, as the create route
 * and the reconciler would), so B's calls name A's workspace id, name and repository.
 */
async function aWorkspace(ctx: TwoOrgContext): Promise<{ id: string; name: string; repoId: string; fullName: string }> {
  const inst = await aInstallation(ctx)
  const id = Bun.randomUUIDv7()
  const name = `a-secret-workspace-${++n}`
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${id}, ${ctx.orgA.id}, ${name}, ${ctx.members.A.owner.userId}, 'interactive', 'stopped', 'stopped', ${now}, 'fake', ${now})`
  await ctx.world.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${ctx.orgA.id}, ${inst.repoId}, 0)`
  await ctx.world.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${ctx.orgA.id}, ${ctx.members.A.owner.userId}, 'owner', ${ctx.members.A.owner.userId}, ${now})`
  await ctx.world.t.admin`
    insert into workspace_events (id, org_id, workspace_id, at, from_state, to_state, reason, actor_type, actor_id)
    values (${Bun.randomUUIDv7()}, ${ctx.orgA.id}, ${id}, ${now}, 'stopping', 'stopped', 'api_stop', 'system', 'runner.reconcile')`
  return { id, name, repoId: inst.repoId, fullName: inst.fullName }
}

/** An access row of A's workspace for one of A's members, as the owner's `PUT …/access/:userId` would write it. */
async function aAccess(ctx: TwoOrgContext, workspaceId: string, userId: string, role: 'editor' | 'viewer'): Promise<void> {
  await ctx.world.t.admin`
    insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at)
    values (${workspaceId}, ${ctx.orgA.id}, ${userId}, ${role}, ${ctx.members.A.owner.userId}, ${new Date(ctx.world.clock.now)})`
}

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
  'webhooks.github': {
    exempt: "GitHub's webhook: signed with the App's secret and takes no organisation id; deliveries are routed by their installation (github-webhooks.integration.ts)",
  },
  'git.callback': {
    // A's install attempt in the hands of B's member: their own attempts do not include it, so it is refused
    // (state_invalid) without naming A, and nothing is attached or consumed.
    setup: async (ctx) => {
      const state = await aInstallAttempt(ctx)
      return { input: { query: { state, code: 'iso-code', installation_id: '42', setup_action: 'install' } }, ids: [ctx.orgA.slug], expect: 302 }
    },
  },
  'git.install': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'git.installations.list': {
    setup: async (ctx) => {
      const inst = await aInstallation(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids: [inst.id, inst.login] }
    },
  },
  'git.installations.detach': {
    setup: async (ctx) => {
      const inst = await aInstallation(ctx)
      return {
        input: { params: { orgId: A(ctx), id: inst.id }, body: { confirm: inst.login } },
        ids: [inst.id, inst.login],
        mixed: { params: { orgId: B(ctx), id: inst.id }, body: { confirm: inst.login } },
      }
    },
  },
  'repositories.list': {
    setup: async (ctx) => {
      const inst = await aInstallation(ctx)
      return { input: { params: { orgId: A(ctx) }, query: { limit: '100' } }, ids: [inst.repoId, inst.fullName, inst.id] }
    },
  },
  'repositories.branches.list': {
    setup: async (ctx) => {
      const inst = await aInstallation(ctx)
      return {
        input: { params: { orgId: A(ctx), repositoryId: inst.repoId } },
        ids: [inst.repoId, inst.fullName],
        mixed: { params: { orgId: B(ctx), repositoryId: inst.repoId } },
      }
    },
  },
  'repositories.sync': {
    setup: async (ctx) => {
      const inst = await aInstallation(ctx)
      return {
        input: { params: { orgId: A(ctx) }, body: { installationId: inst.id } },
        ids: [inst.id],
        mixed: { params: { orgId: B(ctx) }, body: { installationId: inst.id } },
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

  'workspaces.create': {
    setup: async (ctx) => {
      const inst = await aInstallation(ctx)
      const body = { name: `intruder-${++n}`, repositoryIds: [inst.repoId] }
      return { input: { params: { orgId: A(ctx) }, body }, ids: [inst.repoId, inst.fullName], mixed: { params: { orgId: B(ctx) }, body } }
    },
  },
  'workspaces.list': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx) }, query: { limit: '100' } }, ids: [ws.id, ws.name, ws.repoId] }
    },
  },
  'workspaces.get': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id } }, ids: [ws.id, ws.name, ws.repoId, ws.fullName], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  'workspaces.update': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      const body = { name: 'renamed-by-b', idleStopMinutes: 240 }
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, body }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id }, body } }
    },
  },
  'workspaces.start': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id } }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  'workspaces.stop': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id } }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  'workspaces.delete': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      const body = { confirmName: ws.name }
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, body }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id }, body } }
    },
  },
  'workspaces.events.list': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, query: { limit: '100' } }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  'workspaces.access.list': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      await aAccess(ctx, ws.id, ctx.members.A.editor.userId, 'editor')
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id } }, ids: [ws.id, ws.name, ctx.members.A.editor.userId], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  'workspaces.access.set': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      const params = { workspaceId: ws.id, userId: ctx.members.A.editor.userId }
      return { input: { params: { orgId: A(ctx), ...params }, body: { role: 'editor' } }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), ...params }, body: { role: 'editor' } } }
    },
  },
  'workspaces.access.remove': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      await aAccess(ctx, ws.id, ctx.members.A.viewer.userId, 'viewer')
      const params = { workspaceId: ws.id, userId: ctx.members.A.viewer.userId }
      return { input: { params: { orgId: A(ctx), ...params } }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), ...params } } }
    },
  },
  'workspaces.transfer': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      const body = { toUserId: ctx.members.A.editor.userId }
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, body }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id }, body } }
    },
  },
}
