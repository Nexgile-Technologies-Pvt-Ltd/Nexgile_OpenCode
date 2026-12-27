/**
 * Every route of the API, called by somebody who was handed all steps of an organisation's setup (docs/cloud/setup.md) and is
 * no member of it. Only the routes of `HANDOVER_ROUTES` may answer them; each is named here with what it gives, so a route
 * is not opened without somebody having thought about it. What they do with a step is in setup-handovers.integration.ts.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { ROUTES, SETUP_HANDOVER_STEPS } from '@nexgile/platform-client'
import { HANDOVER_ROUTES } from '../src/authz/handover-routes.ts'
import { createHandlers } from '../src/handlers.ts'
import { ISOLATION_FIXTURES, type IsolationFixture } from './isolation-fixtures.ts'
import { unreachableGitHubConfig } from './helpers/github.ts'
import { guestPass } from './helpers/isolation.ts'
import { orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'

const FOR_THEM: Record<string, string> = {
  'ai.agentLimits.get': 'limits: what the agents may spend',
  'ai.agentLimits.put': 'limits: save it',
  'ai.connections.list': 'limits: the names of the connections the policies choose between, as a viewer sees them',
  'ai.policy.get': 'limits: the policies',
  'ai.policy.put': 'limits: save them',
  'flags.org': 'every step: which hosts and settings its page offers',
  'git.connections.create': 'git: connect a host with an access token',
  'git.install': 'git: start the install of the GitHub App',
  'git.installations.list': 'git: what is connected',
  'sso.domains.create': 'sign_in: a domain, with the record to publish',
  'sso.domains.list': 'sign_in: the domains',
  'sso.domains.verify': 'sign_in: look the record up',
  'sso.providers.create': 'sign_in: connect an identity provider, without a say in who joins through it',
  'sso.providers.list': 'sign_in: the identity providers, without their secrets',
  'sso.providers.test': 'sign_in: try one',
}
/** What a person keeps about an organisation whose flags they may read. */
const THEIR_OWN = ['setupHandovers.mine']

let w: OrgsWorld
let ctx: TwoOrgContext
let colleague: Person

/** Steps that the walk handed to somebody else, for its own next call. */
let lent: string[] = []

/** The three steps, open, and theirs again after the one call that needed a step for somebody else. */
async function handOver(): Promise<void> {
  if (lent.length) await w.t.admin`update setup_handovers set revoked_at = now() where id = any(${`{${lent.join(',')}}`}::uuid[]) and revoked_at is null`
  lent = ((await w.t.admin`select id from setup_handovers where org_id = ${ctx.orgA.id} and revoked_at is null and accepted_by is distinct from ${colleague.userId}`) as { id: string }[]).map((r) => r.id)
  await w.t.admin`
    insert into setup_handovers (id, org_id, step, email, token_hash, handed_by, created_at, expires_at, accepted_at, accepted_by)
    select gen_random_uuid(), ${ctx.orgA.id}, s.step, ${colleague.email}, sha256(gen_random_uuid()::text::bytea), ${ctx.members.A.owner.userId}, now(), now() + interval '7 days', now(), ${colleague.userId}
    from unnest(${`{${SETUP_HANDOVER_STEPS.join(',')}}`}::text[]) s(step)
    where not exists (select 1 from setup_handovers h where h.org_id = ${ctx.orgA.id} and h.step = s.step and h.revoked_at is null)`
}

beforeAll(async () => {
  w = await orgsWorld({ config: { github: unreachableGitHubConfig(), operatorToken: 'handover-operator-token' } })
  ctx = await twoOrgs(w, 'hnd')
  colleague = await w.signIn(uniqueEmail('colleague', 'colleagues.test'))
  await handOver()
}, 120_000)
afterAll(async () => {
  await w?.close()
})

test('the routes that a step opens are the ones named here', () => {
  expect([...HANDOVER_ROUTES.keys()].sort()).toEqual(Object.keys(FOR_THEM).sort())
})

test(
  'somebody with every step gets from any other route what a stranger gets',
  async () => {
    const handlers = createHandlers(w.deps) as unknown as Record<string, unknown>
    const walked = await guestPass({ app: w, routes: ROUTES, fixtures: ISOLATION_FIXTURES, ctx, handlers }, colleague, handOver, new Set([...Object.keys(FOR_THEM), ...THEIR_OWN]))
    console.info(`handover walk: ${walked.calls} routes, ${walked.problems.length} problems`)
    expect(walked.problems).toEqual([])
    expect(walked.calls).toBe(Object.values(ISOLATION_FIXTURES as Record<string, IsolationFixture>).filter((f) => typeof f.setup === 'function').length - Object.keys(FOR_THEM).length - THEIR_OWN.length)
    // they had them all the time
    await handOver()
    expect((await w.call(colleague, 'GET', `/api/v1/orgs/${ctx.orgA.id}/git/installations`)).status).toBe(200)
  },
  Math.max(300_000, Object.keys(ROUTES).length * 1_000),
)
