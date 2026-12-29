/**
 * QAL-2 on PostgreSQL and OPS-01's fake GitHub: who hears that a repository of their projects cannot be read any more. GitHub's events come
 * in by its webhook and run through the jobs of the worker, as in the running service:
 *
 * - the repository is taken from the app, deleted on GitHub, the app is suspended or uninstalled, or the connection is removed in Nexgile;
 * - one notice for each Owner and Admin of the projects, however many projects and repositories; who may give the access again is told so;
 * - nobody else, not who did it in Nexgile, nothing about a project that is archived, and nothing about a repository that no project uses;
 * - nothing when the access is back within ten minutes, and a second notice when it ends a second time.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { githubWorld, type GitHubWorld } from '../../../../test/helpers/github-world.ts'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { createSpecsNotifier } from '../../../notifications/producers.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { followUnread, registerUnreadNotice, TELL_UNREAD_JOB, tellOfUnread, WAIT_MS } from '../unread-notice.ts'

setDefaultTimeout(60_000)

let g: GitHubWorld
let stop: () => void
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'lead' | 'editor' | 'viewer', Person>
const REPOSITORY = { alpha: 50_001, beta: 50_002, gamma: 50_003 } as const
type Repository = keyof typeof REPOSITORY
const NAMES = Object.keys(REPOSITORY) as Repository[]
const org = () => `/api/v1/orgs/${g.org.id}`

beforeAll(async () => {
  g = await githubWorld({ jobs: (registry, w) => registerUnreadNotice(registry, () => ({ db: w.t.db, notifier: createSpecsNotifier(w.deps.notifier), logger: w.deps.logger })) })
  const { git } = g.w.deps
  const follow = () => followUnread({ bus: git.bus, db: g.w.t.db, queue: git.queue, now: () => Date.now() })
  // a second start takes the place of the first one
  follow()
  stop = follow()
  sctx = { audit: g.w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => Date.now() }
  Object.assign(P, { owner: g.members.owner, admin: g.members.admin, editor: g.members.editor, viewer: g.members.viewer })
  P.lead = await g.w.signIn(`unread-lead-${Date.now().toString(36)}@octo.test`)
  await addMember(g.w, g.org.id, P.lead, 'editor')
  await giveBack()
}, 120_000)

afterAll(async () => {
  stop?.()
  await g?.close()
}, 60_000)

beforeEach(async () => {
  await g.w.t.admin`update spec_projects set archived_at = now() where org_id = ${g.org.id} and archived_at is null`
  await giveBack()
  await g.w.t.admin`delete from jobs where kind = ${TELL_UNREAD_JOB}`
  await g.w.t.admin`delete from notifications where type = 'specs.repositories.unread'`
  await g.w.t.admin`delete from email_outbox where template = 'specs.repositories.unread'`
})

// ── helpers ─────────────────────────────────────────────────────────────────

const readable = async () => ((await g.w.t.admin`
  select count(*)::int as n from repositories r join git_installations i on i.id = r.installation_id
  where r.org_id = ${g.org.id} and r.removed_at is null and i.removed_at is null and i.suspended_at is null`)[0] as { n: number }).n

/** The app is installed again with its three repositories. */
async function giveBack(): Promise<void> {
  g.fixtures.installations.find((i) => i.id === 42)!.repositories = NAMES.map((n) => `octo-org/${n}`)
  await event('installation', 'unsuspend', { suspended_at: null })
  await event('installation_repositories', 'added', {}, { repository_selection: 'selected', repositories_added: NAMES.map(short), repositories_removed: [] })
  if ((await readable()) === NAMES.length) return
  g.w.clock.now += 1000
  const { location } = await g.install(g.members.admin, g.org.id, { installation: 42 })
  expect(location).toContain('installed=1')
  await g.until(10_000, async () => (await readable()) === NAMES.length, 'the repositories are back')
}

/** An event of GitHub, worked on. */
async function event(name: string, action: string, installation: object = {}, more: object = {}): Promise<void> {
  // each event at a moment of its own
  g.w.clock.now += 1000
  const { deliveryId, status } = await g.webhook(name, { action, installation: { id: 42, account: { login: 'octo-org' }, ...installation }, ...more })
  expect(status).toBe(202)
  await g.until(10_000, async () => {
    const [row] = (await g.w.t.admin`select status from webhook_deliveries where delivery_id = ${deliveryId}`) as Array<{ status: string }>
    return row !== undefined && ['done', 'ignored', 'dead'].includes(row.status)
  }, `${name} ${action} is worked on`)
  await hooksDone()
}
const hooksDone = () => g.until(10_000, async () => ((await g.w.t.admin`select count(*)::int as n from jobs where kind in ('git.repositories.removed', 'github.webhook') and status in ('queued', 'running', 'failed')`)[0] as { n: number }).n === 0, 'the hooks ran')

const short = (name: Repository) => ({ id: REPOSITORY[name], name, full_name: `octo-org/${name}`, private: true })
const takeAway = async (...names: Repository[]) => {
  g.fixtures.installations.find((i) => i.id === 42)!.repositories = NAMES.filter((n) => !names.includes(n)).map((n) => `octo-org/${n}`)
  await event('installation_repositories', 'removed', {}, { repository_selection: 'selected', repositories_added: [], repositories_removed: names.map(short) })
}

let n = 0
/** A project of `lead`'s with these repositories. */
async function project(...names: Repository[]): Promise<{ id: string; key: string }> {
  const actor = { userId: P.lead.userId, source: 'person' as const }
  const key = `UN${String.fromCharCode(65 + Math.floor(n / 26))}${String.fromCharCode(65 + (n++ % 26))}`
  const id = await g.w.t.db.withOrg(g.org.id, async (tx) => {
    const made = await createProject(tx, sctx, actor, { name: `Unread ${key}`, key, description: 'QAL-2', visibility: 'private' })
    for (const role of ['editor', 'viewer'] as const) await putMember(tx, sctx, actor, made.id, P[role].userId, role)
    return made.id
  }, { userId: P.lead.userId })
  for (const name of names) {
    const [row] = (await g.w.t.admin`select id from repositories where org_id = ${g.org.id} and external_id = ${String(REPOSITORY[name])}`) as Array<{ id: string }>
    const connected = await g.w.call(P.owner, 'POST', `${org()}/spec-projects/${id}/repositories`, { gitRepositoryId: row!.id })
    expect([connected.status, connected.text.slice(0, 200)]).toEqual([201, expect.any(String)])
  }
  return { id, key }
}

const waiting = async () => (await g.w.t.admin`select run_at as "runAt", created_at as "createdAt" from jobs where kind = ${TELL_UNREAD_JOB} and status in ('queued', 'failed') order by created_at`) as Array<{ runAt: Date; createdAt: Date }>
/** Ten minutes later. */
async function later(): Promise<void> {
  await g.dueNow([TELL_UNREAD_JOB])
  await g.until(10_000, async () => ((await g.w.t.admin`select count(*)::int as n from jobs where kind = ${TELL_UNREAD_JOB} and status <> 'done'`)[0] as { n: number }).n === 0, 'the notice is sent')
}
const nameOf = (userId: string) => (Object.entries(P).find(([, p]) => p.userId === userId)?.[0] ?? 'somebody else')
/** Who was told what, by name. */
async function told(): Promise<Record<string, Record<string, unknown>>> {
  const rows = (await g.w.t.admin`select user_id::text as "userId", payload from notifications where type = 'specs.repositories.unread' order by created_at`) as Array<{ userId: string; payload: Record<string, unknown> }>
  const out: Record<string, Record<string, unknown>> = {}
  for (const { userId, payload } of rows) {
    expect(out[nameOf(userId)]).toBeUndefined()
    out[nameOf(userId)] = payload
  }
  return out
}
const emails = async () => (await g.w.t.admin`select to_address as "to" from email_outbox where template = 'specs.repositories.unread'`).length

// ── tests ───────────────────────────────────────────────────────────────────

describe('a repository cannot be read any more', () => {
  test('taken from the app: the Owners and Admins of its projects hear it once, ten minutes later, with how many projects', async () => {
    const first = await project('alpha', 'gamma')
    await project('alpha')
    await project('beta')
    await takeAway('alpha')
    const [job, ...more] = await waiting()
    expect(more).toEqual([])
    expect(job!.runAt.getTime() - job!.createdAt.getTime()).toBeGreaterThan(WAIT_MS - 30_000)
    expect(await told()).toEqual({})

    await later()
    const payload = { projectId: first.id, projectKey: first.key, repositories: 1, why: 'removed', elsewhere: 1 }
    expect(await told()).toEqual({
      owner: { ...payload, mayRepair: true },
      admin: { ...payload, mayRepair: true },
      // the project's Owner has no say over the Git connection of the organisation
      lead: { ...payload, mayRepair: false },
    })
    expect(await emails()).toBe(3)
    // nothing of what the repository is called
    expect(JSON.stringify(await told())).not.toContain('octo-org')

    // the job a second time
    const [ended] = (await g.w.t.admin`select installation_id as "installationId", removed_at as since from repositories where org_id = ${g.org.id} and external_id = '50001'`) as Array<{ installationId: string; since: Date }>
    await tellOfUnread({ db: g.w.t.db, notifier: createSpecsNotifier(g.w.deps.notifier), logger: g.w.deps.logger }, g.org.id, ended!)
    expect(Object.keys(await told())).toHaveLength(3)
    expect(await emails()).toBe(3)
  })

  test('given back within ten minutes: nobody hears of it', async () => {
    await project('alpha')
    await takeAway('alpha')
    await giveBack()
    expect(await waiting()).toHaveLength(1)
    await later()
    expect(await told()).toEqual({})
  })

  test('taken away, given back, taken away again: told once for each time', async () => {
    await project('beta')
    await takeAway('beta')
    await later()
    expect(Object.keys(await told()).sort()).toEqual(['admin', 'lead', 'owner'])
    await g.w.t.admin`delete from notifications where type = 'specs.repositories.unread'`
    await giveBack()
    await takeAway('beta')
    await later()
    expect(Object.keys(await told()).sort()).toEqual(['admin', 'lead', 'owner'])
  })

  test('the app is suspended: one notice with all its repositories; not after it was allowed again, and not twice', async () => {
    const both = await project('alpha', 'beta')
    await event('installation', 'suspend', { suspended_at: new Date().toISOString() })
    expect(await waiting()).toHaveLength(1)
    await event('installation', 'suspend', { suspended_at: new Date(Date.now() + 1000).toISOString() })
    expect(await waiting()).toHaveLength(1)
    await later()
    expect((await told()).lead).toEqual({ projectId: both.id, projectKey: both.key, repositories: 2, why: 'suspended', mayRepair: false })

    await g.w.t.admin`delete from notifications where type = 'specs.repositories.unread'`
    await giveBack()
    await event('installation', 'suspend', { suspended_at: new Date(Date.now() + 5000).toISOString() })
    await giveBack()
    await later()
    expect(await told()).toEqual({})
  })

  test('uninstalled on GitHub, and a repository deleted there', async () => {
    const all = await project('alpha', 'beta', 'gamma')
    await event('repository', 'deleted', {}, { repository: { ...short('gamma'), html_url: 'https://github.test/octo-org/gamma', clone_url: 'https://github.test/octo-org/gamma.git' } })
    await later()
    expect((await told()).owner).toEqual({ projectId: all.id, projectKey: all.key, repositories: 1, why: 'removed', mayRepair: true })
    await g.w.t.admin`delete from notifications where type = 'specs.repositories.unread'`
    // the one that was gone before is not counted a second time
    await event('installation', 'deleted')
    await later()
    expect((await told()).owner).toMatchObject({ repositories: 2, why: 'removed' })
  })

  test('removed in Nexgile: everybody but who did it', async () => {
    await project('alpha')
    const [app] = (await g.w.t.admin`select id, account_login as login from git_installations where org_id = ${g.org.id} and removed_at is null`) as Array<{ id: string; login: string }>
    g.w.clock.now += 1000
    const gone = await g.w.call(P.admin, 'DELETE', `${org()}/git/installations/${app!.id}`, { confirm: app!.login })
    expect([gone.status, gone.text.slice(0, 200)]).toEqual([expect.any(Number), expect.any(String)])
    expect(gone.status).toBeLessThan(300)
    await hooksDone()
    await later()
    expect(Object.keys(await told()).sort()).toEqual(['lead', 'owner'])
  })

  test('nothing about a repository that no project uses, nor to people of an archived project', async () => {
    await project('beta')
    await takeAway('alpha')
    await later()
    const old = await project('gamma')
    await g.w.t.admin`update spec_projects set archived_at = now() where id = ${old.id}`
    await takeAway('gamma', 'alpha')
    await later()
    expect(await told()).toEqual({})
  })

  test('another event of the app says nothing', async () => {
    await project('alpha')
    await event('installation', 'new_permissions_accepted', { permissions: { contents: 'write' } })
    expect(await waiting()).toEqual([])
  })
})
