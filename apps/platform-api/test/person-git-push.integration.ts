/**
 * PRQ-6 on PostgreSQL and the fake GitHub, part two: what a session does in the name of the person who works there. Real `git` and
 * `git lfs` push through the platform's own address over HTTP; the runner's side is asked as a runner asks it
 * (src/modules/git/person/proxy.ts, runner-routes.ts, docs/security/person-git-tokens.md).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { useOwnRolesSwitch } from '@nexgile/db'
import { RunnerPersonGit, RunnerPersonPull, RunnerPersonPush } from '@nexgile/platform-client/internal'
import { git, gitEnv } from '../../../infra/dev/fake-github/repos.ts'
import type { RunnerPrincipal } from '../src/http/context.ts'
import { ApiError } from '../src/http/errors.ts'
import { watching } from '../src/modules/git/person/proxy.ts'
import { signAccess } from '../src/modules/git/person/access.ts'
import { PersonGit, PERSON_COMMITS_FLAG } from '../src/modules/git/person/service.ts'
import type { RunnerControl } from '../src/modules/runners/control.ts'
import { githubWorld, type GitHubWorld } from './helpers/github-world.ts'
import type { Person, WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)
const HOUR = 3_600_000
const ALPHA = 'octo-org/alpha'

let g: GitHubWorld
let people: PersonGit
let app: WorldApp
let server: ReturnType<typeof Bun.serve>
let workspaceId: string
let repositoryId: string
let betaId: string
let work: string
/** Who works in the workspace, its owner. */
let eddie: Person

const admin = () => g.w.t.admin
const flag = async (enabled: boolean) => {
  await admin()`insert into feature_flags (key, rules, updated_at, updated_by) values (${PERSON_COMMITS_FLAG}, ${{ enabled, percent: 100 }}::jsonb, now(), 'ops@nexgile.test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await Promise.all([g.w.deps.flags.refresh(), app?.deps.flags.refresh()])
}
const choose = async (identity: string, required = false) => {
  const res = await g.w.call(g.members.admin, 'PUT', `/api/v1/orgs/${g.org.id}/git/settings`, { commits: { identity, required } })
  if (res.status !== 200) throw new Error(`settings answered ${res.status} ${res.text}`)
}
async function link(who: Person, login = 'octo-owner'): Promise<void> {
  const res = await g.w.call(who, 'POST', '/api/v1/me/git-identities/accounts', { orgId: g.org.id, baseUrl: g.fake.webUrl })
  const page = new URL(res.body.url as string)
  page.searchParams.set('login', login)
  const back = (await fetch(page, { redirect: 'manual' })).headers.get('location')!
  const end = await g.w.fetch(back, { headers: { cookie: who.cookie }, redirect: 'manual' })
  if (!end.headers.get('location')?.includes('linked=')) throw new Error(`not linked: ${end.headers.get('location')}`)
}
const unlink = async (who: Person) => {
  const [row] = (await admin()`select id from person_git_accounts where org_id = ${g.org.id} and user_id = ${who.userId}`) as Array<{ id: string }>
  expect((await g.w.call(who, 'DELETE', `/api/v1/me/git-identities/accounts/${g.org.id}/${row!.id}`)).status).toBe(204)
}

/** What a runner of a workspace asks; it signs in as `runner:<organisation>:<workspace>` (PLT-15's tokens have tests of their own). */
async function ask(path: string, body: unknown, at: { orgId?: string; workspaceId?: string } = {}): Promise<{ status: number; body: any; text: string }> {
  const res = await app.request(`/internal/v1/runner/person-git${path}`, {
    listener: 'internal', method: 'POST',
    headers: { authorization: `Bearer runner:${at.orgId ?? g.org.id}:${at.workspaceId ?? workspaceId}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null, text }
}
const status = async (who: { userId: string } | null, at = {}) => RunnerPersonGit.parse((await ask('', { userId: who?.userId ?? null }, at)).body)
async function pushAccess(who: Person, repository = repositoryId): Promise<string> {
  const res = await ask('/push', { userId: who.userId, repositoryId: repository })
  if (res.status !== 200) throw new Error(`push answered ${res.status} ${res.text}`)
  return RunnerPersonPush.parse(res.body).token
}
const addressOf = (repository = repositoryId) => `http://127.0.0.1:${server.port}/api/v1/git-person/${repository}.git`
const refusalOf = (res: { status: number; body: any }) => [res.status, res.body?.error?.details?.reason, res.body?.error?.details?.needs].filter((v) => v !== undefined)

/** A clone of the repository with one commit more, by `name`. */
let clones = 0
async function clone(name = 'Octo Owner <owner@octo.test>', fullName = ALPHA): Promise<string> {
  const dir = join(work, `clone-${++clones}`)
  git(['clone', '-q', g.fake.state.gitDir(fullName), dir])
  writeFileSync(join(dir, `file-${clones}.txt`), `${clones}\n`)
  git(['add', '-A'], { cwd: dir })
  const [, who, email] = /^(.*) <(.*)>$/.exec(name)!
  git(['-c', `user.name=${who}`, '-c', `user.email=${email}`, 'commit', '-q', '-m', `change ${clones}`], { cwd: dir })
  return dir
}
/** `git push` to the platform's address; nothing may block, because every server is in this process. */
async function push(dir: string, token: string, ref: string, repository = repositoryId, args: string[] = []): Promise<{ code: number; said: string }> {
  const url = addressOf(repository).replace('://', `://nexgile-person:${token}@`)
  const child = Bun.spawn(['git', '-c', 'credential.helper=', 'push', ...args, url, `HEAD:${ref}`], { cwd: dir, env: { ...gitEnv(), GIT_TERMINAL_PROMPT: '0' }, stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { code, said: `${out}${err}` }
}
const branchAt = (name: string, fullName = ALPHA) => g.fake.state.sha(fullName, name)
const headOf = (dir: string) => git(['rev-parse', 'HEAD'], { cwd: dir }).stdout.trim()
/** The rows of this test: nobody deletes one. */
let earlier: string[] = []
const audits = async (action: string) => (await admin()`select details, actor_type, actor_id, target_id from audit_events where action = ${action} and id::text <> all(${earlier}::text[]) order by occurred_at, id`) as Array<{ details: Record<string, unknown>; actor_type: string; actor_id: string; target_id: string }>
const dev = (path: string, body: unknown) => fetch(`${g.fake.apiUrl}/_dev/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
/** Everything Git was asked for at GitHub since `from`, with who asked. */
const askedThere = (from: number) => g.fake.requests.slice(from).filter((r) => r.path.includes('.git/')).map((r) => `${r.auth} ${r.method} ${r.path.replace(/^.*\.git/, '')}`)

const instances = new Map<string, string>()
function runnerApp(): WorldApp {
  const runnerControl = new Proxy(g.w.deps.runnerControl, {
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
  return g.w.app({ config: { github: g.w.deps.config.github }, deps: { runnerControl, personGit: people, rights: g.w.deps.rights, git: g.w.deps.git, keys: g.w.deps.keys, flags: g.w.deps.flags } })
}

async function makeWorkspace(orgId: string, owner: Person, repositories: string[]): Promise<string> {
  const id = Bun.randomUUIDv7()
  const at = new Date(g.w.clock.now)
  await admin()`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at) values (${id}, ${orgId}, ${`push-${id}`}, ${owner.userId}, 'interactive', 'running', 'running', ${at}, 'fake', ${at})`
  await admin()`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${orgId}, ${owner.userId}, 'owner', ${owner.userId}, ${at})`
  for (const [position, repository] of repositories.entries()) await admin()`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${orgId}, ${repository}, ${position})`
  return id
}
const idOf = async (fullName: string) => ((await admin()`select id from repositories where org_id = ${g.org.id} and full_name = ${fullName}`) as Array<{ id: string }>)[0]!.id

beforeAll(async () => {
  g = await githubWorld()
  people = g.w.deps.personGit
  eddie = g.members.editor
  expect((await g.install(g.members.admin, g.org.id)).location).toContain('installed=1')
  await g.until(20_000, async () => ((await admin()`select 1 from repositories where org_id = ${g.org.id}`) as unknown[]).length >= 3, 'the repositories')
  ;[repositoryId, betaId] = [await idOf(ALPHA), await idOf('octo-org/beta')]
  workspaceId = await makeWorkspace(g.org.id, eddie, [repositoryId, betaId])
  app = runnerApp()
  server = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 60, maxRequestBodySize: 3 * 1024 ** 3, fetch: (req) => app.publicApp.app.fetch(req, { socketIp: '127.0.0.1', allowSilence: () => {} }) })
  work = mkdtempSync(join(tmpdir(), 'person-git-'))
  watching.everyMs = 200
}, 120_000)
afterAll(async () => {
  watching.everyMs = 15_000
  await server?.stop(true)
  await people?.settled()
  if (work) rmSync(work, { recursive: true, force: true })
  await g?.close()
})
beforeEach(async () => {
  await flag(true)
  await people.settled()
  await admin()`delete from person_git_accounts`
  await admin()`delete from user_git_identities`
  await admin()`delete from org_git_settings`
  earlier = ((await admin()`select id::text from audit_events where action in ('git.person_push', 'git.person_pull_request', 'git.bot_push')`) as Array<{ id: string }>).map((r) => r.id)
  g.fake.state.people.all.clear()
  g.fake.state.people.saml.clear()
  // ten links in ten minutes for each person
  g.w.clock.now += 11 * 60_000
  await dev(`repos/${ALPHA}/rulesets`, { rulesets: [] })
  await dev(`repos/${ALPHA}/protected-branches`, { branches: [] })
  await dev(`repos/${ALPHA}/collaborators`, { login: 'octo-owner', role: 'write' })
  await g.w.call(g.members.admin, 'PUT', `/api/v1/orgs/${g.org.id}/git/settings`, { commits: { identity: 'person' } })
})

describe('what a runner hears of whose name counts', () => {
  test('our bot: nothing about anybody; with a name: what GitHub shows, and what is missing', async () => {
    await choose('bot')
    expect(await status(eddie)).toEqual({ identity: 'bot', required: false, isHere: false, pushBase: expect.stringMatching(/\/api\/v1\/git-person$/), accountsPage: expect.stringMatching(/\/account\/git-accounts$/), servers: [], takesByChat: true })
    await choose('person', true)
    const repositories = [{ id: repositoryId, fullName: ALPHA }, { id: betaId, fullName: 'octo-org/beta' }]
    const host = new URL(g.fake.webUrl).host
    expect(await status(eddie)).toMatchObject({ identity: 'person', required: true, isHere: true, servers: [{ provider: 'github', host, repositories, person: null, needs: 'not_linked' }] })
    await link(eddie)
    const person = { login: 'octo-owner', name: 'Octo Owner', email: 'owner@octo.test' }
    expect(await status(eddie)).toMatchObject({ servers: [{ person, needs: null }] })
    await choose('bot_with_person')
    expect(await status(eddie)).toMatchObject({ identity: 'bot_with_person', required: false, servers: [{ person, needs: null }] })
    await flag(false)
    expect(await status(eddie)).toMatchObject({ identity: 'bot', servers: [] })
  })

  test('nobody is named who is not there: a schedule, a colleague without a place, one who has a place and is away, and another organisation', async () => {
    await link(eddie)
    expect(await status(null)).toMatchObject({ identity: 'person', isHere: false, servers: [{ person: null, needs: null }] })
    const viewer = g.members.viewer
    expect(await status(viewer)).toMatchObject({ isHere: false, servers: [{ person: null, needs: null }] })
    const olivia = g.members.owner
    await link(olivia, 'octo-owner').catch(() => {})
    await admin()`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${workspaceId}, ${g.org.id}, ${olivia.userId}, 'editor', ${eddie.userId}, now())`
    expect((await status(olivia)).isHere).toBe(false)
    expect(refusalOf(await ask('/push', { userId: olivia.userId, repositoryId }))).toEqual([404, 'not_here'])
    const other = await g.newOrg('elsewhere')
    expect((await status(other.owner)).isHere).toBe(false)
    expect(refusalOf(await ask('/push', { userId: other.owner.userId, repositoryId }))).toEqual([404, 'not_here'])
    // the same person, asked for from a workspace of another organisation
    const far = await makeWorkspace(other.org.id, other.owner, [])
    expect(refusalOf(await ask('/push', { userId: eddie.userId, repositoryId }, { orgId: other.org.id, workspaceId: far }))).toEqual([404, 'not_here'])
    await admin()`delete from workspace_access where workspace_id = ${workspaceId} and user_id = ${olivia.userId}`
  })

  test('a body that is none, and a runner without its access, are refused', async () => {
    for (const body of [{}, { userId: 'x' }, { userId: eddie.userId, more: 1 }]) expect((await ask('', body)).status).toBe(400)
    for (const path of ['', '/push', '/pull']) {
      expect((await app.request(`/internal/v1/runner/person-git${path}`, { listener: 'internal', method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(401)
      expect((await app.request(`/internal/v1/runner/person-git${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(404)
    }
  })
})

describe('a push in the name of the person', () => {
  test('arrives at GitHub with their access, is audited, and shows that access nowhere', async () => {
    await link(eddie)
    const dir = await clone()
    const from = g.fake.requests.length
    const { code, said } = await push(dir, await pushAccess(eddie), 'refs/heads/work/one')
    expect([code, said]).toEqual([0, expect.stringContaining('work/one')])
    expect(branchAt('work/one')).toBe(headOf(dir))
    expect(new Set(askedThere(from).map((line) => line.split(' ')[0]))).toEqual(new Set(['user']))
    const [row] = (await audits('git.person_push')).slice(-1)
    expect(row).toEqual({ details: { provider: 'github', workspace_id: workspaceId, refs: 1 }, actor_type: 'user', actor_id: eddie.userId, target_id: repositoryId })
    expect(said).not.toMatch(/gh[us]_/)
    expect((await g.scan()).found).toEqual([])
  })

  test('a large one goes through in one piece, and one with deleted and several refs too', async () => {
    await link(eddie)
    const dir = await clone()
    const parts: Uint8Array[] = Array.from({ length: 160 }, () => crypto.getRandomValues(new Uint8Array(65_536)))
    writeFileSync(join(dir, 'large.bin'), Buffer.concat(parts))
    git(['add', '-A'], { cwd: dir })
    git(['-c', 'user.name=O', '-c', 'user.email=o@octo.test', 'commit', '-q', '-m', 'ten megabytes'], { cwd: dir })
    expect(await push(dir, await pushAccess(eddie), 'refs/heads/work/large')).toMatchObject({ code: 0 })
    expect(branchAt('work/large')).toBe(headOf(dir))
    expect((await push(dir, await pushAccess(eddie), 'refs/heads/work/second', repositoryId, ['--force'])).code).toBe(0)
    const url = addressOf().replace('://', `://nexgile-person:${await pushAccess(eddie)}@`)
    const gone = Bun.spawn(['git', '-c', 'credential.helper=', 'push', '-q', url, ':refs/heads/work/second', 'HEAD:refs/tags/v1'], { cwd: dir, env: gitEnv(), stdout: 'ignore', stderr: 'ignore' })
    expect(await gone.exited).toBe(0)
    expect(branchAt('work/second')).toBeNull()
    expect((await audits('git.person_push')).at(-1)!.details.refs).toBe(2)
  })

  test('files of Git LFS go up with the access of the organisation, for somebody who may push', async () => {
    await link(eddie)
    const dir = await clone()
    const url = addressOf().replace('://', `://nexgile-person:${await pushAccess(eddie)}@`)
    const run = async (...args: string[]) => {
      const child = Bun.spawn(['git', '-c', 'credential.helper=', ...args], { cwd: dir, env: { ...gitEnv(), GIT_TERMINAL_PROMPT: '0' }, stdout: 'pipe', stderr: 'pipe' })
      const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
      return { code, said: `${out}${err}` }
    }
    expect((await run('lfs', 'install', '--local')).code).toBe(0)
    await run('lfs', 'track', '*.model')
    writeFileSync(join(dir, 'weights.model'), 'many numbers')
    git(['add', '-A'], { cwd: dir })
    await run('-c', 'user.name=O', '-c', 'user.email=o@octo.test', 'commit', '-q', '-m', 'a model')
    const from = g.fake.requests.length
    await run('remote', 'set-url', 'origin', url)
    const sent = await run('push', 'origin', 'HEAD:refs/heads/work/files')
    expect([sent.code, sent.said]).toEqual([0, expect.any(String)])
    expect([...g.fake.state.largeFiles.objects.values()].map((o) => new TextDecoder().decode(o))).toEqual(['many numbers'])
    expect(askedThere(from)).toContain('installation POST /info/lfs/objects/batch')
    expect(branchAt('work/files')).toBe(headOf(dir))
    // somebody who may only read there sends no file either
    await dev(`repos/${ALPHA}/collaborators`, { login: 'octo-owner', role: 'read' })
    const res = await fetch(`${addressOf()}/info/lfs/objects/batch`, { method: 'POST', headers: { authorization: `Basic ${btoa(`x:${await pushAccess(eddie)}`)}`, 'content-type': 'application/vnd.git-lfs+json' }, body: JSON.stringify({ operation: 'upload', objects: [] }) })
    expect([res.status, ((await res.json()) as { message: string }).message]).toEqual([403, expect.stringContaining('does not let octo-owner push')])
  })

  test('whoever may only read at GitHub pushes nothing, and hears why; nothing goes in the name of our bot instead', async () => {
    await link(eddie)
    await dev(`repos/${ALPHA}/collaborators`, { login: 'octo-owner', role: 'read' })
    const from = g.fake.requests.length
    const { code, said } = await push(await clone(), await pushAccess(eddie), 'refs/heads/work/read')
    expect(code).not.toBe(0)
    expect(said).toContain(`GitHub does not let octo-owner push to ${ALPHA}`)
    expect(branchAt('work/read')).toBeNull()
    expect(askedThere(from).filter((line) => line.startsWith('installation'))).toEqual([])
    // the account is as good as before
    expect(await status(eddie)).toMatchObject({ servers: [{ needs: null }] })
  })

  test('an access that ended is renewed on the way; one that GitHub took back asks the person to link again', async () => {
    await link(eddie)
    const dir = await clone()
    // GitHub ended it before its time
    const [first] = [...g.fake.state.people.all.values()].filter((t) => t.login === 'octo-owner')
    first!.expiresAt = 1
    expect((await push(dir, await pushAccess(eddie), 'refs/heads/work/renewed')).code).toBe(0)
    const token = await pushAccess(eddie)
    g.fake.state.people.endAll('octo-owner')
    const { code, said } = await push(dir, token, 'refs/heads/work/ended')
    expect([code === 0, said]).toEqual([false, expect.stringContaining('Link your GitHub account again (Account, Git accounts)')])
    expect(await status(eddie)).toMatchObject({ servers: [{ needs: 'ended' }] })
    expect(refusalOf(await ask('/push', { userId: eddie.userId, repositoryId }))).toEqual([409, 'account_needed', 'ended'])
    expect(branchAt('work/ended')).toBeNull()
  })

  test('an organisation at GitHub that wants its own sign-in first is said as that', async () => {
    await link(eddie)
    const token = await pushAccess(eddie)
    await Bun.sleep(5)
    await dev('accounts/octo-org/saml', { enforced: true })
    const { code, said } = await push(await clone(), token, 'refs/heads/work/sso')
    expect([code === 0, said]).toEqual([false, expect.stringContaining('wants you to sign in through its own provider first')])
    expect(await status(eddie)).toMatchObject({ servers: [{ needs: 'sso' }] })
    await Bun.sleep(5)
    await link(eddie)
    expect((await push(await clone(), await pushAccess(eddie), 'refs/heads/work/sso')).code).toBe(0)
  })

  test('a repository that was renamed is found', async () => {
    await link(eddie)
    await dev('repos/octo-org/beta/change', { full_name: 'octo-org/beta-two' })
    const dir = await clone('Octo Owner <owner@octo.test>', 'octo-org/beta-two')
    expect(await push(dir, await pushAccess(eddie, betaId), 'refs/heads/work/moved', betaId)).toMatchObject({ code: 0 })
    expect(branchAt('work/moved', 'octo-org/beta-two')).toBe(headOf(dir))
    await dev('repos/octo-org/beta-two/change', { full_name: 'octo-org/beta' })
  })

  test('GitHub that is away: nothing is pushed, and it says to try again', async () => {
    await link(eddie)
    const token = await pushAccess(eddie)
    const end = g.fake.fault({ path: /\/info\/refs$/, status: 502 })
    const { code, said } = await push(await clone(), token, 'refs/heads/work/away')
    end()
    expect([code === 0, said]).toEqual([false, expect.stringContaining('GitHub does not answer now')])
  })
})

describe('what a person may and an agent may not', () => {
  const refused = async (ref: string, words: string) => {
    const before = branchAt(ref.replace('refs/heads/', ''))
    const { code, said } = await push(await clone(), await pushAccess(eddie), ref)
    expect([code === 0, said]).toEqual([false, expect.stringContaining(words)])
    if (ref.startsWith('refs/heads/')) expect(branchAt(ref.replace('refs/heads/', ''))).toBe(before)
  }

  test('nothing is pushed to a protected branch', async () => {
    await link(eddie)
    await dev(`repos/${ALPHA}/protected-branches`, { branches: ['main'] })
    await refused('refs/heads/main', 'The branch main is protected at GitHub')
    expect(await audits('git.person_push')).toEqual([])
  })

  test('nor to the main branch by somebody without the right to merge, and only while they lack it (LST-3)', async () => {
    await link(eddie)
    const db = admin()
    useOwnRolesSwitch((orgId) => orgId === g.org.id)
    const role = Bun.randomUUIDv7()
    const rights = ['cowork.threads.start', 'cowork.approve', 'cowork.terminal']
    await db`insert into org_roles (org_id, id, name, rights, known) values (${g.org.id}, ${role}, 'Writes', ${rights}, ${[...rights, 'cowork.merge']})`
    await db`insert into org_role_grants (org_id, id, role_id, user_id) values (${g.org.id}, ${Bun.randomUUIDv7()}, ${role}, ${eddie.userId})`
    await db`update memberships set role = 'viewer' where org_id = ${g.org.id} and user_id = ${eddie.userId}`
    try {
      await refused('refs/heads/main', 'do not have the right "Merge", so nothing is pushed to main from here')
      expect([...(await audits('git.person_push'))].map(({ actor_id, details }) => ({ actor_id, details }))).toEqual([{ actor_id: eddie.userId, details: { provider: 'github', workspace_id: workspaceId, refs: 1, reason: 'right_missing' } }])
      // several branches at once are one push: none of them goes
      const dir = await clone()
      const both = await push(dir, await pushAccess(eddie), 'refs/heads/work/beside', repositoryId, ['--atomic'])
      expect(both.code).toBe(0)
      git(['branch', 'work/two'], { cwd: dir })
      const before = branchAt('main')
      const url = addressOf().replace('://', `://nexgile-person:${await pushAccess(eddie)}@`)
      const child = Bun.spawn(['git', '-c', 'credential.helper=', 'push', url, 'HEAD:refs/heads/work/three', 'HEAD:refs/heads/main'], { cwd: dir, env: { ...gitEnv(), GIT_TERMINAL_PROMPT: '0' }, stdout: 'pipe', stderr: 'pipe' })
      expect(await child.exited).not.toBe(0)
      expect([branchAt('main'), branchAt('work/three')]).toEqual([before, null])
      await db`update org_roles set rights = known where id = ${role}`
      expect(await push(await clone(), await pushAccess(eddie), 'refs/heads/main')).toMatchObject({ code: 0 })
      // whoever may do no work any more pushes nothing, although their access is good for ten minutes
      const token = await pushAccess(eddie)
      await db`update org_roles set rights = '{specs.work}' where id = ${role}`
      expect(await push(await clone(), token, 'refs/heads/work/after')).toMatchObject({ code: 128, said: expect.stringContaining('the person is not in it') })
    } finally {
      await db`delete from org_role_grants where role_id = ${role}`
      await db`delete from org_roles where id = ${role}`
      await db`update memberships set role = 'editor' where org_id = ${g.org.id} and user_id = ${eddie.userId}`
      useOwnRolesSwitch((orgId) => g.w.deps.flags.isEnabled('cloud.own_roles', { orgId }))
    }
  })

  test('nor to a branch or a tag whose rules this person can pass by; rules that hold them are left to GitHub', async () => {
    await link(eddie)
    await dev(`repos/${ALPHA}/rulesets`, { rulesets: [{ name: '*', bypass: { 'octo-owner': 'always' } }] })
    await refused('refs/heads/work/rules', 'has rules at GitHub that this person can pass by')
    await dev(`repos/${ALPHA}/rulesets`, { rulesets: [{ target: 'tag', name: '*', bypass: { 'octo-owner': 'exempt' } }] })
    await refused('refs/tags/v9', 'rules for tags at GitHub that this person can pass by')
    await dev(`repos/${ALPHA}/rulesets`, { rulesets: [{ name: '*', rules: ['commit_message_pattern'] }, { name: '*', bypass: { 'octo-owner': 'pull_requests_only' } }, { name: '*', bypass: { 'octo-owner': 'always' }, enforcement: 'evaluate' }] })
    expect((await push(await clone(), await pushAccess(eddie), 'refs/heads/work/rules')).code).toBe(0)
  })
})

describe('the end of it', () => {
  test('an account that was unlinked, a choice that changed, a repository or a person that is gone: the access that is still good opens nothing', async () => {
    await link(eddie)
    const token = await pushAccess(eddie)
    const dir = await clone()
    const no = async (words: string) => {
      const { code, said } = await push(dir, token, 'refs/heads/work/late')
      expect([code === 0, said]).toEqual([false, expect.stringContaining(words)])
      expect(branchAt('work/late')).toBeNull()
    }
    const NOT_HERE = "Nothing is pushed in this person's name from here now"
    await unlink(eddie)
    await no('Link your GitHub account (Account, Git accounts)')
    await link(eddie)
    await admin()`delete from workspace_repositories where workspace_id = ${workspaceId} and repository_id = ${repositoryId}`
    await no(NOT_HERE)
    await admin()`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${workspaceId}, ${g.org.id}, ${repositoryId}, 0)`
    await admin()`update workspaces set state = 'deleting' where id = ${workspaceId}`
    await no(NOT_HERE)
    await admin()`update workspaces set state = 'running' where id = ${workspaceId}`
    await admin()`update workspace_access set user_id = ${g.members.owner.userId} where workspace_id = ${workspaceId}`
    await no(NOT_HERE)
    await admin()`update workspace_access set user_id = ${eddie.userId} where workspace_id = ${workspaceId}`
    await choose('bot_with_person')
    await no(NOT_HERE)
    await flag(false)
    await no(NOT_HERE)
  })

  test('a push that runs ends when its person unlinks the account', async () => {
    await link(eddie)
    const token = await pushAccess(eddie)
    const line = `${'0'.repeat(40)} ${'1'.repeat(40)} refs/heads/work/slow\0 report-status side-band-64k`
    const head = `${(line.length + 4).toString(16).padStart(4, '0')}${line}0000PACK`
    let isSending = true
    const body = new ReadableStream<Uint8Array>({
      async start(c) {
        c.enqueue(new TextEncoder().encode(head))
        while (isSending) {
          await Bun.sleep(25)
          try {
            c.enqueue(new Uint8Array(1024))
          } catch {
            return
          }
        }
        c.close()
      },
    })
    const sent = fetch(`${addressOf()}/git-receive-pack`, { method: 'POST', headers: { authorization: `Basic ${btoa(`x:${token}`)}` }, body, duplex: 'half' } as RequestInit)
    await g.until(5_000, async () => (await audits('git.person_push')).length > 0, 'the push begins')
    await Bun.sleep(300)
    const at = Date.now()
    await unlink(eddie)
    const res = await sent
    const text = await res.text()
    isSending = false
    expect(Date.now() - at).toBeLessThan(3_000)
    expect([res.status, text]).toEqual([200, expect.stringContaining('This push was ended: the account at GitHub was unlinked')])
    expect(branchAt('work/slow')).toBeNull()
  })
})

describe('our bot, in an organisation where people do only what they may at GitHub (CTL-5)', () => {
  const bot = (who: Person[], repository = repositoryId, at = {}) => ask('/bot', { for: who.map((p) => p.userId), repositoryId: repository }, at)
  const access = async (...who: Person[]): Promise<string> => {
    const res = await bot(who)
    if (res.status !== 200) throw new Error(`bot answered ${res.status} ${res.text}`)
    return RunnerPersonPush.parse(res.body).token
  }
  const role = (login: string, name: string) => dev(`repos/${ALPHA}/collaborators`, { login, role: name })
  const rule = async (by: 'list' | 'person') => {
    await admin()`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.repository_rights', ${{ enabled: by === 'person', percent: 100 }}::jsonb, now(), 'ops@nexgile.test')
      on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await Promise.all([g.w.deps.flags.refresh(), app.deps.flags.refresh()])
    if (by === 'person') expect((await g.w.call(g.members.owner, 'PUT', `/api/v1/orgs/${g.org.id}/git/settings`, { repositories: { by } })).status).toBe(200)
  }
  /** Somebody else with a place in the workspace, whose account at GitHub is `octo-hidden-user`. */
  let mia: Person
  /** Every place is closed or open as what GitHub said has it. */
  const ready = async () => {
    await g.w.deps.rights.settled()
    await g.w.deps.rights.settle(g.org.id)
  }
  /** Whoever has no account may read a public repository, so their place in the workspace stays open. */
  const makePublic = async (isIt: boolean) => {
    await admin()`update repositories set private = ${!isIt} where id = ${repositoryId}`
    if (isIt) await ready()
  }
  const installation = () => g.fake.state.fixtures.installations.find((i) => i.account === 'octo-org')!
  let seesIt: string[] | undefined
  beforeEach(async () => {
    mia = g.members.admin
    seesIt = installation().users
    installation().users = ['octo-owner', 'octo-hidden-user']
    await rule('person')
    await choose('bot')
    await admin()`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${workspaceId}, ${g.org.id}, ${mia.userId}, 'editor', ${eddie.userId}, now()) on conflict do nothing`
    await ready()
  })
  afterEach(async () => {
    installation().users = seesIt
    await rule('list')
    await makePublic(false)
    await admin()`delete from workspace_access_held where workspace_id = ${workspaceId}`
    await admin()`delete from workspace_access where workspace_id = ${workspaceId}`
    await admin()`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${workspaceId}, ${g.org.id}, ${eddie.userId}, 'owner', ${eddie.userId}, now())`
    await admin()`update workspaces set owner_user_id = ${eddie.userId} where id = ${workspaceId}`
  })

  test('the runner hears that pushes go through us, and for whom an account is missing, whoever\u2019s name stands on a commit', async () => {
    await makePublic(true)
    for (const identity of ['bot', 'bot_with_person']) {
      await choose(identity)
      expect(await status(eddie)).toMatchObject({ identity, servers: [{ provider: 'github', checksPushes: true, needs: 'not_linked' }] })
    }
    await flag(false)
    expect(await status(eddie)).toMatchObject({ identity: 'bot', servers: [{ checksPushes: true }] })
    await link(eddie)
    expect(await status(eddie)).toMatchObject({ servers: [{ checksPushes: true, needs: null }] })
    await rule('list')
    expect((await status(eddie)).servers).toEqual([])
    await flag(true)
    await choose('person')
    expect((await status(eddie)).servers[0]).not.toHaveProperty('checksPushes')
    expect(refusalOf(await bot([eddie]))).toEqual([404, 'not_here'])
  })

  test('it pushes for somebody who may push there themselves: they are asked about, and its own access goes to GitHub', async () => {
    await link(eddie)
    await ready()
    const dir = await clone()
    const from = g.fake.requests.length
    const { code, said } = await push(dir, await access(eddie), 'refs/heads/work/bot')
    expect([code, said]).toEqual([0, expect.stringContaining('work/bot')])
    expect(branchAt('work/bot')).toBe(headOf(dir))
    expect(askedThere(from).filter((l) => l.startsWith('user'))).not.toContainEqual(expect.stringContaining('POST'))
    expect(askedThere(from)).toContain('installation POST /git-receive-pack')
    expect((await audits('git.bot_push')).at(-1)).toEqual({ details: { provider: 'github', workspace_id: workspaceId, refs: 1, people: 1 }, actor_type: 'user', actor_id: eddie.userId, target_id: repositoryId })
    expect(await audits('git.person_push')).toEqual([])
    expect((await g.scan()).found).toEqual([])
  })

  test('whoever may only read there has nothing pushed, also by our bot, and with an access from before', async () => {
    await link(eddie)
    await ready()
    const token = await access(eddie)
    await role('octo-owner', 'read')
    const no = await bot([eddie])
    expect(refusalOf(no)).toEqual([409, 'host_refused'])
    expect(no.body.error.message).toContain(`You may not push to ${ALPHA} at GitHub`)
    const { code, said } = await push(await clone(), token, 'refs/heads/work/no')
    expect([code === 0, said]).toEqual([false, expect.stringContaining(`You may not push to ${ALPHA} at GitHub`)])
    expect(branchAt('work/no')).toBeNull()
    // a file of Git LFS does not go up either
    const res = await fetch(`${addressOf()}/info/lfs/objects/batch`, { method: 'POST', headers: { authorization: `Basic ${btoa(`x:${token}`)}`, 'content-type': 'application/vnd.git-lfs+json' }, body: JSON.stringify({ operation: 'upload', objects: [] }) })
    expect(res.status).toBe(403)
    // straight to the second half of a push, without the look before it
    const line = `${'0'.repeat(40)} ${headOf(await clone())} refs/heads/work/no\0 report-status`
    const sent = await fetch(`${addressOf()}/git-receive-pack`, { method: 'POST', headers: { authorization: `Basic ${btoa(`x:${token}`)}` }, body: `${(line.length + 4).toString(16).padStart(4, '0')}${line}0000` })
    expect(await sent.text()).toContain('You may not push')
    expect((await audits('git.bot_push')).at(-1)).toMatchObject({ details: { refs: 1, people: 1, reason: 'no_write' } })
  })

  test('while the App is suspended, or lacks a right, nothing is pushed or called a fault of ours: it is said who sees to it', async () => {
    await link(eddie)
    await ready()
    const [dir, token] = [await clone(), await access(eddie)]
    const [was] = await admin()`select permissions from git_installations where org_id = ${g.org.id}`
    const tries = async (says: string) => {
      const { code, said } = await push(dir, token, 'refs/heads/work/suspended')
      expect([code === 0, said]).toEqual([false, expect.stringMatching(new RegExp(`${says}.*an owner or admin must see to it`))])
      const res = await fetch(`${addressOf()}/info/lfs/objects/batch`, { method: 'POST', headers: { authorization: `Basic ${btoa(`x:${token}`)}`, 'content-type': 'application/vnd.git-lfs+json' }, body: JSON.stringify({ operation: 'upload', objects: [{ oid: 'a'.repeat(64), size: 1 }] }) })
      expect([res.status, await res.text()]).toEqual([403, expect.stringContaining(says)])
      expect(branchAt('work/suspended')).toBeNull()
    }
    await admin()`update git_installations set suspended_at = now() where org_id = ${g.org.id}`
    await tries('App is suspended on GitHub')
    await admin()`update git_installations set suspended_at = null, permissions = ${{ metadata: 'read' }}::jsonb where org_id = ${g.org.id}`
    await tries('App has not all the rights on GitHub')
    await admin()`update git_installations set permissions = ${was.permissions}::jsonb where org_id = ${g.org.id}`
    expect((await push(dir, token, 'refs/heads/work/suspended')).code).toBe(0)
  })

  test('without an account there they are asked to link it, and one that GitHub took back is linked again', async () => {
    await makePublic(true)
    expect(refusalOf(await bot([eddie]))).toEqual([409, 'account_needed', 'not_linked'])
    await link(eddie)
    await ready()
    const token = await access(eddie)
    g.fake.state.people.endAll('octo-owner')
    expect((await push(await clone(), token, 'refs/heads/work/ended')).said).toContain('Link your GitHub account again')
    expect(branchAt('work/ended')).toBeNull()
  })

  test('the work of two goes out when both may, and says who may not', async () => {
    await link(eddie)
    await role('octo-hidden-user', 'read')
    await link(mia, 'octo-hidden-user')
    await ready()
    const no = await bot([eddie, mia])
    expect(refusalOf(no)).toEqual([409, 'host_refused'])
    expect(no.body.error.message).toMatch(new RegExp(`^(?!You ).+ may not push to ${ALPHA} at GitHub`))
    await role('octo-hidden-user', 'write')
    expect((await push(await clone(), await access(eddie, mia), 'refs/heads/work/both')).code).toBe(0)
    expect((await audits('git.bot_push')).at(-1)).toMatchObject({ actor_type: 'system', details: { people: 2 } })
    await unlink(mia)
    await ready()
    // their place is closed with it, so they do no work here
    expect(refusalOf(await bot([eddie, mia]))).toEqual([404, 'not_here'])
  })

  test('what nobody known asked for is pushed with the right of the owner of the workspace', async () => {
    await link(eddie)
    await ready()
    const dir = await clone()
    expect((await push(dir, await access(), 'refs/heads/work/schedule')).code).toBe(0)
    await role('octo-owner', 'read')
    const no = await bot([])
    expect([refusalOf(no), no.body.error.message.startsWith('You ')]).toEqual([[409, 'host_refused'], false])
    await admin()`update workspaces set owner_user_id = null where id = ${workspaceId}`.catch(() => {})
    await admin()`delete from workspace_access where workspace_id = ${workspaceId} and user_id = ${eddie.userId}`
    expect(refusalOf(await bot([]))).toEqual([404, 'not_here'])
  })

  test('nobody is pushed for who is not there, and nothing of another workspace, repository or organisation', async () => {
    await link(eddie)
    await ready()
    expect(refusalOf(await bot([g.members.viewer]))).toEqual([404, 'not_here'])
    expect(refusalOf(await bot([eddie], Bun.randomUUIDv7()))).toEqual([404, 'not_here'])
    const other = await g.newOrg('far-away')
    const far = await makeWorkspace(other.org.id, other.owner, [])
    expect(refusalOf(await bot([eddie], repositoryId, { orgId: other.org.id, workspaceId: far }))).toEqual([404, 'not_here'])
    for (const body of [{}, { repositoryId }, { repositoryId, for: ['x'] }, { repositoryId, for: [], more: 1 }, { repositoryId, for: Array.from({ length: 21 }, () => eddie.userId) }]) expect((await ask('/bot', body)).status).toBe(400)
    // the access is for one repository, and for pushes alone
    const token = await access(eddie)
    expect((await push(await clone(), token, 'refs/heads/work/beta', betaId)).code).not.toBe(0)
    const fetched = await fetch(`http://127.0.0.1:${server.port}/api/v1/git-person/read/${repositoryId}.git/info/refs?service=git-upload-pack`, { headers: { authorization: `Basic ${btoa(`x:${token}`)}` } })
    expect(fetched.status).toBe(401)
    // the rule is the list again: what is still good opens nothing
    await rule('list')
    expect(await push(await clone(), token, 'refs/heads/work/late')).toMatchObject({ code: 128, said: expect.stringContaining('Nothing is pushed for this session from here now') })
    expect(branchAt('work/late')).toBeNull()
  })

  test('a push to the main branch needs the right to merge of everybody', async () => {
    await link(eddie)
    await role('octo-hidden-user', 'write')
    await link(mia, 'octo-hidden-user')
    await ready()
    useOwnRolesSwitch((orgId) => orgId === g.org.id)
    const id = Bun.randomUUIDv7()
    await admin()`insert into org_roles (org_id, id, name, rights, known) values (${g.org.id}, ${id}, 'Writes too', ${['cowork.threads.start', 'cowork.terminal']}, ${['cowork.threads.start', 'cowork.terminal', 'cowork.merge']})`
    await admin()`insert into org_role_grants (org_id, id, role_id, user_id) values (${g.org.id}, ${Bun.randomUUIDv7()}, ${id}, ${eddie.userId})`
    await admin()`update memberships set role = 'viewer' where org_id = ${g.org.id} and user_id = ${eddie.userId}`
    try {
      const before = branchAt('main')
      const { code, said } = await push(await clone(), await access(mia, eddie), 'refs/heads/main')
      expect([code === 0, said, branchAt('main')]).toEqual([false, expect.stringContaining('do not have the right "Merge"'), before])
      expect((await audits('git.bot_push')).at(-1)).toMatchObject({ details: { reason: 'right_missing', people: 2 } })
      expect((await push(await clone(), await access(mia), 'refs/heads/main')).code).toBe(0)
    } finally {
      await admin()`delete from org_role_grants where role_id = ${id}`
      await admin()`delete from org_roles where id = ${id}`
      await admin()`update memberships set role = 'editor' where org_id = ${g.org.id} and user_id = ${eddie.userId}`
      useOwnRolesSwitch((orgId) => g.w.deps.flags.isEnabled('cloud.own_roles', { orgId }))
    }
  })
})

describe('the address of pushes', () => {
  const basic = (token: string) => ({ authorization: `Basic ${btoa(`nexgile-person:${token}`)}` })
  const get = (path: string, token: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${server.port}/api/v1/git-person/${path}`, { ...init, headers: { ...basic(token), ...(init.headers as Record<string, string>) } })
  const LOOK = 'info/refs?service=git-receive-pack'

  test('takes the access of the platform for that repository, for ten minutes, and nothing else', async () => {
    await link(eddie)
    const token = await pushAccess(eddie)
    expect((await get(`${repositoryId}.git/${LOOK}`, token)).status).toBe(200)
    expect((await get(`${betaId}.git/${LOOK}`, token)).status).toBe(404)
    for (const wrong of ['', 'x', `${token.slice(0, -3)}abc`, eddie.cookie]) {
      const res = await get(`${repositoryId}.git/${LOOK}`, wrong)
      expect([res.status, res.headers.get('www-authenticate')]).toEqual([401, expect.stringContaining('Basic')])
    }
    // one that was made for an import, by the same key
    const { signImportToken } = await import('../src/specs/code-imports/token.ts')
    const importToken = (await signImportToken(g.w.deps.keys, g.w.deps.config.publicUrl, { orgId: g.org.id, workspaceId }, g.w.clock.now)).token
    expect((await get(`${repositoryId}.git/${LOOK}`, importToken)).status).toBe(401)
    // a session of a browser counts for nothing here
    expect((await fetch(`${addressOf()}/${LOOK}`, { headers: { cookie: eddie.cookie } })).status).toBe(401)
    g.w.clock.now += 11 * 60_000
    expect((await get(`${repositoryId}.git/${LOOK}`, token)).status).toBe(401)
  })

  test('takes pushes only: no fetch, no other path, no compressed body, nothing that is no push', async () => {
    await link(eddie)
    const token = await pushAccess(eddie)
    for (const [path, method, code] of [['info/refs?service=git-upload-pack', 'GET', 403], ['info/refs', 'GET', 403], [`${LOOK}&x=1`, 'GET', 403], ['git-upload-pack', 'POST', 403], ['HEAD', 'GET', 403], ['info/refs/../../../..', 'GET', 404], ['git-receive-pack', 'PUT', 403], ['info/lfs/objects/batch', 'GET', 403], ['info/lfs/locks/../../../x', 'POST', 403]] as const) {
      expect([path, method, (await get(`${repositoryId}.git/${path}`, token, { method })).status]).toEqual([path, method, code])
    }
    const send = async (body: string, headers: Record<string, string> = {}) => {
      const res = await get(`${repositoryId}.git/git-receive-pack`, token, { method: 'POST', body, headers })
      return [res.status, await res.text()]
    }
    expect(await send('0000')).toEqual([200, ''])
    for (const body of ['', 'hello', '0010push-cert\0 x', '00ff']) expect(await send(body)).toEqual([200, expect.stringContaining('This is not a push that can be passed on')])
    expect(await send('0000', { 'content-encoding': 'gzip' })).toEqual([200, expect.stringContaining('A compressed request is not taken here')])
    expect(await audits('git.person_push')).toEqual([])
  })

  test('a token for somebody who is not there, made with our own key, opens nothing', async () => {
    await link(eddie)
    const claims = { orgId: g.org.id, workspaceId, userId: g.members.owner.userId, repositoryId }
    const { token } = await signAccess(g.w.deps.keys, g.w.deps.config.publicUrl, 'push', claims, g.w.clock.now)
    expect((await get(`${repositoryId}.git/${LOOK}`, token)).status).toBe(403)
  })
})

describe('a pull request in the name of the person', () => {
  const open = (more: Record<string, unknown> = {}, who = eddie) => ask('/pull', { userId: who.userId, repositoryId, title: 'Umlauts: Grüße', body: 'What it does', head: 'work/pull', base: 'main', ...more })

  test('is theirs at GitHub, and is audited; one that is there already is said in the words of GitHub', async () => {
    await link(eddie)
    await push(await clone(), await pushAccess(eddie), 'refs/heads/work/pull')
    const res = await open({ draft: true })
    expect(res.status).toBe(200)
    const pull = RunnerPersonPull.parse(res.body)
    expect(pull).toMatchObject({ author: 'octo-owner', draft: true, url: expect.stringContaining(`/${ALPHA}/pull/`) })
    expect(g.fake.state.pull(ALPHA, pull.number)).toMatchObject({ author: 'octo-owner', title: 'Umlauts: Grüße', head: 'work/pull', base: 'main' })
    expect((await audits('git.person_pull_request')).at(-1)).toEqual({ details: { provider: 'github', workspace_id: workspaceId, number: pull.number }, actor_type: 'user', actor_id: eddie.userId, target_id: repositoryId })
    const again = await open()
    expect([...refusalOf(again), again.body.error.message]).toEqual([409, 'host_refused', expect.stringContaining('already exists')])
    expect((await audits('git.person_pull_request')).length).toBe(1)
    // a button or a shell of their own opened it: nobody says that an agent did
    expect(await g.w.t.admin`select id from pull_requests where repository_id = ${repositoryId}`).toHaveLength(0)
    expect((await g.scan()).found).toEqual([])
  })

  test('by the agent of a chat: it is known as the work of an agent, also when the Git host told of it first, and the other workspace does not take it over', async () => {
    await link(eddie)
    const remembered = () => g.w.t.admin`select number, title, state, head_ref, base_ref, author_login, by_program, is_stale, agent_workspace_id from pull_requests where repository_id = ${repositoryId} order by number`
    const row = { title: 'Umlauts: Grüße', state: 'open', base_ref: 'main', author_login: 'octo-owner', by_program: false, is_stale: true, agent_workspace_id: workspaceId }
    await push(await clone(), await pushAccess(eddie), 'refs/heads/work/by-chat')
    const first = RunnerPersonPull.parse((await open({ head: 'work/by-chat', isByChat: true })).body)
    expect(await remembered()).toEqual([{ ...row, number: first.number, head_ref: 'work/by-chat' }])
    // the host told of this one a moment before
    await push(await clone(), await pushAccess(eddie), 'refs/heads/work/told-first')
    await g.w.t.admin`insert into pull_requests (id, org_id, repository_id, number, title, url, state, head_ref, base_ref, author_login, read_at)
      select ${Bun.randomUUIDv7()}, org_id, repository_id, ${first.number + 1}, 'As the host says it', url, 'open', 'work/told-first', 'main', 'octo-owner', now() from pull_requests where repository_id = ${repositoryId}`
    await open({ head: 'work/told-first', isByChat: true })
    expect((await remembered())[1]).toEqual({ ...row, number: first.number + 1, title: 'As the host says it', head_ref: 'work/told-first', is_stale: false })
    // one that the host refuses leaves nothing behind
    expect(refusalOf(await open({ head: 'work/not-there', isByChat: true }))[1]).toBe('host_refused')
    expect(await remembered()).toHaveLength(2)
  })

  test('needs a linked account and the right to write there', async () => {
    expect(refusalOf(await open())).toEqual([409, 'account_needed', 'not_linked'])
    await link(eddie)
    await dev(`repos/${ALPHA}/collaborators`, { login: 'octo-owner', role: 'read' })
    const res = await open()
    expect([...refusalOf(res), res.body.error.message]).toEqual([409, 'host_refused', expect.stringContaining('does not let octo-owner open a pull request')])
    const end = g.fake.fault({ path: `/repos/${ALPHA}/pulls`, status: 503 })
    expect(refusalOf(await open())).toEqual([503, 'host_away'])
    end()
    g.w.clock.now += 9 * HOUR
    g.fake.state.people.endAll('octo-owner')
    expect(refusalOf(await open())).toEqual([409, 'account_needed', 'ended'])
  })

  test('takes a branch of the repository, a title and nothing else', async () => {
    await link(eddie)
    for (const more of [{ title: '' }, { title: 'x\u202Ey' }, { head: '--exec' }, { head: 'somebody:work' }, { base: 'a b' }, { repositoryId: 'x' }, { body: 'x'.repeat(70_000) }, { reviewers: ['x'] }]) expect([Object.keys(more)[0], (await open(more)).status]).toEqual([Object.keys(more)[0], 400])
    expect(refusalOf(await open({ repositoryId: Bun.randomUUIDv7() }))).toEqual([404, 'not_here'])
  })
})
