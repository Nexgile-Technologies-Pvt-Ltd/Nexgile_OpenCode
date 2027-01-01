/**
 * BRN-4 on PostgreSQL and OPS-01's fake GitHub: a person links their own GitHub account (the App's user authorization
 * through PLT-05's one callback), the organisation's setting "Agents read only repositories the person can open on the
 * Git host", which repositories a person may have the agent read (GitHub's collaborator permission, kept 10 minutes,
 * failing closed), and an Ask the agent turn with the setting on: it runs on an agent workspace of only the person's
 * repositories, its prompt and answer name the others, and a citation of one of them is dropped; the MCP tools
 * `get_push_changes` and `get_code_coverage` apply the same rule to the token's person.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { SpecAgentChatEvent, SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { SentAgentChatMessage } from '@nexgile/platform-client'
import { clearPersonAccessCache, personRepositoryAccess, PERSON_ACCESS_CACHE_MS } from '../src/modules/repository-rights/person-access.ts'
import { accessKeyOf } from '../src/modules/repository-rights/person-access.ts'
import { narrowFacts, personScopeCheck, repositoryNotRead } from '../src/specs/agent-jobs/person-scope.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../src/specs/store.ts'
import { agentChatEnvOf, configureAgentChat } from '../src/specs/agent-chat/env.ts'
import type { AgentChatEnv } from '../src/specs/agent-chat/service.ts'
import { agentChatTurns, agentChatTurnsIdle, type AgentChatTurnsDeps } from '../src/specs/agent-chat/turns.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from './helpers/fake-runner-calls.ts'
import { shareAiConnection } from './helpers/ai-connection.ts'
import { githubWorld, type GitHubWorld } from './helpers/github-world.ts'
import { issueTestGrant } from './helpers/oauth.ts'
import { BASE, orgsWorld, type Person } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

let g: GitHubWorld
const repo: Record<'alpha' | 'beta' | 'gamma', string> = { alpha: '', beta: '', gamma: '' }

beforeAll(async () => {
  g = await githubWorld()
  const out = await g.install(g.members.admin, g.org.id, { installation: 42 })
  expect(out.location).toContain('installed=1')
  await g.until(10_000, async () => ((await g.w.t.admin`select 1 from repositories where org_id = ${g.org.id} and removed_at is null`) as unknown[]).length === 3, 'the 3 repositories')
  for (const r of (await g.w.t.admin`select id, full_name from repositories where org_id = ${g.org.id}`) as Array<{ id: string; full_name: string }>) {
    repo[r.full_name.split('/')[1] as keyof typeof repo] = r.id
  }
  // octo-owner may write alpha and read gamma; octo-hidden-user has no role on either (both private; beta is public)
  await role('octo-org/alpha', 'octo-owner', 'write')
  await role('octo-org/gamma', 'octo-owner', 'triage')
}, 120_000)

afterAll(async () => {
  await agentChatTurnsIdle()
  configureAgentChat(null)
  await g?.close()
})

async function role(fullName: string, login: string, r: string): Promise<void> {
  const res = await fetch(`${g.fake.apiUrl}/_dev/repos/${fullName}/collaborators`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login, role: r }) })
  expect(res.status).toBe(200)
}

/** Starts a link as `who`, passes GitHub's page as `login` (with `query` changes), and returns where the callback sends them. */
async function link(who: Person, login: string, opts: { query?: Record<string, string>; as?: Person } = {}): Promise<{ location: string; state: string; status: number }> {
  const res = await g.w.call(who, 'POST', '/api/v1/me/git-identities/github')
  expect(res.status).toBe(200)
  const url = new URL(res.body.url as string)
  const state = url.searchParams.get('state')!
  url.searchParams.set('login', login)
  const page = await fetch(url, { redirect: 'manual' })
  const callback = new URL(page.headers.get('location')!)
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v === '') callback.searchParams.delete(k)
    else callback.searchParams.set(k, v)
  }
  const back = await g.w.fetch(callback.toString(), { headers: { cookie: (opts.as ?? who).cookie }, redirect: 'manual' })
  return { location: back.headers.get('location') ?? '', state, status: back.status }
}

async function identities(who: Person) {
  const res = await g.w.call(who, 'GET', '/api/v1/me/git-identities')
  expect(res.status).toBe(200)
  return res.body as { identities: Array<{ provider: string; login: string; linkedAt: string }>; github: { available: boolean } }
}

const audit = async (action: string, actor: string) =>
  (await g.w.t.admin`select details, org_id, target_id from audit_events where action = ${action} and actor_id = ${actor} order by occurred_at, id`) as Array<{ details: Record<string, unknown>; org_id: string | null; target_id: string }>

describe('link your GitHub account', () => {
  test('the person links octo-owner: GitHub authorizes the App, the callback keeps the id and login (never a token) and lands on the account page', async () => {
    const who = g.members.owner
    expect(await identities(who)).toEqual({ identities: [], github: { available: true } })
    const res = await g.w.call(who, 'POST', '/api/v1/me/git-identities/github')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const url = new URL(res.body.url as string)
    expect(`${url.origin}${url.pathname}`).toBe(`${g.fake.webUrl}/login/oauth/authorize`)
    expect(url.searchParams.get('client_id')).toBe(g.fake.clientId)
    expect(url.searchParams.get('allow_signup')).toBe('false')
    const state = url.searchParams.get('state')!
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/)
    // only the state's hash is kept, bound to the person, for 15 minutes
    const [attempt] = (await g.w.t.admin`select encode(state_hash, 'hex') as h, user_id, expires_at - created_at as life from user_git_link_attempts where user_id = ${who.userId}`) as Array<{ h: string; user_id: string; life: string }>
    expect(attempt!.h).toBe(createHash('sha256').update(state).digest('hex'))
    expect(String(attempt!.life)).toContain('00:15:00')

    const out = await link(who, 'octo-owner')
    expect(out.status).toBe(302)
    expect(out.location).toBe('/account/git-accounts?linked=github')
    const list = await identities(who)
    expect(list.identities).toEqual([{ provider: 'github', login: 'octo-owner', linkedAt: expect.any(String) }])
    const rows = (await g.w.t.admin`select row_to_json(i)::text as r from user_git_identities i where user_id = ${who.userId}`) as Array<{ r: string }>
    expect(rows.length).toBe(1)
    expect(rows[0]!.r).toContain('"host_user_id":5001')
    expect(rows[0]!.r).not.toMatch(/gh[ousr]_|token/i)
    expect((await audit('user.git_identity_linked', who.userId)).map((a) => [a.details, a.org_id, a.target_id])).toEqual([[{ provider: 'github', relinked: false }, null, who.userId]])
    // GitHub was asked with the App's credentials for the code, then as the person once
    const calls = g.fake.requests.map((r) => `${r.method} ${r.path} ${r.auth}`)
    expect(calls).toEqual(expect.arrayContaining(['POST /login/oauth/access_token none', 'GET /user user']))
    // nothing of an organisation was attached by a link
    expect(((await g.w.t.admin`select count(*)::int as n from git_installations where org_id = ${g.org.id}`) as Array<{ n: number }>)[0]!.n).toBe(1)
  })

  test('a used state, a state of another person, a callback without code, and one 16 minutes late are refused; nothing is linked', async () => {
    const who = g.members.viewer
    // the first use links; the same state again is refused
    const first = await link(who, 'octo-hidden-user')
    expect(first.location).toBe('/account/git-accounts?linked=github')
    const again = await g.w.fetch(`${BASE}/api/v1/git/github/callback?code=x&state=${first.state}`, { headers: { cookie: who.cookie }, redirect: 'manual' })
    expect(again.headers.get('location')).toBe('/account/git-accounts?error=state_invalid')
    expect((await g.w.call(who, 'DELETE', '/api/v1/me/git-identities/github')).status).toBe(204)

    // another person's link: for them it is no link of theirs (PLT-05's install answers), and the owner's attempt stays open
    const editor = g.members.editor
    const foreign = await link(who, 'octo-hidden-user', { as: editor })
    expect(foreign.location).not.toContain('linked=github')
    expect((await identities(editor)).identities).toEqual([])
    expect((await identities(who)).identities).toEqual([])
    const open = (await g.w.t.admin`select consumed_at from user_git_link_attempts where state_hash = ${createHash('sha256').update(foreign.state).digest()}`) as Array<{ consumed_at: Date | null }>
    expect(open[0]!.consumed_at).toBeNull()

    // no code
    const noCode = await link(who, 'octo-hidden-user', { query: { code: '' } })
    expect(noCode.location).toBe('/account/git-accounts?error=state_invalid')
    // GitHub refused the code
    const badCode = await link(who, 'octo-hidden-user', { query: { code: 'not-a-code' } })
    expect(badCode.location).toBe('/account/git-accounts?error=state_invalid')
    // cancelled on GitHub
    const cancelled = await link(who, 'octo-hidden-user', { query: { code: '', error: 'access_denied' } })
    expect(cancelled.location).toBe('/account/git-accounts?error=cancelled')

    // 16 minutes later (the platform's clock)
    const res = await g.w.call(who, 'POST', '/api/v1/me/git-identities/github')
    const late = new URL(res.body.url as string)
    late.searchParams.set('login', 'octo-hidden-user')
    const cb = (await fetch(late, { redirect: 'manual' })).headers.get('location')!
    g.w.clock.now += 16 * 60_000
    try {
      const out = await g.w.fetch(cb, { headers: { cookie: who.cookie }, redirect: 'manual' })
      expect(out.headers.get('location')).toBe('/account/git-accounts?error=state_invalid')
    } finally {
      g.w.clock.now -= 16 * 60_000
    }
    expect((await identities(who)).identities).toEqual([])
    // every refusal is logged with its reason and the parameter names, never a value
    const lines = g.w.lines.map((l) => JSON.parse(l)).filter((l) => l.event === 'github_link_refused')
    expect(lines.map((l) => l.reason).sort()).toEqual(['cancelled', 'state_invalid', 'state_invalid', 'state_invalid', 'state_invalid'])
    expect(JSON.stringify(lines)).not.toContain(first.state)
  })

  test('already_linked: a GitHub account another person linked is refused; a person who links another account is relinked', async () => {
    const owner = g.members.owner
    const admin = g.members.admin
    const out = await link(admin, 'octo-owner')
    expect(out.location).toBe('/account/git-accounts?error=already_linked')
    expect((await identities(admin)).identities).toEqual([])
    expect((await identities(owner)).identities.map((i) => i.login)).toEqual(['octo-owner'])

    // the admin links another account, then a third: the second is a relink
    expect((await link(admin, 'octo-hidden-user')).location).toBe('/account/git-accounts?linked=github')
    expect((await g.w.call(admin, 'DELETE', '/api/v1/me/git-identities/github')).status).toBe(204)
    expect((await g.w.call(admin, 'DELETE', '/api/v1/me/git-identities/github')).status).toBe(404)
    const rows = await audit('user.git_identity_unlinked', admin.userId)
    expect(rows.map((r) => r.details)).toEqual([{ provider: 'github' }])
  })

  test('the routes are the signed-in person\'s only: signed out is 401, and link answers 503 where the App is not set up', async () => {
    expect((await g.w.call(null, 'GET', '/api/v1/me/git-identities')).status).toBe(401)
    expect((await g.w.call(null, 'POST', '/api/v1/me/git-identities/github')).status).toBe(401)
    const bare = await orgsWorld()
    try {
      const p = await bare.signIn(`bare-${Date.now().toString(36)}@octo.test`)
      expect((await bare.call(p, 'GET', '/api/v1/me/git-identities')).body).toEqual({ identities: [], github: { available: false } })
      const res = await bare.call(p, 'POST', '/api/v1/me/git-identities/github')
      expect(res.status).toBe(503)
      expect(res.body.error).toMatchObject({ code: 'unavailable', details: { reason: 'github_app_not_configured' } })
    } finally {
      await bare.close()
    }
  })
})

describe('the organisation setting', () => {
  const path = () => `/api/v1/orgs/${g.org.id}/git/settings`

  test('off by default; every member reads it; owners and admins change it, audited once per change; others are refused', async () => {
    // CTL-5: what it closes and for whom is for whoever may change it
    const repositories = { by: 'list', closedWorkspaces: null, people: null, silent: null }
    for (const who of [g.members.viewer, g.members.editor]) {
      const res = await g.w.call(who, 'GET', path())
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ agentReadsPersonAccess: false, repositories, updatedAt: null })
      expect((await g.w.call(who, 'PUT', path(), { agentReadsPersonAccess: true })).status).toBe(403)
    }
    const outsider = await g.newOrg('outsider')
    expect((await g.w.call(outsider.owner, 'GET', path())).status).toBe(404)
    expect((await g.w.call(outsider.owner, 'PUT', path(), { agentReadsPersonAccess: true })).status).toBe(404)
    expect((await g.w.call(g.members.admin, 'PUT', path(), { agentReadsPersonAccess: 'yes' })).status).toBe(400)
    expect((await g.w.call(g.members.admin, 'PUT', path(), { agentReadsPersonAccess: true, extra: 1 })).status).toBe(400)

    const on = await g.w.call(g.members.admin, 'PUT', path(), { agentReadsPersonAccess: true })
    expect(on.status).toBe(200)
    expect(on.body).toEqual({ agentReadsPersonAccess: true, repositories: { by: 'list', closedWorkspaces: 0, people: { linked: 1, total: 4 }, silent: [] }, updatedAt: expect.any(String) })
    // the same value again changes nothing and writes no second row
    expect((await g.w.call(g.members.owner, 'PUT', path(), { agentReadsPersonAccess: true })).status).toBe(200)
    const rows = (await g.w.t.admin`select details, actor_id from audit_events where action = 'git.settings_changed' and org_id = ${g.org.id} order by occurred_at, id`) as Array<{ details: unknown; actor_id: string }>
    expect(rows).toEqual([{ details: { agent_reads_person_access: true }, actor_id: g.members.admin.userId }])
    expect((await g.w.call(g.members.viewer, 'GET', path())).body.agentReadsPersonAccess).toBe(true)
  })
})

describe('which repositories a person may have the agent read', () => {
  const deps = () => ({ db: g.w.t.db, git: g.w.deps.git })
  const all = () => [repo.alpha, repo.beta, repo.gamma]

  test('octo-owner reads the private repositories GitHub gives them a role on; octo-hidden-user and an unlinked person only the public one', async () => {
    clearPersonAccessCache()
    const owner = await personRepositoryAccess(deps(), { orgId: g.org.id, userId: g.members.owner.userId, repositoryIds: all() })
    expect(owner).toEqual({ readable: [repo.alpha, repo.beta, repo.gamma], notRead: [] })
    await link(g.members.editor, 'octo-hidden-user')
    const editor = await personRepositoryAccess(deps(), { orgId: g.org.id, userId: g.members.editor.userId, repositoryIds: all() })
    expect(editor).toEqual({
      readable: [repo.beta],
      notRead: [
        { id: repo.alpha, fullName: 'octo-org/alpha', reason: 'no_access' },
        { id: repo.gamma, fullName: 'octo-org/gamma', reason: 'no_access' },
      ],
    })
    const viewer = await personRepositoryAccess(deps(), { orgId: g.org.id, userId: g.members.viewer.userId, repositoryIds: all() })
    expect(viewer.readable).toEqual([repo.beta])
    expect(viewer.notRead.map((n) => n.reason)).toEqual(['not_linked', 'not_linked'])
    // one token per installation and person, narrowed to the private repositories, of the person_access set
    const issued = (await g.w.t.admin`select details from audit_events where action = 'git.token.issued' and org_id = ${g.org.id} and details->>'permission_set' = 'person_access'`) as Array<{ details: Record<string, unknown> }>
    expect(issued.length).toBeGreaterThanOrEqual(2)
    expect(issued.every((r) => r.details.repositories === 2)).toBe(true)
  })

  test('answers are kept 10 minutes (a role GitHub gives later counts after that); a GitHub that does not answer fails closed and is not kept', async () => {
    clearPersonAccessCache()
    let now = Date.now()
    const d = { ...deps(), now: () => now }
    const editor = { orgId: g.org.id, userId: g.members.editor.userId, repositoryIds: [repo.alpha] }
    expect((await personRepositoryAccess(d, editor)).readable).toEqual([])
    await role('octo-org/alpha', 'octo-hidden-user', 'read')
    now += PERSON_ACCESS_CACHE_MS - 1000
    expect((await personRepositoryAccess(d, editor)).readable).toEqual([])
    now += 2000
    expect((await personRepositoryAccess(d, editor)).readable).toEqual([repo.alpha])
    await role('octo-org/alpha', 'octo-hidden-user', 'none')

    // GitHub answers 502 for the permission: not read, and asked again next time
    now += PERSON_ACCESS_CACHE_MS + 1
    const remove = g.fake.fault({ method: 'GET', path: /\/collaborators\/octo-hidden-user\/permission$/, status: 502 })
    try {
      expect((await personRepositoryAccess(d, editor)).notRead).toEqual([{ id: repo.alpha, fullName: 'octo-org/alpha', reason: 'github_unavailable' }])
    } finally {
      remove()
    }
    expect((await personRepositoryAccess(d, editor)).notRead.map((n) => n.reason)).toEqual(['no_access'])
    // a login GitHub does not know (renamed since it was linked) is no access
    await g.w.t.admin`update user_git_identities set login = 'renamed-meanwhile' where user_id = ${g.members.editor.userId}`
    clearPersonAccessCache()
    expect((await personRepositoryAccess(d, editor)).notRead.map((n) => n.reason)).toEqual(['no_access'])
    await g.w.t.admin`update user_git_identities set login = 'octo-hidden-user' where user_id = ${g.members.editor.userId}`
    // without the App configured, a private repository is never read; a public one still is
    clearPersonAccessCache()
    const none = await personRepositoryAccess({ db: g.w.t.db, git: null }, { ...editor, repositoryIds: [repo.alpha, repo.beta] })
    expect(none).toEqual({ readable: [repo.beta], notRead: [{ id: repo.alpha, fullName: 'octo-org/alpha', reason: 'github_unavailable' }] })
  })

  test('a GitLab or generic repository is never read; another organisation\'s repository id is left out', async () => {
    const id = Bun.randomUUIDv7()
    const [inst] = (await g.w.t.admin`select id from git_installations where org_id = ${g.org.id} limit 1`) as Array<{ id: string }>
    await g.w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${id}, ${g.org.id}, ${inst!.id}, 'gitlab', ${`gl-${id}`}, 'group/project', 'main', false, 'https://gitlab.test/group/project', 'https://gitlab.test/group/project.git', now())`
    const other = await g.newOrg('other-repos')
    const out = await personRepositoryAccess(deps(), { orgId: other.org.id, userId: g.members.owner.userId, repositoryIds: [repo.alpha] })
    expect(out).toEqual({ readable: [], notRead: [] })
    const gl = await personRepositoryAccess(deps(), { orgId: g.org.id, userId: g.members.owner.userId, repositoryIds: [id, repo.beta] })
    expect(gl).toEqual({ readable: [repo.beta], notRead: [{ id, fullName: 'group/project', reason: 'not_github' }] })
    await g.w.t.admin`delete from repositories where id = ${id}`
  })

  test('narrowFacts: all readable keeps the project workspace; fewer gives the access key of exactly those; the setting off is null', async () => {
    const facts = { workspaceId: 'w' as string | null, repositoryIds: [repo.alpha, repo.beta], repositoryNames: ['octo-org/alpha', 'octo-org/beta'], readingIds: [] as string[], readingNames: [] as string[], workspaceRepositoryIds: [repo.alpha], workspaceReadingIds: [] as string[] }
    expect(narrowFacts(facts, null)).toEqual({ ...facts, accessKey: null, notRead: [] })
    expect(narrowFacts(facts, { readable: new Set([repo.alpha, repo.beta]), notRead: [] })).toEqual({ ...facts, accessKey: null, notRead: [] })
    const some = narrowFacts(facts, { readable: new Set([repo.beta]), notRead: [{ id: repo.alpha, fullName: 'octo-org/alpha', reason: 'no_access' }] })
    expect(some).toEqual({ workspaceId: null, repositoryIds: [repo.beta], repositoryNames: ['octo-org/beta'], readingIds: [], readingNames: [], workspaceRepositoryIds: [repo.beta], workspaceReadingIds: [], accessKey: accessKeyOf([repo.beta]), notRead: [{ id: repo.alpha, fullName: 'octo-org/alpha', reason: 'no_access' }] })
    // RPO-5.1: a repository that is opened on demand counts too: a workspace that could open it would keep its clone
    const onDemand = { ...facts, readingIds: [repo.gamma], readingNames: ['octo-org/gamma'] }
    const without = narrowFacts(onDemand, { readable: new Set([repo.alpha, repo.beta]), notRead: [] })
    expect(without).toMatchObject({ workspaceId: null, repositoryIds: [repo.alpha, repo.beta], readingIds: [], readingNames: [], workspaceReadingIds: [], notRead: [{ id: repo.gamma, reason: 'no_access' }] })
    expect(without.accessKey).toBe(accessKeyOf([repo.alpha, repo.beta]))
    const moved = narrowFacts(onDemand, { readable: new Set([repo.beta, repo.gamma]), notRead: [] })
    expect(moved).toMatchObject({ repositoryIds: [repo.beta], readingIds: [repo.gamma], readingNames: ['octo-org/gamma'], workspaceReadingIds: [repo.gamma] })
    // the same repositories, but another one kept checked out: another workspace
    expect(moved.accessKey).toBe(accessKeyOf([repo.beta], [repo.gamma]))
    expect(new Set([moved.accessKey, accessKeyOf([repo.beta, repo.gamma]), accessKeyOf([repo.gamma], [repo.beta])]).size).toBe(3)
    expect(narrowFacts(onDemand, { readable: new Set([repo.alpha, repo.beta, repo.gamma]), notRead: [] })).toEqual({ ...onDemand, accessKey: null, notRead: [] })
    // a repository connected after the check is in neither list: not read
    const later = narrowFacts({ ...facts, repositoryIds: [...facts.repositoryIds, repo.gamma], repositoryNames: [...facts.repositoryNames, 'octo-org/gamma'] }, { readable: new Set([repo.alpha, repo.beta]), notRead: [] })
    expect(later.notRead).toEqual([{ id: repo.gamma, fullName: 'octo-org/gamma', reason: 'no_access' }])
    expect(accessKeyOf([repo.beta, repo.alpha])).toBe(accessKeyOf([repo.alpha.toUpperCase(), repo.beta]))
    expect(accessKeyOf([repo.beta])).toMatch(/^[0-9a-f]{64}$/)
    // the setting is read for each check (off: null)
    await g.w.call(g.members.admin, 'PUT', `/api/v1/orgs/${g.org.id}/git/settings`, { agentReadsPersonAccess: false })
    const check = personScopeCheck(deps())
    expect(await check({ orgId: g.org.id, projectId: Bun.randomUUIDv7(), userId: g.members.editor.userId })).toBeNull()
    expect(await repositoryNotRead(deps(), { orgId: g.org.id, userId: g.members.editor.userId, repositoryId: repo.alpha })).toBeNull()
    await g.w.call(g.members.admin, 'PUT', `/api/v1/orgs/${g.org.id}/git/settings`, { agentReadsPersonAccess: true })
    expect(await repositoryNotRead(deps(), { orgId: g.org.id, userId: g.members.editor.userId, repositoryId: repo.alpha })).toEqual({ id: repo.alpha, fullName: 'octo-org/alpha', reason: 'no_access' })
  })
})

describe('an Ask the agent turn with the setting on', () => {
  const ENGINE_WS = 'engine-ws-brn4'
  let runner: FakeRunnerCalls
  let projectId = ''
  let projectWs = ''
  const requests: SpecAgentChatRequest[] = []
  const made: Array<{ repositoryIds: string[]; accessKey?: string; id: string }> = []
  const answerText = new Map<string, string>()

  beforeAll(async () => {
    const owner = g.members.owner
    const sctx: SpecsContext = { audit: g.w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => g.w.clock.now }
    const actor = { userId: owner.userId, source: 'person' as const }
    await g.w.t.db.withOrg(
      g.org.id,
      async (tx) => {
        const project = await createProject(tx, sctx, actor, { name: 'Person access', key: 'BRN', description: 'BRN-4', visibility: 'private' })
        projectId = project.id
        await putMember(tx, sctx, actor, project.id, g.members.editor.userId, 'editor')
        await putMember(tx, sctx, actor, project.id, g.members.viewer.userId, 'viewer')
        for (const id of [repo.alpha, repo.beta]) await connectRepository(tx, sctx, actor, project.id, { gitRepositoryId: id })
      },
      { userId: owner.userId },
    )
    projectWs = Bun.randomUUIDv7()
    await g.w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider)
      values (${projectWs}, ${g.org.id}, 'Project agent BRN', ${owner.userId}, 'specs_agent', ${projectId}, 'running', 'running', 'fake')`
    await g.w.t.admin`update spec_projects set agent_workspace_id = ${projectWs} where id = ${projectId}`
    for (const [i, id] of [repo.alpha, repo.beta].entries()) await g.w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${projectWs}, ${g.org.id}, ${id}, ${i})`

    runner = createFakeRunnerCalls()
    runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
    runner.onCall('specs:agentChatSend', (args) => {
      const req = args[1] as SpecAgentChatRequest
      requests.push(req)
      let seq = 0
      const push = (event: Omit<SpecAgentChatEvent, 'chatId' | 'messageId' | 'seq'>) => void runner.push('specs:agentChatEvent', [ENGINE_WS, { chatId: req.chatId, messageId: req.messageId, seq: ++seq, ...event }])
      const text = answerText.get(req.chatId) ?? 'An answer.'
      setTimeout(() => push({ kind: 'done', text, usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.001, model: 'deepseek-chat', toolCalls: 1 }, toolsUnreachable: false }), 5)
      return { sessionId: `s-${requests.length}`, continued: false, toolsReachable: true }
    })
    runner.onCall('specs:agentChatCancel', () => ({ stopped: false }))
    const api = g.w.app()
    await shareAiConnection(api, owner, g.org.id)
    const deps: AgentChatTurnsDeps = {
      runnerCalls: runner.deps,
      runners: {
        async createAgentWorkspace(input) {
          // as PLT-07 makes it: one per project and access key
          const [found] = (await g.w.t.admin`
            select id from workspaces where spec_project_id = ${input.specProjectId} and spec_access_key is not distinct from ${input.accessKey ?? null}::text and desired_state <> 'deleted'`) as Array<{ id: string }>
          if (found) return { id: found.id } as Awaited<ReturnType<AgentChatTurnsDeps['runners']['createAgentWorkspace']>>
          const id = Bun.randomUUIDv7()
          await g.w.t.admin`
            insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider, spec_access_key)
            values (${id}, ${input.orgId}, ${`Limited ${id.slice(-6)}`}, ${input.ownerUserId}, 'specs_agent', ${input.specProjectId}, 'running', 'running', 'fake', ${input.accessKey ?? null})`
          made.push({ id, repositoryIds: [...input.repositoryIds], ...(input.accessKey ? { accessKey: input.accessKey } : {}) })
          return { id } as Awaited<ReturnType<AgentChatTurnsDeps['runners']['createAgentWorkspace']>>
        },
        async setAgentWorkspaceRepositories() {
          return { added: [], removed: [] }
        },
      },
      toolFlag: (key) => key === 'specs.mcp',
      mcpUrl: 'http://runner-reachable.test:4100/mcp',
      flushMs: 50,
      statusPollMs: 200,
      flagPollMs: 200,
      personScope: personScopeCheck({ db: g.w.t.db, git: g.w.deps.git }),
    }
    const turns = agentChatTurns(deps)
    const env: AgentChatEnv = { ...agentChatEnvOf(api.deps), now: () => Date.now(), flagEnabled: () => true, startTurn: (t) => turns.start(env, t), stopTurn: (t) => turns.stop(env, t) }
    configureAgentChat(env)
  })

  async function ask(who: Person, question: string, answer: string) {
    const created = await g.w.call(who, 'POST', `/api/v1/orgs/${g.org.id}/spec-projects/${projectId}/agent-chats`, {})
    expect(created.status).toBe(201)
    const chatId = created.body.chat.id as string
    answerText.set(chatId, answer)
    const res = await g.w.call(who, 'POST', `/api/v1/orgs/${g.org.id}/agent-chats/${chatId}/messages`, { text: question })
    expect(res.status).toBe(202)
    const sent = SentAgentChatMessage.parse(res.body)
    await g.until(10_000, async () => ((await g.w.t.admin`select 1 from spec_agent_chat_messages where id = ${sent.messageId} and status <> 'streaming'`) as unknown[]).length === 1, 'the answer to end')
    const [row] = (await g.w.t.admin`select status, text, citations, workspace_id, repositories_not_read from spec_agent_chat_messages where id = ${sent.messageId}`) as Array<{ status: string; text: string; citations: Array<Record<string, unknown>>; workspace_id: string | null; repositories_not_read: unknown }>
    const detail = await g.w.call(who, 'GET', `/api/v1/orgs/${g.org.id}/agent-chats/${chatId}`)
    expect(detail.status).toBe(200)
    const json = (detail.body.messages as Array<Record<string, unknown>>).find((m) => m.id === sent.messageId)!
    return { row: row!, json, req: requests.find((r) => r.messageId === sent.messageId)! }
  }

  const citing = '[code:octo-org/alpha/src/secret.ts:3] says one thing, [code:octo-org/beta/README.md:1] another.'

  test('a person without access to alpha: the turn runs on a workspace of beta only, the prompt and the answer name alpha as not read, and a citation of alpha is dropped', async () => {
    clearPersonAccessCache()
    const { row, json, req } = await ask(g.members.editor, 'What does the code do?', citing)
    expect(row.status).toBe('done')
    expect(req.repositories).toEqual(['octo-org/beta'])
    expect(req.prompt).toContain('Not for this person: octo-org/alpha.')
    expect(req.prompt).not.toContain('The code of octo-org/alpha')
    const limited = made.find((m) => m.accessKey === accessKeyOf([repo.beta]))
    expect(limited?.repositoryIds).toEqual([repo.beta])
    expect(row.workspace_id).toBe(limited!.id)
    const target = runner.calls.find((x) => x.channel === 'specs:agentChatSend' && (x.args[1] as SpecAgentChatRequest).messageId === req.messageId)!.target
    expect(target).toEqual({ orgId: g.org.id, workspaceId: limited!.id })
    // the answer: no citation or link to alpha, its marker taken out of the text; beta's kept
    expect(row.citations.map((c) => c.repository)).toEqual(['octo-org/beta'])
    expect(row.text).not.toContain('octo-org/alpha')
    expect(JSON.stringify(json.citations)).not.toContain('alpha')
    expect(json.repositoriesNotRead).toEqual([{ id: repo.alpha, fullName: 'octo-org/alpha', reason: 'no_access' }])
  })

  test('two people with the same readable set share one limited workspace; a person who reads both uses the project workspace', async () => {
    const before = made.length
    const viewer = await ask(g.members.viewer, 'And now?', 'Fine.')
    expect(viewer.req.repositories).toEqual(['octo-org/beta'])
    expect(made.length).toBe(before)
    expect((viewer.json.repositoriesNotRead as Array<{ reason: string }>).map((n) => n.reason)).toEqual(['not_linked'])
    const owner = await ask(g.members.owner, 'And for me?', citing)
    expect(owner.req.repositories).toEqual(['octo-org/alpha', 'octo-org/beta'])
    expect(owner.row.workspace_id).toBe(projectWs)
    expect(owner.json.repositoriesNotRead).toBeUndefined()
    expect(owner.req.prompt).not.toContain('Not for this person')
    expect(owner.row.citations.map((c) => c.repository)).toEqual(['octo-org/alpha', 'octo-org/beta'])
  })

  test("the MCP tools a coding agent uses apply the same rule to the token's person: get_push_changes refuses alpha, get_code_coverage leaves it out and names it", async () => {
    clearPersonAccessCache()
    const api = g.w.app()
    type ToolResult = { isError?: boolean; structuredContent?: { code?: string; details?: { reason?: string }; repositories?: Array<{ fullName: string }> }; content: Array<{ text?: string }> }
    const call = async (who: Person, name: string, args: Record<string, unknown>): Promise<ToolResult> => {
      const grant = await issueTestGrant({ db: g.w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(g.w.clock.now) })
      const client = new Client({ name: 'BRN-4 test', version: '1.0.0' })
      await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => api.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
      try {
        return (await client.callTool({ name, arguments: args })) as ToolResult
      } finally {
        await client.close()
      }
    }
    const shas = { before: 'a'.repeat(40), after: 'b'.repeat(40) }
    const text = (r: ToolResult) => r.content.map((c) => c.text ?? '').join('\n')
    // the editor (linked as octo-hidden-user, no role on alpha): refused before GitHub is asked, with the reason
    const refused = await call(g.members.editor, 'get_push_changes', { repository: 'octo-org/alpha', ...shas })
    expect(refused.isError).toBe(true)
    expect(refused.structuredContent?.code).toBe('forbidden')
    expect(refused.structuredContent?.details?.reason).toBe('person_access')
    expect(text(refused)).toContain('GitHub says your account cannot open it')
    // the viewer has not linked: told to link
    const unlinked = await call(g.members.viewer, 'get_push_changes', { repository: 'octo-org/alpha', ...shas })
    expect(unlinked.structuredContent?.details?.reason).toBe('person_access')
    expect(text(unlinked)).toContain('link your GitHub account under Account, Git accounts')
    // beta (public) and the owner's alpha are not refused for person access (GitHub then answers about the commits)
    for (const [who, repository] of [[g.members.editor, 'octo-org/beta'], [g.members.owner, 'octo-org/alpha']] as const) {
      const r = await call(who, 'get_push_changes', { repository, ...shas })
      expect([repository, r.structuredContent?.details?.reason]).not.toEqual([repository, 'person_access'])
    }
    // coverage: the editor's leaves alpha out and names it; the owner's has both
    const mine = await call(g.members.editor, 'get_code_coverage', { project: 'BRN' })
    expect(mine.isError ?? false).toBe(false)
    expect(mine.structuredContent?.repositories?.map((r) => r.fullName)).toEqual(['octo-org/beta'])
    expect(text(mine)).toContain('Not read for you: octo-org/alpha (the organisation lets the agent read only the repositories you can open at their Git host).')
    const owners = await call(g.members.owner, 'get_code_coverage', { project: 'BRN' })
    expect(owners.structuredContent?.repositories?.map((r) => r.fullName)).toEqual(['octo-org/alpha', 'octo-org/beta'])
    expect(text(owners)).not.toContain('Not read for you')
  })

  test('turning the setting off deletes the limited workspaces; the next turn of everyone reads every repository on the project workspace', async () => {
    const res = await g.w.call(g.members.admin, 'PUT', `/api/v1/orgs/${g.org.id}/git/settings`, { agentReadsPersonAccess: false })
    expect(res.status).toBe(200)
    const left = (await g.w.t.admin`select id, desired_state from workspaces where spec_project_id = ${projectId} and spec_access_key is not null`) as Array<{ id: string; desired_state: string }>
    expect(left.length).toBeGreaterThan(0)
    expect(left.every((w) => w.desired_state === 'deleted')).toBe(true)
    const deleted = (await g.w.t.admin`select actor_id, details from audit_events where action = 'workspace.deleted' and target_id = any(${`{${left.map((l) => l.id).join(',')}}`}::text[])`) as Array<{ actor_id: string }>
    expect(deleted.map((d) => d.actor_id)).toEqual(left.map(() => g.members.admin.userId))
    const editor = await ask(g.members.editor, 'Everything now?', citing)
    expect(editor.req.repositories).toEqual(['octo-org/alpha', 'octo-org/beta'])
    expect(editor.row.workspace_id).toBe(projectWs)
    expect(editor.row.citations.map((c) => c.repository)).toEqual(['octo-org/alpha', 'octo-org/beta'])
    await g.w.call(g.members.admin, 'PUT', `/api/v1/orgs/${g.org.id}/git/settings`, { agentReadsPersonAccess: true })
  })
})
