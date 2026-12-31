/**
 * PRQ-7 on PostgreSQL and made-up servers of GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data Center: where an account enters the
 * key, what the check says there, and what a workspace gets for their repositories (src/modules/git/signing/hosts.ts,
 * docs/cloud/signed-commits.md). commit-signing.integration.ts has GitHub and the keys themselves; the way through a relay is in
 * src/relay/__tests__/git-relay-program.integration.ts.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AgentCommits, GitSigning, SigningCheck, SigningKeys, type SigningKey, type SigningPlace } from '@nexgile/platform-client'
import { RunnerCommitSigning } from '@nexgile/platform-client/internal'
import { withSignature } from '@nexgile/shared/git/commit-text'
import { verifySshSignature } from '@nexgile/shared/git/ssh-signature'
import { git, gitEnv } from '../../../infra/dev/fake-github/repos.ts'
import type { RunnerPrincipal } from '../src/http/context.ts'
import { ApiError } from '../src/http/errors.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { registerCommitsSink } from '../src/modules/git/person/commits.ts'
import { PERSON_COMMITS_FLAG } from '../src/modules/git/person/service.ts'
import { COMMITS_VERIFY_JOB, registerCommitSigningJobs } from '../src/modules/git/signing/jobs.ts'
import { SIGNED_COMMITS_FLAG } from '../src/modules/git/signing/service.ts'
import type { RunnerControl } from '../src/modules/runners/control.ts'
import { branchAt, peopleServers, SERVER_NAMES, type PeopleServers, type ServerName } from './helpers/people-servers.ts'
import { addMember, BASE, createOrg, orgsWorld, uniqueEmail, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)
const ACCOUNT = { name: 'Contoso Signer', email: 'signer@contoso.test' }

let w: OrgsWorld
let s: PeopleServers
let app: WorldApp
let removeSink: () => void
let org: OrgRef
let adam: Person
let olivia: Person
let workspaceId: string
const connected = {} as Record<ServerName, { repositoryId: string; installationId: string }>

const admin = () => w.t.admin
const setFlag = async (key: string, enabled: boolean) => {
  await admin()`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled, percent: 100 }}::jsonb, now(), 'ops@nexgile.test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await app.deps.flags.refresh()
}
const at = () => `/api/v1/orgs/${org.id}/git/signing`
const ok = async <T>(res: Promise<{ status: number; body: unknown; text: string }>, schema: { parse(v: unknown): T }): Promise<T> => {
  const { status, body, text } = await res
  if (status !== 200) throw new Error(`answered ${status} ${text}`)
  return schema.parse(body)
}
const shown = () => ok(app.call(adam, 'GET', at()), GitSigning)
const added = async () => (await ok(app.call(adam, 'POST', `${at()}/keys`, { replaces: null, account: ACCOUNT }), GitSigning)).key!
const check = (key: SigningKey, name: ServerName) => ok(app.call(adam, 'POST', `${at()}/check`, { keyId: key.id, repositoryId: connected[name].repositoryId }), SigningCheck)
const publicOf = (key: SigningKey) => key.publicKey.split(' ').slice(0, 2).join(' ')
const placeOf = async (name: ServerName): Promise<SigningPlace | undefined> => (await shown()).places.find((p) => p.baseUrl === s.all[name].baseUrl)
const branchesOf = (name: ServerName) => git(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/'], { cwd: s.all[name].gitDir() }).stdout

async function ask(path: string, body: unknown): Promise<{ status: number; body: any }> {
  const res = await app.request(`/internal/v1/runner/commit-signing${path}`, { listener: 'internal', method: 'POST', headers: { authorization: `Bearer runner:${org.id}:${workspaceId}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: res.status, body: await res.json() }
}
let texts = 0
/** A signed commit on a branch of a server, as a workspace pushes it. */
async function pushed(name: ServerName, branch: string, committer = ACCOUNT, userId: string | null = null): Promise<string> {
  const cwd = s.all[name].gitDir()
  const parent = branchAt(s.all[name], name === 'Bitbucket Data Center' ? 'trunk' : 'main')!
  const time = `${Math.floor(w.clock.now / 1000)} +0000`
  const text = Buffer.from(`tree ${git(['rev-parse', `${parent}^{tree}`], { cwd }).stdout.trim()}\nparent ${parent}\nauthor A <a@contoso.test> ${time}\ncommitter ${committer.name} <${committer.email}> ${time}\n\nchange ${++texts}\n`)
  const signed = await ask('/sign', { userId, repositoryId: connected[name].repositoryId, commit: text.toString('base64') })
  if (signed.status !== 200) throw new Error(`not signed: ${JSON.stringify(signed.body)}`)
  const sha = Bun.spawnSync(['git', 'hash-object', '-t', 'commit', '-w', '--stdin'], { cwd, env: gitEnv(), stdin: withSignature(text, signed.body.signature) }).stdout.toString().trim()
  git(['update-ref', `refs/heads/${branch}`, sha], { cwd })
  return sha
}

beforeAll(async () => {
  w = await orgsWorld()
  s = await peopleServers(w, `${BASE}/api/v1/git/people/callback`)
  const runnerControl = new Proxy(w.deps.runnerControl, {
    get(target, key) {
      if (key !== 'authenticator') return Reflect.get(target, key)
      return {
        async authenticate({ request }: { request: Request }) {
          const [, orgId, id] = /^Bearer runner:([0-9a-f-]{36}):([0-9a-f-]{36})$/.exec(request.headers.get('authorization') ?? '') ?? []
          if (!orgId || !id) throw new ApiError('unauthenticated')
          return { kind: 'runner', runnerInstanceId: id, orgId, workspaceId: id, homeWorkspaceId: id, credentialId: 'c', credential: 'session' } satisfies RunnerPrincipal
        },
      }
    },
  }) as RunnerControl
  app = w.app({ deps: { gitTokens: s.gitTokens, runnerControl } })
  removeSink = registerCommitsSink(app.deps)
  const boss = await w.signIn(uniqueEmail('owner'))
  ;[adam, olivia] = (await Promise.all(['adam', 'olivia'].map((name) => w.signIn(uniqueEmail(name))))) as [Person, Person]
  org = await createOrg(w, boss, 'Contoso', `contoso-${Date.now().toString(36)}`)
  await addMember(w, org.id, adam, 'admin')
  await addMember(w, org.id, olivia, 'editor')
  for (const name of SERVER_NAMES) connected[name] = await s.connect(app, adam, org.id, name)
  workspaceId = Bun.randomUUIDv7()
  await admin()`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at) values (${workspaceId}, ${org.id}, 'signing', ${olivia.userId}, 'interactive', 'running', 'running', now(), 'fake', now())`
  await admin()`insert into runner_instances (id, org_id, workspace_id, resource_class, image, created_at, started_at) values (${workspaceId}, ${org.id}, ${workspaceId}, 'small', 'runner:test', now(), now())`
  await admin()`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${workspaceId}, ${org.id}, ${olivia.userId}, 'owner', ${olivia.userId}, now())`
  for (const [position, name] of SERVER_NAMES.entries()) await admin()`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${workspaceId}, ${org.id}, ${connected[name].repositoryId}, ${position})`
}, 120_000)
afterAll(async () => {
  removeSink?.()
  await s?.stop()
  await w?.close()
})
beforeEach(async () => {
  await setFlag(SIGNED_COMMITS_FLAG, true)
  await setFlag(PERSON_COMMITS_FLAG, true)
  for (const table of ['commit_signing_keys', 'agent_commits', 'person_git_accounts', 'org_git_settings']) await admin().unsafe(`delete from ${table}`)
  await admin()`delete from jobs where kind = ${COMMITS_VERIFY_JOB}`
  s.gitlab.people.all.delete('signer')
  w.clock.now += 61 * 60_000
})

test('each server of the organisation stands on the page with where an account enters the key', async () => {
  const { places } = await shown()
  expect(places.map((p) => [p.provider, p.host, p.product, p.keyPage])).toEqual([
    ['azure_devops', 'dev.azure.com/contoso', null, null],
    ['bitbucket', new URL(s.dataCenter.baseUrl).host + new URL(s.dataCenter.baseUrl).pathname, 'data_center', `${s.dataCenter.baseUrl}/plugins/servlet/ssh/account/keys`],
    ['bitbucket', 'bitbucket.org/contoso', 'cloud', 'https://bitbucket.org/account/settings/ssh-keys/'],
    ['gitlab', 'git.contoso.test/gitlab', null, 'https://git.contoso.test/gitlab/-/user_settings/ssh_keys'],
  ])
})

test('a workspace gets every server with its addresses, and a signature for each', async () => {
  const key = await added()
  const signing = RunnerCommitSigning.parse((await ask('', { userId: null })).body)
  expect(signing.servers.map((one) => [one.provider, one.repositories.map((r) => r.cloneUrl), one.person])).toEqual(SERVER_NAMES.map((name) => [s.all[name].provider, [s.all[name].cloneUrl], null]))
  const text = Buffer.from(`tree ${'a'.repeat(40)}\nauthor A <a@contoso.test> 1800000000 +0000\ncommitter ${ACCOUNT.name} <${ACCOUNT.email}> 1800000000 +0000\n\nx\n`)
  for (const name of SERVER_NAMES) {
    const signed = await ask('/sign', { userId: null, repositoryId: connected[name].repositoryId, commit: text.toString('base64') })
    expect([name, verifySshSignature(signed.body.signature, text)?.publicKey]).toEqual([name, publicOf(key)])
  }
})

describe('the check', () => {
  test('GitLab says verified for the key and the address of one account, and else why not', async () => {
    const key = await added()
    const there = branchesOf('GitLab')
    expect(await check(key, 'GitLab')).toMatchObject({ result: 'unverified', doubt: 'unknown_key' })
    const signer = s.gitlab.people.add({ id: 600, login: 'signer', name: 'Signer', email: 'else@contoso.test' })
    signer.signingKeys.add(publicOf(key))
    w.clock.now += 1000
    expect(await check(key, 'GitLab')).toMatchObject({ result: 'unverified', doubt: 'address' })
    signer.email = ACCOUNT.email
    w.clock.now += 1000
    expect(await check(key, 'GitLab')).toMatchObject({ result: 'verified', doubt: null })
    expect((await placeOf('GitLab'))?.check?.result).toBe('verified')
    signer.revokedKeys.add(publicOf(key))
    w.clock.now += 1000
    expect(await check(key, 'GitLab')).toMatchObject({ result: 'unverified', doubt: 'ended' })
    expect(branchesOf('GitLab')).toBe(there)
  })

  for (const name of ['Azure DevOps', 'Bitbucket Cloud', 'Bitbucket Data Center'] as const) {
    test(`${name} takes the signed commit and says nothing about it`, async () => {
      const key = await added()
      const there = branchesOf(name)
      expect(await check(key, name)).toMatchObject({ result: 'unsaid', doubt: null, said: null })
      expect((await placeOf(name))?.check?.result).toBe('unsaid')
      expect(branchesOf(name)).toBe(there)
    })
  }

  test('an access that ended, and a server that is away, are told apart', async () => {
    const key = await added()
    const before = branchesOf('GitLab')
    // what the server said of the key stays on the page: neither of the two says anything about it
    const told = await check(key, 'GitLab')
    expect(told).toMatchObject({ result: 'unverified', doubt: 'unknown_key' })
    const kept = (await placeOf('GitLab'))?.check
    expect(kept).toEqual(told)
    w.clock.now += 1000
    await admin()`update git_token_credentials set state = 'invalid' where installation_id = ${connected.GitLab.installationId}`
    expect(await check(key, 'GitLab')).toMatchObject({ result: 'refused', said: expect.any(String) })
    expect((await placeOf('GitLab'))?.check).toEqual(kept)
    await admin()`update git_token_credentials set state = 'valid' where installation_id = ${connected.GitLab.installationId}`
    s.net.route('git.contoso.test', { addresses: ['93.184.216.34'], port: 1 })
    w.clock.now += 1000
    expect(await check(key, 'GitLab')).toMatchObject({ result: 'away' })
    expect((await placeOf('GitLab'))?.check).toEqual(kept)
    s.net.route('git.contoso.test', { addresses: ['93.184.216.34'], port: s.gitlab.port })
    expect(branchesOf('GitLab')).toBe(before)
  })
})

describe('what a server says later of the commits of a workspace', () => {
  async function told(name: ServerName, sha: string, userId?: string): Promise<void> {
    const event = { id: Bun.randomUUIDv7(), type: 'session.committed', at: new Date(w.clock.now).toISOString(), sessionId: 'chat-1', title: 'A chat', ...(userId ? { userId } : {}), data: { repositoryId: connected[name].repositoryId, as: userId ? 'person' : 'bot', commits: [{ sha, at: new Date(w.clock.now).toISOString(), signed: true }] } }
    const res = await app.request('/internal/v1/runner/events', { listener: 'internal', method: 'POST', headers: { authorization: `Bearer runner:${org.id}:${workspaceId}`, 'content-type': 'application/json' }, body: JSON.stringify({ events: [event] }) })
    expect(res.status).toBe(200)
  }
  async function work(): Promise<void> {
    const jobs = new JobRegistry()
    registerCommitSigningJobs(jobs, app.deps)
    const all = (await admin()`delete from jobs where kind = ${COMMITS_VERIFY_JOB} returning payload`) as Array<{ payload: Record<string, unknown> }>
    for (const { payload } of all) await jobs.get(COMMITS_VERIFY_JOB)!.handler(payload, { orgId: org.id, db: w.t.db, queue: app.deps.runners.queue, now: () => new Date(w.clock.now), log: app.deps.logger, signal: AbortSignal.timeout(20_000) } as unknown as JobContext)
  }
  const listed = async () => (await ok(app.call(adam, 'GET', `/api/v1/orgs/${org.id}/git/commits`), AgentCommits)).items.map((c) => [c.sha, c.signature, c.doubt])

  test('GitLab: verified, and not', async () => {
    const key = await added()
    const first = await pushed('GitLab', 'work/one')
    await told('GitLab', first)
    await work()
    expect(await listed()).toEqual([[first, 'unverified', 'unknown_key']])
    s.gitlab.people.add({ id: 600, login: 'signer', name: 'Signer', email: ACCOUNT.email }).signingKeys.add(publicOf(key))
    w.clock.now += 60_000
    const second = await pushed('GitLab', 'work/two')
    await told('GitLab', second)
    await work()
    expect(await listed()).toEqual([[second, 'verified', null], [first, 'unverified', 'unknown_key']])
    expect((await placeOf('GitLab'))?.check?.result).toBe('verified')
  })

  test('the others: they stay as signed, and nobody asks again', async () => {
    await added()
    const sha = await pushed('Azure DevOps', 'work/one')
    await told('Azure DevOps', sha)
    await work()
    expect(await listed()).toEqual([[sha, 'signed', null]])
    expect(await admin()`select 1 from jobs where kind = ${COMMITS_VERIFY_JOB}`).toHaveLength(0)
  })

  test('the own key of a person signs at each server with their account there', async () => {
    expect((await app.call(adam, 'PUT', `/api/v1/orgs/${org.id}/git/settings`, { commits: { identity: 'person' } })).status).toBe(200)
    const own = (await ok(app.call(olivia, 'POST', '/api/v1/me/git-identities/signing-keys', { orgId: org.id, replaces: null }), SigningKeys)).key!
    const gitlab = s.all.GitLab
    await admin()`insert into person_git_accounts (org_id, id, user_id, provider, base_url, host_user_id, login, display_name, commit_email, state, tokens_encrypted, linked_at, updated_at)
      values (${org.id}, ${Bun.randomUUIDv7()}, ${olivia.userId}, 'gitlab', ${gitlab.baseUrl}, '501', ${gitlab.olivia.login}, ${gitlab.olivia.name}, ${gitlab.olivia.email}, 'valid', ${Buffer.from('not asked for here')}, now(), now())`
    const signing = RunnerCommitSigning.parse((await ask('', { userId: olivia.userId })).body)
    expect(signing).toMatchObject({ organisation: null, person: { publicKey: publicOf(own) } })
    expect(signing.servers.filter((one) => one.person).map((one) => [one.provider, one.person])).toEqual([['gitlab', { name: gitlab.olivia.name, email: gitlab.olivia.email }]])
    s.gitlab.people.all.get('olivia.m')!.signingKeys.add(publicOf(own))
    const sha = await pushed('GitLab', 'work/own', gitlab.olivia, olivia.userId)
    await told('GitLab', sha, olivia.userId)
    await work()
    expect(await listed()).toEqual([[sha, 'verified', null]])
    // her address is nobody's at the other servers
    await expect(pushed('Azure DevOps', 'work/own', gitlab.olivia, olivia.userId)).rejects.toThrow('committer')
    s.gitlab.people.all.get('olivia.m')!.signingKeys.clear()
  })
})
