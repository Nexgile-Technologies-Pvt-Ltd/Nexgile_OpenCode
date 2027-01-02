/**
 * QAL-1: the code of a repository on GitHub is another one than before, and nobody pushed (or nobody told of the push): the default branch is
 * another one, the repository was taken away and given back, the App was suspended for a while. On PostgreSQL and OPS-01's fake GitHub; the
 * events come in by the webhook, and what follows the code is heard on the Git event bus, as everything that follows it does.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { gitEventBus, type GitEvent } from '../src/modules/git/event-bus.ts'
import { syncInstallation } from '../src/modules/git/github/sync.ts'
import { pushOf } from '../src/modules/git/push.ts'
import { PUSH_FOUND_JOB, registerPushLook } from '../src/modules/git/push-look.ts'
import { READ_AGAIN_JOB, READ_AGAIN_WAIT_MS } from '../src/modules/git/read-again-queue.ts'
import { readAgain, registerReadAgain } from '../src/modules/git/read-again.ts'
import { pushLookDeps } from '../src/specs/repo-sync/hosts.ts'
import { BACKFILL_JOB } from '../src/specs/github/pr-sync.ts'
import { catchUp } from '../src/specs/open-again.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../src/specs/store.ts'
import { githubWorld, type GitHubWorld } from './helpers/github-world.ts'
import { switchOff } from './helpers/switched-off.ts'

setDefaultTimeout(60_000)

let g: GitHubWorld
let installationId: string
let stop: () => void
const heard: GitEvent[] = []
/** The repositories that can be read again, as those who wait for them hear it. */
const back: string[] = []
const IDS = { alpha: 50_001, beta: 50_002, gamma: 50_003 } as const
type Name = keyof typeof IDS

beforeAll(async () => {
  g = await githubWorld({
    withoutLostDeliveries: true,
    jobs: (registry, w) => {
      registerPushLook(registry, () => pushLookDeps(w.deps))
      registerReadAgain(registry, () => pushLookDeps(w.deps), async (_orgId, id) => void back.push(id))
    },
  })
  expect((await g.install(g.members.admin, g.org.id, { installation: 42 })).location).toContain('installed=1')
  installationId = ((await g.w.t.admin`select id from git_installations where org_id = ${g.org.id}`)[0] as { id: string }).id
  await g.until(10_000, async () => (await row('gamma')) !== undefined, 'the first sync')
  await project('alpha')
  await project('gamma')
  stop = gitEventBus.subscribe('test.again', { events: ['push'] }, async (e) => void heard.push(e))
}, 120_000)
afterAll(async () => {
  stop?.()
  await g?.close()
})
beforeEach(async () => {
  await g.w.t.admin`delete from jobs where kind = ${READ_AGAIN_JOB}`
  heard.length = 0
})

interface Row {
  id: string
  fullName: string
  branch: string | null
  headBranch: string | null
  headCommit: string | null
  pushedAt: Date | null
  removedAt: Date | null
}
const row = async (name: Name) => (await g.w.t.admin`
  select id, full_name as "fullName", default_branch as branch, head_branch as "headBranch", head_commit as "headCommit", pushed_at as "pushedAt", removed_at as "removedAt"
  from repositories where org_id = ${g.org.id} and external_id = ${String(IDS[name])}`)[0] as Row
const fixture = (name: Name) => g.fixtures.repositories.find((r) => r.id === IDS[name])!

let n = 0
async function project(name: Name): Promise<string> {
  const who = g.members.owner
  const key = `RA${String.fromCharCode(65 + n++)}`
  const ctx = { audit: g.w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 100 }, now: () => Date.now() }
  const { id } = await g.w.t.db.withOrg(g.org.id, (tx) => createProject(tx, ctx, { userId: who.userId, source: 'person' }, { name: key, key, description: '', visibility: 'private' }), { userId: who.userId })
  const connected = await g.w.call(who, 'POST', `/api/v1/orgs/${g.org.id}/spec-projects/${id}/repositories`, { gitRepositoryId: (await row(name)).id })
  expect([connected.status, connected.text.slice(0, 200)]).toEqual([201, expect.any(String)])
  return id
}

/** An event of GitHub, worked on. */
async function event(name: string, payload: Record<string, unknown>, deliveryId?: string): Promise<string> {
  const sent = await g.webhook(name, { installation: { id: 42, account: { login: 'octo-org' } }, ...payload }, deliveryId ? { deliveryId } : {})
  await g.until(10_000, async () => ['done', 'ignored', 'dead'].includes(((await g.w.t.admin`select status from webhook_deliveries where delivery_id = ${sent.deliveryId}`)[0] as { status: string } | undefined)?.status ?? ''), `${name} is worked on`)
  return sent.deliveryId
}
const about = (name: Name, o: Record<string, unknown> = {}) => {
  const f = fixture(name)
  return { id: f.id, full_name: f.fullName, default_branch: f.defaultBranch, private: f.private, archived: false, html_url: `${g.fake.webUrl}/${f.fullName}`, clone_url: `${g.fake.webUrl}/${f.fullName}.git`, ...o }
}
/** A commit on a branch of the bare repository, without a word to anybody. */
function commit(name: Name, branch: string, from?: string): string {
  const cwd = g.fake.state.gitDir(fixture(name).fullName)
  const git = (...args: string[]) => {
    const r = spawnSync('git', ['-c', 'user.name=Octo', '-c', 'user.email=owner@octo.test', ...args], { cwd, encoding: 'utf8' })
    if (r.status !== 0) throw new Error(r.stderr)
    return r.stdout.trim()
  }
  const parent = git('rev-parse', `refs/heads/${from ?? branch}`)
  const sha = git('commit-tree', `${parent}^{tree}`, '-p', parent, '-m', `More ${Bun.randomUUIDv7()}`)
  git('update-ref', `refs/heads/${branch}`, sha)
  return sha
}
const pushed = (name: Name, branch: string, after: string, at: number) => event('push', { ref: `refs/heads/${branch}`, before: 'a'.repeat(40), after, commits: [], repository: { ...about(name), pushed_at: at } })
/** The questions that wait, by repository. */
const waiting = async () => (await g.w.t.admin`select payload ->> 'repository_id' as id, extract(epoch from run_at - created_at)::int as seconds from jobs where kind = ${READ_AGAIN_JOB} and org_id = ${g.org.id} and status = 'queued' order by 1`) as Array<{ id: string; seconds: number }>
const look = async (name: Name) => readAgain(pushLookDeps(g.w.deps), g.w.t.db, g.org.id, (await row(name)).id, () => new Date(g.w.clock.now))
const foundDone = () => g.until(10_000, async () => ((await g.w.t.admin`select count(*)::int as n from jobs where kind = ${PUSH_FOUND_JOB} and status in ('queued', 'running', 'failed')`)[0] as { n: number }).n === 0, 'what was found is told')
const told = () => heard.map((e) => ({ repository: e.repositoryId, ...pushOf(e)! })).map(({ repository, branch, before, after, again = false, defaultBranch }) => ({ repository, branch, before, after, again, defaultBranch }))

const NOW = Math.floor(Date.now() / 1000)

describe('the default branch is another one', () => {
  test('GitHub says so: the new branch is read in two minutes, and told as no push of anybody', async () => {
    const { id } = await row('alpha')
    const main = commit('alpha', 'main')
    await pushed('alpha', 'main', main, NOW)
    expect(await row('alpha')).toMatchObject({ headBranch: 'main', headCommit: main })
    expect(told()).toEqual([{ repository: id, branch: 'main', before: 'a'.repeat(40), after: main, again: false, defaultBranch: 'main' }])
    heard.length = 0

    const next = commit('alpha', 'next', 'main')
    fixture('alpha').defaultBranch = 'next'
    await event('repository', { action: 'edited', changes: { default_branch: { from: 'main' } }, repository: about('alpha') })
    const jobs = await waiting()
    expect(jobs.map((j) => j.id)).toEqual([id])
    expect(Math.abs(jobs[0]!.seconds - READ_AGAIN_WAIT_MS / 1000)).toBeLessThan(10)
    expect(await look('alpha')).toBe('moved')
    await foundDone()
    expect(told()).toEqual([{ repository: id, branch: 'next', before: main, after: next, again: true, defaultBranch: 'next' }])
    expect(await row('alpha')).toMatchObject({ branch: 'next', headBranch: 'next', headCommit: next })
    // asked once more, nothing is new
    expect(await look('alpha')).toBe('same')
  })

  test('the branch only got another name: nothing is read twice', async () => {
    const { headCommit } = await row('alpha')
    const cwd = g.fake.state.gitDir('octo-org/alpha')
    spawnSync('git', ['update-ref', 'refs/heads/trunk', headCommit!], { cwd })
    fixture('alpha').defaultBranch = 'trunk'
    await event('repository', { action: 'edited', changes: { default_branch: { from: 'next' } }, repository: about('alpha') })
    expect((await waiting()).length).toBe(1)
    expect(await look('alpha')).toBe('same')
    await foundDone()
    expect(told()).toEqual([])
    expect(await row('alpha')).toMatchObject({ headBranch: 'trunk', headCommit })
  })

  test('the message got lost: the next list of the repositories says it; another event without a new branch asks for nothing', async () => {
    fixture('alpha').defaultBranch = 'main'
    await syncInstallation(g.w.deps.git, g.org.id, installationId, 'schedule')
    expect((await waiting()).map((j) => j.id)).toEqual([(await row('alpha')).id])
    await g.w.t.admin`delete from jobs where kind = ${READ_AGAIN_JOB}`
    await event('repository', { action: 'publicized', repository: about('alpha', { private: false }) })
    await syncInstallation(g.w.deps.git, g.org.id, installationId, 'schedule')
    expect(await waiting()).toEqual([])
    expect(await look('alpha')).toBe('moved')
    await foundDone()
  })

  test('a repository that nobody uses is not asked for', async () => {
    fixture('beta').defaultBranch = 'main'
    await event('repository', { action: 'edited', repository: about('beta', { default_branch: 'other' }) })
    expect((await row('beta')).branch).toBe('other')
    expect(await waiting()).toEqual([])
    await syncInstallation(g.w.deps.git, g.org.id, installationId, 'schedule')
  })
})

describe('a while without a word', () => {
  test('taken away and given back: what was pushed meanwhile is read, also where no push was known before', async () => {
    const { id, headCommit } = await row('gamma')
    expect(headCommit).toBeNull()
    const at = g.fixtures.installations.find((i) => i.id === 42)!
    const all = [...at.repositories]
    const short = [{ id: IDS.gamma, name: 'gamma', full_name: 'octo-org/gamma', private: true }]
    at.repositories = all.filter((r) => r !== 'octo-org/gamma')
    await event('installation_repositories', { action: 'removed', repository_selection: 'selected', repositories_added: [], repositories_removed: short })
    expect((await row('gamma')).removedAt).not.toBeNull()
    expect(await look('gamma')).toBe('gone')
    const later = commit('gamma', 'trunk')
    at.repositories = all
    await event('installation_repositories', { action: 'added', repository_selection: 'selected', repositories_added: short, repositories_removed: [] })
    // the short message has no branch: the one that was known stays until the list is read
    expect((await row('gamma')).branch).toBe('trunk')
    expect((await waiting()).map((j) => j.id)).toEqual([id])
    expect(await look('gamma')).toBe('moved')
    await foundDone()
    expect(told()).toEqual([{ repository: id, branch: 'trunk', before: null, after: later, again: true, defaultBranch: 'trunk' }])
    // the job does the same, and says that the repository is back: its pull requests that were Not reachable are read (specs/github/pr-sync.ts)
    await g.w.t.admin`update jobs set run_at = now() where kind = ${READ_AGAIN_JOB}`
    await g.until(20_000, async () => back.length > 0, 'the job ran')
    expect(back).toEqual([id])
    // GitHub tells of that push after all: it was told already
    heard.length = 0
    await pushed('gamma', 'trunk', later, NOW + 5)
    expect(told()).toEqual([])
    // and the next one is a push as every other, also when a person has GitHub send it once more under another id
    const more = commit('gamma', 'trunk')
    await pushed('gamma', 'trunk', more, NOW + 10)
    await pushed('gamma', 'trunk', more, NOW + 10)
    expect(told().map((t) => [t.after, t.again])).toEqual([[more, false], [more, false]])
  })

  test('the App was suspended for a while: the list is read at once, and a later push than the one we know of is found', async () => {
    const before = (await row('gamma')).headCommit
    await event('installation', { action: 'suspend', installation: { id: 42, suspended_at: new Date().toISOString(), account: { login: 'octo-org' } } })
    expect(await look('gamma')).toBe('gone')
    const missed = commit('gamma', 'trunk')
    fixture('gamma').pushedAt = new Date((NOW + 60) * 1000).toISOString()
    await event('installation', { action: 'unsuspend', installation: { id: 42, suspended_at: null, account: { login: 'octo-org' } } })
    await g.until(10_000, async () => (await waiting()).length > 0, 'the list was read')
    expect((await waiting()).map((j) => j.id)).toContain((await row('gamma')).id)
    expect(await look('gamma')).toBe('moved')
    await foundDone()
    // on the same branch: a push that nobody told of, with the commit before it
    expect(told().filter((t) => t.branch === 'trunk')).toEqual([{ repository: (await row('gamma')).id, branch: 'trunk', before, after: missed, again: false, defaultBranch: 'trunk' }])
  })

  test('#2546: a project that was closed for a while: its code is read again although nothing is new to us; once it is closed again nothing is asked for', async () => {
    // read, and nothing new since
    await look('gamma')
    await foundDone()
    heard.length = 0
    expect(await look('gamma')).toBe('same')
    const { id, headCommit } = await row('gamma')
    const { db, admin } = g.w.t
    const [{ projectId }] = (await admin`select project_id as "projectId" from spec_project_repositories where git_repository_id = ${id}`) as [{ projectId: string }]
    const at = new Date(g.w.clock.now)
    const open = await switchOff(admin, g.org.id, projectId)
    const ask = () => db.withOrg(g.org.id, (tx) => catchUp(db, tx, projectId, at))
    await ask()
    expect(await waiting()).toEqual([])
    await open()
    // asked for twice and counted before the worker can take it
    const asked = await db.withOrg(g.org.id, async (tx) => {
      await catchUp(db, tx, projectId, at)
      await catchUp(db, tx, projectId, at)
      return tx.sql<{ id: string; seconds: number }>`select payload ->> 'repository_id' as id, extract(epoch from run_at - created_at)::int as seconds from jobs where kind = ${READ_AGAIN_JOB} and org_id = ${g.org.id} and status = 'queued'`
    })
    expect([...asked]).toEqual([{ id, seconds: 0 }])
    expect(await admin`select 1 from jobs where kind = ${BACKFILL_JOB} and payload->>'repositoryId' = ${id}`).toHaveLength(2)
    await g.until(20_000, async () => heard.length > 0, 'the job ran')
    await foundDone()
    expect(told()).toEqual([{ repository: id, branch: 'trunk', before: null, after: headCommit, again: true, defaultBranch: 'trunk' }])
    expect((await row('gamma')).headCommit).toBe(headCommit)
  })

  test('a push that comes late, after a newer one, leaves the newer head', async () => {
    const newer = commit('alpha', 'main')
    await pushed('alpha', 'main', newer, NOW + 200)
    await pushed('alpha', 'main', 'c'.repeat(40), NOW + 100)
    expect((await row('alpha')).headCommit).toBe(newer)
    expect(told().map((t) => t.after)).toEqual([newer, 'c'.repeat(40)])
  })

  test('the branch is not there, or GitHub does not answer: nothing is made up, and it is tried again', async () => {
    const { headCommit } = await row('alpha')
    await g.w.t.admin`update repositories set default_branch = 'nowhere' where id = ${(await row('alpha')).id}`
    expect(await look('alpha')).toBe('gone')
    await g.w.t.admin`update repositories set default_branch = 'main' where id = ${(await row('alpha')).id}`
    const stopFault = g.fake.fault({ path: /\/repos\//, status: 502 })
    expect(await look('alpha').catch((e: unknown) => (e as Error).name)).toBe('GitHubRequestError')
    stopFault()
    g.fake.fault({ path: /\/repos\//, status: 429, times: 1, headers: { 'retry-after': '60' } })
    expect(await look('alpha').catch((e: unknown) => (e as Error).name)).toBe('RetryJobAt')
    expect((await row('alpha')).headCommit).toBe(headCommit)
    await foundDone()
    expect(told()).toEqual([])
  })

  test('nobody has the project any more: it is not asked for', async () => {
    await g.w.t.admin`update spec_projects set archived_at = now() where org_id = ${g.org.id}`
    await event('repository', { action: 'edited', repository: about('alpha', { default_branch: 'other' }) })
    expect(await waiting()).toEqual([])
  })
})
