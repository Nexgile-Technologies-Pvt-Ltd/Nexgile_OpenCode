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

const choose = async (by: 'list' | 'person') => {
  await w.t.admin`
    insert into org_git_settings (org_id, repositories_by) values (${ctx.orgA.id}, ${by}) on conflict (org_id) do update set repositories_by = excluded.repositories_by, agent_reads_person_access = false`
  // as the page does it: with the list, every place that was closed is there again
  if (by === 'list') await w.deps.rights.settle(ctx.orgA.id)
}

/** Every one that a Git host would have to be asked for, by its name. */
async function closedNames(): Promise<Map<string, string>> {
  await w.t.admin`update repositories set private = true where org_id = ${ctx.orgA.id} and provider <> 'import' and not private`
  const rows = (await w.t.admin`select id::text as id, full_name as name from repositories where org_id = ${ctx.orgA.id} and provider <> 'import'`) as Array<{ id: string; name: string }>
  return new Map(rows.map((r) => [r.name.toLowerCase(), r.id]))
}

/** What a runner said of its workspace: it is there for who has a place in it, and a place is closed at once when a right is lost. */
const BY_PLACE: ReadonlySet<string> = new Set(['allWork.list'])

/** Every repository is in a workspace of the Owner, and she is in every project and every workspace that there is, so that what nobody is told is about the repository. */
const letInEverywhere = async () => {
  const [desk] = [Bun.randomUUIDv7()]
  await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, desired_state, state, state_changed_at, provider, created_at) values (${desk}, ${ctx.orgA.id}, 'Desk', ${ctx.members.A.owner.userId}, 'stopped', 'stopped', now(), 'fake', now())`
  await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) select ${desk}, org_id, id, 0 from repositories r where org_id = ${ctx.orgA.id} and provider <> 'import' and removed_at is null and not exists (select 1 from workspace_repositories o join workspaces w on w.id = o.workspace_id where o.repository_id = r.id and w.name = 'Desk')`
  await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) select id, org_id, ${mia.userId}, 'editor', owner_user_id, now() from workspaces where org_id = ${ctx.orgA.id} and kind = 'interactive' on conflict do nothing`
  await w.t.admin`insert into spec_project_members (org_id, project_id, user_id, role) select org_id, id, ${mia.userId}, 'editor' from spec_projects where org_id = ${ctx.orgA.id} on conflict do nothing`
}

/** A row that can be about a repository is about one. */
const nameOneEverywhere = async (names: ReadonlyMap<string, string>) => {
  const [repositoryId] = [...names.values()]
  const tables = (await w.t.admin`
    select c.table_name as name from information_schema.columns c join information_schema.columns o on o.table_schema = c.table_schema and o.table_name = c.table_name and o.column_name = 'org_id'
    where c.table_schema = 'public' and c.column_name = 'repository_id' and c.is_nullable = 'YES'`) as Array<{ name: string }>
  for (const { name } of tables) await w.t.admin`update ${w.t.admin(name)} set repository_id = ${repositoryId!} where org_id = ${ctx.orgA.id} and repository_id is null`.catch((err: unknown) => process.env.RIGHTS_DEBUG && console.info(`  STAYS ${name} ${String(err).slice(0, 160)}`))
}

const OF_A_BUILD = 'a build by its number and its commits, with the id of their repository; what it read and printed is for who may read all of them (environments-routes.integration.ts)'
const OF_A_SHARE = 'the chat is asked for first, with everything that its workspace works with (repository-rights-work.integration.ts)'
const NO_ANSWER = 'no answer with a name: an address of a page, or a file'
/**
 * What has a field for a repository and names none here, even when every record is about one. Each has its reason, so a new route that reads repositories is
 * seen: give its fixture a repository, or say here why it needs none.
 */
const NAMES_NONE: Readonly<Record<string, string>> = {
  'orgs.home.get': 'how many repositories there are is a number for whoever connects them; what waits and works comes from the places of the person',
  'git.callback': NO_ANSWER,
  'chatPrograms.installed': NO_ANSWER,
  'sourceSignIns.callback': NO_ANSWER,
  'skills.library.bundle': NO_ANSWER,
  'orgPlugins.bundle': NO_ANSWER,
  'ai.dictation.modelFile': NO_ANSWER,
  'me.gitIdentities.list': 'the accounts of the person, and how many repositories wait for one',
  'git.installations.list': 'the connections, and whether all or chosen repositories come with them',
  'git.settings.get': 'the rule, and the hosts that cannot say what a person may read (repository-rights.integration.ts)',
  'workspaces.access.list': 'names one only while a place is closed, and only to who may read it (repository-rights.integration.ts)',
  'companyMap.events': 'a stream that says which entry of the company map changed, and no repository',
  'companyMapFiles.get': 'the approved entries of the company map as an archive: an entry names its source, and no repository',
  'environments.builds.list': OF_A_BUILD,
  'environments.builds.get': OF_A_BUILD,
  'environments.compare': OF_A_BUILD,
  'sharedChats.list': 'the chats whose workspace the person may open (repository-rights-work.integration.ts)',
  'sharedChats.entries': OF_A_SHARE,
  'sharedChats.file': OF_A_SHARE,
  'chatMoves.content': 'what somebody packed of their own chat; its workspace is asked for first, and a closed one refuses',
  'security.packages.get': 'numbers, of the repositories that are open to the person',
  'tasks.read': 'a runner says it of its own workspace, and only to who has a place there (repository-rights-work.integration.ts)',
}

/** A packed file, in which this test cannot look for a name: where the person may read none of what is in it, there is no file. */
const PACKED = new Set(['security.packages.files'])

/** The world of this test has no runners and no Git host, so some routes fail for everybody. */
const brokenAnyway = new Map<string, string>()
const NO_KEYS = 'its fixture holds no value that this world could open: who may use it is asked before'
const NO_ADDRESSES = 'this world has no addresses for what runs in a workspace'
const BROKEN_HERE: Readonly<Record<string, string>> = {
  'git.connections.repositories.add': NO_KEYS,
  'git.signing.check': 'no GitHub answers here',
  'orgPlugins.fromRepository': 'no GitHub answers here',
  'specs.imports.create': 'no GitHub answers here',
  'chatPrograms.workstreams': 'no chat program answers here',
  'browserSignIns.share': NO_KEYS,
  'callbackHosts.add': NO_ADDRESSES,
  'callbackHosts.renew': NO_ADDRESSES,
  'callbackHosts.remove': NO_ADDRESSES,
  'threadDoors.set': NO_ADDRESSES,
  'previews.apps': NO_ADDRESSES,
  'webEditor.state': NO_ADDRESSES,
  'publications.ofCreation': NO_KEYS,
  'publications.list': NO_KEYS,
  'publications.get': NO_KEYS,
  'publications.update': NO_KEYS,
  'incidents.agents.test': NO_KEYS,
}
/**
 * One that is in the way of somebody's place, as whoever looks after the workspace hears of it without a right to read it: that there is one, by a number that says
 * nothing. They send the numbers back when they allow others (`AllowDialog.tsx`), so that what another Owner allowed is not lost. The name is looked for all the same.
 */
const UNNAMED = /\{"id":"[0-9a-f-]{36}","fullname":null\}/g
const isBrokenAnyway = async (id: string, ask: (who: Person) => Promise<{ status: number; text: string }>, who: Person) => {
  await choose('list')
  const { status, text } = await ask(who)
  await choose('person')
  if (status >= 500) brokenAnyway.set(id, text)
  return status >= 500
}

/** Its own request would end the organisation, or somebody's place in it, for all routes after it. */
const isOfTheOrg = (id: string, route: AnyRouteDef) => route.method !== 'GET' && /^(orgs|sso|scim|guests)\./.test(id)

test('no route of Cowork names a repository that the person may not read, nor takes one', async () => {
  const only = process.env.RIGHTS_ONLY ? new RegExp(process.env.RIGHTS_ONLY) : null
  const fixtures = ISOLATION_FIXTURES as Record<string, IsolationFixture>
  const handlers = createHandlers(w.deps) as unknown as Record<string, { authz: unknown }>
  const problems: string[] = []
  const [named, taken, whole, silent] = [new Set<string>(), new Set<string>(), new Set<string>(), new Set<string>()]
  let last = 'nothing'
  const [started, count] = [performance.now(), { routes: 0, calls: 0 }]
  const walk = async (id: string, route: AnyRouteDef, isAgain = false): Promise<void> => {
    const fixture = fixtures[id]
    const authz = handlers[id]?.authz
    // one that is of a person and not of one organisation: it says what there is in each of theirs
    const isOfPerson = route.scope === 'user' && route.method === 'GET' && namesRepositories(route)
    if ((route.scope !== 'org' && !isOfPerson) || (only && !only.test(id)) || typeof fixture?.setup !== 'function' || (!isOfPerson && !isOrgAuthz(authz as never)) || isOfTheOrg(id, route)) return
    const isElsewhere = /^(specs|studio)\./.test(id)
    if (isElsewhere && doorOf(route, 'org.view' as Action) === null) return
    await choose('list')
    const { input } = await fixture.setup(ctx).catch((err: unknown) => {
      throw new Error(`the fixture of ${id} failed, after ${last}`, { cause: err })
    })
    last = id
    count.routes++
    const rule = authz as { action: Action | ((input: unknown, ctx: unknown) => Action) }
    const action = isOfPerson ? null : typeof rule.action === 'function' ? rule.action({ params: input.params ?? {}, query: input.query ?? {}, body: input.body ?? {} }, {}) : rule.action
    const door = action === null ? 'shows' : doorOf(route, action)
    const names = await closedNames()
    if (isAgain) await nameOneEverywhere(names)
    await letInEverywhere()
    const request: FixtureRequest = { ...input }
    const { method, path, body } = requestFor(route, request)
    const asked = `${path} ${typeof body === 'object' && !(body instanceof FormData) && !ArrayBuffer.isView(body) ? JSON.stringify(body) : ''}`.toLowerCase()
    const ask = async (who: Person) => {
      count.calls++
      const said = await w.call(who, method, path, body)
      const answer = `${said.text}\n${said.headers.get('location') ?? ''}`.toLowerCase()
      const text = id === 'workspaces.access.list' ? answer.replaceAll(UNNAMED, '') : answer
      return { status: said.status, text: said.text, names: [...names].flat().filter((n) => text.includes(n) && !asked.includes(n)) }
    }
    const ids = [...names.values()]
    // the repository stands in the address: so the answer says nothing of it at all
    const isIn = (part: unknown) => repositoryIdsIn([part]).some((r) => ids.includes(r))
    const isAbout = route.method === 'GET' && isIn(input.params)
    let isRefused = route.method === 'GET' && (isIn(input.query) || PACKED.has(id))
    const isTaking = door === 'takes' && repositoryIdsIn([input.params, input.query, input.body]).some((r) => ids.includes(r))
    if (route.method === 'GET') {
      const open = await ask(ctx.members.A.owner)
      if (open.status >= 500 && id in BROKEN_HERE) return void brokenAnyway.set(id, open.text)
      if (open.names.length > 0) named.add(id)
      else if (door !== null && namesRepositories(route)) silent.add(id)
      if (process.env.RIGHTS_DEBUG && open.names.length === 0 && namesRepositories(route) && door !== null) console.info(`NOT ${id} ${action} ${open.status} ${open.text.slice(0, 900)}`)
    }
    await choose('person')
    if (BY_PLACE.has(id)) await w.deps.rights.settle(ctx.orgA.id)
    if (process.env.RIGHTS_DEBUG && route.method !== 'GET' && door !== null && namesRepositories(route)) console.info(`CHANGE ${id} ${isTaking}`)
    for (const [who, person] of [['an Owner', ctx.members.A.owner], ['an editor', mia]] as const) {
      const said = await ask(person)
      if (process.env.RIGHTS_DEBUG && route.method !== 'GET' && door !== null && namesRepositories(route) && who === 'an Owner') console.info(`  ANSWERS ${id} ${said.status} ${said.text.slice(0, 160)}`)
      if (process.env.RIGHTS_DEBUG && route.method === 'GET' && namesRepositories(route) && !named.has(id)) console.info(`  THEN ${id} ${who} ${said.status} ${said.text.slice(0, 200)}`)
      if (said.status >= 500 && !(await isBrokenAnyway(id, ask, person))) problems.push(`${id} breaks for ${who}: ${said.status} ${said.text.slice(0, 300)}`)
      if (door === null && who === 'an Owner') {
        if (said.names.length > 0) whole.add(id)
        continue
      }
      if (said.names.length > 0) problems.push(`${id} (${door ?? 'whole'}) names ${said.names.join(', ')} to ${who}: ${said.status} …${said.text.slice(Math.max(0, said.text.toLowerCase().indexOf(said.names[0]!) - 100), said.text.toLowerCase().indexOf(said.names[0]!) + 60)}`)
      isRefused &&= said.status >= 400
      if (isAbout && door !== null) {
        silent.delete(id)
        if (said.status < 400) problems.push(`${id} answers ${who} about a repository that they may not read: ${said.status}`)
      }
      if (isTaking) {
        taken.add(id)
        if (said.status < 400) problems.push(`${id} takes a repository that ${who} may not read: ${said.status}`)
      }
    }
    if (isRefused) silent.delete(id)
  }
  for (const [id, route] of Object.entries(ROUTES) as Array<[string, AnyRouteDef]>) await walk(id, route)
  // now with everything that the others left there, and a repository wherever one can stand
  for (const id of [...silent]) await walk(id, (ROUTES as Record<string, AnyRouteDef>)[id]!, true)
  for (const id of named) silent.delete(id)
  if (process.env.RIGHTS_DEBUG) for (const [id, r] of Object.entries(ROUTES) as Array<[string, AnyRouteDef]>) if (r.scope === 'org' && !/^(specs|studio)/.test(id) && namesRepositories(r)) { const a = (handlers[id]?.authz as { action: Action })?.action; console.info(`ACT ${id} ${r.method} ${typeof a === 'string' ? `${a} ${doorOf(r, a)}` : 'fn'}`) }
  if (process.env.RIGHTS_DEBUG) for (const [id, text] of brokenAnyway) console.info(`BROKEN ${id} ${text.slice(0, 300)}`)
  await choose('list')
  console.info(`repository walk: ${count.routes} routes, ${count.calls} calls, ${Math.round((performance.now() - started) / 1000)} s; ${named.size} name one while the list holds, ${taken.size} take one, ${whole.size} name them to whoever runs the organisation: ${[...whole].join(' ')}`)
  console.info(`broken for everybody here: ${[...brokenAnyway.keys()].join(' ')}`)
  console.info(`named: ${[...named].join(' ')}\ntaken: ${[...taken].join(' ')}\nsilent: ${[...silent].join(' ')}`)
  expect(problems).toEqual([])
  if (only) return
  // each of them has a reason, and none that names one is excused
  expect([...silent].filter((id) => !(id in NAMES_NONE))).toEqual([])
  expect(Object.keys(NAMES_NONE).filter((id) => !silent.has(id))).toEqual([])
  expect([...brokenAnyway.keys()].filter((id) => !(id in BROKEN_HERE))).toEqual([])
}, 900_000)
