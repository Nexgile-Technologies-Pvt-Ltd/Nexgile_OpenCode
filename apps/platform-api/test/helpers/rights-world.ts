/**
 * CTL-5 (#2385): an organisation whose repositories are at a made-up GitHub, GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data Center, and people who may
 * read some of them there. At each host there is a repository that Olivia and Rita may read (`main`), and one that only Rita may (`pay`); Max is known to some of
 * the hosts and may read nothing. The workspaces here are rows: no runner starts.
 */
import type { MyRepositoryRights } from '@nexgile/platform-client'
import { registerPersonGitHooks } from '../../src/modules/git/person/jobs.ts'
import { sweepOrganisation } from '../../src/modules/repository-rights/jobs.ts'
import type { RepositoryRights } from '../../src/modules/repository-rights/service.ts'
import { githubWorld, testFixtures, type GitHubWorld } from './github-world.ts'
import { peopleServers, SERVER_NAMES, type PeopleServer, type PeopleServers, type ServerName } from './people-servers.ts'
import { addMember, BASE, uniqueEmail, type Answer, type OrgRef, type Person, type WorldApp } from './two-orgs.ts'

export type HostName = 'GitHub' | ServerName
export const HOST_NAMES: readonly HostName[] = ['GitHub', ...SERVER_NAMES]
export const ACCOUNTS = '/api/v1/me/git-identities/accounts'

interface Host {
  name: HostName
  provider: string
  baseUrl: string
  /** Our ids. */
  main: string
  pay: string
  mainName: string
  payName: string
  installationId: string
}

export interface RightsWorld {
  g: GitHubWorld
  s: PeopleServers
  app: WorldApp
  rights: RepositoryRights
  org: OrgRef
  /** `adam` is an Admin; `olivia` and `rita` are editors, `max` is a viewer. */
  people: Record<'owner' | 'adam' | 'olivia' | 'rita' | 'max', Person>
  hosts: Record<HostName, Host>
  call(who: Person | null, method: string, path: string, body?: unknown): Promise<Answer>
  choose(by: 'list' | 'person', who?: Person): Promise<Answer>
  flag(isOn: boolean): Promise<void>
  /** Links an account as `login` (by default the one that the person has there). */
  link(who: Person, host: HostName, login?: string): Promise<void>
  unlink(who: Person, host: HostName): Promise<void>
  /** Which of these they may read, and why not. */
  access(who: Person, ids: readonly string[], asked?: 'soon' | 'now' | 'again'): Promise<{ readable: string[]; no: Record<string, string> }>
  mine(who: Person, isAgain?: boolean): Promise<MyRepositoryRights>
  /** Another private repository of the organisation at a host, as the connection would bring it. */
  repository(host: HostName, hostId: string, fullName: string, o?: { private?: boolean }): Promise<string>
  /** A workspace of `owner` with these repositories, and more people on its list. */
  workspace(owner: Person, repositoryIds: readonly string[], people?: ReadonlyArray<[Person, 'editor' | 'viewer']>): Promise<string>
  /** Who is on the list of a workspace, and whose place is closed: `['olivia owner', 'rita closed:no_access']`. */
  placesOf(workspaceId: string): Promise<string[]>
  sweep(): Promise<{ asked: number; held: number; back: number }>
  /** Everything of a test before is forgotten. */
  reset(): Promise<void>
  /** GitHub: what somebody may do with a repository there. */
  role(login: string, fullName: string, role: 'none' | 'read' | 'write'): Promise<void>
  close(): Promise<void>
}

/** The login of a person at a host; null: they have none there. */
const LOGINS: Record<'olivia' | 'rita', Record<HostName, string>> = {
  olivia: { GitHub: 'octo-owner', GitLab: 'olivia.m', 'Azure DevOps': 'olivia@contoso.test', 'Bitbucket Cloud': 'olivia', 'Bitbucket Data Center': 'olivia' },
  rita: { GitHub: 'octo-rita', GitLab: 'rita', 'Azure DevOps': 'rita@contoso.test', 'Bitbucket Cloud': 'rita', 'Bitbucket Data Center': 'rita' },
}

export async function rightsWorld(): Promise<RightsWorld> {
  const fixtures = testFixtures()
  fixtures.users.push({ login: 'octo-rita', id: 5003, name: 'Rita', email: 'rita@octo.test' }, { login: 'octo-max', id: 5004, name: 'Max', email: 'max@octo.test' })
  for (const i of fixtures.installations) if (i.id !== 43) i.users = ['octo-owner', 'octo-rita']
  const g = await githubWorld({ fixtures })
  const { w, org } = g
  const s = await peopleServers(w, `${BASE}/api/v1/git/people/callback`)
  const app = w.app({ deps: { git: w.deps.git, gitTokens: s.gitTokens } })
  const { rights, personGit } = app.deps
  const removeHooks = registerPersonGitHooks(personGit)
  const admin = w.t.admin
  const person = async (name: string, role: 'admin' | 'editor' | 'viewer') => {
    const p = await w.signIn(uniqueEmail(name, 'octo.test'))
    await addMember(w, org.id, p, role)
    return p
  }
  const people = { owner: g.members.owner, adam: await person('adam', 'admin'), olivia: await person('olivia', 'editor'), rita: await person('rita', 'editor'), max: await person('max', 'viewer') }

  const call = (who: Person | null, method: string, path: string, body?: unknown) => app.call(who, method, path, body)
  const ok = async (what: string, asked: Promise<Answer>, status = 200) => {
    const res = await asked
    if (res.status !== status) throw new Error(`${what} answered ${res.status} ${res.text}`)
    return res
  }
  const repository = async (host: HostName, hostId: string, fullName: string, o: { private?: boolean } = {}) => {
    const { installationId, provider } = hosts[host]
    const id = Bun.randomUUIDv7()
    await admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, archived, html_url, clone_url, synced_at)
      select ${id}, org_id, installation_id, provider, ${provider === 'github' ? hostId : `${hostId}@${installationId}`}, ${fullName}, 'main', ${o.private ?? true}, false, html_url, clone_url, synced_at from repositories where installation_id = ${installationId} limit 1`
    return id
  }
  const hosts = {} as Record<HostName, Host>

  await g.install(people.adam, org.id)
  await g.until(10_000, async () => ((await admin`select 1 from repositories where org_id = ${org.id} and removed_at is null`) as unknown[]).length === 3, 'the 3 repositories at GitHub')
  const atGitHub = (await admin`select id, full_name, installation_id from repositories where org_id = ${org.id}`) as Array<{ id: string; full_name: string; installation_id: string }>
  const named = (name: string) => atGitHub.find((r) => r.full_name === name)!
  hosts.GitHub = { name: 'GitHub', provider: 'github', baseUrl: g.fake.webUrl, main: named('octo-org/alpha').id, pay: named('octo-org/gamma').id, mainName: 'octo-org/alpha', payName: 'octo-org/gamma', installationId: named('octo-org/alpha').installation_id }
  const role: RightsWorld['role'] = async (login, fullName, r) => {
    const res = await fetch(`${g.fake.apiUrl}/_dev/repos/${fullName}/collaborators`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login, role: r }) })
    if (!res.ok) throw new Error(`the role answered ${res.status}`)
  }

  // the second repository at each of the others, for Rita alone
  s.gitlab.addProject({ id: 71, path: 'pay', groupId: 7 })
  s.gitlab.people.all.get('rita')!.roles.set(71, 'reporter')
  // a Guest sees that there is a project, and not its code
  s.gitlab.people.all.get('olivia.m')!.roles.set(71, 'guest')
  const azurePay = s.azure.organisation('contoso').repository('Fabrikam Fiber', 'Pay')
  azurePay.denyRead.add('olivia@contoso.test')
  const cloudPay = s.cloud.workspace('contoso').repository('pay', { project: 'SHOP' })
  s.cloud.signedIn.get('olivia')!.without.add('contoso/pay')
  const serverPay = s.dataCenter.repository('LEDGER/pay', { mainBranch: 'trunk' })
  s.dataCenter.without.add('olivia LEDGER/pay')
  const pays: Record<ServerName, [hostId: string, fullName: string]> = {
    GitLab: ['71', 'shop/web/pay'], 'Azure DevOps': [azurePay.id, 'contoso/Fabrikam Fiber/Pay'], 'Bitbucket Cloud': [cloudPay.id, 'contoso/pay'], 'Bitbucket Data Center': [String(serverPay.id), 'LEDGER/pay'],
  }
  for (const name of SERVER_NAMES) {
    const at: PeopleServer = s.all[name]
    const made = await s.connect(app, people.adam, org.id, name)
    await ok(`the sign-in at ${name}`, call(people.adam, 'PUT', `/api/v1/orgs/${org.id}/git/sign-ins`, { baseUrl: at.baseUrl, ...at.application }))
    const [hostId, payName] = pays[name]
    hosts[name] = { name, provider: at.provider, baseUrl: at.baseUrl, main: made.repositoryId, pay: '', mainName: at.fullName, payName, installationId: made.installationId }
    const [there] = (await admin`select id from repositories where org_id = ${org.id} and installation_id = ${made.installationId} and full_name = ${payName}`) as Array<{ id: string }>
    hosts[name].pay = there?.id ?? (await repository(name, hostId, payName))
  }
  // the host asks for nobody's account where everything is public
  await admin`update repositories set private = true where org_id = ${org.id} and full_name <> 'octo-org/beta'`

  const nameOf = (id: string) => Object.entries(people).find(([, p]) => p.userId === id)?.[0] ?? id
  const accountsOf = async (who: Person) => (await admin`select id, base_url from person_git_accounts where org_id = ${org.id} and user_id = ${who.userId}`) as Array<{ id: string; base_url: string }>

  const world: RightsWorld = {
    g, s, app, rights, org, people, hosts, call, repository, role,
    choose: (by, who = people.adam) => call(who, 'PUT', `/api/v1/orgs/${org.id}/git/settings`, { repositories: { by } }),
    async flag(isOn) {
      await admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.repository_rights', ${{ enabled: isOn, percent: 100 }}::jsonb, now(), 'ops@nexgile.test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
      await app.deps.flags.refresh()
    },
    async link(who, host, login = LOGINS[nameOf(who.userId) as 'olivia' | 'rita']?.[host]) {
      const { baseUrl } = hosts[host]
      const page = new URL((await ok('the link', call(who, 'POST', ACCOUNTS, { orgId: org.id, baseUrl }))).body.url as string)
      page.searchParams.set('login', login)
      const allowed = await (host === 'GitHub' ? fetch : s.net.fetch)(page.toString(), { redirect: 'manual' })
      const back = allowed.headers.get('location')
      if (!back) throw new Error(`the page of ${host} answered ${allowed.status} ${await allowed.text()}`)
      const end = await app.fetch(back, { headers: { cookie: who.cookie }, redirect: 'manual' })
      if (!end.headers.get('location')?.includes('linked=')) throw new Error(`${host} linked nothing: ${end.status} ${end.headers.get('location')}`)
      await rights.settled()
    },
    async unlink(who, host) {
      const row = (await accountsOf(who)).find((a) => a.base_url === hosts[host].baseUrl)!
      await ok('the unlink', call(who, 'DELETE', `${ACCOUNTS}/${org.id}/${row.id}`), 204)
    },
    async access(who, ids, asked = 'soon') {
      const { readable, notReadable } = await rights.access({ orgId: org.id, userId: who.userId }, ids, asked)
      return { readable, no: Object.fromEntries(notReadable.map((r) => [r.fullName, r.why])) }
    },
    mine: async (who, isAgain = false) => (await ok('my rights', call(who, isAgain ? 'POST' : 'GET', `/api/v1/orgs/${org.id}/git/my-rights${isAgain ? '/look' : ''}`))).body,
    async workspace(owner, repositoryIds, more = []) {
      const id = Bun.randomUUIDv7()
      const at = new Date(w.clock.now)
      await admin`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at) values (${id}, ${org.id}, ${`ws-${id.slice(-6)}`}, ${owner.userId}, 'interactive', 'stopped', 'stopped', ${at}, 'stub', ${at})`
      for (const [who, r] of [[owner, 'owner'], ...more] as const) await admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${org.id}, ${who.userId}, ${r}, ${owner.userId}, ${at})`
      for (const [position, repositoryId] of repositoryIds.entries()) await admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${org.id}, ${repositoryId}, ${position})`
      return id
    },
    async placesOf(workspaceId) {
      const rows = (await admin`
        select user_id, role as what from workspace_access where workspace_id = ${workspaceId} union all select user_id, 'closed:' || why from workspace_access_held where workspace_id = ${workspaceId}`) as Array<{ user_id: string; what: string }>
      return rows.map((r) => `${nameOf(r.user_id)} ${r.what}`).sort()
    },
    sweep: () => sweepOrganisation(w.t.db, rights, org.id, () => new Date(w.clock.now)),
    async reset() {
      await rights.settled()
      await personGit.settled()
      await world.flag(true)
      for (const table of ['workspaces', 'person_git_accounts', 'repository_rights', 'repository_rights_looks', 'org_git_settings']) await admin.unsafe(`delete from ${table} where org_id = '${org.id}'`)
      await admin`delete from user_git_identities`
      await admin`delete from notifications where type = 'git.account_needed'`
      for (const [login, name, r] of [['octo-owner', 'octo-org/alpha', 'write'], ['octo-rita', 'octo-org/alpha', 'read'], ['octo-owner', 'octo-org/gamma', 'none'], ['octo-rita', 'octo-org/gamma', 'read']] as const) await role(login, name, r)
      // ten links in ten minutes for each person
      w.clock.now += 61 * 60_000
    },
    async close() {
      removeHooks()
      await rights.settled()
      await personGit.settled()
      await s.stop()
      await g.close()
    },
  }
  return world
}
