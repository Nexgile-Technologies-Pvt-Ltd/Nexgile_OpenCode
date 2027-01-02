/**
 * PRQ-7 on PostgreSQL and the fake GitHub: the keys that sign commits (src/modules/git/signing/, docs/cloud/signed-commits.md). An
 * organisation's key and the own one of a person, who may change them, what a runner gets a signature for and what not, the check at
 * GitHub, and what GitHub says later of the commits of a workspace. commit-signing-servers.integration.ts has the other Git servers.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { generateKeyPairSync, type KeyObject } from 'node:crypto'
import { AgentCommits, GitSigning, SigningCheck, SigningKeys, type SigningKey } from '@nexgile/platform-client'
import { RunnerCommitSigning, RunnerEventsResponse, SIGNED_COMMIT_MAX } from '@nexgile/platform-client/internal'
import { withSignature } from '@nexgile/shared/git/commit-text'
import { fingerprintOf, makeSshKey, readPrivateKey, signSsh, verifySshSignature } from '@nexgile/shared/git/ssh-signature'
import { gitEnv } from '../../../infra/dev/fake-github/repos.ts'
import type { RunnerPrincipal } from '../src/http/context.ts'
import { ApiError } from '../src/http/errors.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { registerCommitsSink } from '../src/modules/git/person/commits.ts'
import { PERSON_COMMITS_FLAG } from '../src/modules/git/person/service.ts'
import { COMMITS_VERIFY_JOB, registerCommitSigningJobs, SIGNING_SWEEP_JOB } from '../src/modules/git/signing/jobs.ts'
import { SIGNED_COMMITS_FLAG } from '../src/modules/git/signing/service.ts'
import { CHECKS_PER_ORG_HOUR } from '../src/modules/git/signing/handlers.ts'
import type { RunnerControl } from '../src/modules/runners/control.ts'
import { githubWorld, type GitHubWorld } from './helpers/github-world.ts'
import type { Answer, Person, WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)
const MINUTE = 60_000
const DAY = 86_400_000
const ALPHA = 'octo-org/alpha'
const ACCOUNT = { name: 'Octo Signer', email: 'signer@octo.test' }
const MACHINE = 'octo-signer'

let g: GitHubWorld
let app: WorldApp
let removeSink: () => void
let olivia: Person
let adam: Person
let eddie: Person
let victor: Person
let workspaceId: string
let repositoryId: string
let betaId: string
/** Every answer of the platform here, for the search of private halves at the end. */
const answers: string[] = []
const secrets: string[] = []

const admin = () => g.w.t.admin
const setFlag = async (key: string, enabled: boolean) => {
  await admin()`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled, percent: 100 }}::jsonb, now(), 'ops@nexgile.test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await Promise.all([g.w.deps.flags.refresh(), app?.deps.flags.refresh()])
}
const dev = (path: string, body: unknown) => fetch(`${g.fake.apiUrl}/_dev/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const call = async (...args: Parameters<WorldApp['call']>): Promise<Answer> => {
  const res = await app.call(...args)
  answers.push(res.text)
  return res
}
const outcomeOf = (res: Answer) => [res.status, res.body.error?.code, ...(Array.isArray(res.body.error?.details) ? (res.body.error.details as Array<{ path: string; reason?: string }>).map((d) => (d.reason ? `${d.path}:${d.reason}` : d.path)) : [])].filter((v) => v !== undefined)

// ── the organisation's key ───────────────────────────────────────────────────
const at = (orgId = g.org.id) => `/api/v1/orgs/${orgId}/git/signing`
const shown = async (who = adam) => {
  const res = await call(who, 'GET', at())
  expect([res.status, res.text]).toEqual([200, expect.any(String)])
  return GitSigning.parse(res.body)
}
const add = (body: Record<string, unknown> = {}, who = adam) => call(who, 'POST', `${at()}/keys`, { replaces: null, account: ACCOUNT, ...body })
async function added(body: Record<string, unknown> = {}): Promise<GitSigning> {
  const res = await add(body)
  if (res.status !== 200) throw new Error(`the key answered ${res.status} ${res.text}`)
  return GitSigning.parse(res.body)
}
const update = (key: SigningKey, body: Record<string, unknown>, who = adam) => call(who, 'PATCH', `${at()}/keys/${key.id}`, body)
const remove = (key: SigningKey, who = adam) => call(who, 'DELETE', `${at()}/keys/${key.id}`)
const publicOf = (key: SigningKey) => key.publicKey.split(' ').slice(0, 2).join(' ')
const later = (ms: number) => new Date(g.w.clock.now + ms).toISOString()
/** The account at GitHub that has these keys. */
const enter = (...keys: Array<SigningKey | string>) => dev(`signing/${MACHINE}`, { addresses: [ACCOUNT.email], keys: keys.map((k) => (typeof k === 'string' ? k : k.publicKey)) })
const pem = (key: KeyObject) => key.export({ type: 'pkcs8', format: 'pem' }) as string

// ── a runner ─────────────────────────────────────────────────────────────────
async function ask(path: string, body: unknown, by: { orgId?: string; workspaceId?: string } = {}): Promise<{ status: number; body: any; text: string }> {
  const res = await app.request(`/internal/v1/runner/commit-signing${path}`, {
    listener: 'internal', method: 'POST', headers: { authorization: `Bearer runner:${by.orgId ?? g.org.id}:${by.workspaceId ?? workspaceId}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  const text = await res.text()
  answers.push(text)
  return { status: res.status, body: text ? JSON.parse(text) : null, text }
}
const signingOf = async (who: Person | null = null, by = {}) => {
  const res = await ask('', { userId: who?.userId ?? null }, by)
  expect([res.status, res.text]).toEqual([200, expect.any(String)])
  return RunnerCommitSigning.parse(res.body)
}
let texts = 0
const textOf = (committer: { name: string; email: string } = ACCOUNT, more: { tree?: string; parents?: string[]; message?: string } = {}) => {
  const time = `${Math.floor(g.w.clock.now / 1000)} +0100`
  return Buffer.from(`tree ${more.tree ?? 'a'.repeat(40)}\n${(more.parents ?? []).map((p) => `parent ${p}\n`).join('')}author Eddie <eddie@octo.test> ${time}\ncommitter ${committer.name} <${committer.email}> ${time}\n\n${more.message ?? `Grüße ${++texts}`}\n`)
}
const sign = (text: Uint8Array, more: { userId?: string | null; repositoryId?: string } = {}, by = {}) => ask('/sign', { userId: more.userId ?? null, repositoryId: more.repositoryId ?? repositoryId, commit: Buffer.from(text).toString('base64') }, by)
/** Whose signature it is, or the refusal. */
async function signerOf(text: Uint8Array, more: Parameters<typeof sign>[1] = {}, by = {}): Promise<string | [number, string]> {
  const res = await sign(text, more, by)
  if (res.status !== 200) return [res.status, res.body.error.details.reason]
  return verifySshSignature(res.body.signature, text)?.publicKey ?? 'a signature of something else'
}

function runnerApp(): WorldApp {
  const runnerControl = new Proxy(g.w.deps.runnerControl, {
    get(target, key) {
      if (key !== 'authenticator') return Reflect.get(target, key)
      return {
        async authenticate({ request }: { request: Request }) {
          const m = /^Bearer runner:([0-9a-f-]{36}):([0-9a-f-]{36})$/.exec(request.headers.get('authorization') ?? '')
          if (!m) throw new ApiError('unauthenticated', 'The runner credential was refused.', { details: { reason: 'token_invalid' } })
          return { kind: 'runner', runnerInstanceId: m[2]!, orgId: m[1]!, workspaceId: m[2]!, homeWorkspaceId: m[2]!, credentialId: `c-${m[2]}`, credential: 'session' } satisfies RunnerPrincipal
        },
      }
    },
  }) as RunnerControl
  return g.w.app({ config: { github: g.w.deps.config.github }, deps: { runnerControl, personGit: g.w.deps.personGit, commitSigning: g.w.deps.commitSigning, git: g.w.deps.git, keys: g.w.deps.keys, flags: g.w.deps.flags, rateLimitStore: g.w.deps.rateLimitStore } })
}
async function makeWorkspace(orgId: string, owner: Person, repositories: string[]): Promise<string> {
  const id = Bun.randomUUIDv7()
  const now = new Date(g.w.clock.now)
  await admin()`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at) values (${id}, ${orgId}, ${`signing-${id}`}, ${owner.userId}, 'interactive', 'running', 'running', ${now}, 'fake', ${now})`
  await admin()`insert into runner_instances (id, org_id, workspace_id, resource_class, image, created_at, started_at) values (${id}, ${orgId}, ${id}, 'small', 'runner:test', now(), now())`
  await admin()`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${orgId}, ${owner.userId}, 'owner', ${owner.userId}, ${now})`
  for (const [position, repository] of repositories.entries()) await admin()`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${orgId}, ${repository}, ${position})`
  return id
}

// ── people ───────────────────────────────────────────────────────────────────
const choose = async (identity: string) => {
  const res = await call(adam, 'PUT', `/api/v1/orgs/${g.org.id}/git/settings`, { commits: { identity } })
  expect([res.status, res.text]).toEqual([200, expect.any(String)])
}
async function link(who: Person, login = 'octo-owner'): Promise<void> {
  const res = await call(who, 'POST', '/api/v1/me/git-identities/accounts', { orgId: g.org.id, baseUrl: g.fake.webUrl })
  const page = new URL(res.body.url as string)
  page.searchParams.set('login', login)
  const back = (await fetch(page, { redirect: 'manual' })).headers.get('location')!
  const end = await app.fetch(back, { headers: { cookie: who.cookie }, redirect: 'manual' })
  if (!end.headers.get('location')?.includes('linked=')) throw new Error(`not linked: ${end.headers.get('location')}`)
}
const OWN = '/api/v1/me/git-identities/signing-keys'
const addOwn = (who: Person, body: Record<string, unknown> = {}) => call(who, 'POST', OWN, { orgId: g.org.id, replaces: null, ...body })
const ownOf = async (who: Person) => ((await call(who, 'GET', '/api/v1/me/git-identities')).body.organisations as Array<{ id: string; signing?: SigningKeys }> | undefined)?.find((o) => o.id === g.org.id)?.signing

// ── what happens later ───────────────────────────────────────────────────────
const queued = async (kind = COMMITS_VERIFY_JOB) => (await admin()`select payload, run_at as "runAt" from jobs where kind = ${kind} and org_id = ${g.org.id} and status = 'queued' order by run_at`) as Array<{ payload: Record<string, unknown>; runAt: Date }>
/** Runs the jobs that wait, as a worker does when their time has come; how long the first one waited still. */
async function work(kind = COMMITS_VERIFY_JOB): Promise<number> {
  const jobs = new JobRegistry()
  registerCommitSigningJobs(jobs, app.deps)
  const all = kind === SIGNING_SWEEP_JOB ? [{ payload: {}, runAt: new Date(g.w.clock.now) }] : await queued(kind)
  await admin()`delete from jobs where kind = ${kind}`
  for (const { payload } of all) {
    await jobs.get(kind)!.handler(payload, { orgId: kind === SIGNING_SWEEP_JOB ? null : g.org.id, db: g.w.t.db, queue: app.deps.runners.queue, now: () => new Date(g.w.clock.now), log: app.deps.logger, signal: AbortSignal.timeout(20_000) } as unknown as JobContext)
  }
  return all.length === 0 ? -1 : all[0]!.runAt.getTime() - g.w.clock.now
}
let earlier: string[] = []
const audits = async (action: string) => (await admin()`select details, actor_type, actor_id, target_id, outcome from audit_events where action = ${action} and org_id = ${g.org.id} and id::text <> all(${earlier}::text[]) order by occurred_at, id`) as Array<{ details: Record<string, any>; actor_type: string; actor_id: string | null; target_id: string; outcome: string }>
const rows = async () => (await admin()`select id, user_id, private_key_encrypted, ends_at from commit_signing_keys where org_id = ${g.org.id} order by created_at, id`) as Array<{ id: string; user_id: string | null; private_key_encrypted: Uint8Array | null; ends_at: Date | null }>
const branches = () => g.fake.state.branches(ALPHA).map((b) => b.name)
const gitOf = (args: string[], input?: Uint8Array) => Bun.spawnSync(['git', ...args], { cwd: g.fake.state.gitDir(ALPHA), env: gitEnv(), ...(input ? { stdin: input } : {}) }).stdout.toString().trim()

beforeAll(async () => {
  g = await githubWorld()
  olivia = g.members.owner
  adam = g.members.admin
  eddie = g.members.editor
  victor = g.members.viewer
  expect((await g.install(adam, g.org.id)).location).toContain('installed=1')
  await g.until(20_000, async () => ((await admin()`select 1 from repositories where org_id = ${g.org.id}`) as unknown[]).length >= 3, 'the repositories')
  const idOf = async (fullName: string) => ((await admin()`select id from repositories where org_id = ${g.org.id} and full_name = ${fullName}`) as Array<{ id: string }>)[0]!.id
  ;[repositoryId, betaId] = [await idOf(ALPHA), await idOf('octo-org/beta')]
  workspaceId = await makeWorkspace(g.org.id, eddie, [repositoryId])
  app = runnerApp()
  removeSink = registerCommitsSink(app.deps)
}, 120_000)
afterAll(async () => {
  removeSink?.()
  await g?.w.deps.personGit.settled()
  await g?.close()
})
beforeEach(async () => {
  await setFlag(SIGNED_COMMITS_FLAG, true)
  await setFlag(PERSON_COMMITS_FLAG, true)
  for (const table of ['commit_signing_keys', 'agent_commits', 'person_git_accounts', 'org_git_settings']) await admin().unsafe(`delete from ${table}`)
  await admin()`delete from jobs where kind = ${COMMITS_VERIFY_JOB}`
  earlier = ((await admin()`select id::text from audit_events where action like 'git.%'`) as Array<{ id: string }>).map((r) => r.id)
  g.fake.state.people.all.clear()
  // the limits of one hour
  g.w.clock.now += 61 * MINUTE
  await enter()
  await dev(`repos/${ALPHA}/rulesets`, { rulesets: [] })
  await dev(`repos/${ALPHA}/protected-branches`, { branches: [] })
})

describe('the key of an organisation', () => {
  test('is made here: the public half is shown to every member, the private one to nobody', async () => {
    expect(await shown(victor)).toEqual({ key: null, next: null, ended: [], people: false, places: [{ provider: 'github', baseUrl: g.fake.webUrl, host: new URL(g.fake.webUrl).host, product: null, keyPage: `${g.fake.webUrl}/settings/ssh/new`, check: null, nextCheck: null }] })
    const { key } = await added()
    expect({ ...key }).toMatchObject({ kind: 'ssh-ed25519', publicKey: expect.stringMatching(new RegExp(`^ssh-ed25519 [A-Za-z0-9+/]+=* nexgile@${g.org.slug}$`)), origin: 'made', state: 'signs', account: ACCOUNT, createdBy: expect.any(String), createdAt: later(0), signsFrom: later(0), endsAt: null })
    expect(key!.fingerprint).toBe(fingerprintOf(publicOf(key!)))
    expect((await shown(victor)).key).toEqual(key)
    expect(await audits('git.signing_key_added')).toEqual([{ details: { owner: 'organisation', origin: 'made', kind: 'ssh-ed25519', fingerprint: key!.fingerprint, replaces: null, signs_from: later(0) }, actor_type: 'user', actor_id: adam.userId, target_id: key!.id, outcome: 'success' }])
    // encrypted: the 32 bytes of the key stand nowhere, the start of its form neither
    const [row] = await rows()
    expect(Buffer.from(row!.private_key_encrypted!).includes(Buffer.from('302e020100300506032b6570', 'hex'))).toBe(false)
  })

  test('is brought in each form that Git servers take, and refused in words when it cannot sign', async () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const kinds: Array<[string, KeyObject]> = [['ssh-ed25519', generateKeyPairSync('ed25519').privateKey], ['ssh-rsa', rsa.privateKey], ['ecdsa-sha2-nistp256', generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey]]
    let replaces: string | null = null
    for (const [kind, key] of kinds) {
      const text = pem(key)
      // an RSA key begins with what is public of it
      const lines = text.split('\n').filter((l) => l.length > 40 && !l.startsWith('-----')).map((l) => l.slice(0, 40))
      secrets.push(...lines.slice(kind === 'ssh-rsa' ? 8 : 0))
      const made: GitSigning = await added({ privateKey: text, replaces })
      expect(made.key).toMatchObject({ kind, origin: 'brought' })
      expect(publicOf(made.key!)).toBe(readPrivateKey(text).publicKey)
      const signed = textOf()
      expect(await signerOf(signed)).toBe(publicOf(made.key!))
      replaces = made.key!.id
    }
    const locked = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'made up' }) as string
    const wrong: Array<[string, string]> = [
      ['not_a_key', 'hello'], ['public_half', makeSshKey().publicKey], ['passphrase', locked], ['putty', 'PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none\n'],
      ['too_short', pem(generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey)], ['kind', pem(generateKeyPairSync('x25519').privateKey)], ['already_here', pem(kinds[2]![1])],
    ]
    for (const [reason, privateKey] of wrong) expect([reason, ...outcomeOf(await add({ privateKey, replaces }))]).toEqual([reason, 400, 'validation_failed', `privateKey:${reason}`])
    expect(outcomeOf(await add({ privateKey: 'x'.repeat(20_001), replaces }))).toEqual([400, 'validation_failed', 'body.privateKey'])
    expect((await shown()).key!.id).toBe(replaces!)
  })

  test('needs the account that holds it, and later ones take it over', async () => {
    expect(outcomeOf(await add({ account: undefined }))).toEqual([400, 'validation_failed', 'account'])
    for (const account of [{ name: 'A <b>', email: ACCOUNT.email }, { name: 'A\nB', email: ACCOUNT.email }, { name: '', email: ACCOUNT.email }, { name: 'A\u202EB', email: ACCOUNT.email }, { name: 'A', email: 'no address' }, { name: 'A' }]) {
      expect([JSON.stringify(account), (await add({ account })).status]).toEqual([JSON.stringify(account), 400])
    }
    const { key } = await added()
    expect((await added({ account: undefined, replaces: key!.id })).key!.account).toEqual(ACCOUNT)
  })

  test('is changed by Owners and Admins of this organisation only', async () => {
    const { key } = await added({}) // by an Admin
    const far = await g.newOrg('signing-far')
    const tries: Array<[string, string, unknown?]> = [
      ['POST', `${at()}/keys`, { replaces: key!.id }], ['PATCH', `${at()}/keys/${key!.id}`, { account: ACCOUNT }], ['DELETE', `${at()}/keys/${key!.id}`], ['POST', `${at()}/check`, { keyId: key!.id, repositoryId }],
    ]
    for (const [method, path, body] of tries) {
      for (const who of [eddie, victor]) expect([method, path, (await call(who, method, path, body)).status]).toEqual([method, path, 403])
      expect([method, path, (await call(far.owner, method, path, body)).status]).toEqual([method, path, 404])
      expect([method, path, (await app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).status]).toEqual([method, path, 401])
    }
    expect((await call(far.owner, 'GET', at())).status).toBe(404)
    // the key of one organisation at the address of another
    expect((await call(far.owner, 'DELETE', `${at(far.org.id)}/keys/${key!.id}`)).status).toBe(404)
    expect((await call(far.owner, 'POST', `${at(far.org.id)}/check`, { keyId: key!.id, repositoryId })).status).toBe(404)
    expect((await shown()).key).toEqual(key)
    expect((await call(olivia, 'DELETE', `${at()}/keys/${key!.id}`)).status).toBe(200)
  })

  test('bodies that are none change nothing', async () => {
    const { key } = await added()
    for (const body of [{}, { replaces: 'x' }, { replaces: key!.id, more: 1 }, { replaces: key!.id, privateKey: '' }, { replaces: key!.id, privateKey: 1 }, { replaces: key!.id, changesAt: 'tomorrow' }]) expect([JSON.stringify(body), (await call(adam, 'POST', `${at()}/keys`, body)).status]).toEqual([JSON.stringify(body), 400])
    for (const body of [{}, { signsNow: false }, { account: null }, { signsNow: true, more: 1 }]) expect((await update(key!, body)).status).toBe(400)
    expect(outcomeOf(await update(key!, { signsNow: true }))).toEqual([409, 'conflict'])
    expect((await call(adam, 'DELETE', `${at()}/keys/${Bun.randomUUIDv7()}`)).status).toBe(404)
    expect((await call(adam, 'DELETE', `${at()}/keys/x`)).status).toBe(400)
    expect((await shown()).key).toEqual(key)
  })

  test('two people at once: one key, and the other hears of it', async () => {
    const both = await Promise.all([add({}, adam), add({}, olivia)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    const { key } = await shown()
    const again = await Promise.all([add({ replaces: key!.id }, adam), add({ replaces: key!.id }, olivia), remove(key!, olivia)])
    expect(again.filter((r) => r.status === 200).length).toBe(1)
    expect((await rows()).filter((r) => r.private_key_encrypted !== null && r.ends_at === null).length).toBeLessThanOrEqual(1)
  })
})

describe('a change of the key', () => {
  test('on a day: the old one signs until then, both can be seen, and then the new one signs', async () => {
    const before = (await added()).key!
    const next = (await added({ replaces: before.id, changesAt: later(3 * DAY) })).next!
    expect(await shown()).toMatchObject({ key: { id: before.id, endsAt: later(3 * DAY) }, next: { id: next.id, state: 'next', signsFrom: later(3 * DAY) }, ended: [] })
    expect(await signerOf(textOf())).toBe(publicOf(before))
    // the workspace knows the next one when it signs, not before
    expect((await signingOf()).signers.map((s) => s.publicKey)).toEqual([publicOf(before)])
    expect(outcomeOf(await add({ replaces: before.id }))).toEqual([409, 'conflict'])
    g.w.clock.now += 3 * DAY
    const end = later(0)
    expect(await shown()).toMatchObject({ key: { id: next.id, state: 'signs' }, next: null, ended: [{ id: before.id, state: 'ended', endsAt: end }] })
    expect(await signerOf(textOf())).toBe(publicOf(next))
    expect((await signingOf())).toMatchObject({ organisation: { publicKey: publicOf(next) }, signers: [{ publicKey: publicOf(next), until: null }, { publicKey: publicOf(before), until: later(20 * MINUTE) }] })
  })

  test('with another account: what was begun under the old one is signed with it for ten minutes more', async () => {
    const before = (await added()).key!
    const other = { name: 'Other Signer', email: 'other@octo.test' }
    const next = (await added({ replaces: before.id, account: other })).key!
    expect([await signerOf(textOf(ACCOUNT)), await signerOf(textOf(other))]).toEqual([publicOf(before), publicOf(next)])
    g.w.clock.now += 10 * MINUTE + 1000
    expect([await signerOf(textOf(ACCOUNT)), await signerOf(textOf(other))]).toEqual([[409, 'committer'], publicOf(next)])
    // the row of the old one stays without its private half, once the sweep was there
    g.w.clock.now += 11 * MINUTE
    await work(SIGNING_SWEEP_JOB)
    expect((await rows()).map((r) => r.private_key_encrypted === null)).toEqual([true, false])
    expect((await shown()).ended.map((k) => k.id)).toEqual([before.id])
  })

  test('is within 90 days, not in the past, and only of a key that signs', async () => {
    const day = (ms: number, replaces: string | null) => add({ replaces, changesAt: later(ms) })
    expect(outcomeOf(await day(DAY, null))).toEqual([400, 'validation_failed', 'changesAt'])
    const { key } = await added()
    for (const ms of [-1000, 0, 90 * DAY + 1000]) expect(outcomeOf(await day(ms, key!.id))).toEqual([400, 'validation_failed', 'changesAt'])
    expect((await day(90 * DAY, key!.id)).status).toBe(200)
  })

  test('is called off, or made now', async () => {
    const before = (await added()).key!
    const first = (await added({ replaces: before.id, changesAt: later(DAY) })).next!
    expect(GitSigning.parse((await remove(first)).body)).toMatchObject({ key: { id: before.id, endsAt: null }, next: null, ended: [] })
    const second = (await added({ replaces: before.id, changesAt: later(DAY) })).next!
    expect(GitSigning.parse((await update(second, { signsNow: true })).body)).toMatchObject({ key: { id: second.id, signsFrom: later(0) }, next: null, ended: [{ id: before.id, endsAt: later(0) }] })
    expect((await audits('git.signing_key_removed')).map((a) => a.details.change)).toEqual(['change_cancelled'])
    expect((await audits('git.signing_key_changed')).map((a) => a.details.change)).toEqual(['signs_now'])
    // a day later nothing changes any more
    g.w.clock.now += 2 * DAY
    expect((await shown()).key!.id).toBe(second.id)
  })

  test('taken away: it signs nothing from that moment, and its private half is gone', async () => {
    const { key } = await added()
    expect((await remove(key!)).status).toBe(200)
    expect(await shown()).toMatchObject({ key: null, next: null, ended: [{ id: key!.id }] })
    expect(await signerOf(textOf())).toEqual([409, 'no_key'])
    expect((await rows()).map((r) => r.private_key_encrypted)).toEqual([null])
    expect((await remove(key!)).status).toBe(404)
    // and the one before it, which had some minutes left, signs no more either
    const old = (await added()).key!
    const other = { name: 'Other Signer', email: 'other@octo.test' }
    const newer = (await added({ replaces: old.id, account: other })).key!
    expect(await signerOf(textOf(ACCOUNT))).toBe(publicOf(old))
    const ended = later(0)
    g.w.clock.now += MINUTE
    expect((await remove(newer)).status).toBe(200)
    expect([await signerOf(textOf(ACCOUNT)), await signerOf(textOf(other))]).toEqual([[409, 'no_key'], [409, 'no_key']])
    expect((await rows()).map((r) => r.private_key_encrypted)).toEqual([null, null, null])
    // it ended when it was changed, not now
    expect((await shown()).ended.map((k) => [k.id, k.endsAt])).toContainEqual([old.id, ended])
    // the one that waits takes over at once
    const first = (await added()).key!
    const next = (await added({ replaces: first.id, changesAt: later(DAY) })).next!
    expect(GitSigning.parse((await remove(first)).body)).toMatchObject({ key: { id: next.id, signsFrom: later(0) }, next: null })
    expect(await signerOf(textOf())).toBe(publicOf(next))
  })

  test('one that signed before comes back as a new one', async () => {
    const privateKey = pem(generateKeyPairSync('ed25519').privateKey)
    const first = (await added({ privateKey })).key!
    const second = (await added({ replaces: first.id })).key!
    const back = await added({ replaces: second.id, privateKey })
    expect(back.key!.fingerprint).toBe(first.fingerprint)
    expect(back.ended.map((k) => k.id)).toEqual([second.id])
  })
})

describe('what a runner gets', () => {
  test('nothing without a key; with one, whose commits they are and where', async () => {
    expect(await signingOf()).toEqual({ organisation: null, person: null, servers: [], signers: [] })
    const { key } = await added()
    const host = new URL(g.fake.webUrl).host
    expect(await signingOf()).toEqual({
      organisation: { ...ACCOUNT, publicKey: publicOf(key!) }, person: null, signers: [{ email: ACCOUNT.email, publicKey: publicOf(key!), until: null }],
      servers: [{ provider: 'github', host, baseUrl: g.fake.webUrl, repositories: [{ id: repositoryId, fullName: ALPHA, cloneUrl: `${g.fake.webUrl}/${ALPHA}.git` }], person: null }],
    })
    await setFlag(SIGNED_COMMITS_FLAG, false)
    expect(await signingOf()).toEqual({ organisation: null, person: null, servers: [], signers: [] })
  })

  test('a signature of a commit of its repository, in the name of the account, and of nothing else', async () => {
    const { key } = await added()
    const text = textOf()
    expect(await signerOf(text)).toBe(publicOf(key!))
    expect(await signerOf(textOf({ name: 'Anything', email: ACCOUNT.email.toUpperCase() }))).toBe(publicOf(key!))
    expect(await signerOf(textOf({ name: 'Eddie', email: 'eddie@octo.test' }))).toEqual([409, 'committer'])
    for (const none of [Buffer.from('any text\n'), Buffer.from('tree x\n\n'), Buffer.concat([Buffer.from('tag v1\n'), text]), Buffer.from('nexgile\nnonce 1'), withSignature(text, signSsh(makeSshKey(), text))]) expect(await signerOf(none)).toEqual([400, 'not_a_commit'])
    expect(await signerOf(text, { repositoryId: betaId })).toEqual([404, 'not_here'])
    expect(await signerOf(text, { repositoryId: Bun.randomUUIDv7() })).toEqual([404, 'not_here'])
    // each reason stands once in the audit log, however often it is tried
    expect((await audits('git.commit_signature_refused')).map((a) => [a.details.reason, a.outcome, a.target_id])).toEqual([['committer', 'denied', workspaceId], ['not_a_commit', 'denied', workspaceId], ['not_here', 'denied', workspaceId]])
    g.w.clock.now += 21 * MINUTE
    expect(await signerOf(Buffer.from('again'), { userId: eddie.userId })).toEqual([400, 'not_a_commit'])
    expect((await audits('git.commit_signature_refused')).slice(3)).toMatchObject([{ details: { reason: 'not_a_commit' }, actor_type: 'user', actor_id: eddie.userId }])
    // whoever does not work here stands in no entry, whatever the runner says
    for (const [nth, { userId }] of [victor, { userId: Bun.randomUUIDv7() }].entries()) {
      g.w.clock.now += 21 * MINUTE
      expect(await signerOf(Buffer.from('again'), { userId })).toEqual([400, 'not_a_commit'])
      expect((await audits('git.commit_signature_refused')).slice(4 + nth)).toMatchObject([{ details: { reason: 'not_a_commit' }, actor_type: 'system', actor_id: null }])
    }
  })

  test('a long message, up to the size that is said', async () => {
    const { key } = await added()
    const base = textOf(ACCOUNT, { message: '' }).byteLength
    expect(await signerOf(textOf(ACCOUNT, { message: 'x'.repeat(SIGNED_COMMIT_MAX - base) }))).toBe(publicOf(key!))
    expect((await sign(textOf(ACCOUNT, { message: 'x'.repeat(SIGNED_COMMIT_MAX) }))).status).toBe(400)
  })

  test('nothing from another workspace or organisation, nor without its access or with a body that is none', async () => {
    await added()
    const far = await g.newOrg('signing-other')
    const theirs = await makeWorkspace(far.org.id, far.owner, [])
    expect(await signingOf(null, { orgId: far.org.id, workspaceId: theirs })).toMatchObject({ organisation: null, servers: [] })
    expect(await signerOf(textOf(), {}, { orgId: far.org.id, workspaceId: theirs })).toEqual([404, 'not_here'])
    const empty = await makeWorkspace(g.org.id, eddie, [])
    expect(await signerOf(textOf(), {}, { workspaceId: empty })).toEqual([404, 'not_here'])
    // one whose workspace is being deleted
    await admin()`update workspaces set state = 'deleting' where id = ${empty}`
    await admin()`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${empty}, ${g.org.id}, ${repositoryId}, 0)`
    expect(await signerOf(textOf(), {}, { workspaceId: empty })).toEqual([404, 'not_here'])
    for (const path of ['', '/sign']) {
      expect((await app.request(`/internal/v1/runner/commit-signing${path}`, { listener: 'internal', method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(401)
      expect((await app.request(`/internal/v1/runner/commit-signing${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(404)
      for (const body of [{}, { userId: 'x' }, { userId: null, more: 1 }]) expect((await ask(path, body)).status).toBe(400)
    }
    for (const commit of ['', 'no base64!', 1]) expect((await ask('/sign', { userId: null, repositoryId, commit })).status).toBe(400)
  })
})

describe('the own key of a person', () => {
  const HERS = { name: 'Octo Owner', email: 'owner@octo.test' }

  test('is there while commits are in the name of people', async () => {
    expect(await ownOf(eddie)).toBeUndefined()
    expect(outcomeOf(await addOwn(eddie))).toEqual([409, 'conflict'])
    await choose('bot_with_person')
    expect(outcomeOf(await addOwn(eddie))).toEqual([409, 'conflict'])
    await choose('person')
    expect(await ownOf(eddie)).toEqual({ key: null, next: null, ended: [] })
    const res = await addOwn(eddie)
    const { key } = SigningKeys.parse(res.body)
    expect(key).toMatchObject({ state: 'signs', account: null, origin: 'made' })
    expect(await ownOf(eddie)).toEqual({ key, next: null, ended: [] })
    expect((await audits('git.signing_key_added')).map((a) => [a.details.owner, a.actor_id])).toEqual([['person', eddie.userId]])
    // nobody else sees or changes it, an Owner neither
    expect(await shown(olivia)).toMatchObject({ key: null, people: true })
    for (const [method, path, body] of [['DELETE', `${at()}/keys/${key!.id}`], ['PATCH', `${at()}/keys/${key!.id}`, { account: ACCOUNT }], ['DELETE', `${OWN}/${g.org.id}/${key!.id}`], ['PATCH', `${OWN}/${g.org.id}/${key!.id}`, { signsNow: true }]] as const) expect((await call(olivia, method, path, body)).status).toBe(404)
    // our bot again: the keys of people are gone
    await choose('bot')
    expect(await rows()).toEqual([])
  })

  test('signs what is in their name where their account is linked; else the account of the organisation signs', async () => {
    await choose('person')
    const orgKey = (await added()).key!
    const own = SigningKeys.parse((await addOwn(eddie)).body).key!
    // no account yet: the person has a key, and no name at GitHub
    expect(await signingOf(eddie)).toMatchObject({ organisation: { publicKey: publicOf(orgKey) }, person: { publicKey: publicOf(own) }, servers: [{ person: null }] })
    expect(await signerOf(textOf(HERS), { userId: eddie.userId })).toEqual([409, 'committer'])
    await link(eddie)
    expect((await signingOf(eddie)).servers[0]!.person).toEqual(HERS)
    expect((await signingOf(eddie)).signers).toEqual([{ email: ACCOUNT.email, publicKey: publicOf(orgKey), until: null }, { email: HERS.email, publicKey: publicOf(own), until: null }])
    expect(await signerOf(textOf(HERS), { userId: eddie.userId })).toBe(publicOf(own))
    expect(await signerOf(textOf(ACCOUNT), { userId: eddie.userId })).toBe(publicOf(orgKey))
    // a session of somebody else, or of nobody, does not sign with it
    expect(await signerOf(textOf(HERS))).toEqual([409, 'committer'])
    expect(await signerOf(textOf(HERS), { userId: olivia.userId })).toEqual([409, 'committer'])
    expect(await signingOf(olivia)).toMatchObject({ person: null, servers: [{ person: null }] })
    // the organisation has no key: the own one signs alone
    await remove(orgKey)
    expect(await signingOf(eddie)).toMatchObject({ organisation: null, person: { publicKey: publicOf(own) }, servers: [{ person: HERS }] })
    expect(await signerOf(textOf(HERS), { userId: eddie.userId })).toBe(publicOf(own))
    expect(await signerOf(textOf(ACCOUNT), { userId: eddie.userId })).toEqual([409, 'committer'])
  })

  test('is changed on a day and taken away by the person alone, and goes with them', async () => {
    await choose('person')
    const mia = (await g.newOrg('signing-mia')).owner
    const { addMember } = await import('./helpers/two-orgs.ts')
    await addMember(g.w, g.org.id, mia, 'editor')
    const first = SigningKeys.parse((await addOwn(mia)).body).key!
    const next = SigningKeys.parse((await addOwn(mia, { replaces: first.id, changesAt: later(DAY) })).body).next!
    expect(SigningKeys.parse((await call(mia, 'PATCH', `${OWN}/${g.org.id}/${next.id}`, { signsNow: true })).body)).toMatchObject({ key: { id: next.id }, ended: [{ id: first.id }] })
    expect(SigningKeys.parse((await call(mia, 'DELETE', `${OWN}/${g.org.id}/${next.id}`)).body).key).toBeNull()
    await addOwn(mia)
    expect((await call(adam, 'DELETE', `/api/v1/orgs/${g.org.id}/members/${mia.userId}`)).status).toBe(204)
    expect(await rows()).toEqual([])
    expect((await addOwn(mia)).status).toBe(404)
    // no session, and an organisation that is not theirs
    expect((await app.request(OWN, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ orgId: g.org.id, replaces: null }) })).status).toBe(401)
    for (const body of [{ replaces: null }, { orgId: g.org.id }, { orgId: g.org.id, replaces: null, account: ACCOUNT }]) expect((await call(eddie, 'POST', OWN, body)).status).toBe(400)
  })
})

describe('the check at GitHub', () => {
  const check = (key: SigningKey, repository = repositoryId, who = adam) => call(who, 'POST', `${at()}/check`, { keyId: key.id, repositoryId: repository })
  const answered = async (key: SigningKey) => {
    const res = await check(key)
    expect([res.status, res.text]).toEqual([200, expect.any(String)])
    return SigningCheck.parse(res.body)
  }

  test('says verified once the account has the key; and why not before', async () => {
    const { key } = await added()
    const there = branches()
    const head = g.fake.state.sha(ALPHA, 'main')
    await dev(`signing/${MACHINE}`, { addresses: [], keys: [] })
    expect(await answered(key!)).toEqual({ at: later(0), result: 'unverified', doubt: 'no_account', said: null })
    await enter()
    expect(await answered(key!)).toMatchObject({ result: 'unverified', doubt: 'unknown_key' })
    expect((await shown()).places[0]!.check).toMatchObject({ doubt: 'unknown_key' })
    await enter(key!)
    g.w.clock.now += 1000
    expect(await answered(key!)).toEqual({ at: later(0), result: 'verified', doubt: null, said: null })
    expect((await shown(victor)).places[0]).toMatchObject({ check: { result: 'verified', at: later(0) }, nextCheck: null })
    // another person's address
    await dev(`signing/${MACHINE}`, { addresses: ['else@octo.test'] })
    await dev('signing/octo-owner', { addresses: [ACCOUNT.email] })
    g.w.clock.now += 1000
    expect(await answered(key!)).toMatchObject({ result: 'unverified', doubt: 'address' })
    await dev('signing/octo-owner', { addresses: [] })
    // nothing is left of it
    expect([branches(), g.fake.state.sha(ALPHA, 'main')]).toEqual([there, head])
    expect((await audits('git.signing_checked')).map((a) => [a.details.result, a.details.doubt, a.target_id])).toEqual([['unverified', 'no_account', key!.id], ['unverified', 'unknown_key', key!.id], ['verified', null, key!.id], ['unverified', 'address', key!.id]])
  })

  test('is an empty commit that starts no pipeline, on a branch of its own', async () => {
    const { key } = await added()
    await enter(key!)
    const commits = () => gitOf(['cat-file', '--batch-all-objects', '--batch-check']).split('\n').filter((l) => l.includes(' commit ')).map((l) => l.split(' ')[0]!)
    const seen = commits()
    await answered(key!)
    const [sha, ...more] = commits().filter((c) => !seen.includes(c))
    expect(more).toEqual([])
    const main = g.fake.state.sha(ALPHA, 'main')!
    expect(gitOf(['show', '-s', '--format=%T %P %cn <%ce> %an <%ae>', sha!])).toBe(`${gitOf(['rev-parse', `${main}^{tree}`])} ${main} ${ACCOUNT.name} <${ACCOUNT.email}> ${ACCOUNT.name} <${ACCOUNT.email}>`)
    expect(gitOf(['show', '-s', '--format=%B', sha!])).toContain('[skip ci]')
  })

  test('the next key is checked before it signs, and another account ends what was said', async () => {
    const before = (await added()).key!
    await enter(before)
    await answered(before)
    const next = (await added({ replaces: before.id, changesAt: later(DAY) })).next!
    expect(await answered(next)).toMatchObject({ result: 'unverified', doubt: 'unknown_key' })
    await enter(before, next)
    g.w.clock.now += 1000
    expect(await answered(next)).toMatchObject({ result: 'verified' })
    expect((await shown()).places[0]).toMatchObject({ check: { result: 'verified' }, nextCheck: { result: 'verified' } })
    await update(before, { account: { ...ACCOUNT, name: 'Renamed' } })
    expect((await shown()).places[0]).toMatchObject({ check: null, nextCheck: { result: 'verified' } })
    expect((await audits('git.signing_key_changed')).map((a) => a.details.change)).toEqual(['account'])
    // the same account again is no change
    await update(before, { account: { ...ACCOUNT, name: 'Renamed' } })
    expect((await audits('git.signing_key_changed')).length).toBe(1)
  })

  test('what a check left behind is deleted by the next one; no other branch is', async () => {
    const { key } = await added()
    const main = g.fake.state.sha(ALPHA, 'main')!
    const seconds = Math.floor(g.w.clock.now / 1000)
    const [old, young, other] = [`nexgile/signing-check-${seconds - 700}-abcd1234`, `nexgile/signing-check-${seconds - 10}-abcd1234`, 'nexgile/signing-check-mine']
    for (const name of [old, young, other]) gitOf(['update-ref', `refs/heads/${name}`, main])
    await answered(key!)
    expect(branches().filter((b) => b.startsWith('nexgile/')).sort()).toEqual([young, other].sort())
    for (const name of [young, other]) gitOf(['update-ref', '-d', `refs/heads/${name}`])
  })

  test('a server that is away or refuses is said so, and nothing is called verified', async () => {
    const { key } = await added()
    await enter(key!)
    const away = g.fake.fault({ path: `/repos/${ALPHA}/commits`, status: 503 })
    expect(await answered(key!)).toMatchObject({ result: 'away', doubt: null })
    away()
    expect(branches().filter((b) => b.startsWith('nexgile/'))).toEqual([])
    g.fake.setFault({ kind: 'git', repository: ALPHA, status: 503 })
    expect(await answered(key!)).toMatchObject({ result: 'away' })
    // a repository of GitHub that the App lost
    g.fake.setFault({ kind: 'git', repository: ALPHA, status: 403 })
    expect(await answered(key!)).toMatchObject({ result: 'refused', said: expect.stringContaining('may not push') })
    g.fake.clearFaults()
  })

  test('the App of the organisation lacks a right: it is said so, and who sees to it; suspended, its repositories are not there', async () => {
    const { key } = await added()
    await enter(key!)
    const [was] = await admin()`select permissions from git_installations where org_id = ${g.org.id}`
    await admin()`update git_installations set permissions = ${{ metadata: 'read' }}::jsonb where org_id = ${g.org.id}`
    expect(await answered(key!)).toMatchObject({ result: 'refused', said: expect.stringMatching(/App has not all the rights on GitHub.*an owner or admin must see to it/) })
    await admin()`update git_installations set permissions = ${was.permissions}::jsonb, suspended_at = now() where org_id = ${g.org.id}`
    expect((await check(key!)).status).toBe(404)
    await admin()`update git_installations set suspended_at = null where org_id = ${g.org.id}`
    expect(await answered(key!)).toMatchObject({ result: 'verified' })
  })

  test('only a repository that is connected, and not without end', async () => {
    const { key } = await added()
    await enter(key!)
    expect((await check(key!, Bun.randomUUIDv7())).status).toBe(404)
    expect((await call(adam, 'POST', `${at()}/check`, { keyId: Bun.randomUUIDv7(), repositoryId })).status).toBe(404)
    expect((await call(adam, 'POST', `${at()}/check`, { keyId: key!.id })).status).toBe(400)
    await admin()`update repositories set archived = true where id = ${betaId}`
    expect((await check(key!, betaId)).status).toBe(404)
    await admin()`update repositories set archived = false where id = ${betaId}`
    const statuses: number[] = []
    for (let n = 0; n < 10; n++) statuses.push((await check(key!, Bun.randomUUIDv7())).status)
    expect(statuses).toContain(429)
    expect((await check(key!, repositoryId, olivia)).status).toBe(200)
    expect(CHECKS_PER_ORG_HOUR).toBe(40)
  })
})

describe('what GitHub says of the commits of a workspace', () => {
  /** Commits on `branch` as a workspace signs and pushes them. */
  async function pushed(branch: string, count: number, o: { signed?: boolean; userId?: string | null; committer?: typeof ACCOUNT } = {}): Promise<string[]> {
    const shas: string[] = []
    let parent = g.fake.state.sha(ALPHA, 'main')!
    const tree = gitOf(['rev-parse', `${parent}^{tree}`])
    for (let n = 0; n < count; n++) {
      const text = textOf(o.committer ?? ACCOUNT, { tree, parents: [parent] })
      const raw = o.signed === false ? text : withSignature(text, (await sign(text, { userId: o.userId ?? null })).body.signature)
      parent = gitOf(['hash-object', '-t', 'commit', '-w', '--stdin'], raw)
      shas.unshift(parent)
    }
    gitOf(['update-ref', `refs/heads/${branch}`, parent])
    return shas
  }
  async function tell(shas: string[], o: { signed?: boolean; as?: string; userId?: string } = {}): Promise<void> {
    const commits = shas.map((sha, n) => ({ sha, at: new Date(g.w.clock.now - n * 1000).toISOString(), ...(o.signed === false ? {} : { signed: true }) }))
    const res = await app.request('/internal/v1/runner/events', {
      listener: 'internal', method: 'POST', headers: { authorization: `Bearer runner:${g.org.id}:${workspaceId}`, 'content-type': 'application/json' },
      body: JSON.stringify({ events: [{ id: Bun.randomUUIDv7(), type: 'session.committed', at: later(0), sessionId: 'chat-1', title: 'A chat', ...(o.userId ? { userId: o.userId } : {}), data: { repositoryId, as: o.as ?? 'bot', commits } }] }),
    })
    const text = await res.text()
    expect([res.status, text]).toEqual([200, expect.any(String)])
    expect(RunnerEventsResponse.parse(JSON.parse(text)).rejected).toEqual([])
  }
  const list = async () => AgentCommits.parse((await call(adam, 'GET', `/api/v1/orgs/${g.org.id}/git/commits`)).body).items.map((c) => [c.sha, c.signature, c.doubt])

  test('they are listed with our bot too, first as signed, then as GitHub sees them', async () => {
    const { key } = await added()
    await enter(key!)
    const shas = await pushed('work/one', 3)
    await tell(shas)
    expect(await list()).toEqual(shas.map((sha) => [sha, 'signed', null]))
    expect((await queued()).length).toBe(1)
    await work()
    expect(await list()).toEqual(shas.map((sha) => [sha, 'verified', null]))
    expect(await queued()).toEqual([])
    expect((await shown()).places[0]!.check).toMatchObject({ result: 'verified', at: later(0) })
    // one that nobody signed is asked for by nobody
    const plain = await pushed('work/plain', 1, { signed: false })
    await tell(plain, { signed: false })
    expect((await list()).find(([sha]) => sha === plain[0])).toEqual([plain[0], null, null])
    expect(await queued()).toEqual([])
  })

  test('without a key nothing is kept for our bot, as before', async () => {
    await tell(['a'.repeat(40)])
    expect(await list()).toEqual([])
    await setFlag(SIGNED_COMMITS_FLAG, false)
    await setFlag(PERSON_COMMITS_FLAG, false)
    expect((await call(adam, 'GET', `/api/v1/orgs/${g.org.id}/git/commits`)).status).toBe(403)
  })

  test('the key was entered later: a check that finds it asks for the commits again', async () => {
    const { key } = await added()
    const shas = await pushed('work/later', 2)
    await tell(shas)
    await work()
    expect((await list()).map(([, s, d]) => [s, d])).toEqual([['unverified', 'unknown_key'], ['unverified', 'unknown_key']])
    expect((await shown()).places[0]!.check).toMatchObject({ result: 'unverified', doubt: 'unknown_key' })
    await enter(key!)
    g.w.clock.now += 1000
    expect((await call(adam, 'POST', `${at()}/check`, { keyId: key!.id, repositoryId })).body.result).toBe('verified')
    await work()
    expect((await list()).map(([, s]) => s)).toEqual(['verified', 'verified'])
  })

  test('a commit that GitHub does not have yet is asked for again, each time later, five times', async () => {
    await added()
    await tell(['b'.repeat(40)])
    const waited: number[] = []
    for (let n = 0; n < 7 && (await queued()).length > 0; n++) waited.push(await work())
    expect(waited.map((ms) => Math.floor(ms / MINUTE))).toEqual([0, 1, 10, 60, 360])
    expect(await list()).toEqual([['b'.repeat(40), 'signed', null]])
  })

  test('GitHub is away: the job fails, and the queue runs it again; the connection is gone: they stay as signed', async () => {
    await added()
    await tell(await pushed('work/away', 1))
    const [job] = await queued()
    const back = g.fake.fault({ path: `/repos/${ALPHA}/commits`, status: 503 })
    expect(await work().then(() => 'done', (err: Error) => err.message)).toContain('does not answer')
    back()
    expect((await list()).map(([, s]) => s)).toEqual(['signed'])
    await admin()`update git_installations set suspended_at = now() where org_id = ${g.org.id}`
    await admin()`insert into jobs (id, org_id, kind, payload, run_at, max_attempts, created_at) values (${Bun.randomUUIDv7()}, ${g.org.id}, ${COMMITS_VERIFY_JOB}, ${job!.payload}::jsonb, now(), 6, now())`
    await work()
    expect((await list()).map(([, s]) => s)).toEqual(['signed'])
    await admin()`update git_installations set suspended_at = null where org_id = ${g.org.id}`
  })

  test('what a person signed says something of their key, not of the key of the organisation', async () => {
    await choose('person')
    const orgKey = (await added()).key!
    await link(eddie)
    const own = SigningKeys.parse((await addOwn(eddie)).body).key!
    const shas = await pushed('work/own', 1, { userId: eddie.userId, committer: { name: 'Octo Owner', email: 'owner@octo.test' } })
    await tell(shas, { as: 'person', userId: eddie.userId })
    await work()
    expect((await list()).map(([, s, d]) => [s, d])).toEqual([['unverified', 'unknown_key']])
    expect((await shown()).places[0]!.check).toBeNull()
    const place = async () => ((await call(eddie, 'GET', '/api/v1/me/git-identities')).body.organisations as any[]).find((o) => o.id === g.org.id).places[0]
    expect((await place()).signature).toMatchObject({ result: 'unverified', doubt: 'unknown_key' })
    await dev('signing/octo-owner', { addresses: [], keys: [own.publicKey] })
    g.w.clock.now += 6000
    await tell(await pushed('work/own', 1, { userId: eddie.userId, committer: { name: 'Octo Owner', email: 'owner@octo.test' } }), { as: 'person', userId: eddie.userId })
    await work()
    expect((await place()).signature).toMatchObject({ result: 'verified' })
    expect(orgKey.fingerprint).not.toBe(own.fingerprint)
    await dev('signing/octo-owner', { keys: [] })
  })
})

describe('the switch', () => {
  test('off: no route answers, nothing is signed, and the keys are there again with it', async () => {
    await choose('person')
    const { key } = await added()
    await addOwn(eddie)
    await setFlag(SIGNED_COMMITS_FLAG, false)
    const off: Array<[Person, string, string, unknown?]> = [
      [adam, 'GET', at()], [adam, 'POST', `${at()}/keys`, { replaces: null, account: ACCOUNT }], [adam, 'PATCH', `${at()}/keys/${key!.id}`, { signsNow: true }], [adam, 'DELETE', `${at()}/keys/${key!.id}`],
      [adam, 'POST', `${at()}/check`, { keyId: key!.id, repositoryId }], [eddie, 'POST', OWN, { orgId: g.org.id, replaces: null }],
    ]
    for (const [who, method, path, body] of off) expect([method, path, ...outcomeOf(await call(who, method, path, body))]).toEqual([method, path, 403, 'feature_disabled'])
    expect(await ownOf(eddie)).toBeUndefined()
    expect(await signerOf(textOf())).toEqual([409, 'no_key'])
    await setFlag(SIGNED_COMMITS_FLAG, true)
    expect((await shown()).key).toEqual(key)
    expect(await signerOf(textOf())).toBe(publicOf(key!))
  })
})

test('no private half stood in any answer or line of the log', async () => {
  expect(secrets.length).toBeGreaterThan(5)
  const all = `${answers.join('\n')}\n${g.w.lines.join('\n')}`
  expect(secrets.filter((s) => all.includes(s))).toEqual([])
  expect(all).not.toContain('PRIVATE KEY')
  expect((await g.scan()).found).toEqual([])
})
