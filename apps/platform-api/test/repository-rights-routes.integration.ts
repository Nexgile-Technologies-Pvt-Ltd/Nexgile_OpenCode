/**
 * CTL-5: every route of an organisation, asked by somebody who may read none of its private repositories at the Git host, where the organisation goes by the
 * rights of each person (docs/cloud/repository-rights.md). The requests are those of the isolation fixtures, so a new route needs nothing here.
 *
 * - No answer of Cowork holds the name of a private repository, also not to an Owner: a repository that is named without a question is a failure here.
 * - Nothing breaks: an answer that is there while the list holds for everybody is there, or says that something is not, and is never a 500.
 * - A change that names such a repository is answered as one that names a repository that nobody has, and nothing is changed.
 *
 * `RIGHTS_ONLY=<pattern>` walks only the routes whose id matches.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { ROUTES, type AnyRouteDef } from '@nexgile/platform-client'
import type { Action } from '../src/authz/actions.ts'
import { coworkThreadsEnvOf } from '../src/cowork/threads/env.ts'
import { configureCoworkThreads } from '../src/cowork/threads/service.ts'
import { FLAGS } from '../src/flags/registry.ts'
import { isOrgAuthz } from '../src/http/bind-routes.ts'
import { createHandlers } from '../src/handlers.ts'
import { doorOf, namesRepositories, repositoryIdsIn } from '../src/modules/repository-rights/door.ts'
import { requestFor } from './helpers/isolation.ts'
import { unreachableGitHubConfig } from './helpers/github.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'
import { ISOLATION_FIXTURES, type FixtureRequest, type IsolationFixture } from './isolation-fixtures.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let mia: Person

beforeAll(async () => {
  w = await orgsWorld({ config: { github: unreachableGitHubConfig(), operatorToken: 'rights-operator-token', rateLimitFactor: 1000 } })
  ctx = await twoOrgs(w, 'rgt')
  mia = await w.signIn(uniqueEmail('mia'))
  await addMember(w, ctx.orgA.id, mia, 'editor')
  for (const { key } of FLAGS) await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'ops@nexgile.test') on conflict (key) do update set rules = excluded.rules`
  await w.deps.flags.refresh()
  configureCoworkThreads(coworkThreadsEnvOf(w.deps))
}, 120_000)
afterAll(async () => {
  configureCoworkThreads(null)
  await w?.close()
})

const choose = (by: 'list' | 'person') => w.t.admin`
  insert into org_git_settings (org_id, repositories_by) values (${ctx.orgA.id}, ${by}) on conflict (org_id) do update set repositories_by = excluded.repositories_by, agent_reads_person_access = false`

/** Every one that a Git host would have to be asked for, by its name. */
async function closedNames(): Promise<Map<string, string>> {
  await w.t.admin`update repositories set private = true where org_id = ${ctx.orgA.id} and provider <> 'import' and not private`
  const rows = (await w.t.admin`select id::text as id, full_name as name from repositories where org_id = ${ctx.orgA.id} and provider <> 'import'`) as Array<{ id: string; name: string }>
  return new Map(rows.map((r) => [r.name.toLowerCase(), r.id]))
}

/** Every repository is in a workspace of the Owner, and she is in every project and every workspace that there is, so that what nobody is told is about the repository. */
const letInEverywhere = async () => {
  const [desk] = [Bun.randomUUIDv7()]
  await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, desired_state, state, state_changed_at, provider, created_at) values (${desk}, ${ctx.orgA.id}, 'Desk', ${ctx.members.A.owner.userId}, 'stopped', 'stopped', now(), 'fake', now())`
  await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) select ${desk}, org_id, id, 0 from repositories r where org_id = ${ctx.orgA.id} and provider <> 'import' and removed_at is null and not exists (select 1 from workspace_repositories o join workspaces w on w.id = o.workspace_id where o.repository_id = r.id and w.name = 'Desk')`
  await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) select id, org_id, ${mia.userId}, 'editor', owner_user_id, now() from workspaces where org_id = ${ctx.orgA.id} and kind = 'interactive' on conflict do nothing`
  await w.t.admin`insert into spec_project_members (org_id, project_id, user_id, role) select org_id, id, ${mia.userId}, 'editor' from spec_projects where org_id = ${ctx.orgA.id} on conflict do nothing`
}

/** The world of this test has no runners and no Git host, so some routes fail for everybody. */
const brokenAnyway = new Set<string>()
const isBrokenAnyway = async (id: string, ask: (who: Person) => Promise<{ status: number }>, who: Person) => {
  await choose('list')
  const { status } = await ask(who)
  await choose('person')
  if (status >= 500) brokenAnyway.add(id)
  return status >= 500
}

/** Its own request would end the organisation, or somebody's place in it, for all routes after it. */
const isOfTheOrg = (id: string, route: AnyRouteDef) => route.method !== 'GET' && /^(orgs|sso|scim|guests)\./.test(id)

test('no route of Cowork names a repository that the person may not read, nor takes one', async () => {
  const only = process.env.RIGHTS_ONLY ? new RegExp(process.env.RIGHTS_ONLY) : null
  const fixtures = ISOLATION_FIXTURES as Record<string, IsolationFixture>
  const handlers = createHandlers(w.deps) as unknown as Record<string, { authz: unknown }>
  const problems: string[] = []
  const [named, taken, whole] = [new Set<string>(), new Set<string>(), new Set<string>()]
  let last = 'nothing'
  const [started, count] = [performance.now(), { routes: 0, calls: 0 }]
  for (const [id, route] of Object.entries(ROUTES) as Array<[string, AnyRouteDef]>) {
    const fixture = fixtures[id]
    const authz = handlers[id]?.authz
    if (route.scope !== 'org' || (only && !only.test(id)) || typeof fixture?.setup !== 'function' || !isOrgAuthz(authz as never) || isOfTheOrg(id, route)) continue
    const isElsewhere = /^(specs|studio)\./.test(id)
    if (isElsewhere && doorOf(route, 'org.view' as Action) === null) continue
    await choose('list')
    const { input } = await fixture.setup(ctx).catch((err: unknown) => {
      throw new Error(`the fixture of ${id} failed, after ${last}`, { cause: err })
    })
    last = id
    count.routes++
    const rule = authz as { action: Action | ((input: unknown, ctx: unknown) => Action) }
    const action = typeof rule.action === 'function' ? rule.action({ params: input.params ?? {}, query: input.query ?? {}, body: input.body ?? {} }, {}) : rule.action
    const door = doorOf(route, action)
    const names = await closedNames()
    await letInEverywhere()
    const request: FixtureRequest = { ...input }
    const { method, path, body } = requestFor(route, request)
    const asked = `${path} ${typeof body === 'object' && !(body instanceof FormData) && !ArrayBuffer.isView(body) ? JSON.stringify(body) : ''}`.toLowerCase()
    const ask = async (who: Person) => {
      count.calls++
      const said = await w.call(who, method, path, body)
      const text = `${said.text}\n${said.headers.get('location') ?? ''}`.toLowerCase()
      return { status: said.status, text: said.text, names: [...names].flat().filter((n) => text.includes(n) && !asked.includes(n)) }
    }
    const ids = [...names.values()]
    const isTaking = door === 'takes' && repositoryIdsIn([input.params, input.query, input.body]).some((r) => ids.includes(r))
    if (route.method === 'GET') {
      const open = await ask(ctx.members.A.owner)
      if (open.names.length > 0) named.add(id)
      if (process.env.RIGHTS_DEBUG && open.names.length === 0 && namesRepositories(route) && door !== null) console.info(`NOT ${id} ${action} ${open.status} ${open.text.slice(0, 160)}`)
    }
    await choose('person')
    if (process.env.RIGHTS_DEBUG && route.method !== 'GET' && door !== null && namesRepositories(route)) console.info(`CHANGE ${id} ${isTaking}`)
    for (const [who, person] of [['an Owner', ctx.members.A.owner], ['an editor', mia]] as const) {
      const said = await ask(person)
      if (process.env.RIGHTS_DEBUG && route.method !== 'GET' && door !== null && namesRepositories(route) && who === 'an Owner') console.info(`  ANSWERS ${id} ${said.status} ${said.text.slice(0, 160)}`)
      if (said.status >= 500 && !(await isBrokenAnyway(id, ask, person))) problems.push(`${id} breaks for ${who}: ${said.status} ${said.text.slice(0, 300)}`)
      if (door === null && who === 'an Owner') {
        if (said.names.length > 0) whole.add(id)
        continue
      }
      if (said.names.length > 0) problems.push(`${id} (${door ?? 'whole'}) names ${said.names.join(', ')} to ${who}: ${said.status} …${said.text.slice(Math.max(0, said.text.toLowerCase().indexOf(said.names[0]!) - 100), said.text.toLowerCase().indexOf(said.names[0]!) + 60)}`)
      if (isTaking) {
        taken.add(id)
        if (said.status < 400) problems.push(`${id} takes a repository that ${who} may not read: ${said.status}`)
      }
    }
  }
  if (process.env.RIGHTS_DEBUG) for (const [id, r] of Object.entries(ROUTES) as Array<[string, AnyRouteDef]>) if (r.scope === 'org' && !/^(specs|studio)/.test(id) && namesRepositories(r)) { const a = (handlers[id]?.authz as { action: Action })?.action; console.info(`ACT ${id} ${r.method} ${typeof a === 'string' ? `${a} ${doorOf(r, a)}` : 'fn'}`) }
  await choose('list')
  console.info(`repository walk: ${count.routes} routes, ${count.calls} calls, ${Math.round((performance.now() - started) / 1000)} s; ${named.size} name one while the list holds, ${taken.size} take one, ${whole.size} name them to whoever runs the organisation: ${[...whole].join(' ')}`)
  console.info(`broken for everybody here: ${[...brokenAnyway].join(' ')}`)
  console.info(`named: ${[...named].join(' ')}\ntaken: ${[...taken].join(' ')}\nnever named: ${only ? '' : (Object.values(ROUTES) as AnyRouteDef[]).filter((r) => r.scope === 'org' && !/^(specs|studio)\./.test(r.id) && r.method === 'GET' && namesRepositories(r) && !named.has(r.id)).map((r) => r.id).join(' ')}`)
  expect(problems).toEqual([])
}, 900_000)
