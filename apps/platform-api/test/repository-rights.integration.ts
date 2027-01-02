/**
 * CTL-5 (#2385) on PostgreSQL and five made-up Git hosts: which repositories each host says that a person may read, how long an answer holds, what the person
 * is told, and who loses and gets back a workspace (src/modules/repository-rights/, docs/cloud/repository-rights.md).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AllowedRepositories, ClosedPlacesPage, MyRepositoryRights, OrgGitSettings } from '@nexgile/platform-client'
import { type JobContext, JobRegistry } from '../src/jobs/registry.ts'
import { registerRepositoryRightsJobs, REPOSITORY_RIGHTS_JOB } from '../src/modules/repository-rights/jobs.ts'
import { personalRights } from '../src/modules/repository-rights/privacy.ts'
import { WORKSPACE_ACCESS_CHANNEL } from '../src/modules/runners/access.ts'
import { writeAnswer } from '../src/modules/repository-rights/store.ts'
import type { ExportPartContext } from '../src/privacy/index.ts'
import { callWith, mintToken } from './helpers/api-tokens.ts'
import { HOST_NAMES, rightsWorld, type HostName, type RightsWorld } from './helpers/rights-world.ts'
import type { Person } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)
const MINUTE = 60_000

let x: RightsWorld
let p: RightsWorld['people']
beforeAll(async () => {
  x = await rightsWorld()
  p = x.people
}, 120_000)
afterAll(() => x?.close())
beforeEach(() => x.reset())

const byPerson = async () => expect((await x.choose('person')).status).toBe(200)
const linkAll = async (who: Person) => {
  for (const host of HOST_NAMES) await x.link(who, host)
}
const later = (minutes: number) => void (x.g.w.clock.now += minutes * MINUTE)

describe('what a host says', () => {
  for (const name of HOST_NAMES) {
    test(`${name}: each person reads what their own account may, asked for one repository as for the whole list`, async () => {
      await byPerson()
      const { main, pay, mainName, payName } = x.hosts[name]
      const notLinked = { [mainName]: 'not_linked', [payName]: 'not_linked' }
      expect(await x.access(p.olivia, [main, pay])).toEqual({ readable: [], no: notLinked })
      await x.link(p.olivia, name)
      await x.link(p.rita, name)
      // a few are asked for one by one
      expect(await x.access(p.olivia, [main, pay], 'again')).toEqual({ readable: [main], no: { [payName]: 'no_access' } })
      expect(await x.access(p.rita, [pay, main], 'again')).toEqual({ readable: [pay, main], no: {} })
      // and the whole list says the same
      await x.g.w.t.admin`delete from repository_rights`
      await x.g.w.t.admin`delete from repository_rights_looks`
      const whole = async (who: Person) => {
        await x.rights.look({ orgId: x.org.id, userId: who.userId }, null, 'again')
        return (await x.g.w.t.admin`select repository_id::text as id from repository_rights where org_id = ${x.org.id} and user_id = ${who.userId} and can_read`) as Array<{ id: string }>
      }
      expect((await whole(p.olivia)).map((r) => r.id)).toEqual([main])
      expect((await whole(p.rita)).map((r) => r.id).sort()).toEqual([main, pay].sort())
      expect(await x.access(p.olivia, [main, pay])).toEqual({ readable: [main], no: { [payName]: 'no_access' } })
      // nobody else learns anything from what was asked for them
      expect(await x.access(p.max, [main, pay])).toEqual({ readable: [], no: notLinked })
    })
  }
})

describe('the setting', () => {
  test('is the list for everybody at first; an Admin chooses the rights of each person, and everybody else is refused', async () => {
    const at = `/api/v1/orgs/${x.org.id}/git/settings`
    const read = async (who: Person) => OrgGitSettings.parse((await x.call(who, 'GET', at)).body).repositories
    expect(await read(p.adam)).toEqual({ by: 'list', closedWorkspaces: 0, people: { linked: 0, total: 8 }, silent: [] })
    expect(await read(p.olivia)).toEqual({ by: 'list', closedWorkspaces: null, people: null, silent: null })
    for (const who of [p.olivia, p.max]) expect((await x.choose('person', who)).status).toBe(403)
    const res = await x.choose('person')
    expect([res.status, res.body.repositories.by]).toEqual([200, 'person'])
    expect((await read(p.olivia))!.by).toBe('person')
    expect(MyRepositoryRights.parse(await x.mine(p.olivia)).by).toBe('person')
  })
})

/** How often a host was asked for the rights of somebody since the last call. */
let seen = 0
const asks = async () => {
  await x.rights.settled()
  const all = x.app.logs().filter((l) => l.event === 'repository_rights.read').length
  const now = all - seen
  seen = all
  return now
}
const at = (name: HostName) => x.hosts[name]
/** GitLab does not answer until the function that this gives is called. */
const away = (host = 'git.contoso.test') => {
  const port = x.s.net.portOf(host)!
  x.s.net.route(host, { addresses: ['93.184.216.34'] })
  return () => x.s.net.route(host, { addresses: ['93.184.216.34'], port })
}

describe('how long an answer holds', () => {
  beforeEach(async () => {
    await byPerson()
    await x.link(p.olivia, 'GitLab')
    await x.rights.settled()
    await asks()
  })
  const ids = () => [at('GitLab').main, at('GitLab').pay]
  const no = { 'shop/web/pay': 'no_access' }

  test('ten minutes on a page, then the old answer is shown and the host asked behind it; a minute at a door', async () => {
    expect((await x.access(p.olivia, ids())).readable).toEqual([at('GitLab').main])
    expect(await asks()).toBe(1)
    later(9)
    await x.access(p.olivia, ids())
    expect(await asks()).toBe(0)
    later(2)
    x.s.gitlab.people.all.get('olivia.m')!.roles.set(71, 'reporter')
    try {
      expect(await x.access(p.olivia, ids())).toEqual({ readable: [at('GitLab').main], no })
      expect(await asks()).toBe(1)
      expect((await x.access(p.olivia, ids())).readable).toEqual(ids())
      await x.access(p.olivia, ids(), 'now')
      expect(await asks()).toBe(0)
      later(2)
      x.s.gitlab.people.all.get('olivia.m')!.roles.set(71, 'guest')
      expect(await x.access(p.olivia, ids(), 'now')).toEqual({ readable: [at('GitLab').main], no })
      expect(await asks()).toBe(1)
    } finally {
      x.s.gitlab.people.all.get('olivia.m')!.roles.set(71, 'guest')
    }
  })

  test('while the host is away its last answer holds for an hour; then everything there is closed, and open again with its next answer', async () => {
    await x.access(p.olivia, ids())
    const back = away()
    try {
      later(50)
      expect(await x.access(p.olivia, ids(), 'now')).toEqual({ readable: [at('GitLab').main], no })
      later(11)
      expect(await x.access(p.olivia, ids(), 'now')).toEqual({ readable: [], no: { 'shop/web/orders': 'away', 'shop/web/pay': 'away' } })
      expect((await x.mine(p.olivia)).places).toContainEqual({ why: 'away', provider: 'gitlab', baseUrl: at('GitLab').baseUrl, host: 'git.contoso.test/gitlab' })
      await asks()
      // a host that is away is left alone for a moment, unless the person presses the button
      await x.access(p.olivia, ids())
      expect(await asks()).toBe(0)
    } finally {
      back()
    }
    expect((await x.mine(p.olivia, true)).places.map((c) => c.why)).not.toContain('away')
    expect(await x.access(p.olivia, ids())).toEqual({ readable: [at('GitLab').main], no })
  })

  test('two who ask at the same moment ask the host once', async () => {
    await Promise.all(Array.from({ length: 8 }, () => x.access(p.olivia, ids())))
    expect(await asks()).toBe(1)
    await Promise.all([x.mine(p.olivia, true), x.mine(p.olivia, true)])
    // GitLab once, and the four others, where nothing is linked, once each
    expect(await asks()).toBe(5)
  })

  test('a repository that was connected after the last list is asked for at once', async () => {
    const limit = async () => {
      const limited = (await x.rights.limitOf(x.org.id, p.olivia.userId))!
      return (await x.g.w.t.db.withOrg(x.org.id, (tx) => tx.named('test.list')<{ name: string }>`select r.full_name as name from repositories r where r.org_id = ${tx.orgId} and r.provider = 'gitlab' and ${limited.mayRead(tx)} order by 1`)).map((r) => r.name)
    }
    expect(await limit()).toEqual(['shop/web/orders'])
    x.s.gitlab.addProject({ id: 72, path: 'plans', groupId: 7 })
    x.s.gitlab.people.all.get('olivia.m')!.roles.set(72, 'reporter')
    const id = await x.repository('GitLab', '72', 'shop/web/plans')
    const connected = Bun.randomUUIDv7('hex', x.g.w.clock.now + MINUTE)
    try {
      // our ids carry the time; the list is a minute old, which on a page is new
      later(1)
      await x.g.w.t.admin`update repositories set id = ${connected} where id = ${id}`
      expect(await limit()).toEqual(['shop/web/orders', 'shop/web/plans'])
    } finally {
      await x.g.w.t.admin`delete from repositories where id in (${id}, ${connected})`
    }
  })
})

describe('a person and their account', () => {
  test('whoever unlinks it, or links another one, has what that one may read, in the same moment', async () => {
    await byPerson()
    const { main, pay } = at('GitLab')
    await x.link(p.rita, 'GitLab')
    expect((await x.access(p.rita, [main, pay])).readable).toEqual([main, pay])
    const workspace = await x.workspace(p.olivia, [pay], [[p.rita, 'editor']])
    await x.unlink(p.rita, 'GitLab')
    expect(await x.placesOf(workspace)).toEqual(['olivia owner', 'rita closed:not_linked'])
    expect((await x.access(p.rita, [main, pay])).no).toEqual({ 'shop/web/orders': 'not_linked', 'shop/web/pay': 'not_linked' })
    await x.link(p.rita, 'GitLab')
    expect((await x.access(p.rita, [main, pay])).readable).toEqual([main, pay])
    expect(await x.placesOf(workspace)).toEqual(['olivia owner', 'rita editor'])
    // the account of somebody else at the host, which may not read it
    await x.link(p.rita, 'GitLab', 'olivia.m')
    expect(await x.access(p.rita, [main, pay])).toEqual({ readable: [main], no: { 'shop/web/pay': 'no_access' } })
    expect(await x.placesOf(workspace)).toEqual(['olivia owner', 'rita closed:no_access'])
  })

  test('an access that ended, or a host that wants its own sign-in first, closes everything there and says which of them', async () => {
    await byPerson()
    const { main } = at('GitLab')
    await x.link(p.olivia, 'GitLab')
    expect((await x.access(p.olivia, [main])).readable).toEqual([main])
    x.s.gitlab.people.oauth.endAll('olivia.m')
    later(2)
    expect((await x.access(p.olivia, [main], 'now')).no).toEqual({ 'shop/web/orders': 'ended' })
    expect((await x.mine(p.olivia)).places.find((c) => c.provider === 'gitlab')?.why).toBe('ended')
    // ... also where the account is used for something else
    expect((await x.g.w.t.admin`select state from person_git_accounts where org_id = ${x.org.id} and user_id = ${p.olivia.userId}`).map((a: { state: string }) => a.state)).toEqual(['ended'])
    const [told] = (await x.g.w.t.admin`select payload from notifications where type = 'git.account_needed' and user_id = ${p.olivia.userId} and payload ->> 'why' = 'ended'`) as Array<{ payload: object }>
    expect(told?.payload).toEqual({ why: 'ended', host: 'git.contoso.test/gitlab', rights: true })

    await x.link(p.olivia, 'GitHub')
    const { main: alpha } = at('GitHub')
    expect((await x.access(p.olivia, [alpha])).readable).toEqual([alpha])
    await Bun.sleep(5)
    const saml = (enforced: boolean) => fetch(`${x.g.fake.apiUrl}/_dev/accounts/octo-org/saml`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enforced }) })
    await saml(true)
    try {
      later(2)
      expect((await x.access(p.olivia, [alpha], 'now')).no).toEqual({ 'octo-org/alpha': 'sso' })
      expect((await x.g.w.t.admin`select state from person_git_accounts where org_id = ${x.org.id} and user_id = ${p.olivia.userId} and provider = 'github'`).map((a: { state: string }) => a.state)).toEqual(['sso'])
      await Bun.sleep(5)
      await x.link(p.olivia, 'GitHub')
      expect((await x.access(p.olivia, [alpha], 'now')).readable).toEqual([alpha])
    } finally {
      await saml(false)
    }
  })

  test('the GitHub account that somebody linked for what agents read is enough there, and one that takes its place is asked anew', async () => {
    await byPerson()
    const { main, pay } = at('GitHub')
    const brn4 = (id: number, login: string) => x.g.w.t.admin`
      insert into user_git_identities (user_id, provider, host_user_id, login) values (${p.max.userId}, 'github', ${id}, ${login}) on conflict (user_id, provider) do update set host_user_id = excluded.host_user_id, login = excluded.login`
    await brn4(5003, 'octo-rita')
    expect((await x.access(p.max, [main, pay])).readable).toEqual([main, pay])
    await brn4(5001, 'octo-owner')
    await x.rights.loginLinked(p.max.userId, true)
    expect(await x.access(p.max, [main, pay])).toEqual({ readable: [main], no: { 'octo-org/gamma': 'no_access' } })
    await x.g.w.t.admin`delete from user_git_identities`
    await x.rights.loginLinked(p.max.userId, true)
    expect((await x.access(p.max, [main])).no).toEqual({ 'octo-org/alpha': 'not_linked' })
  })

  test('one GitHub account that suspended or removed the App closes what is there, and not what the person may read at the others', async () => {
    await byPerson()
    const { main } = at('GitHub')
    const [installation, vault] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const db = x.g.w.t.admin
    await db`insert into user_git_identities (user_id, provider, host_user_id, login) values (${p.max.userId}, 'github', 5003, 'octo-rita') on conflict (user_id, provider) do update set host_user_id = excluded.host_user_id, login = excluded.login`
    // the number is of no installation at the made-up GitHub, which answers that it is not there
    await db`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
      values (${installation}, ${x.org.id}, 'github', '987654321', 'octo-vault', 'organization', 'selected', now(), now())`
    await db`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${vault}, ${x.org.id}, ${installation}, 'github', '987654322', 'octo-vault/prices', 'main', true, 'https://github.com/octo-vault/prices', 'https://github.com/octo-vault/prices.git', now())`
    try {
      for (const [how, set] of [
        ['suspended', db`suspended_at = now()`], ['with fewer rights', db`suspended_at = null`], ['removed without a word', db`permissions = '{"metadata":"read","members":"read"}'::jsonb`],
      ] as const) {
        await db`update git_installations set ${set} where id = ${installation}`
        await x.rights.loginLinked(p.max.userId, true)
        expect([how, await x.access(p.max, [main, vault])]).toEqual([how, { readable: [main], no: { 'octo-vault/prices': 'no_access' } }])
      }
    } finally {
      await db`delete from repositories where id = ${vault}`
      await db`delete from git_installations where id = ${installation}`
      await db`delete from user_git_identities`
      await x.rights.loginLinked(p.max.userId, true)
    }
  })

  test('an answer for another account takes the place of everything that the account before could read', async () => {
    const { main, pay, baseUrl } = at('GitLab')
    const answer = (account: string, readable: string) => x.g.w.t.db.withOrg(x.org.id, (tx) => writeAnswer(tx, { userId: p.olivia.userId, baseUrl, account, at: new Date(x.g.w.clock.now), asked: [readable], readable: new Set([readable]), isWhole: false }))
    const open = async () => (await x.g.w.t.admin`select repository_id as id from repository_rights where org_id = ${x.org.id} and user_id = ${p.olivia.userId} and can_read`).map((r: { id: string }) => r.id).sort()
    await answer('first', main)
    await answer('first', pay)
    expect(await open()).toEqual([main, pay].sort())
    await answer('second', pay)
    expect(await open()).toEqual([pay])
  })

  test('an answer that comes back for an account that was unlinked meanwhile is thrown away', async () => {
    await byPerson()
    const { main } = at('GitLab')
    await x.link(p.olivia, 'GitLab')
    x.s.gitlab.set({ latencyMs: 300 })
    const before = x.s.net.calls.length
    try {
      const asked = x.access(p.olivia, [main], 'again')
      await x.g.until(5000, async () => x.s.net.calls.slice(before).some((u) => u.endsWith('/api/graphql')), 'the question to GitLab')
      await x.unlink(p.olivia, 'GitLab')
      expect(await asked).toEqual({ readable: [], no: { 'shop/web/orders': 'not_linked' } })
    } finally {
      x.s.gitlab.set({ latencyMs: 0 })
    }
  })
})

const audits = async (action: string, workspaceId: string) => (await x.g.w.t.admin`select actor_type as actor, actor_id as by, details from audit_events where org_id = ${x.org.id} and action = ${action} and target_id = ${workspaceId} order by occurred_at, id`) as Array<{ actor: string; by: string; details: Record<string, unknown> }>
const allow = (who: Person, workspaceId: string, of: Person, repositoryIds: readonly string[]) => x.call(who, 'PUT', `/api/v1/orgs/${x.org.id}/workspaces/${workspaceId}/access/${of.userId}/repositories`, { repositoryIds })
const allowed = async (workspaceId: string, of: Person, repositoryIds: readonly string[]) => {
  const res = await allow(p.owner, workspaceId, of, repositoryIds)
  expect([res.status, res.body.error]).toEqual([200, undefined])
  return AllowedRepositories.parse(res.body)
}
const closed = async (who: Person, query = '') => ClosedPlacesPage.parse((await x.call(who, 'GET', `/api/v1/orgs/${x.org.id}/git/closed-places${query}`)).body)

describe('places in workspaces', () => {
  test('whoever may not read a repository of a workspace has their place closed; the others keep theirs, and it comes back as it was', async () => {
    const { main, pay } = at('GitLab')
    const both = await x.workspace(p.olivia, [main, pay], [[p.rita, 'editor'], [p.max, 'viewer']])
    const one = await x.workspace(p.olivia, [main], [[p.rita, 'viewer']])
    const none = await x.workspace(p.olivia, [], [[p.max, 'viewer']])
    const open = await x.workspace(p.olivia, [(await x.g.w.t.admin`select id from repositories where org_id = ${x.org.id} and not private limit 1`)[0]!.id as string], [[p.max, 'viewer']])
    expect(await x.sweep()).toEqual({ asked: 0, held: 0, back: 0 })
    // what an open tab and a connected program hear
    const heard: string[] = []
    const sub = await x.g.w.t.db.listen(WORKSPACE_ACCESS_CHANNEL, (payload) => {
      const { workspace_id: id, user_id: user, role } = JSON.parse(payload) as { workspace_id: string; user_id: string; role: string | null }
      if (id === both) heard.push(`${user === p.rita.userId ? 'rita' : user === p.olivia.userId ? 'olivia' : 'max'} ${role}`)
    })
    await byPerson()
    await x.link(p.olivia, 'GitLab')
    await x.link(p.rita, 'GitLab')
    await x.rights.settled()
    await x.sweep()
    await x.g.until(5000, async () => heard.length >= 4, 'who lost a place and who has one again')
    await sub.unlisten()
    expect(heard.sort()).toEqual(['max null', 'olivia null', 'rita editor', 'rita null'])
    expect(await x.placesOf(both)).toEqual(['max closed:not_linked', 'olivia closed:no_access', 'rita editor'])
    expect(await x.placesOf(one)).toEqual(['olivia owner', 'rita viewer'])
    // nothing to read there, and what everybody may read
    for (const id of [none, open]) expect(await x.placesOf(id)).toEqual(['max viewer', 'olivia owner'])
    expect((await audits('workspace.access_held', both)).map((e) => [e.actor, e.details.reason, e.details.role].join(' ')).sort()).toEqual(['system not_linked editor', 'system not_linked owner', 'system not_linked viewer'])
    // an account that is linked opens at once what it may read
    expect((await audits('workspace.access_given_back', both)).map((e) => [e.details.user_id, e.details.role])).toEqual([[p.rita.userId, 'editor']])

    // the workspace is gone for them in every route, and they are told that it is closed, without the name of what closed it
    expect((await x.call(p.olivia, 'GET', `/api/v1/orgs/${x.org.id}/workspaces/${both}`)).status).toBe(403)
    const told = await x.mine(p.olivia)
    expect(told.workspaces.map((c) => [c.id, c.closed.why, c.closed.host])).toEqual([[both, 'no_access', 'git.contoso.test/gitlab']])
    expect(JSON.stringify(told)).not.toContain('pay')
    expect((await x.mine(p.rita)).workspaces).toEqual([])

    // the host lets Olivia read it: the button opens the workspace, with the role of before
    x.s.gitlab.people.all.get('olivia.m')!.roles.set(71, 'reporter')
    try {
      expect((await x.mine(p.olivia, true)).workspaces).toEqual([])
      expect(await x.placesOf(both)).toEqual(['max closed:not_linked', 'olivia owner', 'rita editor'])
      expect((await x.call(p.olivia, 'GET', `/api/v1/orgs/${x.org.id}/workspaces/${both}`)).status).toBe(200)
      expect((await audits('workspace.access_given_back', both)).map((e) => [e.details.user_id, e.details.role])).toEqual([[p.rita.userId, 'editor'], [p.olivia.userId, 'owner']])
    } finally {
      x.s.gitlab.people.all.get('olivia.m')!.roles.set(71, 'guest')
    }
    // and takes it again: within the hour nobody has to open anything for it to close
    later(40)
    await x.sweep()
    expect(await x.placesOf(both)).toContain('olivia owner')
    later(6)
    await x.sweep()
    expect(await x.placesOf(both)).toEqual(['max closed:not_linked', 'olivia closed:no_access', 'rita editor'])
  })

  test('the workspace of somebody’s own chats: the start of Cowork says which one is closed and why, makes no second one, and finds it again', async () => {
    const start = (who: Person) => x.call(who, 'POST', `/api/v1/orgs/${x.org.id}/workspaces`, { personal: true, name: 'Chats', repositoryIds: [], timeZone: 'UTC', resourceClass: 'small' })
    const made = await start(p.olivia)
    expect([made.status, made.body.error]).toEqual([201, undefined])
    const { id } = made.body.workspace as { id: string }
    await x.g.w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${x.org.id}, ${at('GitLab').pay}, 0)`
    await byPerson()
    await x.link(p.olivia, 'GitLab')
    await x.rights.settled()
    await x.sweep()
    for (let n = 0; n < 2; n++) {
      const res = await start(p.olivia)
      expect([res.status, res.body.error.code, res.body.error.details]).toEqual([403, 'forbidden', { reason: 'repository_rights', closed: { why: 'no_access', provider: 'gitlab', baseUrl: at('GitLab').baseUrl, host: 'git.contoso.test/gitlab' }, workspaceId: id }])
      expect(res.text).not.toContain('pay')
    }
    expect((await x.g.w.t.admin`select workspace_id as id from workspace_events where org_id = ${x.org.id} and actor_id = ${p.olivia.userId} and reason = 'cowork_personal'`).map((made: { id: string }) => made.id)).toEqual([id])
    // somebody else has their own
    expect((await start(p.rita)).status).toBe(201)
    expect((await x.choose('list')).status).toBe(200)
    await x.sweep()
    const again = await start(p.olivia)
    expect([again.status, again.body.workspace?.id]).toEqual([201, id])
  })

  test('the list again, or the feature switched off, opens every place that was closed', async () => {
    const id = await x.workspace(p.rita, [at('GitLab').pay], [[p.olivia, 'editor'], [p.max, 'viewer']])
    const all = ['max viewer', 'olivia editor', 'rita owner']
    for (const back of [async () => void (await x.choose('list')), () => x.flag(false)]) {
      await x.flag(true)
      await byPerson()
      await x.rights.settled()
      await x.sweep()
      expect(await x.placesOf(id)).toEqual(['max closed:not_linked', 'olivia closed:not_linked', 'rita closed:not_linked'])
      await back()
      await x.rights.settled()
      await x.sweep()
      expect(await x.placesOf(id)).toEqual(all)
    }
  })

  test('accounts are kept for as long as something needs them: this rule, or a person’s name on commits', async () => {
    const { admin } = x.g.w.t
    const identity = async (one: 'bot' | 'bot_with_person' | 'person') =>
      expect((await x.call(p.adam, 'PUT', `/api/v1/orgs/${x.org.id}/git/settings`, { commits: { identity: one } })).status).toBe(200)
    const kept = async () => (await admin`select tokens_encrypted is not null as access from person_git_accounts where org_id = ${x.org.id} and user_id = ${p.olivia.userId}`).map((row: { access: boolean }) => row.access)
    await admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.person_commits', '{"enabled":true,"percent":100}'::jsonb, now(), 'ops@nexgile.test') on conflict (key) do update set rules = excluded.rules`
    await x.app.deps.flags.refresh()
    try {
      for (const [one, after] of [['bot', []], ['bot_with_person', [false]], ['person', [true]]] as const) {
        await byPerson()
        await x.link(p.olivia, 'GitLab')
        for (const name of ['person', 'bot_with_person', 'bot', one] as const) await identity(name)
        expect(await kept(), 'each choice of a name leaves the accounts that this rule asks for').toEqual([true])
        await x.choose('list')
        expect(await kept(), one).toEqual([...after])
      }
    } finally {
      await identity('bot')
      await admin`delete from feature_flags where key = 'cloud.person_commits'`
      await x.app.deps.flags.refresh()
    }
  })

  test('a host that is away closes nothing for an hour, and nothing for good', async () => {
    const id = await x.workspace(p.rita, [at('GitLab').pay])
    await byPerson()
    await x.link(p.rita, 'GitLab')
    await x.rights.settled()
    await x.sweep()
    const back = away()
    try {
      later(50)
      await x.sweep()
      expect(await x.placesOf(id)).toEqual(['rita owner'])
      later(12)
      await x.sweep()
      expect(await x.placesOf(id)).toEqual(['rita closed:away'])
    } finally {
      back()
    }
    later(1)
    await x.sweep()
    expect(await x.placesOf(id)).toEqual(['rita owner'])
  })

  test('an owner lets a person in by name, for this repository in this workspace, and takes it back', async () => {
    const { main, pay } = at('GitLab')
    const id = await x.workspace(p.rita, [main, pay], [[p.olivia, 'editor'], [p.max, 'viewer']])
    const other = await x.workspace(p.rita, [pay], [[p.olivia, 'editor']])
    expect((await allow(p.owner, id, p.olivia, [pay])).body.error).toMatchObject({ code: 'conflict', details: { reason: 'by_list' } })
    // one that is not there says so first: nothing of an organisation is learned with the number of something of another one
    expect((await allow(p.owner, Bun.randomUUIDv7(), p.olivia, [pay])).status).toBe(404)
    await byPerson()
    await x.link(p.olivia, 'GitLab')
    await x.link(p.rita, 'GitLab')
    await x.rights.settled()
    await x.sweep()
    // the owner of the workspace, an Admin and the person themselves may not
    for (const who of [p.rita, p.adam, p.olivia]) expect((await allow(who, id, p.olivia, [pay])).status).toBe(403)
    const elsewhere = at('GitHub').main
    for (const [workspace, who, what] of [[id, p.olivia, elsewhere], [id, p.owner, pay], [Bun.randomUUIDv7(), p.olivia, pay], [id, { userId: Bun.randomUUIDv7() } as Person, pay]] as const) {
      expect((await allow(p.owner, workspace, who, [what])).status).toBe(404)
    }
    expect(await audits('workspace.repositories_allowed', id)).toEqual([])

    const yes = await allowed(id, p.olivia, [pay])
    expect(yes).toEqual({ allowed: [{ id: pay, fullName: 'shop/web/pay' }], closed: null, repositories: [] })
    expect(await x.placesOf(id)).toEqual(['max closed:not_linked', 'olivia editor', 'rita owner'])
    expect(await x.placesOf(other)).toEqual(['olivia closed:no_access', 'rita owner'])
    // it is for this workspace: the repository itself stays unreadable
    expect((await x.access(p.olivia, [pay])).readable).toEqual([])
    // and the same again changes nothing
    await allowed(id, p.olivia, [pay])
    expect((await audits('workspace.repositories_allowed', id)).map((e) => [e.actor, e.by, e.details])).toEqual([['user', p.owner.userId, { user_id: p.olivia.userId, added: [pay], removed: [] }]])
    later(46)
    await x.sweep()
    expect(await x.placesOf(id)).toContain('olivia editor')
    expect(await x.placesOf(other), 'nowhere else, also when everything is looked at again').toEqual(['olivia closed:no_access', 'rita owner'])

    // one of two is not enough
    const half = await allowed(id, p.max, [pay])
    expect(half).toMatchObject({ allowed: [{ id: pay }], closed: { why: 'not_linked' }, repositories: [{ id: main, fullName: 'shop/web/orders' }] })
    // the list of closed places says what is allowed already: to allow one more is to send them all
    expect((await closed(p.owner)).items.find((r) => r.workspace.id === id && r.person.userId === p.max.userId)).toMatchObject({ allowed: [{ id: pay, fullName: 'shop/web/pay' }], repositories: [{ id: main }] })
    const none = await allowed(id, p.olivia, [])
    expect(none).toMatchObject({ allowed: [], closed: { why: 'no_access' }, repositories: [{ id: pay }] })
    expect(await x.placesOf(id)).toEqual(['max closed:not_linked', 'olivia closed:no_access', 'rita owner'])
  })

  test('whoever manages the connections sees what is closed and why, page by page, and finds it by workspace, person or repository', async () => {
    const { main, pay } = at('GitLab')
    const id = await x.workspace(p.rita, [main, pay], [[p.olivia, 'editor'], [p.max, 'viewer']])
    const second = await x.workspace(p.rita, [main], [[p.max, 'editor']])
    await byPerson()
    await x.link(p.olivia, 'GitLab')
    await x.link(p.rita, 'GitLab')
    await x.rights.settled()
    await x.sweep()
    for (const who of [p.olivia, p.max]) expect((await x.call(who, 'GET', `/api/v1/orgs/${x.org.id}/git/closed-places`)).status).toBe(403)
    const all = await closed(p.adam)
    const seenRows = all.items.map((r) => [r.workspace.id, r.person.userId, r.role, r.closed.why, r.repositories.map((q) => q.fullName).join(' ')].join(' ')).sort()
    expect(seenRows).toEqual([
      `${id} ${p.max.userId} viewer not_linked shop/web/orders shop/web/pay`, `${id} ${p.olivia.userId} editor no_access shop/web/pay`, `${second} ${p.max.userId} editor not_linked shop/web/orders`,
    ].sort())
    const read: string[] = []
    let cursor: string | null = null
    do {
      const page: Awaited<ReturnType<typeof closed>> = await closed(p.adam, `?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      expect(page.items.length).toBe(1)
      read.push(`${page.items[0]!.workspace.id} ${page.items[0]!.person.userId}`)
      cursor = page.nextCursor
    } while (cursor)
    expect(read).toEqual(all.items.map((r) => `${r.workspace.id} ${r.person.userId}`))
    const finds = async (q: string) => (await closed(p.adam, `?q=${encodeURIComponent(q)}`)).items.length
    expect([await finds('WEB/PAY'), await finds(id.slice(-6)), await finds(p.olivia.email), await finds('100%'), await finds('_')]).toEqual([2, 2, 1, 0, 0])
    expect((await x.call(p.adam, 'GET', `/api/v1/orgs/${x.org.id}/git/closed-places?cursor=nonsense`)).status).toBe(400)
    // the card says how many workspaces that are
    const { body } = await x.call(p.adam, 'GET', `/api/v1/orgs/${x.org.id}/git/settings`)
    expect(OrgGitSettings.parse(body).repositories).toMatchObject({ by: 'person', closedWorkspaces: 2, people: { linked: 2, total: 8 } })
  })

  test('two sweeps at once hold and give back each place one time', async () => {
    const id = await x.workspace(p.rita, [at('GitLab').pay], [[p.olivia, 'editor'], [p.max, 'viewer']])
    await byPerson()
    await x.rights.settled()
    await Promise.all([x.sweep(), x.sweep(), x.sweep()])
    expect(await x.placesOf(id)).toEqual(['max closed:not_linked', 'olivia closed:not_linked', 'rita closed:not_linked'])
    expect((await audits('workspace.access_held', id)).length).toBe(3)
    await x.choose('list')
    await x.rights.settled()
    await Promise.all([x.sweep(), x.sweep(), x.sweep()])
    expect((await audits('workspace.access_given_back', id)).length).toBe(3)
  })

  test('everybody’s places are looked at a part at a time: each closes and opens once, the others hear of it, and it is in the log', async () => {
    const admin = x.g.w.t.admin
    const MANY = 1_203
    await byPerson()
    await x.rights.settled()
    await admin`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider)
      select gen_random_uuid(), ${x.org.id}, 'Crowd ' || n, ${p.owner.userId}, 'interactive', 'stopped', 'stopped', now(), 'none' from generate_series(1, ${MANY}) n`
    await admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) select id, org_id, ${at('GitLab').pay}, 0 from workspaces where org_id = ${x.org.id} and name like 'Crowd %'`
    await admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at)
      select id, org_id, ${p.max.userId}, case when right(name, 1) = '7' then 'viewer' else 'editor' end, ${p.owner.userId}, '2026-03-04T05:06:07Z' from workspaces where org_id = ${x.org.id} and name like 'Crowd %'`
    const places = async (table: 'workspace_access' | 'workspace_access_held') =>
      (await admin.unsafe(`select w.name, a.role, a.added_by, a.created_at from ${table} a join workspaces w on w.id = a.workspace_id where w.org_id = '${x.org.id}' and w.name like 'Crowd %' order by w.name`)) as Array<{ name: string }>
    const told: Array<string | null> = []
    const sub = await x.g.w.t.db.listen(WORKSPACE_ACCESS_CHANNEL, (payload) => void told.push((JSON.parse(payload) as { role: string | null }).role))
    const entries = async (action: string) => (await admin`select count(*)::int as n, count(distinct e.target_id)::int as places from audit_events e join workspaces w on w.id::text = e.target_id and w.name like 'Crowd %' where e.org_id = ${x.org.id} and e.action = ${action} and e.details->>'user_id' = ${p.max.userId}`) as unknown[]
    try {
      const before = await places('workspace_access')
      // in the transaction of somebody who waits for it: the first ones
      const first = await x.g.w.t.db.withOrg(x.org.id, (tx) => x.rights.settleIn(tx, {}))
      expect([first.held, first.back, first.next?.opening]).toEqual([500, 0, null])
      expect([(await places('workspace_access_held')).length, (await places('workspace_access')).length]).toEqual([500, MANY - 500])
      await x.sweep()
      expect([await places('workspace_access_held'), await places('workspace_access')]).toEqual([before, []])
      expect(await entries('workspace.access_held')).toEqual([{ n: MANY, places: MANY }])
      await x.choose('list')
      await x.rights.settled()
      await x.sweep()
      expect([await places('workspace_access'), await places('workspace_access_held')]).toEqual([before, []])
      expect(await entries('workspace.access_given_back')).toEqual([{ n: MANY, places: MANY }])
      for (let i = 0; i < 100 && told.length < 2 * MANY; i++) await Bun.sleep(50)
      expect([told.length, told.filter((role) => role === null).length, told.filter((role) => role === 'viewer').length]).toEqual([2 * MANY, MANY, before.filter((b) => b.name.endsWith('7')).length])
    } finally {
      await sub.unlisten()
      await admin`delete from workspaces where org_id = ${x.org.id} and name like 'Crowd %'`
    }
  })
})

describe('what no host can say', () => {
  test('a repository of a server where nobody can sign in, one that was removed, and ids that are nobody’s', async () => {
    await byPerson()
    await x.link(p.rita, 'GitLab')
    const { pay } = at('GitLab')
    const ledger = x.s.all['Bitbucket Data Center']
    const admin = x.g.w.t.admin
    const relayed = await x.repository('GitLab', '99', 'shop/web/relayed')
    await admin`delete from git_person_apps where org_id = ${x.org.id} and base_url = ${ledger.baseUrl}`
    try {
      expect((await x.access(p.rita, [at('Bitbucket Data Center').main])).no).toEqual({ 'LEDGER/books': 'no_sign_in' })
      // the host does not know it: it is not told apart from one that they may not read
      expect((await x.access(p.rita, [relayed])).no).toEqual({ 'shop/web/relayed': 'no_access' })
      const nobody = Bun.randomUUIDv7()
      expect(await x.access(p.rita, [nobody, pay, pay.toUpperCase()])).toEqual({ readable: [pay], no: {} })
      // one that is connected no more: what was known holds for its hour, and then nobody can be asked for it
      await admin`update repositories set removed_at = now() where id = ${pay}`
      expect((await x.access(p.rita, [pay])).readable).toEqual([pay])
      later(61)
      expect((await x.access(p.rita, [pay], 'again')).no).toEqual({ [at('GitLab').payName]: 'no_sign_in' })
      await admin`update repositories set removed_at = null where id = ${pay}`
      const { body } = await x.call(p.adam, 'GET', `/api/v1/orgs/${x.org.id}/git/settings`)
      expect(OrgGitSettings.parse(body).repositories!.silent).toEqual([{ provider: 'bitbucket', host: expect.any(String), repositories: 2, why: 'no_sign_in' }])
    } finally {
      await admin`delete from repositories where id = ${relayed}`
      await admin`update repositories set removed_at = null where id = ${pay}`
      expect((await x.call(p.adam, 'PUT', `/api/v1/orgs/${x.org.id}/git/sign-ins`, { baseUrl: ledger.baseUrl, ...ledger.application })).status).toBe(200)
    }
  })
})

describe('beside the pages', () => {
  test('hundreds of repositories come page by page, and one at the end of the last page is read as the first', async () => {
    await byPerson()
    const [first, count] = [5000, 230]
    x.s.gitlab.addProjects(7, count, first)
    const ids: string[] = []
    try {
      const olivia = x.s.gitlab.people.all.get('olivia.m')!
      // each second one is Olivia's
      for (let i = 0; i < count; i++) {
        ids.push(await x.repository('GitLab', String(first + i), `shop/web/p-${String(i + 1).padStart(4, '0')}`))
        olivia.roles.set(first + i, i % 2 === 1 ? 'reporter' : 'guest')
      }
      await x.link(p.olivia, 'GitLab')
      const { readable } = await x.access(p.olivia, ids)
      expect(readable).toEqual(ids.filter((_, i) => i % 2 === 1))
    } finally {
      await x.g.w.t.admin`delete from repositories where org_id = ${x.org.id} and full_name like 'shop/web/p-%'`
    }
  })

  test('a program with somebody’s token is told what they may read, one of the organisation’s own every repository, and one without the scope nothing', async () => {
    await byPerson()
    await x.link(p.olivia, 'GitLab')
    const { main, pay } = at('GitLab')
    const org = `/api/v1/orgs/${x.org.id}`
    const all = ['repos:read', 'workspaces:read', 'workspaces:write']
    const personal = await mintToken(x.g.w, x.org.id, p.olivia, all)
    const service = await mintToken(x.g.w, x.org.id, p.owner, all, { service: 'editor' })
    const lacking = await mintToken(x.g.w, x.org.id, p.olivia, ['audit:read'])
    const named = async (token: typeof personal) => {
      const res = await callWith(x.app, token, 'GET', `${org}/repositories?limit=100`)
      expect(res.status).toBe(200)
      return (res.body.items as { id: string }[]).map((r) => r.id)
    }
    expect(await named(personal)).toContain(main)
    expect(await named(personal)).not.toContain(pay)
    expect(await named(service)).toEqual(expect.arrayContaining([main, pay]))
    const make = (token: typeof personal) => callWith(x.app, token, 'POST', `${org}/workspaces`, { name: 'By a program', repositoryIds: [pay], timeZone: 'UTC', resourceClass: 'small' })
    expect((await make(personal)).body.error).toMatchObject({ code: 'not_found' })
    const refused = await callWith(x.app, lacking, 'GET', `${org}/repositories`)
    expect([refused.status, refused.text.includes('repos:read')]).toEqual([403, true])
    // what is closed for a person, and why, is a page for the person
    expect((await callWith(x.app, personal, 'GET', `${org}/git/my-rights`)).status).toBe(401)
  })

  test('whoever leaves while their Git host is being asked leaves nothing behind', async () => {
    const id = await x.workspace(p.rita, [at('GitLab').pay], [[p.olivia, 'editor']])
    await byPerson()
    await x.link(p.olivia, 'GitLab')
    await x.rights.settled()
    x.s.gitlab.set({ latencyMs: 300 })
    const { admin } = x.g.w.t
    const before = x.s.net.calls.length
    try {
      const asked = x.access(p.olivia, [at('GitLab').main], 'again')
      await x.g.until(5000, async () => x.s.net.calls.slice(before).some((u) => u.endsWith('/api/graphql')), 'the question to GitLab')
      await admin`delete from memberships where org_id = ${x.org.id} and user_id = ${p.olivia.userId}`
      expect((await asked).readable).toEqual([])
      await x.sweep()
      const [{ n }] = await admin`select (select count(*) from repository_rights where user_id = ${p.olivia.userId} and org_id = ${x.org.id})::int + (select count(*) from repository_rights_looks where user_id = ${p.olivia.userId} and org_id = ${x.org.id})::int
        + (select count(*) from workspace_access_held where user_id = ${p.olivia.userId} and org_id = ${x.org.id})::int as n` as [{ n: number }]
      expect(n).toBe(0)
      expect(await x.placesOf(id)).toEqual(['rita closed:not_linked'])
    } finally {
      x.s.gitlab.set({ latencyMs: 0 })
      await admin`insert into memberships (org_id, user_id, role) values (${x.org.id}, ${p.olivia.userId}, 'editor') on conflict do nothing`
    }
  })

  test('a repository that got another name or place at its host is the same one', async () => {
    const { main, mainName } = at('GitLab')
    const id = await x.workspace(p.olivia, [main])
    await byPerson()
    await x.link(p.olivia, 'GitLab')
    await x.rights.settled()
    await x.g.w.t.admin`update repositories set full_name = 'elsewhere/orders' where id = ${main}`
    try {
      later(61)
      await x.sweep()
      expect(await x.placesOf(id)).toEqual(['olivia owner'])
      expect((await x.access(p.olivia, [main], 'again')).readable).toHaveLength(1)
    } finally {
      await x.g.w.t.admin`update repositories set full_name = ${mainName} where id = ${main}`
    }
  })

  test('a workspace that is being deleted is neither counted nor named as closed', async () => {
    const id = await x.workspace(p.rita, [at('GitLab').pay])
    await byPerson()
    await x.rights.settled()
    await x.sweep()
    expect((await closed(p.adam)).items.map((i) => i.workspace.id)).toEqual([id])
    await x.g.w.t.admin`update workspaces set desired_state = 'deleted' where id = ${id}`
    expect((await closed(p.adam)).items).toEqual([])
    expect((await x.mine(p.rita)).workspaces).toEqual([])
    expect((await x.call(p.adam, 'GET', `/api/v1/orgs/${x.org.id}/git/settings`)).body.repositories.closedWorkspaces).toBe(0)
  })

  test('the job looks after every organisation of the rule and leaves the others alone', async () => {
    const registry = new JobRegistry()
    registerRepositoryRightsJobs(registry, x.rights)
    registerRepositoryRightsJobs(registry, x.rights)
    const run = () => registry.get(REPOSITORY_RIGHTS_JOB)!.handler({}, { db: x.g.w.t.db, log: x.app.deps.logger, now: () => new Date(x.g.w.clock.now), signal: AbortSignal.timeout(30_000) } as unknown as JobContext)
    const id = await x.workspace(p.rita, [at('GitLab').pay])
    await run()
    expect(await x.placesOf(id)).toEqual(['rita owner'])
    // as another copy of the service, or a restart in the middle, would leave it
    await x.g.w.t.admin`insert into org_git_settings (org_id, repositories_by) values (${x.org.id}, 'person')`
    await run()
    expect(await x.placesOf(id)).toEqual(['rita closed:not_linked'])
    await x.g.w.t.admin`update org_git_settings set repositories_by = 'list' where org_id = ${x.org.id}`
    await run()
    expect(await x.placesOf(id)).toEqual(['rita owner'])
  })

  test('a thousand workspaces that somebody made in one go are looked at, also before the database has counted them', async () => {
    const admin = x.g.w.t.admin
    const many = ['repositories', 'workspaces', 'workspace_repositories', 'workspace_access'] as const
    await x.workspace(p.owner, [at('GitHub').main], [[p.max, 'viewer']])
    for (const table of many) await admin.unsafe(`alter table ${table} set (autovacuum_enabled = false)`)
    // two hundred other organisations with one of each
    await admin`insert into organizations (id, name, slug) select gen_random_uuid(), 'One of many', 'one-of-many-' || n from generate_series(1, 200) n`
    const copies: Array<[table: string, like: string, own: string]> = [
      ['git_installations', `one.id = '${at('GitHub').installationId}'`, `'id', gen_random_uuid(), 'external_id', o.slug`],
      ['repositories', `one.id = '${at('GitHub').main}'`, `'id', gen_random_uuid(), 'external_id', o.slug, 'installation_id', (select i.id from git_installations i where i.org_id = o.id)`],
      ['workspaces', `one.org_id = '${x.org.id}'`, `'id', gen_random_uuid(), 'name', o.slug`],
      ['workspace_repositories', `one.org_id = '${x.org.id}'`, `'workspace_id', (select w.id from workspaces w where w.org_id = o.id), 'repository_id', (select r.id from repositories r where r.org_id = o.id)`],
      ['workspace_access', `one.user_id = '${p.max.userId}'`, `'workspace_id', (select w.id from workspaces w where w.org_id = o.id)`],
    ]
    for (const [table, like, own] of copies) {
      await admin.unsafe(`insert into ${table} select (jsonb_populate_record(null::${table}, (select to_jsonb(one) from ${table} one where ${like} limit 1) || jsonb_build_object('org_id', o.id, ${own}))).*
        from organizations o where o.slug like 'one-of-many-%'`)
    }
    try {
      // what the database believes until it counts again: a handful of each
      for (const table of many) await admin.unsafe(`analyze ${table}`)
      await admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
        select gen_random_uuid(), org_id, installation_id, provider, (800000000 + n)::text, 'octo-org/many-' || n, 'main', true, html_url, clone_url, synced_at from repositories, generate_series(1, 1000) n where id = ${at('GitHub').main}`
      await admin`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider)
        select gen_random_uuid(), ${x.org.id}, 'Many ' || n, ${p.owner.userId}, 'interactive', 'stopped', 'stopped', now(), 'none' from generate_series(1, 1000) n`
      await admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) select id, org_id, ${at('GitHub').main}, 0 from workspaces where org_id = ${x.org.id} and name like 'Many %'`
      await admin`insert into workspace_access (workspace_id, org_id, user_id, role) select id, org_id, ${p.max.userId}, 'viewer' from workspaces where org_id = ${x.org.id} and name like 'Many %'`
      await byPerson()
      // a question that takes longer than 15 seconds is broken off, and then nobody's place was looked at
      await x.sweep()
      const [{ held }] = (await admin`select count(*)::int as held from workspace_access_held where org_id = ${x.org.id} and user_id = ${p.max.userId}`) as [{ held: number }]
      expect(held).toBe(1_001)
    } finally {
      await admin`delete from workspaces where org_id = ${x.org.id} and name like 'Many %'`
      await admin`delete from repositories where org_id = ${x.org.id} and full_name like 'octo-org/many-%'`
      await admin`delete from organizations where slug like 'one-of-many-%'`
      for (const table of many) await admin.unsafe(`alter table ${table} reset (autovacuum_enabled)`)
    }
  }, 90_000)

  test('switched off, the routes say so, the setting is not there, and whoever chose it before is not asked', async () => {
    await byPerson()
    await x.link(p.olivia, 'GitLab')
    await x.rights.settled()
    await x.flag(false)
    const org = `/api/v1/orgs/${x.org.id}`
    for (const [who, method, path] of [[p.olivia, 'GET', '/git/my-rights'], [p.olivia, 'POST', '/git/my-rights/look'], [p.adam, 'GET', '/git/closed-places']] as const) {
      expect([path, (await x.call(who, method, org + path)).body.error?.code]).toEqual([path, 'feature_disabled'])
    }
    expect((await allow(p.owner, Bun.randomUUIDv7(), p.olivia, [])).body.error.code).toBe('feature_disabled')
    expect(OrgGitSettings.parse((await x.call(p.adam, 'GET', `${org}/git/settings`)).body).repositories).toBeUndefined()
    expect((await x.choose('list')).status).toBe(403)
    expect(await x.rights.limitOf(x.org.id, p.olivia.userId)).toBeNull()
  })

  test('the person’s own export holds what each server said, and no name that is not for them', async () => {
    await byPerson()
    await x.link(p.olivia, 'GitLab')
    await x.access(p.olivia, [at('GitLab').main, at('GitLab').pay])
    const files: Record<string, unknown> = {}
    const ctx = (who: Person) => ({ userId: who.userId, db: x.g.w.t.db, archive: { addRedactedJson: (name: string, value: unknown) => void (files[name] = value) }, count: () => undefined }) as unknown as ExportPartContext
    await personalRights(ctx(p.max))
    expect(files).toEqual({})
    await personalRights(ctx(p.olivia))
    const [exported] = files['git-repository-rights.json'] as Array<{ servers: Array<{ server: string; account: string | null }>; repositories: Array<{ server: string; repositoryId: string; fullName: string | null; mayRead: boolean }> }>
    expect(exported!.repositories.map((r) => [r.repositoryId, r.fullName, r.mayRead])).toContainEqual([at('GitLab').main, 'shop/web/orders', true])
    expect(exported!.servers.map((one) => one.server)).toEqual(expect.arrayContaining([...new Set(exported!.repositories.map((r) => r.server))]))
    expect(JSON.stringify(files)).not.toContain('web/pay')
  })
})
