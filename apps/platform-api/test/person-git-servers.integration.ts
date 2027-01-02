/**
 * PRQ-6 on PostgreSQL and made-up servers of GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data Center: how an Owner or Admin
 * enters the application with which people sign in there, how a person links their account, and what a session does with it. Real
 * `git` and `git lfs` go through the platform's own address over HTTP (src/modules/git/person/, docs/security/person-git-tokens.md).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitSignIns, GitSignInServer } from '@nexgile/platform-client'
import { RunnerPersonGit, RunnerPersonPull, RunnerPersonPush } from '@nexgile/platform-client/internal'
import { git, gitEnv } from '../../../infra/dev/fake-github/repos.ts'
import type { RunnerPrincipal } from '../src/http/context.ts'
import { ApiError } from '../src/http/errors.ts'
import { KeyUnavailableError } from '../src/modules/keys/provider.ts'
import { watching } from '../src/modules/git/person/proxy.ts'
import { HostAway } from '../src/modules/git/person/hosts.ts'
import { mayConnectionPush, mayPersonPush } from '../src/modules/git/person/may-push.ts'
import { commandRepository } from '../src/cowork/commands/store.ts'
import { registerPersonGitHooks } from '../src/modules/git/person/jobs.ts'
import { PERSON_COMMITS_FLAG, type PersonGit } from '../src/modules/git/person/service.ts'
import type { RunnerControl } from '../src/modules/runners/control.ts'
import { sweepAccounts } from './helpers/person-accounts.ts'
import { branchAt, peopleServers, SERVER_NAMES, type PeopleServer, type PeopleServers, type ServerName } from './helpers/people-servers.ts'
import { addMember, BASE, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)
const HOUR = 3_600_000
const CALLBACK = `${BASE}/api/v1/git/people/callback`
const ACCOUNTS = '/api/v1/me/git-identities/accounts'

let w: OrgsWorld
let s: PeopleServers
let app: WorldApp
let people: PersonGit
let server: ReturnType<typeof Bun.serve>
let work: string
let org: OrgRef
let elsewhere: OrgRef
let removeHooks: () => void
/** An Admin of the organisation, two editors, a viewer, and the owner of another organisation. */
let adam: Person
let olivia: Person
let rita: Person
let victor: Person
let grace: Person
const connected = {} as Record<ServerName, { repositoryId: string; installationId: string }>
/** What every answer to somebody held, for the search at the end. */
const answers: string[] = []

const admin = () => w.t.admin
const flag = async (enabled: boolean, key: string = PERSON_COMMITS_FLAG) => {
  await admin()`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled, percent: 100 }}::jsonb, now(), 'ops@nexgile.test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await app.deps.flags.refresh()
}
const call = async (...args: Parameters<WorldApp['call']>): Promise<Answer> => {
  const res = await app.call(...args)
  answers.push(res.text)
  return res
}
const choose = async (identity: string, required = false, orgId = org.id, who = adam) => {
  const res = await call(who, 'PUT', `/api/v1/orgs/${orgId}/git/settings`, { commits: { identity, required } })
  if (res.status !== 200) throw new Error(`settings answered ${res.status} ${res.text}`)
}

// ── the application ──────────────────────────────────────────────────────────
const signInsAt = (orgId = org.id) => `/api/v1/orgs/${orgId}/git/sign-ins`
const listed = async (who = adam, orgId = org.id) => GitSignIns.parse((await call(who, 'GET', signInsAt(orgId))).body)
const shownAt = async (at: PeopleServer) => (await listed()).servers.find((one) => one.baseUrl === at.baseUrl)
const save = (at: PeopleServer, more: Record<string, unknown> = {}, who = adam) => call(who, 'PUT', signInsAt(), { baseUrl: at.baseUrl, ...at.application, ...more })
async function register(at: PeopleServer): Promise<GitSignInServer> {
  const res = await save(at)
  if (res.status !== 200) throw new Error(`the sign-in answered ${res.status} ${res.text}`)
  return GitSignInServer.parse(res.body)
}
const reasonsOf = (res: Answer) => [res.status, res.body.error?.code, ...((res.body.error?.details ?? []) as Array<{ path: string; reason?: string }>).map((d) => `${d.path}:${d.reason ?? ''}`)]

// ── an account ───────────────────────────────────────────────────────────────
/** Links as `who`, through the server's page as `login`; `query` changes what the way back brings, `as` is who comes back. */
async function link(who: Person, at: PeopleServer, login = at.olivia.login, o: { page?: Record<string, string>; query?: Record<string, string>; as?: Person } = {}): Promise<{ location: string; back: string; page: URL }> {
  const res = await call(who, 'POST', ACCOUNTS, { orgId: org.id, baseUrl: at.baseUrl })
  if (res.status !== 200) throw new Error(`link answered ${res.status} ${res.text}`)
  const page = new URL(res.body.url as string)
  const visited = new URL(page)
  visited.searchParams.set('login', login)
  for (const [k, v] of Object.entries(o.page ?? {})) visited.searchParams.set(k, v)
  const allowed = await s.net.fetch(visited.toString(), { redirect: 'manual' })
  const to = allowed.headers.get('location')
  if (!to) throw new Error(`the page of ${at.name} answered ${allowed.status} ${await allowed.text()}`)
  const back = new URL(to)
  for (const [k, v] of Object.entries(o.query ?? {})) v === '' ? back.searchParams.delete(k) : back.searchParams.set(k, v)
  return { location: await comeBack(back.toString(), o.as ?? who), back: back.toString(), page }
}
const comeBack = async (back: string, who: Person) => {
  const end = await app.fetch(back, { headers: { cookie: who.cookie }, redirect: 'manual' })
  answers.push(await end.text())
  return end.headers.get('location') ?? `status ${end.status}`
}
type Row = { id: string; login: string; display_name: string; commit_email: string; state: string; sealed: number | null; renews_until: Date | null }
const rowsOf = async (who: Person, at?: PeopleServer) =>
  (await admin()`select id, login, display_name, commit_email, state, length(tokens_encrypted) as sealed, renews_until from person_git_accounts where org_id = ${org.id} and user_id = ${who.userId} and (${at?.baseUrl ?? null}::text is null or base_url = ${at?.baseUrl ?? null})`) as Row[]
const unlink = async (who: Person, at: PeopleServer) => {
  const [row] = await rowsOf(who, at)
  expect((await call(who, 'DELETE', `${ACCOUNTS}/${org.id}/${row!.id}`)).status).toBe(204)
}
const access = (who: Person, at: PeopleServer, refused: string | null = null) => people.accessOf({ orgId: org.id, userId: who.userId }, at.baseUrl, AbortSignal.timeout(10_000), refused)
const tokenAt = async (who: Person, at: PeopleServer) => {
  const got = await access(who, at)
  if (!('token' in got)) throw new Error(`no access: ${got.needs}`)
  return got.token
}
const linkedPlace = (at: PeopleServer) => `/account/git-accounts?linked=${at.provider}&for=commits`

// ── a workspace ──────────────────────────────────────────────────────────────
const workspaces = new Map<string, string>()
async function workspaceOf(who: Person): Promise<string> {
  const there = workspaces.get(who.userId)
  if (there) return there
  const id = Bun.randomUUIDv7()
  const at = new Date(w.clock.now)
  await admin()`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at) values (${id}, ${org.id}, ${`servers-${id}`}, ${who.userId}, 'interactive', 'running', 'running', ${at}, 'fake', ${at})`
  await admin()`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${org.id}, ${who.userId}, 'owner', ${who.userId}, ${at})`
  for (const [position, name] of SERVER_NAMES.entries()) await admin()`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${org.id}, ${connected[name].repositoryId}, ${position})`
  workspaces.set(who.userId, id)
  return id
}
/** What the runner of `who`'s workspace asks. */
async function ask(who: Person, path: string, body: unknown): Promise<{ status: number; body: any }> {
  const res = await app.request(`/internal/v1/runner/person-git${path}`, {
    listener: 'internal', method: 'POST', headers: { authorization: `Bearer runner:${org.id}:${await workspaceOf(who)}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  const text = await res.text()
  answers.push(text)
  return { status: res.status, body: text ? JSON.parse(text) : null }
}
const refusalOf = (res: { status: number; body: any }) => [res.status, res.body?.error?.details?.reason, res.body?.error?.details?.needs].filter((v) => v !== undefined)
const statusAt = async (who: Person, at: PeopleServer) => RunnerPersonGit.parse((await ask(who, '', { userId: who.userId })).body).servers.find((one) => one.baseUrl === at.baseUrl)
async function accessFor(who: Person, at: PeopleServer, kind: 'push' | 'read'): Promise<string> {
  const { repositoryId } = connected[at.name]
  const res = await ask(who, `/${kind}`, kind === 'push' ? { userId: who.userId, repositoryId } : { repositoryId })
  if (res.status !== 200) throw new Error(`${kind} answered ${res.status} ${JSON.stringify(res.body)}`)
  return RunnerPersonPush.parse(res.body).token
}
const addressOf = (at: PeopleServer, kind: 'push' | 'read', token?: string) =>
  `http://${token ? `nexgile-person:${token}@` : ''}127.0.0.1:${server.port}/api/v1/git-person/${kind === 'read' ? 'read/' : ''}${connected[at.name].repositoryId}.git`

/** Nothing here may block, because every server is in this process. */
async function run(dir: string, ...args: string[]): Promise<{ code: number; said: string }> {
  const child = Bun.spawn(['git', '-c', 'credential.helper=', '-c', 'user.name=O', '-c', 'user.email=o@contoso.test', ...args], { cwd: dir, env: { ...gitEnv(), GIT_TERMINAL_PROMPT: '0' }, stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  answers.push(`${out}${err}`)
  return { code, said: `${out}${err}` }
}
let clones = 0
/** A clone that came through the platform's address for fetches, with one commit more. */
async function clone(who: Person, at: PeopleServer): Promise<string> {
  const dir = join(work, `clone-${++clones}`)
  const { code, said } = await run(work, 'clone', '-q', addressOf(at, 'read', await accessFor(who, at, 'read')), dir)
  if (code !== 0) throw new Error(said)
  writeFileSync(join(dir, `file-${clones}.txt`), `${clones}\n`)
  git(['add', '-A'], { cwd: dir })
  await run(dir, 'commit', '-q', '-m', `change ${clones}`)
  return dir
}
const MB = 1024 * 1024
/** What the server says to the first question of a push, instead of its own answer, while `work` goes on. Nobody waits longer than a moment. */
async function saying<T>(answer: (init: RequestInit) => Promise<Response>, work: () => Promise<T>): Promise<T> {
  const rules = s.gitTokens.fetchRules!
  const real = rules.fetch!
  rules.fetch = (url, init) => (url.includes('/info/refs') ? answer(init) : real(url, init))
  const { timeout } = AbortSignal
  const sooner = spyOn(AbortSignal, 'timeout').mockImplementation((ms) => timeout.call(AbortSignal, ms === 20_000 || ms === 30_000 ? 300 : ms))
  try {
    return await work()
  } finally {
    sooner.mockRestore()
    rules.fetch = real
  }
}
/** What Git is told here, when the server says that. */
const firstAnswer = (at: PeopleServer, token: string, answer: (init: RequestInit) => Promise<Response>): Promise<[status: number, said: string]> =>
  saying(answer, async () => {
    const res = await fetch(`${addressOf(at, 'push')}/info/refs?service=git-receive-pack`, { headers: { authorization: `Basic ${btoa(`nexgile-person:${token}`)}` } })
    return [res.status, (await res.text()).trim()]
  })
const AWAY = expect.stringMatching(/^[\w ]+ does not answer now\. Nothing was pushed; try again in a minute\.$/)
/** Takes the question, and says nothing for as long as somebody waits. */
const silent = (init: RequestInit) => new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)))
const headOf = (dir: string) => git(['rev-parse', 'HEAD'], { cwd: dir }).stdout.trim()
const push = async (dir: string, at: PeopleServer, token: string, ref: string) => run(dir, 'push', addressOf(at, 'push', token), `HEAD:${ref}`)
let earlier: string[] = []
const audits = async (action: string) =>
  (await admin()`select details, actor_type, actor_id, target_id from audit_events where action = ${action} and org_id = ${org.id} and id::text <> all(${earlier}::text[]) order by occurred_at, id`) as Array<{ details: Record<string, unknown>; actor_type: string; actor_id: string | null; target_id: string }>

const instances = new Map<string, string>()
beforeAll(async () => {
  w = await orgsWorld()
  s = await peopleServers(w, CALLBACK)
  const runnerControl = new Proxy(w.deps.runnerControl, {
    get(target, key) {
      if (key !== 'authenticator') return Reflect.get(target, key)
      return {
        async authenticate({ request }: { request: Request }) {
          const m = /^Bearer runner:([0-9a-f-]{36}):([0-9a-f-]{36})$/.exec(request.headers.get('authorization') ?? '')
          if (!m) throw new ApiError('unauthenticated', 'The runner credential was refused.', { details: { reason: 'token_invalid' } })
          const place = `${m[1]}:${m[2]}`
          if (!instances.has(place)) instances.set(place, Bun.randomUUIDv7())
          return { kind: 'runner', runnerInstanceId: instances.get(place)!, orgId: m[1]!, workspaceId: m[2]!, homeWorkspaceId: m[2]!, credentialId: `c-${place}`, credential: 'session' } satisfies RunnerPrincipal
        },
      }
    },
  }) as RunnerControl
  server = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 60, fetch: (req) => app.publicApp.app.fetch(req, { socketIp: '127.0.0.1', allowSilence: () => {} }) })
  // the addresses for files of Git LFS lead to the server that git-lfs reaches
  app = w.app({ config: { specsAgent: { ...w.config.specsAgent, mcpUrl: `http://127.0.0.1:${server.port}/mcp` } }, deps: { gitTokens: s.gitTokens, runnerControl } })
  people = app.deps.personGit
  removeHooks = registerPersonGitHooks(people)
  work = mkdtempSync(join(tmpdir(), 'person-git-servers-'))
  watching.everyMs = 200
  const boss = await w.signIn(uniqueEmail('owner'))
  ;[adam, olivia, rita, victor, grace] = await Promise.all(['adam', 'olivia', 'rita', 'victor', 'grace'].map((name) => w.signIn(uniqueEmail(name)))) as [Person, Person, Person, Person, Person]
  org = await createOrg(w, boss, 'Contoso', `contoso-${Date.now().toString(36)}`)
  elsewhere = await createOrg(w, grace, 'Elsewhere', `elsewhere-${Date.now().toString(36)}`)
  await addMember(w, org.id, adam, 'admin')
  await addMember(w, org.id, olivia, 'editor')
  await addMember(w, org.id, rita, 'editor')
  await addMember(w, org.id, victor, 'viewer')
  for (const name of SERVER_NAMES) connected[name] = await s.connect(app, adam, org.id, name)
}, 120_000)
afterAll(async () => {
  watching.everyMs = 15_000
  removeHooks?.()
  await server?.stop(true)
  await people?.settled()
  await s?.stop()
  if (work) rmSync(work, { recursive: true, force: true })
  await w?.close()
}, 60_000)
beforeEach(async () => {
  await flag(true)
  await flag(true, 'cloud.repository_rights')
  await people.settled()
  for (const table of ['person_git_accounts', 'person_git_sign_ins', 'git_person_apps', 'org_git_settings', 'notifications', 'email_outbox']) await admin().unsafe(`delete from ${table}`)
  earlier = ((await admin()`select id::text from audit_events`) as Array<{ id: string }>).map((r) => r.id)
  Object.assign(s.enabled, { azure: true, bitbucket: true })
  // the limits of an hour, whose windows glide
  w.clock.now += 121 * 60_000
  await choose('person')
})

const all = () => SERVER_NAMES.map((name) => s.all[name])

describe('the application with which people sign in', () => {
  test('the page names every server that is not GitHub, and the address that an application must know', async () => {
    const { callbackUrl, servers } = await listed()
    expect(callbackUrl).toBe(CALLBACK)
    expect(servers.map(({ provider, baseUrl, host, product, suggestedTenant, app }) => [provider, baseUrl, host, product, suggestedTenant !== null, app]).sort()).toEqual([
      ['azure_devops', 'https://dev.azure.com/contoso', 'dev.azure.com/contoso', null, true, null],
      ['bitbucket', 'https://bitbucket.contoso.test/git', 'bitbucket.contoso.test/git', 'data_center', false, null],
      ['bitbucket', 'https://bitbucket.org/contoso', 'bitbucket.org/contoso', 'cloud', false, null],
      ['gitlab', 'https://git.contoso.test/gitlab', 'git.contoso.test/gitlab', null, false, null],
    ])
    s.enabled.bitbucket = false
    expect((await listed()).servers.map((one) => one.provider).sort()).toEqual(['azure_devops', 'gitlab'])
  })

  test('is for Owners and Admins of the organisation, with the switch on', async () => {
    const at = s.all.GitLab
    const { app: kept } = await register(at)
    for (const [who, code] of [[olivia, 403], [victor, 403], [grace, 404]] as const) {
      expect((await call(who, 'GET', signInsAt())).status).toBe(code)
      expect((await save(at, {}, who)).status).toBe(code)
      expect((await call(who, 'DELETE', `${signInsAt()}/${kept!.id}`)).status).toBe(code)
    }
    expect((await call(null, 'GET', signInsAt())).status).toBe(401)
    // the id of another organisation's is not found from one's own
    expect((await call(grace, 'DELETE', `${signInsAt(elsewhere.id)}/${kept!.id}`)).status).toBe(404)
    expect((await call(grace, 'PUT', signInsAt(elsewhere.id), { baseUrl: at.baseUrl, ...at.application })).status).toBe(404)
    expect((await shownAt(at))!.app!.id).toBe(kept!.id)
    await flag(false)
    // people sign in there also for what they may read (CTL-5)
    expect((await call(adam, 'GET', signInsAt())).status).toBe(200)
    await flag(false, 'cloud.repository_rights')
    for (const res of [await call(adam, 'GET', signInsAt()), await save(at), await call(adam, 'DELETE', `${signInsAt()}/${kept!.id}`)]) expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
  })

  test('a body that is none is refused before anything is asked', async () => {
    const { GitLab: gitlab, 'Azure DevOps': azure } = s.all
    const calls = s.net.calls.length
    for (const more of [{ baseUrl: 'no address' }, { clientId: '' }, { clientId: 'a b' }, { clientId: 'x'.repeat(301) }, { clientSecret: '' }, { clientSecret: 'x\ny' }, { clientSecret: 'ü' }, { more: 1 }, { tenant: 'contoso.test' }]) {
      expect([more, (await save(gitlab, more)).status]).toEqual([more, 400])
    }
    expect(reasonsOf(await save(gitlab, { tenant: azure.application.tenant }))).toEqual([400, 'validation_failed', 'tenant:'])
    expect(reasonsOf(await save(azure, { tenant: undefined }))).toEqual([400, 'validation_failed', 'tenant:'])
    expect((await save(azure, { tenant: '../x' })).status).toBe(400)
    expect(reasonsOf(await save(azure, { clientId: 'my-app' }))).toEqual([400, 'validation_failed', 'clientId:'])
    expect(reasonsOf(await save(gitlab, { clientSecret: undefined }))).toEqual([400, 'validation_failed', 'clientSecret:'])
    for (const baseUrl of ['https://gitlab.com', 'https://git.contoso.test', 'https://github.com']) expect((await save(gitlab, { baseUrl })).status).toBe(404)
    expect(s.net.calls.length).toBe(calls)
    expect(await audits('git.sign_in_saved')).toEqual([])
  })

  test('twenty are tried in an hour, and no more', async () => {
    const at = s.all.GitLab
    for (let i = 0; i < 20; i++) expect((await save(at, { clientSecret: `wrong-${i}` })).status).toBe(400)
    const res = await save(at)
    expect([res.status, res.body.error.code]).toEqual([429, 'rate_limited'])
    w.clock.now += 121 * 60_000
    expect((await save(at)).status).toBe(200)
  })
})

describe.each(SERVER_NAMES.map((name) => [name] as const))('%s', (name) => {
  const it = () => s.all[name]

  test('takes the application that it knows, and shows its secret nowhere', async () => {
    const at = it()
    expect(reasonsOf(await save(at, { clientSecret: 'another-secret' }))).toEqual([400, 'validation_failed', 'clientSecret:app_refused'])
    const other = name === 'Azure DevOps' ? '7b1b1f6e-0000-4000-8000-000000000000' : 'unknown'
    expect(reasonsOf(await save(at, { clientId: other }))).toEqual([400, 'validation_failed', 'clientSecret:app_refused'])
    const hosts = { GitLab: 'git.contoso.test', 'Azure DevOps': 'login.microsoftonline.com', 'Bitbucket Cloud': 'bitbucket.org', 'Bitbucket Data Center': 'bitbucket.contoso.test' }
    const there = s.net.portOf(hosts[name])
    s.net.route(hosts[name], { addresses: ['93.184.216.34'] })
    expect(reasonsOf(await save(at))).toEqual([400, 'validation_failed', 'baseUrl:unreachable'])
    s.net.route(hosts[name], { addresses: ['10.0.0.5'], port: there })
    expect(reasonsOf(await save(at))).toEqual([400, 'validation_failed', 'baseUrl:unreachable'])
    s.net.route(hosts[name], { addresses: ['93.184.216.34'], port: there })
    expect((await shownAt(at))!.app).toBeNull()

    const saved = await register(at)
    expect(saved).toMatchObject({ provider: at.provider, baseUrl: at.baseUrl, app: { clientId: at.application.clientId, tenant: at.application.tenant ?? null, people: 0 } })
    expect(await shownAt(at)).toEqual(saved)
    const [row] = await audits('git.sign_in_saved')
    expect(row).toEqual({ actor_type: 'user', actor_id: adam.userId, target_id: saved.app!.id, details: { provider: at.provider, host: new URL(at.baseUrl).host, is_new: true, accounts_unlinked: 0 } })
    // everybody who may work and has none there is asked, once
    const asked = (await admin()`select user_id as id, payload from notifications where type = 'git.account_needed' order by user_id`) as Array<{ id: string; payload: unknown }>
    expect(asked.map((a) => a.id)).toEqual(((await admin()`select user_id as id from memberships where org_id = ${org.id} and role <> 'viewer' order by user_id`) as Array<{ id: string }>).map((m) => m.id))
    // the same application with a new secret, or with the one that is kept
    const app = at.oauth.apps.get(at.application.clientId)!
    const secret = app.secret
    app.secret = `${secret}-2`
    expect(reasonsOf(await save(at, { clientSecret: undefined }))).toEqual([400, 'validation_failed', 'clientSecret:app_refused'])
    expect((await save(at, { clientSecret: app.secret })).body.app.id).toBe(saved.app!.id)
    expect((await save(at, { clientSecret: undefined })).status).toBe(200)
    app.secret = secret
    expect(((await admin()`select count(*)::int as n from notifications where type = 'git.account_needed'`) as Array<{ n: number }>)[0]!.n).toBe(asked.length)
  })

  test('a person links their account there, with the name and address that count for their commits', async () => {
    const at = it()
    // nobody can before there is an application
    expect((await call(olivia, 'POST', ACCOUNTS, { orgId: org.id, baseUrl: at.baseUrl })).status).toBe(404)
    expect(await statusAt(olivia, at)).toMatchObject({ person: null, needs: 'no_sign_in' })
    await register(at)
    expect(await statusAt(olivia, at)).toMatchObject({ provider: at.provider, readsHere: true, person: null, needs: 'not_linked', repositories: [{ id: connected[name].repositoryId, fullName: at.fullName, cloneUrl: at.cloneUrl }] })

    const { location, page, back } = await link(olivia, at)
    expect(location).toBe(linkedPlace(at))
    expect(page.searchParams.get('redirect_uri')).toBe(CALLBACK)
    if (name !== 'Bitbucket Cloud') expect(page.searchParams.get('code_challenge_method')).toBe('S256')
    expect(await rowsOf(olivia, at)).toEqual([{ id: expect.any(String), login: at.olivia.login, display_name: at.olivia.name, commit_email: at.olivia.email, state: 'valid', sealed: expect.any(Number), renews_until: name === 'GitLab' ? null : expect.any(Date) }])
    expect(await statusAt(olivia, at)).toMatchObject({ person: at.olivia, needs: null })
    const [organisation] = (await call(olivia, 'GET', '/api/v1/me/git-identities')).body.organisations
    expect(organisation.places.find((p: { baseUrl: string }) => p.baseUrl === at.baseUrl)).toMatchObject({ provider: at.provider, canSignIn: true, person: at.olivia, state: 'valid' })
    expect((await shownAt(at))!.app!.people).toBe(1)
    expect((await audits('user.git_account_linked')).map((a) => [a.actor_id, a.details])).toEqual([[olivia.userId, { provider: at.provider, keeps_access: true }]])
    // the way back works once
    expect(await comeBack(back, olivia)).toContain('error=state_invalid')
    // the account is Olivia's: a colleague cannot link the same one
    expect((await link(rita, at)).location).toContain('error=already_linked')
    expect(await rowsOf(rita)).toEqual([])
  })

  test('the way back is for who began it, in time, with the code of the server', async () => {
    const at = it()
    await register(at)
    const isRefused = async (o: Parameters<typeof link>[3], error: string) => {
      expect([o, (await link(olivia, at, at.olivia.login, o)).location]).toEqual([o, `/account/git-accounts?error=${error}&for=commits`])
      expect(await rowsOf(olivia)).toEqual([])
      w.clock.now += 11 * 60_000
    }
    await isRefused({ as: rita }, 'state_invalid')
    await isRefused({ query: { state: `${org.id}.${'x'.repeat(43)}` } }, 'state_invalid')
    await isRefused({ query: { state: '' } }, 'state_invalid')
    await isRefused({ query: { code: '' } }, 'state_invalid')
    await isRefused({ query: { code: 'a-code-of-nobody' } }, 'state_invalid')
    await isRefused({ page: { deny: '1' } }, 'cancelled')
    await isRefused({ query: { code: '', error: 'server_error' } }, 'state_invalid')
    // the application was taken away while the person was at the page of the server
    const begun = await call(olivia, 'POST', ACCOUNTS, { orgId: org.id, baseUrl: at.baseUrl })
    const { app: kept } = (await shownAt(at))!
    expect((await call(adam, 'DELETE', `${signInsAt()}/${kept!.id}`)).status).toBe(204)
    const visited = new URL(begun.body.url)
    visited.searchParams.set('login', at.olivia.login)
    const to = (await s.net.fetch(visited.toString(), { redirect: 'manual' })).headers.get('location')!
    expect(await comeBack(to, olivia)).toContain('error=state_invalid')
    expect(await rowsOf(olivia)).toEqual([])
  })

  test('an access is renewed when it ends soon, by one of many at once, and is asked for again when the server took it back', async () => {
    const at = it()
    await register(at)
    await link(olivia, at)
    const first = await tokenAt(olivia, at)
    expect(await tokenAt(olivia, at)).toBe(first)
    const renewals = at.oauth.renewals
    w.clock.now += 2 * HOUR
    const got = await Promise.all(Array.from({ length: 6 }, () => tokenAt(olivia, at)))
    expect([new Set(got).size, got[0] === first, at.oauth.renewals - renewals]).toEqual([1, false, 1])
    // one that the server refuses before its time is renewed once
    at.oauth.endAccesses(at.olivia.login)
    const dir = await clone(olivia, at)
    expect(await push(dir, at, await accessFor(olivia, at, 'push'), `refs/heads/work/renewed-${clones}`)).toMatchObject({ code: 0 })
    at.oauth.endAll(at.olivia.login)
    w.clock.now += 2 * HOUR
    expect(await access(olivia, at)).toEqual({ needs: 'ended' })
    expect(await statusAt(olivia, at)).toMatchObject({ needs: 'ended', person: at.olivia })
    expect((await rowsOf(olivia, at))[0]).toMatchObject({ state: 'ended', sealed: null })
    await link(olivia, at)
    expect(await access(olivia, at)).toHaveProperty('token')
  })

  test('a push arrives with the access of the person, and a fetch with that of the organisation; neither is shown to the workspace', async () => {
    const at = it()
    await register(at)
    await link(olivia, at)
    const dir = await clone(olivia, at)
    const branch = `work/one-${clones}`
    const { code, said } = await push(dir, at, await accessFor(olivia, at, 'push'), `refs/heads/${branch}`)
    expect([code, said]).toEqual([0, expect.stringContaining(branch)])
    expect(branchAt(at, branch)).toBe(headOf(dir))
    expect(await audits('git.person_push')).toEqual([{ details: { provider: at.provider, workspace_id: await workspaceOf(olivia), refs: 1 }, actor_type: 'user', actor_id: olivia.userId, target_id: connected[name].repositoryId }])
    // a new clone has it
    const again = join(work, `again-${clones}`)
    expect((await run(work, 'clone', '-q', '-b', branch, addressOf(at, 'read', await accessFor(olivia, at, 'read')), again)).code).toBe(0)
    expect(headOf(again)).toBe(headOf(dir))
    // the address for fetches takes no push, and that for pushes gives nothing; an access for one opens not the other
    expect((await run(dir, 'push', addressOf(at, 'read', await accessFor(olivia, at, 'read')), `HEAD:refs/heads/${branch}-2`)).code).not.toBe(0)
    expect((await run(dir, 'push', addressOf(at, 'push', await accessFor(olivia, at, 'read')), `HEAD:refs/heads/${branch}-2`)).code).not.toBe(0)
    expect((await run(dir, 'fetch', addressOf(at, 'push', await accessFor(olivia, at, 'push')), branch)).code).not.toBe(0)
    expect((await run(dir, 'fetch', addressOf(at, 'read', await accessFor(olivia, at, 'push')), branch)).code).not.toBe(0)
    expect(branchAt(at, `${branch}-2`)).toBeNull()
  })

  test('a server that never comes to an end is told as one that is away, and fills no memory', async () => {
    const at = it()
    await register(at)
    await link(olivia, at)
    const token = await accessFor(olivia, at, 'push')
    let sent = 0
    const endless = (status: number, type: string) => () => {
      sent = 0
      const body = new ReadableStream<Uint8Array>({
        pull(line) {
          sent += MB
          // so that a reader without a limit fails here and does not fill the machine
          if (sent > 200 * MB) return line.close()
          line.enqueue(new Uint8Array(MB).fill(0x20))
        },
      })
      return Promise.resolve(new Response(body, { status, headers: { 'content-type': type } }))
    }
    expect(await firstAnswer(at, token, endless(200, 'application/x-git-receive-pack-advertisement'))).toEqual([503, AWAY])
    expect(sent).toBeLessThan(70 * MB)
    // of a no, and of a page of somebody else, the first words are enough
    expect((await firstAnswer(at, token, endless(404, 'text/html')))[0]).toBe(403)
    expect(sent).toBeLessThan(4 * MB)
    expect(await firstAnswer(at, token, endless(500, 'text/html'))).toEqual([503, AWAY])
    expect(sent).toBeLessThan(4 * MB)
    expect(await firstAnswer(at, token, silent)).toEqual([503, AWAY])
    // and then everything is as before
    const dir = await clone(olivia, at)
    expect((await push(dir, at, token, `refs/heads/work/no-end-${clones}`)).code).toBe(0)
  })

  test('nothing is pushed to a branch that the person could pass by the rules of', async () => {
    const at = it()
    await register(at)
    await link(olivia, at)
    const dir = await clone(olivia, at)
    for (const branch of at.guarded) {
      const before = branchAt(at, branch)
      const { code, said } = await run(dir, 'push', '--force', addressOf(at, 'push', await accessFor(olivia, at, 'push')), `HEAD:refs/heads/${branch}`)
      expect([branch, code === 0, said]).toEqual([branch, false, expect.stringMatching(/Push to another branch and open a (?:pull|merge) request/)])
      expect(branchAt(at, branch)).toBe(before)
    }
    expect(await audits('git.person_push')).toEqual([])
  })

  test('whoever may only read there pushes nothing and opens nothing, and the account stays as it is', async () => {
    const at = it()
    await register(at)
    expect((await link(rita, at, at.rita.login)).location).toBe(linkedPlace(at))
    const dir = await clone(rita, at)
    const { code, said } = await push(dir, at, await accessFor(rita, at, 'push'), 'refs/heads/work/read-only')
    expect([code === 0, said]).toEqual([false, expect.stringContaining(`does not let ${at.rita.login} push to ${at.fullName}`)])
    expect(branchAt(at, 'work/read-only')).toBeNull()
    expect(await audits('git.person_push')).toEqual([])
    const pull = await ask(rita, '/pull', { userId: rita.userId, repositoryId: connected[name].repositoryId, title: 'Mine', body: '', head: 'work/read-only', base: at.guarded[0] })
    expect(refusalOf(pull)).toEqual([409, 'host_refused'])
    expect(await statusAt(rita, at)).toMatchObject({ needs: null, person: at.rita })
  })

  test('whether somebody may push is asked with their own access, and changes nothing there (DOR-9)', async () => {
    const at = it()
    await register(at)
    for (const [who, login] of [[olivia, at.olivia.login], [rita, at.rita.login]] as const) await link(who, at, login)
    const repository = (await w.t.db.withOrg(org.id, (tx) => commandRepository(tx, connected[name].repositoryId, 'https://github.test')))!
    const asked = (who: Person) => mayPersonPush(app.deps, { orgId: org.id, userId: who.userId }, repository)
    const before = git(['for-each-ref'], { cwd: at.gitDir() }).stdout
    expect([await asked(olivia), await asked(rita), await asked(victor)]).toEqual([true, false, { needs: 'not_linked' }])
    expect(await mayConnectionPush(app.deps, org.id, repository)).toBe(true)
    // a server that says nothing is away, and nobody is told that something went wrong here
    for (const ask of [() => asked(olivia), () => mayConnectionPush(app.deps, org.id, repository)]) {
      const problem = await saying(silent, () => ask().then(() => null, (err: unknown) => err))
      expect(problem).toBeInstanceOf(HostAway)
    }
    // the server ended the access of a person in the meantime: they are asked to link again
    at.oauth.endAll(at.olivia.login)
    expect(await asked(olivia)).toEqual({ needs: 'ended' })
    expect(await mayConnectionPush(app.deps, org.id, { ...repository, isRelayed: true })).toBeNull()
    expect(git(['for-each-ref'], { cwd: at.gitDir() }).stdout).toBe(before)
  })

  test('our bot pushes for who may push there themselves, and not for who may only read, where people do only what they may at their Git server (CTL-5)', async () => {
    const at = it()
    await register(at)
    for (const [who, login] of [[olivia, at.olivia.login], [rita, at.rita.login]] as const) await link(who, at, login)
    for (const who of [olivia, rita]) await workspaceOf(who)
    // the other three are public, so nobody needs an account there to keep their place
    const open = (await admin()`select id from repositories where org_id = ${org.id} and not private`) as Array<{ id: string }>
    await admin()`update repositories set private = id = ${connected[name].repositoryId} where org_id = ${org.id}`
    try {
      expect((await call(adam, 'PUT', `/api/v1/orgs/${org.id}/git/settings`, { commits: { identity: 'bot', required: false }, repositories: { by: 'person' } })).status).toBe(200)
      await app.deps.rights.settled()
      await app.deps.rights.settle(org.id)
      const bot = (who: Person) => ask(who, '/bot', { for: [who.userId], repositoryId: connected[name].repositoryId })
      expect(await statusAt(olivia, at)).toMatchObject({ checksPushes: true, needs: null })
      const may = await bot(olivia)
      expect([may.status, refusalOf(await bot(rita))]).toEqual([200, [409, 'host_refused']])
      const dir = await clone(olivia, at)
      expect((await push(dir, at, RunnerPersonPush.parse(may.body).token, 'refs/heads/work/our-bot')).code).toBe(0)
      expect(branchAt(at, 'work/our-bot')).toBe(headOf(dir))
      expect(await firstAnswer(at, RunnerPersonPush.parse(may.body).token, silent)).toEqual([503, AWAY])
      // not their name is on it at the server, but the access of the organisation
      expect(await audits('git.person_push')).toEqual([])
      expect((await audits('git.bot_push')).at(-1)).toMatchObject({ actor_id: olivia.userId, target_id: connected[name].repositoryId, details: { provider: at.provider, refs: 1, people: 1 } })
      // without a way to sign in there nobody can be asked, and our bot pushes as before
      await admin()`delete from git_person_apps where org_id = ${org.id}`
      expect(refusalOf(await bot(olivia))).toEqual([404, 'not_here'])
    } finally {
      await admin()`update repositories set private = id::text <> all(${open.map((r) => r.id)}::text[]) where org_id = ${org.id}`
      await call(adam, 'PUT', `/api/v1/orgs/${org.id}/git/settings`, { repositories: { by: 'list' } })
      await app.deps.rights.settled()
    }
  })

  test('a pull request is theirs there; a second one is refused in the words of the server', async () => {
    const at = it()
    await register(at)
    await link(olivia, at)
    const dir = await clone(olivia, at)
    const head = `work/pull-${clones}`
    await push(dir, at, await accessFor(olivia, at, 'push'), `refs/heads/${head}`)
    const open = () => ask(olivia, '/pull', { userId: olivia.userId, repositoryId: connected[name].repositoryId, title: 'Umlauts: Grüße', body: 'What it does', head, base: at.guarded[0], draft: true })
    const res = await open()
    expect([res.status, res.body?.error]).toEqual([200, undefined])
    const pull = RunnerPersonPull.parse(res.body)
    expect(pull).toMatchObject({ author: at.olivia.login, draft: true, nodeId: null })
    expect(new URL(pull.url).href.startsWith(at.baseUrl.replace('/contoso', ''))).toBe(true)
    expect(at.pulls().find((p) => p.number === pull.number)).toMatchObject({ author: at.olivia.login, draft: true, title: expect.stringContaining('Umlauts: Grüße') })
    expect((await audits('git.person_pull_request')).map((a) => [a.actor_id, a.target_id, a.details])).toEqual([[olivia.userId, connected[name].repositoryId, { provider: at.provider, workspace_id: await workspaceOf(olivia), number: pull.number }]])
    const again = await open()
    expect([...refusalOf(again), typeof again.body.error.message]).toEqual([409, 'host_refused', 'string'])
    expect((await audits('git.person_pull_request'))).toHaveLength(1)
  })

  test('unlinking ends a push that runs, and every later one; with our bot nothing is kept', async () => {
    const at = it()
    await register(at)
    await link(olivia, at)
    const dir = await clone(olivia, at)
    const token = await accessFor(olivia, at, 'push')
    const issued = await tokenAt(olivia, at)
    await unlink(olivia, at)
    await people.settled()
    // GitLab is told; the others have no address for that
    if (name === 'GitLab') expect(at.oauth.grantOf(issued)).toBeNull()
    expect(await rowsOf(olivia)).toEqual([])
    const { code, said } = await push(dir, at, token, 'refs/heads/work/late')
    expect([code === 0, said]).toEqual([false, expect.stringContaining('(Account, Git accounts)')])
    expect(branchAt(at, 'work/late')).toBeNull()
    expect(refusalOf(await ask(olivia, '/push', { userId: olivia.userId, repositoryId: connected[name].repositoryId }))).toEqual([409, 'account_needed', 'not_linked'])
    // only the name: the access that proved it is given back
    await choose('bot_with_person')
    expect((await link(olivia, at)).location).toBe(linkedPlace(at))
    expect((await rowsOf(olivia, at))[0]).toMatchObject({ state: 'identity', sealed: null })
    expect(await statusAt(olivia, at)).toMatchObject({ person: at.olivia, needs: null })
    await choose('bot')
    expect(await rowsOf(olivia)).toEqual([])
    // the workspace fetches as before, whatever was chosen
    expect((await run(work, 'ls-remote', addressOf(at, 'read', await accessFor(olivia, at, 'read')))).code).toBe(0)
  })

  test('another application unlinks those who linked with the one before, and none unlinks everybody', async () => {
    const at = it()
    const { app: first } = await register(at)
    await link(olivia, at)
    await link(rita, at, at.rita.login)
    const known = at.oauth.apps.get(at.application.clientId)!
    const clientId = name === 'Azure DevOps' ? Bun.randomUUIDv7() : `${at.application.clientId}2`
    at.oauth.register({ ...known, clientId })
    // the secret of the one before is not used for another
    expect(reasonsOf(await save(at, { clientId, clientSecret: undefined }))).toEqual([400, 'validation_failed', 'clientSecret:'])
    const res = await save(at, { clientId })
    expect(res.body.app).toMatchObject({ id: first!.id, clientId, people: 0 })
    expect([...(await rowsOf(olivia)), ...(await rowsOf(rita))]).toEqual([])
    expect((await audits('git.sign_in_saved')).at(-1)!.details).toMatchObject({ is_new: false, accounts_unlinked: 2 })
    expect((await audits('user.git_account_unlinked')).map((a) => a.details.reason)).toEqual(['sign_in', 'sign_in'])
    await link(olivia, at)
    expect((await call(adam, 'DELETE', `${signInsAt()}/${first!.id}`)).status).toBe(204)
    expect(await rowsOf(olivia)).toEqual([])
    expect((await audits('git.sign_in_removed')).map((a) => a.details)).toEqual([{ provider: at.provider, host: new URL(at.baseUrl).host, reason: 'person', accounts_unlinked: 1 }])
    expect((await call(adam, 'DELETE', `${signInsAt()}/${first!.id}`)).status).toBe(404)
    expect((await shownAt(at))!.app).toBeNull()
  })
})

// ── what only some of the servers have ───────────────────────────────────────

describe('at a GitLab', () => {
  test('nothing is pushed to a branch or a tag that a rule names, for a Maintainer who may read the rules', async () => {
    const at = s.all.GitLab
    await register(at)
    await link(olivia, at)
    const person = s.gitlab.people.all.get(at.olivia.login)!
    person.roles.set(70, 'maintainer')
    try {
      const dir = await clone(olivia, at)
      const refused = async (ref: string, words: string) => {
        const { code, said } = await push(dir, at, await accessFor(olivia, at, 'push'), ref)
        expect([ref, code === 0, said]).toEqual([ref, false, expect.stringContaining(words)])
      }
      await refused('refs/heads/release/2', 'The branch release/2 is protected at GitLab')
      await refused('refs/tags/v2', 'rules for tags at GitLab')
      expect((await push(dir, at, await accessFor(olivia, at, 'push'), `refs/tags/try-${clones}`)).code).toBe(0)
    } finally {
      person.roles.set(70, 'developer')
    }
  })

  test('a push has it merge nothing and open nothing: an option that does more than a push is refused, whoever pushes', async () => {
    const at = s.all.GitLab
    await register(at)
    await link(olivia, at)
    // what the server was told with a push, as its own programs hear it
    const heard = join(work, 'heard')
    const hook = join(at.gitDir(), 'hooks', 'post-receive')
    writeFileSync(hook, `#!/bin/sh\nprintf '%s %s' "$GIT_PUSH_OPTION_COUNT" "$GIT_PUSH_OPTION_0" > '${heard}'\n`, { mode: 0o755 })
    git(['config', 'receive.advertisePushOptions', 'true'], { cwd: at.gitDir() })
    try {
      const dir = await clone(olivia, at)
      const withOptions = async (branch: string, ...args: string[]) => run(dir, ...args, addressOf(at, 'push', await accessFor(olivia, at, 'push')), `HEAD:refs/heads/${branch}`)
      const asked = [
        ['push', '-o', 'merge_request.create', '-o', 'merge_request.target=main', '-o', 'merge_request.auto_merge'],
        ['push', '-o', 'ci.skip', '-o', 'merge_request.merge_when_pipeline_succeeds'],
        ['push', '-o', 'secret_push_protection.skip_all'],
        // from the settings of Git, where the line of the command shows nothing
        ['-c', 'push.pushOption=merge_request.auto_merge', 'push'],
      ]
      for (const [n, args] of asked.entries()) {
        const { code, said } = await withOptions(`work/option-${n}`, ...args)
        expect([args, code === 0, said.replace(/\nremote: /g, ' ')]).toEqual([args, false, expect.stringMatching(/A push from here changes branches and tags and does nothing else at .*GitLab.*so its option "[a-z_.]+" is not passed on\. Nothing was pushed/)])
        expect(branchAt(at, `work/option-${n}`)).toBeNull()
      }
      expect(existsSync(heard)).toBe(false)
      expect(await audits('git.person_push')).toEqual(asked.map(() => ({ details: { provider: 'gitlab', workspace_id: expect.any(String), refs: 1, reason: 'push_option' }, actor_type: 'user', actor_id: olivia.userId, target_id: connected.GitLab.repositoryId })))
      // one that only leaves out the checks goes on as it came
      expect((await withOptions('work/quiet', 'push', '-o', 'ci.skip')).code).toBe(0)
      expect([branchAt(at, 'work/quiet'), readFileSync(heard, 'utf8')]).toEqual([headOf(dir), '1 ci.skip'])
    } finally {
      rmSync(hook, { force: true })
      git(['config', '--unset', 'receive.advertisePushOptions'], { cwd: at.gitDir() })
    }
  })

  test("a group that wants its own sign-in first is said as that; linking again is the way back", async () => {
    const at = s.all.GitLab
    await register(at)
    await link(olivia, at)
    const person = s.gitlab.people.all.get(at.olivia.login)!
    const dir = await clone(olivia, at)
    person.needsSso = true
    const { code, said } = await push(dir, at, await accessFor(olivia, at, 'push'), 'refs/heads/work/sso')
    person.needsSso = false
    expect([code === 0, said]).toEqual([false, expect.stringContaining('wants you to sign in through its own provider first')])
    expect(await statusAt(olivia, at)).toMatchObject({ needs: 'sso' })
    expect(refusalOf(await ask(olivia, '/push', { userId: olivia.userId, repositoryId: connected.GitLab.repositoryId }))).toEqual([409, 'account_needed', 'sso'])
    await link(olivia, at)
    expect((await push(dir, at, await accessFor(olivia, at, 'push'), `refs/heads/work/sso-${clones}`)).code).toBe(0)
  })
})

describe('an account that may do nothing at the server', () => {
  test('is not linked, and the page says why', async () => {
    const { 'Azure DevOps': azure, 'Bitbucket Cloud': cloud } = s.all
    for (const at of [azure, cloud]) {
      await register(at)
      // no user of the organisation of Azure DevOps; no confirmed address at Bitbucket
      expect((await link(olivia, at, at.max!)).location).toBe('/account/git-accounts?error=no_access&for=commits')
      expect(await rowsOf(olivia)).toEqual([])
    }
  })
})

describe('files of Git LFS', () => {
  /** A commit with a file of Git LFS, in a clone. */
  async function withFile(who: Person, at: PeopleServer, content: string): Promise<string> {
    const dir = await clone(who, at)
    expect((await run(dir, 'lfs', 'install', '--local')).code).toBe(0)
    await run(dir, 'lfs', 'track', '*.model')
    writeFileSync(join(dir, 'weights.model'), content)
    git(['add', '-A'], { cwd: dir })
    await run(dir, 'commit', '-q', '-m', 'a model')
    return dir
  }
  const texts = (files: Map<string, Uint8Array>) => [...files.values()].map((f) => new TextDecoder().decode(f))

  test('at a server that puts our access beside each address, they pass through here, up and down', async () => {
    const at = s.all.GitLab
    await register(at)
    await link(olivia, at)
    const content = `many numbers ${clones}`
    const dir = await withFile(olivia, at, content)
    await run(dir, 'remote', 'set-url', 'origin', addressOf(at, 'push', await accessFor(olivia, at, 'push')))
    const branch = `work/files-${clones}`
    expect(await run(dir, 'push', 'origin', `HEAD:refs/heads/${branch}`)).toMatchObject({ code: 0 })
    expect(texts(s.gitlab.lfs.files)).toContain(content)
    // and down again, through the address for fetches
    const down = join(work, `files-${clones}`)
    const url = addressOf(at, 'read', await accessFor(olivia, at, 'read'))
    const got = Bun.spawn(['git', '-c', 'credential.helper=', '-c', 'filter.lfs.smudge=git-lfs smudge -- %f', '-c', 'filter.lfs.process=git-lfs filter-process', '-c', 'filter.lfs.required=true', 'clone', '-q', '-b', branch, url, down], { env: { ...gitEnv(), GIT_TERMINAL_PROMPT: '0' }, stdout: 'pipe', stderr: 'pipe' })
    const [err, code] = await Promise.all([new Response(got.stderr).text(), got.exited])
    expect([code, err]).toEqual([0, expect.any(String)])
    expect(await Bun.file(join(down, 'weights.model')).text()).toBe(content)
  })

  test('an address with an access of its own stays as the server gave it', async () => {
    const at = s.all['Bitbucket Cloud']
    await register(at)
    await link(olivia, at)
    const oid = 'a'.repeat(64)
    const res = await fetch(`${addressOf(at, 'push')}/info/lfs/objects/batch`, {
      method: 'POST', headers: { authorization: `Basic ${btoa(`x:${await accessFor(olivia, at, 'push')}`)}`, 'content-type': 'application/vnd.git-lfs+json' }, body: JSON.stringify({ operation: 'upload', transfers: ['basic'], objects: [{ oid, size: 3 }] }),
    })
    const text = await res.text()
    answers.push(text)
    const [object] = (JSON.parse(text) as { objects: Array<{ actions: { upload: { href: string } } }> }).objects
    expect([res.status, new URL(object!.actions.upload.href).host]).toEqual([200, 'media.bitbucket.test'])
  })

  test('go up for nobody who may not push, and one access for a file opens that file and nothing else', async () => {
    const at = s.all.GitLab
    await register(at)
    await link(rita, at, at.rita.login)
    await link(olivia, at)
    const batch = async (who: Person, kind: 'push' | 'read', operation: string, oid = 'b'.repeat(64)) => {
      const res = await fetch(`${addressOf(at, kind)}/info/lfs/objects/batch`, {
        method: 'POST', headers: { authorization: `Basic ${btoa(`x:${await accessFor(who, at, kind)}`)}`, 'content-type': 'application/vnd.git-lfs+json' }, body: JSON.stringify({ operation, transfers: ['basic'], objects: [{ oid, size: 3 }] }),
      })
      return { status: res.status, body: (await res.json()) as any }
    }
    expect(await batch(rita, 'push', 'upload')).toEqual({ status: 403, body: { message: expect.stringContaining(`does not let ${at.rita.login} push`) } })
    // the address for fetches names no way up
    expect((await batch(olivia, 'read', 'upload')).status).toBe(403)
    const { upload } = (await batch(olivia, 'push', 'upload')).body.objects[0].actions
    expect(new URL(upload.href).pathname).toBe(`/api/v1/git-person/${connected.GitLab.repositoryId}.git/info/lfs/files/${'b'.repeat(64)}`)
    const put = (href: string, method = 'PUT') => fetch(href, { method, headers: upload.header, ...(method === 'GET' ? {} : { body: 'xyz' }) }).then((res) => res.status)
    expect(await put(upload.href, 'GET')).toBe(403)
    expect(await put(upload.href.replace(connected.GitLab.repositoryId, connected['Azure DevOps'].repositoryId))).toBe(404)
    // where it goes is in the access and not in the address; the server looks at the file itself
    const calls = s.net.calls.length
    for (const href of [upload.href, upload.href.replace('bbb', 'ccc')]) expect(await put(href)).toBe(422)
    expect(new Set(s.net.calls.slice(calls))).toEqual(new Set([`${at.baseUrl}/shop/web/orders.git/gitlab-lfs/objects/${'b'.repeat(64)}`]))
    await unlink(olivia, at)
    expect(await put(upload.href)).toBe(403)
  })
})

describe('a server that only a relay of the customer reaches', () => {
  test('has no sign-in from here: our bot works there, at the address of the relay', async () => {
    const at = s.all.GitLab
    await register(at)
    await link(olivia, at)
    const { installationId, repositoryId } = connected.GitLab
    await admin()`update git_token_credentials set relay_source = 'contoso-net' where installation_id = ${installationId}`
    try {
      const { servers } = RunnerPersonGit.parse((await ask(olivia, '', { userId: olivia.userId })).body)
      const relayed = servers.find((one) => one.provider === 'gitlab')!
      const baseUrl = `http://127.0.0.1:${server.port}/api/v1/git-relay/${installationId}`
      expect(relayed).toMatchObject({ baseUrl, readsHere: false, person: null, needs: 'no_sign_in' })
      expect(relayed.repositories).toEqual([{ id: repositoryId, fullName: at.fullName, cloneUrl: `${baseUrl}/shop/web/orders.git` }])
      for (const [path, body] of [['/push', { userId: olivia.userId, repositoryId }], ['/read', { repositoryId }]] as const) expect([path, refusalOf(await ask(olivia, path, body))]).toEqual([path, [404, 'not_here']])
      expect((await listed()).servers.map((one) => one.provider)).not.toContain('gitlab')
      expect((await call(olivia, 'POST', ACCOUNTS, { orgId: org.id, baseUrl: at.baseUrl })).status).toBe(404)
    } finally {
      await admin()`update git_token_credentials set relay_source = null where installation_id = ${installationId}`
    }
  })
})

// ── the ends ─────────────────────────────────────────────────────────────────

describe('when a connection, a person or the switch goes', () => {
  test('a kind of server that is switched off is asked for nothing; what is linked is there again afterwards', async () => {
    const at = s.all['Bitbucket Cloud']
    await register(at)
    await link(olivia, at)
    const dir = await clone(olivia, at)
    const token = await accessFor(olivia, at, 'push')
    s.enabled.bitbucket = false
    const calls = s.net.calls.length
    const { code, said } = await push(dir, at, token, 'refs/heads/work/off')
    expect([code === 0, said]).toEqual([false, expect.stringContaining('Bitbucket')])
    expect((await run(dir, 'fetch', addressOf(at, 'read', 'x'))).code).not.toBe(0)
    expect(refusalOf(await ask(olivia, '/read', { repositoryId: connected[at.name].repositoryId }))).toEqual([404, 'not_here'])
    expect((await call(olivia, 'POST', ACCOUNTS, { orgId: org.id, baseUrl: at.baseUrl })).status).toBe(404)
    expect((await save(at)).status).toBe(404)
    expect(s.net.calls.length).toBe(calls)
    s.enabled.bitbucket = true
    expect((await push(dir, at, token, `refs/heads/work/on-${clones}`)).code).toBe(0)
  })

  test('the last connection to a server takes the application and the accounts along; an account elsewhere stays', async () => {
    const [gitlab, server] = [s.all.GitLab, s.all['Bitbucket Data Center']]
    await register(gitlab)
    await register(server)
    await link(olivia, gitlab)
    await link(olivia, server)
    const { installationId } = connected[server.name]
    const [{ confirm }] = (await admin()`select account_login as confirm from git_installations where id = ${installationId}`) as [{ confirm: string }]
    expect((await call(adam, 'DELETE', `/api/v1/orgs/${org.id}/git/installations/${installationId}`, { confirm })).status).toBe(200)
    try {
      expect((await rowsOf(olivia)).map((r) => r.login)).toEqual([gitlab.olivia.login])
      expect((await admin()`select base_url from git_person_apps where org_id = ${org.id}`) as unknown[]).toEqual([{ base_url: gitlab.baseUrl }])
      expect((await audits('git.sign_in_removed')).map((a) => a.details)).toEqual([{ provider: 'bitbucket', host: 'bitbucket.contoso.test', reason: 'detached', accounts_unlinked: 1 }])
    } finally {
      connected[server.name] = await s.connect(app, adam, org.id, server.name)
      workspaces.clear()
    }
  })

  test('3,000 people have an account at a server whose last connection goes: one look for all of them, and an entry in the log for each', async () => {
    const server = s.all['Bitbucket Data Center']
    await register(server)
    await link(olivia, server)
    const at = new Date(w.clock.now)
    await admin()`
      with them as (insert into users (id, primary_email, email_verified, display_name, created_at) select gen_random_uuid(), 'many-' || n || '@people.test', true, 'Person ' || n, ${at} from generate_series(1, 3000) n returning id)
      insert into memberships (org_id, user_id, role, created_at) select ${org.id}, id, 'editor', ${at} from them`
    await admin()`
      insert into person_git_accounts (org_id, id, user_id, provider, base_url, host_user_id, login, display_name, commit_email, state, linked_at, updated_at)
      select m.org_id, gen_random_uuid(), m.user_id, 'bitbucket', ${server.baseUrl}, 'many-' || u.primary_email, u.primary_email, u.display_name, u.primary_email, 'identity', ${at}, ${at} from memberships m join users u on u.id = m.user_id where m.org_id = ${org.id} and u.primary_email like 'many-%'`
    const { installationId } = connected[server.name]
    const [{ confirm }] = (await admin()`select account_login as confirm from git_installations where id = ${installationId}`) as [{ confirm: string }]
    try {
      expect((await call(adam, 'DELETE', `/api/v1/orgs/${org.id}/git/installations/${installationId}`, { confirm })).status).toBe(200)
      expect((await admin()`select 1 from person_git_accounts where org_id = ${org.id} and base_url = ${server.baseUrl}`) as unknown[]).toEqual([])
      const gone = await audits('user.git_account_unlinked')
      expect([gone.length, gone.every((a) => a.details.provider === 'bitbucket' && a.details.reason === 'sign_in')]).toEqual([3001, true])
      expect((await audits('git.sign_in_removed')).map((a) => a.details.accounts_unlinked)).toEqual([3001])
    } finally {
      await admin()`delete from users where primary_email like 'many-%@people.test'`
      connected[server.name] = await s.connect(app, adam, org.id, server.name)
      workspaces.clear()
    }
  })

  test('the daily sweep takes what is left at a server without a connection, and renews what would end while its person is away', async () => {
    const [gitlab, azure] = [s.all.GitLab, s.all['Azure DevOps']]
    await register(gitlab)
    await register(azure)
    await link(olivia, gitlab)
    await link(olivia, azure)
    const sweep = () => sweepAccounts({ ...app.deps, personGit: people }, w.t.db, () => w.clock.now)
    const before = (await rowsOf(olivia, azure))[0]!.renews_until!
    await sweep()
    expect((await rowsOf(olivia, azure))[0]!.renews_until).toEqual(before)
    w.clock.now += 80 * 24 * HOUR
    await sweep()
    expect((await rowsOf(olivia, azure))[0]!.renews_until!.getTime()).toBeGreaterThan(before.getTime() + 79 * 24 * HOUR)
    // as after an import of old rows, or a server that somebody took away in another way
    await admin()`update git_installations set removed_at = now() where id = ${connected.GitLab.installationId}`
    await sweep()
    await admin()`update git_installations set removed_at = null where id = ${connected.GitLab.installationId}`
    expect((await rowsOf(olivia)).map((r) => r.login)).toEqual([azure.olivia.login])
    expect((await audits('git.sign_in_removed')).map((a) => [a.actor_type, a.details.reason])).toEqual([['system', 'detached']])
    // 80 days end a session
    ;[adam, olivia, rita] = await Promise.all([adam, olivia, rita].map((who) => w.signIn(who.email))) as [Person, Person, Person]
  })

  test('what cannot be renewed holds up nobody: a broken account, a server that says nothing, another organisation', async () => {
    const azure = s.all['Azure DevOps']
    await register(azure)
    await link(olivia, azure)
    await link(rita, azure, azure.rita.login)
    w.clock.now += 80 * 24 * HOUR
    const soon = new Date(w.clock.now + 24 * HOUR)
    // the first in the order, and no key opens it
    await admin()`update person_git_accounts set tokens_encrypted = set_byte(tokens_encrypted, length(tokens_encrypted) - 1, get_byte(tokens_encrypted, length(tokens_encrypted) - 1) # 1), renews_until = ${soon} where user_id = ${olivia.userId}`
    await admin()`
      insert into person_git_accounts (org_id, id, user_id, provider, base_url, host_user_id, login, display_name, commit_email, state, tokens_encrypted, renews_until, linked_at, updated_at)
      select ${elsewhere.id}, gen_random_uuid(), ${grace.userId}, provider, base_url, 'grace', 'grace', 'Grace', 'grace@people.test', state, tokens_encrypted, renews_until, linked_at, updated_at from person_git_accounts where user_id = ${olivia.userId}`
    await admin()`insert into org_git_settings (org_id, commit_identity, updated_at) values (${elsewhere.id}, 'person', now())`
    const before = (await rowsOf(rita, azure))[0]!.renews_until!
    const ends = await sweepAccounts({ ...app.deps, personGit: people }, w.t.db, () => w.clock.now)
    // (Elsewhere has no connection to the server, so its account goes)
    expect(ends).toEqual(new Map([[org.id, null], [elsewhere.id, null]]))
    expect((await admin()`select 1 from person_git_accounts where org_id = ${elsewhere.id}`) as unknown[]).toEqual([])
    expect((await rowsOf(rita, azure))[0]!.renews_until!.getTime()).toBeGreaterThan(before.getTime() + 79 * 24 * HOUR)
    expect(app.logs().filter((e) => e.event === 'git.person_account_not_renewed').map((e) => e.user_id)).toEqual([olivia.userId])
    expect((await rowsOf(olivia, azure)).map((r) => r.state)).toEqual(['valid'])
    ;[adam, olivia, rita] = await Promise.all([adam, olivia, rita].map((who) => w.signIn(who.email))) as [Person, Person, Person]
  })

  test('a server that says nothing is asked for a while only, and the others meanwhile; without its own key an organisation waits by itself', async () => {
    const silent = 'https://silent.contoso.test'
    const at = new Date(w.clock.now)
    const [installation] = (await admin()`select installation_id as id from git_token_credentials where org_id = ${org.id} and base_url = ${s.all.GitLab.baseUrl}`) as [{ id: string }]
    await admin()`update git_token_credentials set base_url = ${silent} where installation_id = ${installation.id}`
    const asked: string[] = []
    let answer: (baseUrl: string) => Promise<{ token: string }> = async (baseUrl) => {
      if (baseUrl !== silent) return { token: 'another' }
      await Bun.sleep(150)
      throw new HostAway('no answer')
    }
    const renew = spyOn(people, 'renewNow').mockImplementation((async (_who: unknown, baseUrl: string) => (asked.push(baseUrl), answer(baseUrl))) as never)
    try {
      await admin()`
        with them as (insert into users (id, primary_email, email_verified, display_name, created_at) select gen_random_uuid(), 'due-' || n || '@people.test', true, 'Person ' || n, ${at} from generate_series(1, 60) n returning id, primary_email as email),
          members as (insert into memberships (org_id, user_id, role, created_at) select ${org.id}, id, 'editor', ${at} from them returning user_id)
        insert into person_git_accounts (org_id, id, user_id, provider, base_url, host_user_id, login, display_name, commit_email, state, tokens_encrypted, renews_until, linked_at, updated_at)
        select ${org.id}, gen_random_uuid(), t.id, k.provider, k.base_url, t.email, t.email, 'Person', t.email, 'valid', '\\x00'::bytea, ${at}::timestamptz + k.ends, ${at}, ${at}
        from them t, (values ('gitlab', ${silent}, interval '1 day'), ('azure_devops', ${s.all['Azure DevOps'].baseUrl}, interval '2 days')) k (provider, base_url, ends)`
      const sweep = () => sweepAccounts({ ...app.deps, personGit: people }, w.t.db, () => w.clock.now, { asksMs: 400 })
      const done = () => app.logs().filter((e) => e.event === 'git.person_accounts_looked_after').at(-1)
      const from = performance.now()
      expect(await sweep()).toEqual(new Map([[org.id, null]]))
      expect(performance.now() - from).toBeLessThan(2_000)
      // four at a time, for 0.4 seconds
      expect(done()).toMatchObject({ org_id: org.id, due: 120, renewed: 60, away: 12, failed: 0 })
      expect(asked.filter((one) => one === silent)).toHaveLength(12)
      // its own key does not answer: the worker tries the job again, and does not count it
      asked.length = 0
      const away = new KeyUnavailableError('own_key_refused')
      answer = async () => { throw away }
      expect(await sweep()).toEqual(new Map([[org.id, away]]))
      expect(asked.length).toBeLessThanOrEqual(8)
      // and once it is halted for that, nobody is asked at all
      asked.length = 0
      await admin()`update organizations set key_locked_at = now() where id = ${org.id}`
      expect(await sweep()).toEqual(new Map())
      expect(asked).toEqual([])
    } finally {
      renew.mockRestore()
      await admin()`update organizations set key_locked_at = null where id = ${org.id}`
      await admin()`update git_token_credentials set base_url = ${s.all.GitLab.baseUrl} where installation_id = ${installation.id}`
      await admin()`delete from users where primary_email like 'due-%@people.test'`
    }
  })

  test('whoever leaves the organisation has no account there any more, and is told of nothing', async () => {
    const at = s.all.GitLab
    await register(at)
    const mona = await w.signIn(uniqueEmail('mona'))
    await addMember(w, org.id, mona, 'editor')
    s.gitlab.people.add({ id: 503, login: 'mona', name: 'Mona', email: 'mona@contoso.test', roles: { 70: 'developer' } })
    await link(mona, at, 'mona')
    const issued = await tokenAt(mona, at)
    expect((await call(adam, 'DELETE', `/api/v1/orgs/${org.id}/members/${mona.userId}`)).status).toBe(204)
    await people.settled()
    expect(await rowsOf(mona)).toEqual([])
    expect(at.oauth.grantOf(issued)).toBeNull()
  })
})

test('no answer, log line, audit row, job or table shows an access of a person, of the organisation, or the secret of an application', async () => {
  for (const at of all()) await register(at)
  await link(olivia, s.all.GitLab)
  const tables = (await admin()`select table_name as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`) as Array<{ t: string }>
  const rows: string[] = []
  // `x.*` is the whole row; `x` alone would be the column `x` in a table that has one
  for (const { t } of tables) rows.push(...((await admin().unsafe(`select row_to_json(x.*)::text as r from "${t}" x`)) as Array<{ r: string }>).map((r) => r.r))
  const places = { answers, logs: [...s.lines, ...app.logs().map((e) => JSON.stringify(e)), ...w.logs().map((e) => JSON.stringify(e))], rows }
  const secrets = all().flatMap((at) => [at.ownToken, at.application.clientSecret, ...at.oauth.issued])
  expect(secrets.length).toBeGreaterThan(50)
  for (const [place, texts] of Object.entries(places)) {
    expect([place, texts.length > 20]).toEqual([place, true])
    const whole = texts.join('\n')
    expect([place, secrets.filter((secret) => whole.includes(secret) || whole.includes(btoa(secret).slice(0, 24))).map((secret) => secret.slice(0, 6))]).toEqual([place, []])
  }
})
