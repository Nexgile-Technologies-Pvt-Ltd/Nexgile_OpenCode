/**
 * The GitHub App install flow (PLT-05 step 4) against OPS-01's fake GitHub and PostgreSQL: the ownership proof, one
 * organisation per installation, the attempt's person, lifetime and single use, GitHub not answering, the redirect
 * targets, roles, detaching, and a service without the App. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { githubWorld, testFixtures, type GitHubWorld } from './helpers/github-world.ts'
import { addMember, orgsWorld } from './helpers/two-orgs.ts'

let g: GitHubWorld
beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.accounts.push({ login: 'octo-owner', id: 5001, type: 'User' })
  fixtures.installations.push({ id: 45, account: 'octo-owner', repositorySelection: 'selected', repositories: ['octo-owner/personal'] })
  fixtures.repositories.push({ fullName: 'octo-owner/personal', id: 50200, private: true, defaultBranch: 'main' })
  fixtures.users.push({ login: 'octo-team-admin', id: 5003, name: 'Team Admin', email: 'admin@octo.test' })
  fixtures.accounts.push({ login: 'octo-team-admin', id: 5003, type: 'User' }, { login: 'octo-team', id: 7004, type: 'Organization' })
  fixtures.users.push({ login: 'octo-colleague', id: 5004, name: 'Colleague', email: 'colleague@octo.test' })
  fixtures.accounts.push({ login: 'octo-colleague', id: 5004, type: 'User' })
  fixtures.installations.push(
    { id: 46, account: 'octo-team-admin', repositorySelection: 'all', repositories: ['octo-team-admin/demo'], users: ['octo-team-admin'] },
    { id: 47, account: 'octo-team', repositorySelection: 'selected', repositories: ['octo-team/code'], users: ['octo-team-admin'] },
    { id: 48, account: 'octo-colleague', repositorySelection: 'selected', repositories: ['octo-colleague/tools'], users: ['octo-colleague'] },
  )
  fixtures.repositories.push(
    { fullName: 'octo-team-admin/demo', id: 50201, private: true, defaultBranch: 'main' },
    { fullName: 'octo-colleague/tools', id: 50204, private: true, defaultBranch: 'main' },
    { fullName: 'octo-team/code', id: 50202, private: true, defaultBranch: 'main' },
  )
  // An organisation whose owner gave the App two repositories; the others see them with fewer rights
  const readers = ['octo-member', 'octo-guest', 'octo-repo-admin']
  readers.forEach((login, n) => fixtures.users.push({ login, id: 5010 + n, name: login, email: `${login}@octo.test` }))
  fixtures.accounts.push({ login: 'octo-shared', id: 7005, type: 'Organization', people: { 'octo-member': 'member', 'octo-guest': null, 'octo-repo-admin': 'member' } })
  fixtures.installations.push(
    { id: 49, account: 'octo-shared', repositorySelection: 'selected', repositories: ['octo-shared/shop', 'octo-shared/stock'], users: ['octo-colleague', ...readers] },
    { id: 50, account: 'octo-colleague', repositorySelection: 'selected', repositories: ['octo-colleague/notes'], users: readers },
  )
  fixtures.repositories.push(...['octo-shared/shop', 'octo-shared/stock', 'octo-colleague/notes'].map((fullName, n) => ({ fullName, id: 50210 + n, private: true, defaultBranch: 'main' })))
  g = await githubWorld({ fixtures })
})
afterAll(async () => {
  await g?.close()
})

const settings = (slug: string, q: string) => `/o/${slug}/settings/git?${q}`

async function installations(orgId: string) {
  return (await g.w.t.admin`select id, org_id, external_id, account_login, account_type, repository_selection, removed_at, installed_by from git_installations where org_id = ${orgId} order by created_at`) as Array<Record<string, any>>
}

async function refusals(orgId: string | null) {
  return orgId === null
    ? ((await g.w.t.admin`select details, actor_id, org_id from audit_events where action = 'git.installation.attach_refused' and org_id is null`) as Array<Record<string, any>>)
    : ((await g.w.t.admin`select details, actor_id, org_id from audit_events where action = 'git.installation.attach_refused' and org_id = ${orgId}`) as Array<Record<string, any>>)
}

async function repoNames(orgId: string, who = g.members.viewer) {
  const res = await g.w.call(who, 'GET', `/api/v1/orgs/${orgId}/repositories?limit=100`)
  expect(res.status).toBe(200)
  return (res.body.items as Array<{ fullName: string }>).map((r) => r.fullName).sort()
}

describe('install flow', () => {
  test('an admin installs: installation 42 is attached and its 3 repositories are listed within 10 s', async () => {
    const url = await g.startInstall(g.members.admin, g.org.id)
    expect(url).toMatch(new RegExp(`^${g.fake.webUrl}/apps/nexgile-test/installations/new\\?state=[A-Za-z0-9_-]{43}$`))
    // the state is stored only hashed
    const state = new URL(url).searchParams.get('state')!
    const stored = (await g.w.t.admin`select encode(state_hash, 'hex') as h, user_id from git_install_attempts where org_id = ${g.org.id}`) as Array<{ h: string; user_id: string }>
    expect(stored.length).toBe(1)
    expect(stored[0]!.h).not.toContain(Buffer.from(state).toString('hex'))
    expect(stored[0]!.user_id).toBe(g.members.admin.userId)

    const page = new URL(url)
    page.searchParams.set('installation', '42')
    page.searchParams.set('user', 'octo-owner')
    const back = await fetch(page, { redirect: 'manual' })
    const callback = new URL(back.headers.get('location')!)
    expect([...callback.searchParams.keys()].sort()).toEqual(['code', 'installation_id', 'setup_action', 'state'])
    const res = await g.w.fetch(callback.toString(), { headers: { cookie: g.members.admin.cookie } })
    expect(res.status).toBe(302)
    const location = res.headers.get('location')!
    expect(location).toBe(settings(g.org.slug, 'installed=1&account=octo-org'))
    expect(location).not.toContain('/orgs/')

    const rows = await installations(g.org.id)
    expect(rows.map((r) => [r.external_id, r.account_login, r.account_type, r.repository_selection, r.installed_by])).toEqual([['42', 'octo-org', 'organization', 'selected', g.members.admin.userId]])
    const took = await g.until(10_000, async () => (await repoNames(g.org.id)).length === 3, 'the sync lists 3 repositories')
    expect(await repoNames(g.org.id)).toEqual(['octo-org/alpha', 'octo-org/beta', 'octo-org/gamma'])
    console.info(`[install] repositories listed ${took} ms after the callback`)
    // the attempt is used, the audit rows are written, the ownership proof called GitHub as the person
    expect(((await g.w.t.admin`select consumed_at from git_install_attempts where org_id = ${g.org.id}`) as Array<{ consumed_at: Date | null }>)[0]!.consumed_at).not.toBeNull()
    const actions = ((await g.w.t.admin`select action from audit_events where org_id = ${g.org.id} and action like 'git.%' order by occurred_at, id`) as Array<{ action: string }>).map((a) => a.action)
    expect(actions).toEqual(expect.arrayContaining(['git.installation.started', 'git.installation.attached', 'git.repositories.synced', 'git.token.issued']))
    const calls = g.fake.requests.map((r) => `${r.method} ${r.path} ${r.auth}`)
    expect(calls).toEqual(expect.arrayContaining(['POST /login/oauth/access_token none', 'GET /user/installations user', 'GET /app/installations/42 jwt', 'POST /app/installations/42/access_tokens jwt', 'GET /installation/repositories installation']))
    // the installation list shows it to every role
    const list = await g.w.call(g.members.viewer, 'GET', `/api/v1/orgs/${g.org.id}/git/installations`)
    expect(list.status).toBe(200)
    expect(list.body.items).toEqual([{ id: rows[0]!.id, provider: 'github', accountLogin: 'octo-org', accountType: 'organization', repositorySelection: 'selected', suspended: false, createdAt: expect.any(String), connection: null }])
  })

  test('the same attempt cannot be used twice', async () => {
    const url = new URL(await g.startInstall(g.members.admin, g.org.id))
    url.searchParams.set('installation', '42')
    const first = new URL((await fetch(url, { redirect: 'manual' })).headers.get('location')!)
    const ok = await g.w.fetch(first.toString(), { headers: { cookie: g.members.admin.cookie } })
    expect(ok.headers.get('location')).toBe(settings(g.org.slug, 'installed=1&account=octo-org'))
    // a second code for the same state
    const again = new URL((await fetch(url, { redirect: 'manual' })).headers.get('location')!)
    const res = await g.w.fetch(again.toString(), { headers: { cookie: g.members.admin.cookie } })
    expect(res.headers.get('location')).toBe(settings(g.org.slug, 'error=state_invalid'))
    // still one row (the first callback refreshed it)
    expect((await installations(g.org.id)).length).toBe(1)
  })

  test('not_owner: whoever only works in some repositories of the installation hands it to nobody; its owner and the administrator of all of them do', async () => {
    const may = (login: string, role: string, ...repositories: string[]) => {
      for (const name of repositories) {
        const key = `octo-shared/${name}`
        g.fake.state.collaboratorRoles.set(key, new Map([...(g.fake.state.collaboratorRoles.get(key) ?? []), [login, role]]))
      }
    }
    const { org, owner } = await g.newOrg('reader')
    const refused = async (user: string, installation = 49) => {
      expect((await g.install(owner, org.id, { installation, user })).location, `${user} ${installation}`).toBe(settings(org.slug, 'error=not_owner'))
      expect(await installations(org.id)).toEqual([])
    }
    await refused('octo-member')
    await refused('octo-guest')
    // the administrator of one of two repositories
    may('octo-guest', 'admin', 'shop')
    may('octo-guest', 'maintain', 'stock')
    await refused('octo-guest')
    // the repository of somebody's own account, which others work in
    await refused('octo-member', 50)
    expect((await refusals(org.id)).map((a) => a.details.reason)).toEqual(Array(4).fill('not_owner'))

    // every repository there is today is not every one to come
    may('octo-repo-admin', 'admin', 'shop', 'stock')
    const shared = g.fixtures.installations.find((i) => i.id === 49)!
    shared.repositorySelection = 'all'
    await refused('octo-repo-admin')
    shared.repositorySelection = 'selected'
    // GitHub not answering is no refusal, and the install can go on afterwards
    const reset = g.fake.fault({ path: '/user/memberships/orgs', status: 503, times: 1 })
    try {
      expect((await g.install(owner, org.id, { installation: 49, user: 'octo-repo-admin' })).location).toBe(settings(org.slug, 'error=github_unavailable'))
    } finally {
      reset()
    }
    // as GitHub lets them install it
    const installed = settings(org.slug, 'installed=1&account=octo-shared')
    expect((await g.install(owner, org.id, { installation: 49, user: 'octo-repo-admin' })).location).toBe(installed)
    expect((await g.install(owner, org.id, { installation: 49, user: 'octo-colleague' })).location).toBe(installed)
    await g.until(10_000, async () => (await repoNames(org.id, owner)).length === 2, 'the sync lists 2 repositories')
  })

  test('not_owner: the person cannot see the installation; nothing is attached and the refusal is audited', async () => {
    const { org, owner } = await g.newOrg('notowner')
    const out = await g.install(owner, org.id, { installation: 42, user: 'octo-hidden-user' })
    expect(out.location).toBe(settings(org.slug, 'error=not_owner'))
    expect(out.location).not.toContain('/orgs/')
    expect(await installations(org.id)).toEqual([])
    const audit = await refusals(org.id)
    expect(audit.map((a) => a.details)).toEqual([{ provider: 'github', reason: 'not_owner', external_id: '42' }])
    expect(audit[0]!.actor_id).toBe(owner.userId)
    // the log says which parameters arrived, never their values
    const line = g.w.lines.map((l) => JSON.parse(l)).find((l) => l.event === 'github_install_refused' && l.reason === 'not_owner')
    expect(line.params).toEqual(['code', 'installation_id', 'setup_action', 'state'])
    expect(JSON.stringify(line)).not.toContain(new URL(out.callback).searchParams.get('code')!)
  })

  test('a colleague who was handed the Git step installs without being a member; taken back during the install, nothing is attached', async () => {
    const { org, owner } = await g.newOrg('handed')
    const colleague = await g.w.signIn(`it-${Date.now().toString(36)}@octo.test`)
    const handOver = async () => {
      const made = await g.w.call(owner, 'POST', `/api/v1/orgs/${org.id}/setup/handovers`, { step: 'git', email: colleague.email })
      expect(made.status).toBe(201)
      expect((await g.w.call(colleague, 'POST', '/api/v1/setup-handovers/accept', { token: new URL(made.body.url).hash.replace('#token=', '') })).status).toBe(200)
      return made.body.handover.id as string
    }
    const first = await handOver()
    const url = new URL(await g.startInstall(colleague, org.id))
    url.searchParams.set('installation', '48')
    url.searchParams.set('user', 'octo-colleague')
    const callback = (await fetch(url, { redirect: 'manual' })).headers.get('location')!
    expect((await g.w.call(owner, 'DELETE', `/api/v1/orgs/${org.id}/setup/handovers/${first}`)).status).toBe(204)
    const late = await g.w.fetch(callback, { headers: { cookie: colleague.cookie } })
    expect(late.headers.get('location')).not.toContain('installed=1')
    expect(await installations(org.id)).toEqual([])

    await handOver()
    const out = await g.install(colleague, org.id, { installation: 48, user: 'octo-colleague' })
    expect(out.location).toBe(settings(org.slug, 'installed=1&account=octo-colleague'))
    expect((await installations(org.id)).map((r) => [r.external_id, r.installed_by])).toEqual([['48', colleague.userId]])
    expect((await g.w.call(owner, 'GET', `/api/v1/orgs/${org.id}/setup`)).body.git.connections).toBe(1)
    // connecting is all they do: the repositories, and removing it, stay with the members
    const id = (await g.w.call(owner, 'GET', `/api/v1/orgs/${org.id}/git/installations`)).body.items[0].id
    expect((await g.w.call(colleague, 'GET', `/api/v1/orgs/${org.id}/repositories?limit=10`)).status).toBe(404)
    expect((await g.w.call(colleague, 'DELETE', `/api/v1/orgs/${org.id}/git/installations/${id}`, { confirm: 'octo-colleague' })).status).toBe(404)
  })

  test('already_attached: installation 42 belongs to the first organisation; another gets ?error=already_attached and nothing changes', async () => {
    const before = await g.w.t.admin`select row_to_json(g)::text as r from git_installations g order by id`
    const { org, owner } = await g.newOrg('second')
    const out = await g.install(owner, org.id, { installation: 42 })
    expect(out.location).toBe(settings(org.slug, 'error=already_attached&account=octo-org'))
    expect(await installations(org.id)).toEqual([])
    expect(await g.w.t.admin`select row_to_json(g)::text as r from git_installations g order by id`).toEqual(before)
    expect((await refusals(org.id)).map((a) => a.details.reason)).toEqual(['already_attached'])
    // the first organisation still has it, with its repositories
    expect((await repoNames(g.org.id)).length).toBe(3)
  })

  test("state_invalid: another person's attempt, an attempt 16 minutes old, and a callback without installation_id", async () => {
    const { org, owner } = await g.newOrg('state')
    // another person of the same organisation (an admin too) follows the owner's install
    const other = await g.w.signIn(`other-admin-${Date.now().toString(36)}@octo.test`)
    await g.w.t.admin`insert into memberships (org_id, user_id, role) values (${org.id}, ${other.userId}, 'admin')`
    const url = new URL(await g.startInstall(owner, org.id))
    url.searchParams.set('installation', '42')
    const cb = (await fetch(url, { redirect: 'manual' })).headers.get('location')!
    const foreign = await g.w.fetch(cb, { headers: { cookie: other.cookie } })
    expect(foreign.status).toBe(302)
    expect(foreign.headers.get('location')).toMatch(/\?error=state_invalid$/)
    expect(foreign.headers.get('location')).not.toContain(org.slug === '' ? '#' : `/o/${org.slug}/`)

    // 16 minutes after the start (fake clock)
    const late = new URL(await g.startInstall(owner, org.id))
    late.searchParams.set('installation', '42')
    const lateCb = (await fetch(late, { redirect: 'manual' })).headers.get('location')!
    g.w.clock.now += 16 * 60_000
    try {
      const res = await g.w.fetch(lateCb, { headers: { cookie: owner.cookie } })
      expect(res.headers.get('location')).toMatch(/\?error=state_invalid$/)
    } finally {
      g.w.clock.now -= 16 * 60_000
    }

    // without installation_id
    const out = await g.install(owner, org.id, { query: { installation_id: '' } })
    expect(out.location).toBe(settings(org.slug, 'error=state_invalid'))
    expect(await installations(org.id)).toEqual([])
    const reasons = [...(await refusals(org.id)), ...(await refusals(null))].map((a) => a.details.reason)
    expect(reasons.filter((r) => r === 'state_invalid').length).toBeGreaterThanOrEqual(2)
  })

  test('without state: the single open attempt of the person is used; with two open ones it is refused', async () => {
    const { org, owner } = await g.newOrg('nostate')
    const one = await g.install(owner, org.id, { installation: 42, user: 'octo-hidden-user', query: { state: '' } })
    // the attempt was found without its state (the refusal is the ownership proof, not the state)
    expect(one.location).toBe(settings(org.slug, 'error=not_owner'))
    await g.startInstall(owner, org.id)
    await g.startInstall(owner, org.id)
    const two = await g.install(owner, org.id, { installation: 42, query: { state: '' } })
    expect(two.location).toMatch(/error=state_invalid$/)
  })

  test("github_unavailable: GitHub's code exchange answers 500; a retry with a fresh code within 15 minutes attaches", async () => {
    const { org, owner } = await g.newOrg('retry')
    const url = new URL(await g.startInstall(owner, org.id))
    url.searchParams.set('installation', '43')
    url.searchParams.set('user', 'octo-hidden-user')
    const removeFault = g.fake.fault({ method: 'POST', path: '/login/oauth/access_token', status: 500, body: { message: 'boom' }, times: 1 })
    try {
      const cb1 = (await fetch(url, { redirect: 'manual' })).headers.get('location')!
      const r1 = await g.w.fetch(cb1, { headers: { cookie: owner.cookie } })
      expect(r1.headers.get('location')).toBe(settings(org.slug, 'error=github_unavailable'))
    } finally {
      removeFault()
    }
    // the attempt is still open: the install page gives a fresh code for the same state
    g.w.clock.now += 10 * 60_000
    try {
      const cb2 = (await fetch(url, { redirect: 'manual' })).headers.get('location')!
      const r2 = await g.w.fetch(cb2, { headers: { cookie: owner.cookie } })
      expect(`${r2.status} ${r2.headers.get('location')} ${await r2.text()}`).toBe(`302 ${settings(org.slug, 'installed=1&account=octo-hidden')} `)
    } finally {
      g.w.clock.now -= 10 * 60_000
    }
    expect((await installations(org.id)).map((r) => r.external_id)).toEqual(['43'])
    // the user-installations list and the installation read answering 503 are github_unavailable too
    for (const path of ['/user/installations', '/app/installations/43']) {
      const o2 = await g.newOrg(`unavail${path.length}`)
      const remove = g.fake.fault({ path, status: 503, times: 1 })
      try {
        const out = await g.install(o2.owner, o2.org.id, { installation: 43, user: 'octo-hidden-user' })
        expect(out.location).toBe(settings(o2.org.slug, 'error=github_unavailable'))
      } finally {
        remove()
      }
    }
  })

  test('a signed-out callback answers 401 and attaches nothing; GitHub answering error=access_denied is cancelled', async () => {
    const { org, owner } = await g.newOrg('signedout')
    const url = new URL(await g.startInstall(owner, org.id))
    url.searchParams.set('installation', '42')
    const cb = (await fetch(url, { redirect: 'manual' })).headers.get('location')!
    const res = await g.w.fetch(cb)
    expect(res.status).toBe(401)
    expect(await installations(org.id)).toEqual([])
    const denied = await g.install(owner, org.id, { query: { error: 'access_denied', code: '' } })
    expect(denied.location).toBe(settings(org.slug, 'error=cancelled'))
  })

  test('approval_requested: a member of the GitHub organisation could only ask its owners; nothing is attached', async () => {
    const { org, owner } = await g.newOrg('requested')
    // GitHub sends no installation, and not always the code or the state (then also with several open attempts)
    for (const query of [{ code: '' }, { code: '', state: '' }, {}, { state: '' }] as Record<string, string>[]) {
      const out = await g.install(owner, org.id, { query: { setup_action: 'request', installation_id: '', ...query } })
      expect(out.location, JSON.stringify(query)).toBe(settings(org.slug, 'error=approval_requested'))
    }
    expect(await installations(org.id)).toEqual([])
    expect((await refusals(org.id)).map((a) => a.details)).toEqual(Array(4).fill({ provider: 'github', reason: 'approval_requested' }))
  })

  test('roles: editors and viewers get 403 on install, detach and sync (each writes authz.denied); a viewer lists repositories', async () => {
    const inst = (await installations(g.org.id))[0]!
    for (const role of ['editor', 'viewer'] as const) {
      const who = g.members[role]
      const calls = [
        await g.w.call(who, 'POST', `/api/v1/orgs/${g.org.id}/git/github/install`),
        await g.w.call(who, 'DELETE', `/api/v1/orgs/${g.org.id}/git/installations/${inst.id}`, { confirm: 'octo-org' }),
        await g.w.call(who, 'POST', `/api/v1/orgs/${g.org.id}/repositories/sync`, {}),
      ]
      expect(calls.map((c) => c.status)).toEqual([403, 403, 403])
      const denied = (await g.w.t.admin`select details from audit_events where org_id = ${g.org.id} and action = 'authz.denied' and actor_id = ${who.userId}`) as Array<{ details: { action: string } }>
      expect(denied.map((d) => d.details.action).sort()).toEqual(['git.installation.manage', 'git.installation.manage', 'git.installation.manage'])
    }
    expect((await repoNames(g.org.id, g.members.viewer)).length).toBe(3)
  })

  test('install start: 10 per hour per organisation', async () => {
    const { org, owner } = await g.newOrg('quota')
    for (let i = 0; i < 10; i++) expect((await g.w.call(owner, 'POST', `/api/v1/orgs/${org.id}/git/github/install`)).status).toBe(200)
    const res = await g.w.call(owner, 'POST', `/api/v1/orgs/${org.id}/git/github/install`)
    expect(res.status).toBe(429)
    expect(res.body.error.code).toBe('rate_limited')
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
  })
})

describe('existing personal installation', () => {
  async function authorize(tag: string, login: string) {
    const owner = await g.w.signIn(`${tag}-${Date.now().toString(36)}@octo.test`)
    const space = await g.w.call(owner, 'POST', '/api/v1/me/personal-space')
    expect(space.status).toBe(200)
    const org = space.body.org
    const start = await g.w.call(owner, 'POST', `/api/v1/orgs/${org.id}/git/github/install?existing=personal`)
    expect(start.status).toBe(200)
    const url = new URL(start.body.url)
    expect(url.pathname).toBe('/login/oauth/authorize')
    expect(url.searchParams.get('client_id')).toBe(g.fake.clientId)
    url.searchParams.set('login', login)
    const cb = new URL((await fetch(url, { redirect: 'manual' })).headers.get('location')!)
    expect([...cb.searchParams.keys()].sort()).toEqual(['code', 'state'])
    const finish = async () => (await g.w.fetch(cb.toString(), { headers: { cookie: owner.cookie } })).headers.get('location')
    return { org, owner, cb, finish }
  }

  test('the personal reconnect route cannot attach a personal installation to a team', async () => {
    const start = await g.w.call(g.members.owner, 'POST', `/api/v1/orgs/${g.org.id}/git/github/install?existing=personal`)
    expect(start.status).toBe(403)
  })

  test('a code and state select only the authenticated user among multiple installations and sync their repositories', async () => {
    const { org, owner, finish } = await authorize('personalapp', 'octo-owner')
    expect(await finish()).toBe(settings(org.slug, 'installed=1&account=octo-owner'))
    expect((await installations(org.id)).map(i => i.external_id)).toEqual(['45'])
    await g.until(10_000, async () => (await repoNames(org.id, owner)).length === 1, 'the personal repository is synced')
    expect(await repoNames(org.id, owner)).toEqual(['octo-owner/personal'])
    expect(await finish()).toBe(settings(org.slug, 'error=state_invalid'))

    const other = await authorize('anotherpersonal', 'octo-owner')
    expect(await other.finish()).toBe(settings(other.org.slug, 'error=already_attached&account=octo-owner'))
    expect(await installations(other.org.id)).toEqual([])
  })

  test('an organization and a visible personal installation belonging to someone else are both ineligible', async () => {
    const { org, finish } = await authorize('nopersonal', 'octo-hidden-user')
    expect(await finish()).toBe(settings(org.slug, 'error=personal_not_installed'))
    expect(await installations(org.id)).toEqual([])
  })

  test('an injected installation id, changed purpose or missing state cannot select an installation', async () => {
    const { org, cb, finish } = await authorize('wrongpersonal', 'octo-owner')
    cb.searchParams.set('installation_id', '44')
    expect(await finish()).toBe(settings(org.slug, 'error=state_invalid'))
    const state = cb.searchParams.get('state')!
    expect(state).toMatch(/^personal\.[A-Za-z0-9_-]{43}$/)
    cb.searchParams.set('state', state.slice('personal.'.length))
    expect(await finish()).toMatch(/\?error=state_invalid$/)
    cb.searchParams.delete('state')
    expect(await finish()).toBe(settings(org.slug, 'error=state_invalid'))
    cb.searchParams.delete('installation_id')
    expect(await finish()).toBe(settings(org.slug, 'error=state_invalid'))
    expect(await installations(org.id)).toEqual([])
  })

  test('a different owner in the App response stops the attachment', async () => {
    const { org, finish } = await authorize('changedowner', 'octo-owner')
    const reset = g.fake.fault({ method: 'GET', path: '/app/installations/45', status: 200, times: 1,
      body: { id: 45, account: { type: 'User', id: 5002, login: 'octo-hidden-user' } } })
    try {
      expect(await finish()).toBe(settings(org.slug, 'error=not_owner'))
      expect(await installations(org.id)).toEqual([])
    } finally {
      reset()
    }
  })
})

describe('reconnect a named installation to a team', () => {
  async function authorize(account: string, org = g.org, who = g.members.admin) {
    const start = await g.w.call(who, 'POST', `/api/v1/orgs/${org.id}/git/github/install?teamAccount=${account}`)
    expect(start.status).toBe(200)
    const url = new URL(start.body.url)
    expect(url.pathname).toBe('/login/oauth/authorize')
    url.searchParams.set('login', 'octo-team-admin')
    const cb = new URL((await fetch(url, { redirect: 'manual' })).headers.get('location')!)
    const finish = async () => (await g.w.fetch(cb.toString(), { headers: { cookie: who.cookie } })).headers.get('location')
    return { cb, finish }
  }

  test('an admin shares only their named personal account, syncs it once and cannot take it into another team', async () => {
    const { finish } = await authorize('Octo-Team-Admin')
    expect(await finish()).toBe(settings(g.org.slug, 'installed=1&account=octo-team-admin'))
    await g.until(10_000, async () => (await repoNames(g.org.id)).includes('octo-team-admin/demo'), 'team repository sync')
    expect(await repoNames(g.org.id)).not.toContain('octo-team/code')
    expect(await finish()).toBe(settings(g.org.slug, 'error=state_invalid'))
    const { org, owner } = await g.newOrg('otherteam')
    const other = await authorize('octo-team-admin', org, owner)
    expect(await other.finish()).toBe(settings(org.slug, 'error=already_attached&account=octo-team-admin'))
    expect(await installations(org.id)).toEqual([])
  })

  test('a visible organisation needs an active GitHub owner of that exact organisation', async () => {
    const { org, owner } = await g.newOrg('orgaccount')
    for (const [state, role, id] of [['active', 'member', 7004], ['pending', 'admin', 7004], ['active', 'admin', 7001], ['active', 'admin', 7004]] as const) {
      const reset = g.fake.fault({ method: 'GET', path: '/user/memberships/orgs', status: 200, times: 1,
        body: [{ state, role, organization: { id } }] })
      try {
        const { finish } = await authorize('octo-team', org, owner)
        if (state === 'active' && role === 'admin' && id === 7004) {
          expect(await finish()).toBe(settings(org.slug, 'installed=1&account=octo-team'))
          await g.until(10_000, async () => (await repoNames(org.id, owner)).length === 1, 'organisation repository sync')
          expect(await repoNames(org.id, owner)).toEqual(['octo-team/code'])
        } else {
          expect(await finish()).toBe(settings(org.slug, 'error=not_owner'))
          expect(await installations(org.id)).toEqual([])
        }
      } finally {
        reset()
      }
    }
  })

  test('a team reconnect cannot fall back to an install without state or take an id from the URL', async () => {
    const { org, owner } = await g.newOrg('teamstate')
    const { cb, finish } = await authorize('octo-team-admin', org, owner)
    cb.searchParams.set('installation_id', '45')
    expect(await finish()).toBe(settings(org.slug, 'error=state_invalid'))
    cb.searchParams.delete('state')
    expect(await finish()).toBe(settings(org.slug, 'error=state_invalid'))
    expect(await installations(org.id)).toEqual([])
  })

  test('a team admin removed while authorising cannot finish the connection', async () => {
    const { org, owner } = await g.newOrg('teamrevoked')
    const admin = g.members.admin
    await addMember(g.w, org.id, admin, 'admin')
    const { finish } = await authorize('octo-team-admin', org, admin)
    expect((await g.w.call(owner, 'DELETE', `/api/v1/orgs/${org.id}/members/${admin.userId}`)).status).toBe(204)
    expect(await finish()).toMatch(/\?error=state_invalid$/)
    expect(await installations(org.id)).toEqual([])
  })

  test('other users, unknown names and unauthorised callers cannot attach', async () => {
    const { org, owner } = await g.newOrg('teamdenied')
    for (const name of ['octo-owner', 'missing-login']) {
      const { finish } = await authorize(name, org, owner)
      expect(await finish()).toBe(settings(org.slug, 'error=not_owner'))
    }
    expect(await installations(org.id)).toEqual([])
    const path = (id: string) => `/api/v1/orgs/${id}/git/github/install?teamAccount=octo-team`
    for (const who of [g.members.editor, g.members.viewer]) expect((await g.w.call(who, 'POST', path(g.org.id))).status).toBe(403)
    const personal = await g.w.call(owner, 'POST', '/api/v1/me/personal-space')
    expect((await g.w.call(owner, 'POST', path(personal.body.org.id))).status).toBe(403)
    expect((await g.w.call(owner, 'POST', path(org.id) + '&existing=personal')).status).toBe(400)
  })
})

describe('detach', () => {
  test('a wrong confirm answers 400 confirm_mismatch and changes nothing; a correct one detaches and stops tokens', async () => {
    const { org, owner } = await g.newOrg('detach')
    // installation 44 (250 repositories) for this organisation
    const out = await g.install(owner, org.id, { installation: 44 })
    expect(`${out.answer.status} ${out.location} ${out.answer.text}`).toBe(`302 ${settings(org.slug, 'installed=1&account=octo-big')} `)
    const inst = (await installations(org.id))[0]!
    await g.until(15_000, async () => (await repoNames(org.id, owner)).length === 100, 'the big installation is synced')
    const wrong = await g.w.call(owner, 'DELETE', `/api/v1/orgs/${org.id}/git/installations/${inst.id}`, { confirm: 'octo-org' })
    expect(wrong.status).toBe(400)
    expect(wrong.body.error.code).toBe('confirm_mismatch')
    expect((await installations(org.id))[0]!.removed_at).toBeNull()

    const ok = await g.w.call(owner, 'DELETE', `/api/v1/orgs/${org.id}/git/installations/${inst.id}`, { confirm: 'octo-big' })
    expect(ok.status).toBe(200)
    expect(ok.body).toEqual({ uninstallUrl: `${g.fake.webUrl}/organizations/octo-big/settings/installations/44`, repositoriesRemoved: 250 })
    expect((await installations(org.id))[0]!.removed_at).not.toBeNull()
    expect(await repoNames(org.id, owner)).toEqual([])
    const tokenCalls = g.fake.requests.length
    const err = await g.w.deps.git.tokens!.installationToken({ orgId: org.id, installationId: inst.id, permissionSet: 'runner', purpose: 'runner' }).catch((e: unknown) => e)
    expect((err as { reason?: string }).reason).toBe('removed')
    expect(g.fake.requests.length).toBe(tokenCalls)
    // detached twice: 404; the audit row says how many repositories went
    expect((await g.w.call(owner, 'DELETE', `/api/v1/orgs/${org.id}/git/installations/${inst.id}`, { confirm: 'octo-big' })).status).toBe(404)
    const audit = (await g.w.t.admin`select details from audit_events where org_id = ${org.id} and action = 'git.installation.detached'`) as Array<{ details: unknown }>
    expect(audit.map((a) => a.details)).toEqual([{ provider: 'github', external_id: '44', repositories_removed: 250 }])
    // detached, the installation can be attached again (to this or another organisation)
    const again = await g.install(owner, org.id, { installation: 44 })
    expect(again.location).toBe(settings(org.slug, 'installed=1&account=octo-big'))
    const rows = await installations(org.id)
    expect(rows.length).toBe(1)
    expect(rows[0]!.removed_at).toBeNull()
    const reattached = (await g.w.t.admin`select details from audit_events where org_id = ${org.id} and action = 'git.installation.attached' order by occurred_at desc limit 1`) as Array<{ details: { reattached: boolean } }>
    expect(reattached[0]!.details.reattached).toBe(true)
  })
})

describe('without the App', () => {
  test('the GitHub routes answer 503 github_app_not_configured and the lists still answer', async () => {
    const w = await orgsWorld()
    try {
      const owner = await w.signIn(`noapp-${Date.now().toString(36)}@octo.test`)
      const created = await w.call(owner, 'POST', '/api/v1/orgs', { name: 'No App', slug: `noapp-${Date.now().toString(36)}` })
      const orgId = created.body.org.id as string
      const install = await w.call(owner, 'POST', `/api/v1/orgs/${orgId}/git/github/install`)
      expect(install.status).toBe(503)
      expect(install.body.error).toMatchObject({ code: 'unavailable', details: { reason: 'github_app_not_configured' } })
      const cb = await w.call(owner, 'GET', '/api/v1/git/github/callback?code=x&installation_id=1&state=y')
      expect(cb.status).toBe(503)
      const hook = await w.fetch('http://localhost:8080/api/v1/webhooks/github', { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': 'ping', 'x-github-delivery': 'd-1' }, body: '{}' })
      expect(hook.status).toBe(503)
      const sync = await w.call(owner, 'POST', `/api/v1/orgs/${orgId}/repositories/sync`, {})
      expect(sync.status).toBe(503)
      expect((await w.call(owner, 'GET', `/api/v1/orgs/${orgId}/repositories`)).status).toBe(200)
      expect((await w.call(owner, 'GET', `/api/v1/orgs/${orgId}/git/installations`)).body).toEqual({ items: [] })
      await expect(w.deps.git.botIdentity('ghs_none')).rejects.toThrow('not configured')
    } finally {
      await w.close()
    }
  })
})
