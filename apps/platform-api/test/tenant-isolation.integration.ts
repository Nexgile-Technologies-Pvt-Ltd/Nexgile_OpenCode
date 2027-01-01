/**
 * The tenant-isolation suite (PLT-04 step 9; threat T1, cross-organisation access through the API). Every route of
 * ROUTES has a fixture in isolation-fixtures.ts or an exemption with its reason, and runs four passes:
 *
 * - cross-organisation: a member of B of every role calls it with A's ids;
 * - mixed ids: B's owner calls each route that takes a resource id with B's organisation and A's resource id;
 * - signed out: no cookie, and the cookie of a session that signed out;
 * - role matrix: A's own members call each organisation route their role may not use.
 *
 * Each pass is a test of its own, with its own time limit (#832) and two organisations of its own: each snapshot reads
 * all of A, so what the fixtures of one pass made would slow down every call of the next (#1119).
 * A call must answer the expected status, hold none of A's values, and leave every row of A as it was. The meta
 * tests show that the suite catches a route without a fixture and a route that reads by id through `Db.system`.
 * Every new route adds its fixture (the type of ISOLATION_FIXTURES makes a missing one a compile error).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { defineRoute, responseKind, ROUTES, type RouteTable } from '@nexgile/platform-client'
import { z } from 'zod'
import { orgScope } from '../src/authz/authorize.ts'
import { createHandlers } from '../src/handlers.ts'
import { configureCallbacks } from '../src/cowork/threads/api/callbacks.ts'
import { callbacksEnvOf, coworkThreadsEnvOf } from '../src/cowork/threads/env.ts'
import { configureCoworkThreads } from '../src/cowork/threads/service.ts'
import type { HandlerDef } from '../src/http/bind-routes.ts'
import { FLAGS } from '../src/flags/registry.ts'
import { ApiError } from '../src/http/errors.ts'
import { INVITATION_TTL_MS, newInvitationToken } from '../src/modules/orgs/invitation-token.ts'
import { ISOLATION_FIXTURES, type IsolationFixture } from './isolation-fixtures.ts'
import { unreachableGitHubConfig } from './helpers/github.ts'
import { crossOrgPass, missingFixtures, mixedIdsPass, roleMatrixPass, signedOutPass, snapshotA, tokenPass, type PassInput, type PassResult } from './helpers/isolation.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../src/specs/store.ts'
import { trialsConfig } from '../src/studio/hosted/__tests__/trials-world.ts'
import { hostedConfig } from '../src/studio/hosted/real/__tests__/hosted-world.ts'
import { API_TOKEN_SCOPE_NAMES } from '@nexgile/platform-client'
import { insertToken } from '../src/modules/api-tokens/store.ts'
import { orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let handlers: Record<string, unknown>
beforeAll(async () => {
  // The GitHub routes need the App to be configured; none of them reaches GitHub for a member of B. Operator routes are
  // bound only with an operator token, so the signed-out pass reaches them.
  w = await orgsWorld({ config: { github: unreachableGitHubConfig(), operatorToken: 'isolation-operator-token', trials: trialsConfig(), hosted: hostedConfig(), givenCheckers: ['check@nexgile.test'] } })
  // A route behind a rollout flag is reached, not refused for the flag. The closed beta stays off: it would let none of these people in.
  for (const flag of FLAGS.filter((f) => !f.killSwitch && f.key !== 'cloud.beta_allowlist')) await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${flag.key}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test')`
  await w.deps.flags.refresh()
  // CTL-4: as the service does at its start; before, nobody is let in who might be refused
  await w.deps.addressLists.reread()
  ctx = await twoOrgs(w, 'iso')
  // as main.ts does: the routes of threads, and of the hosts that hear of them
  configureCoworkThreads(coworkThreadsEnvOf(w.deps))
  configureCallbacks(callbacksEnvOf(w.deps))
  handlers = createHandlers(w.deps) as unknown as Record<string, unknown>
})
afterAll(async () => {
  configureCoworkThreads(null)
  configureCallbacks(null)
  await w?.close()
  // beside other work, closing what thousands of calls used takes longer than the 5 seconds of a hook
}, 60_000)

const input = (of: TwoOrgContext): PassInput => ({ app: w, routes: ROUTES, fixtures: ISOLATION_FIXTURES, ctx: of, handlers })

/** B's tokens with every scope: a personal token of B's owner and an admin service token B's owner created (PLT-14). */
async function tokensOfB(ctx: TwoOrgContext): Promise<Record<string, string>> {
  const at = new Date(w.clock.now)
  const expiresAt = new Date(w.clock.now + 30 * 86_400_000)
  const owner = ctx.members.B.owner.userId
  return w.t.db.withOrg(ctx.orgB.id, async (tx) => ({
    personal: (await insertToken(tx, { kind: 'personal', userId: owner, name: 'iso personal', scopes: API_TOKEN_SCOPE_NAMES, serviceRole: null, createdBy: owner, createdAt: at, expiresAt })).token,
    service: (await insertToken(tx, { kind: 'service', userId: null, name: 'iso service', scopes: API_TOKEN_SCOPE_NAMES, serviceRole: 'admin', createdBy: owner, createdAt: at, expiresAt })).token,
  }))
}

/** A person of B whose session signed out: their cookie names a revoked session. */
async function signedOutPerson(): Promise<Person> {
  const p = await w.signIn(uniqueEmail('gone', 'b.test'))
  const out = await w.call(p, 'POST', '/api/v1/auth/sign-out')
  if (out.status !== 200) throw new Error(`sign-out answered ${out.status} ${out.text}`)
  return p
}

describe('tenant isolation over every route', () => {
  const ids = Object.keys(ROUTES)
  const exempt = ids.filter((id) => typeof (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]?.exempt === 'string')
  /**
   * Each pass is a test of its own with its own limit (#832): one limit for all five passes was 600 s, sized for about
   * 300 routes, and 551 routes overran it. About 1 s a route for each pass leaves room for the routes still to come;
   * the passes run in this order.
   */
  const PASS_LIMIT = Math.max(300_000, ids.length * 1_000)
  const counts: Record<string, number> = {}
  const started = performance.now()
  async function pass<T extends PassResult>(name: string, run: (of: TwoOrgContext) => Promise<T>): Promise<T> {
    const at = performance.now()
    const result = await run(await twoOrgs(w, 'iso'))
    counts[name] = result.calls
    console.info(`tenant isolation, ${name}: ${result.calls} calls, ${result.problems.length} problems, ${Math.round(performance.now() - at)} ms`)
    return result
  }

  test('every route of ROUTES has a fixture or an exemption with a reason', () => {
    expect(missingFixtures(ROUTES, ISOLATION_FIXTURES)).toEqual([])
    // and no fixture names a route that no longer exists
    expect(Object.keys(ISOLATION_FIXTURES).filter((id) => !(id in ROUTES))).toEqual([])
  })

  test("cross-organisation: B's members of every role call every route with A's ids", async () => {
    const cross = await pass('cross-org', (of) => crossOrgPass(input(of)))
    expect(cross.problems).toEqual([])
    expect(cross.calls).toBe((ids.length - exempt.length) * 4)
  }, PASS_LIMIT)

  test("mixed ids: B's owner calls each route that takes a resource id with B's organisation and A's resource", async () => {
    const mixed = await pass('mixed ids', (of) => mixedIdsPass(input(of)))
    expect(mixed.problems).toEqual([])
    expect(mixed.calls).toBeGreaterThanOrEqual(5)
  }, PASS_LIMIT)

  test('signed out: no cookie, and the cookie of a session that signed out', async () => {
    const signedOut = await pass('signed out', async (of) => signedOutPass(input(of), await signedOutPerson()))
    expect(signedOut.problems).toEqual([])
    expect(signedOut.calls).toBe(ids.filter((id) => ROUTES[id as keyof typeof ROUTES].auth !== 'public' && responseKind(ROUTES[id as keyof typeof ROUTES]) !== 'websocket').length * 2)
  }, PASS_LIMIT)

  test("role matrix: A's own members call each organisation route their role may not use", async () => {
    const matrix = await pass('role matrix', (of) => roleMatrixPass(input(of)))
    expect(matrix.problems).toEqual([])
    expect(matrix.pairs).toContain('orgs.delete:admin')
    expect(matrix.pairs).toContain('orgs.update:viewer')
    console.info(`tenant isolation, role matrix: ${matrix.pairs.length} route:role pairs refused`)
  }, PASS_LIMIT)

  test("API tokens: B's personal and service tokens call every session_or_token route with A's ids", async () => {
    const tokens = await pass('API tokens', async (of) => tokenPass(input(of), await tokensOfB(of)))
    expect(tokens.problems).toEqual([])
    // every session_or_token route with a fixture, with both tokens of B
    const tokenRoutes = ids.filter((id) => ROUTES[id as keyof typeof ROUTES].auth === 'session_or_token' && !exempt.includes(id))
    expect(tokens.calls).toBe(tokenRoutes.length * 2)
    expect(tokenRoutes.length).toBeGreaterThanOrEqual(19)
    console.info(
      `tenant isolation: ${ids.length} routes, ${ids.length - exempt.length} with fixtures, ${exempt.length} exempt; ` +
      `calls: ${Object.entries(counts).map(([name, n]) => `${name} ${n}`).join(', ')}; ${Math.round(performance.now() - started)} ms`,
    )
    for (const id of exempt) console.info(`  exempt ${id}: ${(ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]?.exempt}`)
  }, PASS_LIMIT)
})

// A route that reads an invitation by id with the system connection and no organisation filter: the bug the
// mixed-ids pass exists to catch. Its control reads the same row through the request's organisation transaction.
// The third answers 404 like a correct route but revokes the invitation by id on the way: the pass sees A's row change.
const leakyRoutes = {
  'test.leaky': defineRoute({
    id: 'test.leaky',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/leaky/:invitationId',
    params: z.strictObject({ orgId: z.string().uuid(), invitationId: z.string().uuid() }),
    response: z.object({ id: z.string(), email: z.string() }),
    auth: 'session',
    scope: 'org',
  }),
  'test.scoped': defineRoute({
    id: 'test.scoped',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/scoped/:invitationId',
    params: z.strictObject({ orgId: z.string().uuid(), invitationId: z.string().uuid() }),
    response: z.object({ id: z.string(), email: z.string() }),
    auth: 'session',
    scope: 'org',
  }),
  'test.touch': defineRoute({
    id: 'test.touch',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/touch/:invitationId',
    params: z.strictObject({ orgId: z.string().uuid(), invitationId: z.string().uuid() }),
    response: z.object({ id: z.string(), email: z.string() }),
    auth: 'session',
    scope: 'org',
  }),
} as const satisfies RouteTable

type InvitationRow = { id: string; email: string }

function leakyHandlers(): Record<string, HandlerDef> {
  const read = (scoped: boolean): HandlerDef => ({
    authz: { action: 'org.read', orgFrom: 'params.orgId' },
    rateLimit: { key: 'user', limit: 300, windowSeconds: 60 },
    audit: null,
    async handle(c, req) {
      const { invitationId } = (req as { params: { invitationId: string } }).params
      const rows = scoped
        ? await orgScope(c).tx!.sql<InvitationRow>`select id, email::text as email from invitations where id = ${invitationId}`
        : await w.t.db.system('invitations.lookup', (tx) => tx.sql<InvitationRow>`select id, email::text as email from invitations where id = ${invitationId}`)
      const row = rows[0]
      if (!row) throw new ApiError('not_found', 'No such invitation.')
      return { id: row.id, email: row.email }
    },
  })
  const touch: HandlerDef = {
    ...read(true),
    async handle(_c, req) {
      const { invitationId } = (req as { params: { invitationId: string } }).params
      await w.t.db.system('retention.sweep', (tx) => tx.sql`update invitations set revoked_at = now() where id = ${invitationId}`)
      throw new ApiError('not_found', 'No such invitation.')
    },
  }
  return { 'test.leaky': read(false), 'test.scoped': read(true), 'test.touch': touch }
}

describe('the suite catches what it exists to catch', () => {
  test('a route without a fixture is reported (and an exemption needs a reason)', () => {
    const extra: RouteTable = { ...ROUTES, ...leakyRoutes }
    expect(missingFixtures(extra, ISOLATION_FIXTURES)).toEqual(['test.leaky', 'test.scoped', 'test.touch'])
    const blank = { ...ISOLATION_FIXTURES, 'test.leaky': { exempt: '  ' }, 'test.scoped': { exempt: 'no organisation data' }, 'test.touch': fixtureFor() }
    expect(missingFixtures(extra, blank)).toEqual(['test.leaky'])
  })

  test('a route that reads or writes by id through Db.system fails the mixed-ids pass; the same read in the organisation transaction passes', async () => {
    const routes: RouteTable = { ...ROUTES, ...leakyRoutes }
    const app = w.app({ routes, handlers: leakyHandlers() })
    const fixtures = {
      'test.leaky': fixtureFor(),
      'test.scoped': fixtureFor(),
      'test.touch': fixtureFor(),
    }
    const only = (id: keyof typeof leakyRoutes): PassInput => ({
      app,
      routes: { [id]: leakyRoutes[id] },
      fixtures,
      ctx,
      handlers: { ...handlers, ...leakyHandlers() },
    })
    const leaky = await mixedIdsPass(only('test.leaky'))
    expect(leaky.calls).toBe(1)
    expect(leaky.problems.length).toBeGreaterThanOrEqual(2)
    expect(leaky.problems.join('\n')).toContain('test.leaky [mixed ids, B owner]: GET')
    expect(leaky.problems.join('\n')).toContain("the answer holds A's")
    const scoped = await mixedIdsPass(only('test.scoped'))
    expect(scoped).toEqual({ problems: [], calls: 1 })
    // the cross-organisation pass alone does not see it (A's organisation id is refused first): the reason for the mixed pass
    const cross = await crossOrgPass(only('test.leaky'), ['owner'])
    expect(cross).toEqual({ problems: [], calls: 1 })
    const touch = await mixedIdsPass(only('test.touch'))
    expect(touch.calls).toBe(1)
    expect(touch.problems).toEqual(['test.touch [mixed ids, B owner]: a row of A changed'])
  })

  test('the callers of a route share its fixture until one of them changes a row of A: then the next one gets its own', async () => {
    const route = defineRoute({
      id: 'test.once',
      method: 'GET',
      path: '/api/v1/once/:invitationId',
      params: z.strictObject({ invitationId: z.string().uuid() }),
      response: z.object({}),
      auth: 'session',
      scope: 'user',
    })
    // an invitation can be revoked once: a second caller with the same one would change nothing, and nobody would hear of it
    const revoke = (yes: boolean): HandlerDef => ({
      authz: async () => 'allow',
      rateLimit: { key: 'user', limit: 300, windowSeconds: 60 },
      audit: null,
      async handle(_c, req) {
        const { invitationId } = (req as { params: { invitationId: string } }).params
        if (yes) await w.t.db.system('retention.sweep', (tx) => tx.sql`update invitations set revoked_at = now() where id = ${invitationId} and revoked_at is null`)
        throw new ApiError('not_found', 'No such invitation.')
      },
    })
    const walk = async (yes: boolean) => {
      const app = w.app({ routes: { ...ROUTES, 'test.once': route }, handlers: { 'test.once': revoke(yes) } })
      let made = 0
      const fixture: IsolationFixture = {
        async setup(c) {
          made++
          const s = await (fixtureFor() as Exclude<IsolationFixture, { exempt: string }>).setup(c)
          return { input: { params: { invitationId: s.ids[0] as string } }, ids: s.ids }
        },
      }
      const { problems, calls } = await crossOrgPass({ app, routes: { 'test.once': route }, fixtures: { 'test.once': fixture }, ctx, handlers })
      return { problems, calls, made }
    }
    expect(await walk(false)).toEqual({ problems: [], calls: 4, made: 1 })
    expect(await walk(true)).toEqual({ problems: ['owner', 'admin', 'editor', 'viewer'].map((role) => `test.once [B ${role}]: a row of A changed`), calls: 4, made: 4 })
  })

  test("a write to one of A's spec documents or versions changes the snapshot, even one of the same values (they count by xmin)", async () => {
    const owner = ctx.members.A.owner.userId
    const sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
    const project = await w.t.db.withOrg(ctx.orgA.id, (tx) => createProject(tx, sctx, { userId: owner, source: 'person' }, { name: 'Snapshot check', key: 'SNAPX', description: 'x', visibility: 'organisation' }), { userId: owner })
    const before = await snapshotA(ctx)
    expect(await snapshotA(ctx)).toBe(before)
    await w.t.admin`update spec_documents set title = title where project_id = ${project.id} and skill_source = 'writing-rules/design'`
    const afterDocument = await snapshotA(ctx)
    expect(afterDocument).not.toBe(before)
    await w.t.admin`update spec_document_versions set document_id = document_id where document_id in (select id from spec_documents where project_id = ${project.id})`
    expect(await snapshotA(ctx)).not.toBe(afterDocument)
  })
})

function fixtureFor(): IsolationFixture {
  return {
    async setup(c) {
      const email = uniqueEmail('leak', 'a.test')
      const id = Bun.randomUUIDv7()
      const { hash } = newInvitationToken()
      await c.world.t.admin`
        insert into invitations (id, org_id, email, role, token_hash, invited_by, created_at, expires_at)
        values (${id}, ${c.orgA.id}, ${email}, 'viewer', ${Buffer.from(hash)}, ${c.members.A.admin.userId}, ${new Date(c.world.clock.now)},
          ${new Date(c.world.clock.now + INVITATION_TTL_MS)})`
      return {
        input: { params: { orgId: c.orgA.id, invitationId: id } },
        ids: [id],
        mixed: { params: { orgId: c.orgB.id, invitationId: id } },
      }
    },
  }
}
