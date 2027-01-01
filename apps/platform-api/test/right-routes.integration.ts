/**
 * CTL-3: each right of an own role opens something. For every right outside of a workspace there is a route that answers a Viewer who has a role of this right alone,
 * and refuses the same Viewer without it, with everything else the same. A right that no route asks for, and one that lacks another right for all that it opens,
 * is found here; nobody has to add anything for a new right.
 *
 * What a right of the group `cowork` opens is asked in the workspace: `packages/protocol/src/__tests__/cloud-rights.test.ts` and
 * `apps/web/e2e/roles-in-a-workspace.e2e.ts`. That every route refuses each role that lacks its action is the role matrix of `tenant-isolation.integration.ts`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { RIGHT_IDS, RIGHTS, ROUTES, rightOf, withTaken, type AnyRouteDef, type RightId } from '@nexgile/platform-client'
import { coworkThreadsEnvOf } from '../src/cowork/threads/env.ts'
import { configureCoworkThreads } from '../src/cowork/threads/service.ts'
import { FLAGS } from '../src/flags/registry.ts'
import { createHandlers } from '../src/handlers.ts'
import { ISOLATION_FIXTURES, type IsolationFixture } from './isolation-fixtures.ts'
import { unreachableGitHubConfig } from './helpers/github.ts'
import { requestFor } from './helpers/isolation.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
beforeAll(async () => {
  w = await orgsWorld({ config: { github: unreachableGitHubConfig() } })
  for (const flag of FLAGS.filter((f) => !f.killSwitch && f.key !== 'cloud.beta_allowlist')) await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${flag.key}, ${{ enabled: true, percent: 100 }}, now(), 'test')`
  await w.deps.flags.refresh()
  ctx = await twoOrgs(w, 'rgt')
  configureCoworkThreads(coworkThreadsEnvOf(w.deps))
}, 120_000)
afterAll(async () => {
  configureCoworkThreads(null)
  await w?.close()
})

/** The rights of Specs decide about each project, together with the role in it, so their routes ask for an action of the project and not for the right itself. */
const IN_A_PROJECT: Partial<Record<RightId, { route: string; refused: number; first(projectId: string, viewer: string): Promise<unknown> }>> = {
  // an Editor of the project whom the organisation has as a Viewer reads there, and writes with the right
  'specs.work': {
    route: 'specs.specs.create',
    refused: 403,
    first: (projectId, viewer) => w.t.admin`insert into spec_project_members (org_id, project_id, user_id, role) values (${ctx.orgA.id}, ${projectId}, ${viewer}, 'editor') on conflict (project_id, user_id) do update set role = 'editor'`,
  },
  // a private project of others is not there
  'specs.manage': { route: 'specs.projects.get', refused: 404, first: (projectId) => w.t.admin`update spec_projects set visibility = 'private' where id = ${projectId}` },
}

test('a Viewer with one right is answered where the same Viewer without it is refused, for every right outside of a workspace', async () => {
  const handlers = createHandlers(w.deps) as unknown as Record<string, unknown>
  const { viewer } = ctx.members.A
  const org = ctx.orgA.id
  const only = process.env.RIGHT_ONLY ? new RegExp(process.env.RIGHT_ONLY) : null
  const rights = RIGHT_IDS.filter((id) => RIGHTS[id].group !== 'cowork' && (!only || only.test(id)))
  const opens = new Map<RightId, string>()
  const tried = new Map<RightId, string[]>(rights.map((id) => [id, []]))
  for (const [id, route] of Object.entries(ROUTES) as Array<[string, AnyRouteDef]>) {
    const fixture = (ISOLATION_FIXTURES as Record<string, IsolationFixture | undefined>)[id]
    const authz = (handlers[id] as { authz?: { action?: unknown } } | undefined)?.authz
    if (route.scope !== 'org' || typeof fixture?.setup !== 'function' || !authz) continue
    const special = rights.find((one) => IN_A_PROJECT[one]?.route === id)
    const right = special ?? (typeof authz.action === 'string' ? rightOf(authz.action) : null)
    if (!right || !tried.has(right) || opens.has(right)) continue
    const s = await fixture.setup(ctx)
    if (special) await IN_A_PROJECT[special]!.first((s.input.params as { projectId: string }).projectId, viewer.userId)
    const { method, path, body } = requestFor(route, s.input)
    await w.t.admin`delete from org_roles where org_id = ${org}`
    const without = await w.call(viewer, method, path, body)
    const roleId = crypto.randomUUID()
    const own = [...withTaken([right])]
    await w.t.admin`insert into org_roles (org_id, id, name, description, rights, known) values (${org}, ${roleId}, ${`Only ${right}`}, '', ${own}, ${[...RIGHT_IDS]})`
    await w.t.admin`insert into org_role_grants (org_id, id, role_id, user_id) values (${org}, ${crypto.randomUUID()}, ${roleId}, ${viewer.userId})`
    const having = await w.call(viewer, method, path, body)
    await w.t.admin`delete from org_roles where org_id = ${org}`
    tried.get(right)!.push(`${id} ${without.status} then ${having.status} ${having.body?.error?.code ?? ''}`)
    // 409 and 422 are said to somebody who may: about a state or a file that the fixture made up
    if (without.status === (special ? IN_A_PROJECT[special]!.refused : 403) && (having.status < 400 || having.status === 409 || having.status === 422)) opens.set(right, id)
  }
  console.info([...opens].map(([right, id]) => `${right}: ${id}`).join('\n'))
  expect(rights.filter((right) => !opens.has(right)).map((right) => [right, tried.get(right)])).toEqual([])
}, 300_000)
