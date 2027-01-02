/**
 * LST (#2305): the main branch of a repository got another name at its host. Who finds out, when the host is asked whether the earlier branch is gone, and that nothing follows as
 * long as it is there. On PostgreSQL and OPS-01's fake GitHub; the events come in by the webhook. What the parts do with it is tested beside them.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { RetryJobAt } from '../src/jobs/registry.ts'
import type { GitEvent } from '../src/modules/git/event-bus.ts'
import { syncInstallation } from '../src/modules/git/github/sync.ts'
import { LOOKS_MS, MAIN_BRANCH_JOB } from '../src/modules/git/main-branch-queue.ts'
import { deletedMainBranch, followMainBranch, registerMainBranch, type FollowsMainBranch, type MainBranchParts, type MainBranchRenamed } from '../src/modules/git/main-branch.ts'
import { keepPushReported } from '../src/modules/git/repository-heads.ts'
import { pushLookDeps } from '../src/specs/repo-sync/hosts.ts'
import { githubWorld, type GitHubWorld } from './helpers/github-world.ts'

setDefaultTimeout(60_000)

let g: GitHubWorld
let installationId: string
/** What the one part was asked for. */
const followed: Array<Pick<MainBranchRenamed, 'from' | 'to'> & { repository: string }> = []
const ALPHA = 50_001
/** One part that says what it was asked for, and four that have nothing. */
const none: FollowsMainBranch = async () => 0
const parts: MainBranchParts = {
  automations: none, task_starts: none, searches: none, findings: none,
  reviews: async (_tx, { repositoryId, from, to }) => {
    followed.push({ repository: repositoryId, from, to })
    return 1
  },
}
const logged = async () =>
  [...(await g.w.t.admin`select target_id as repository, actor_type as actor, details from audit_events where org_id = ${g.org.id} and action = 'git.main_branch_followed' order by occurred_at, id`)] as Array<{ repository: string; actor: string; details: Record<string, unknown> }>

beforeAll(async () => {
  g = await githubWorld({
    withoutLostDeliveries: true,
    jobs: (registry, w) =>
      registerMainBranch(registry, () => ({ ...pushLookDeps(w.deps), audit: w.deps.auditSink }), parts),
  })
  expect((await g.install(g.members.admin, g.org.id, { installation: 42 })).location).toContain('installed=1')
  installationId = ((await g.w.t.admin`select id from git_installations where org_id = ${g.org.id}`)[0] as { id: string }).id
  await g.until(10_000, async () => (await row()) !== undefined, 'the first sync')
}, 120_000)
afterAll(async () => {
  await g?.close()
})

const row = async () =>
  (await g.w.t.admin`select id, default_branch as branch, earlier_branch as earlier, earlier_branch_until as until from repositories where org_id = ${g.org.id} and external_id = ${String(ALPHA)}`)[0] as
    { id: string; branch: string; earlier: string | null; until: Date | null }
const fixture = () => g.fixtures.repositories.find((r) => r.id === ALPHA)!
function git(...args: string[]): string {
  const r = spawnSync('git', args, { cwd: g.fake.state.gitDir(fixture().fullName), encoding: 'utf8' })
  if (r.status !== 0) throw new Error(r.stderr)
  return r.stdout.trim()
}
const branch = (name: string, from: string) => git('update-ref', `refs/heads/${name}`, git('rev-parse', `refs/heads/${from}`))
const gone = (name: string) => git('update-ref', '-d', `refs/heads/${name}`)
/** GitHub tells that the default branch is another one. */
async function edited(to: string): Promise<void> {
  const f = fixture()
  f.defaultBranch = to
  const repository = { id: f.id, full_name: f.fullName, default_branch: to, private: f.private, archived: false, html_url: `${g.fake.webUrl}/${f.fullName}`, clone_url: `${g.fake.webUrl}/${f.fullName}.git` }
  const { deliveryId } = await g.webhook('repository', { installation: { id: 42, account: { login: 'octo-org' } }, action: 'edited', repository })
  await g.until(10_000, async () => ((await g.w.t.admin`select status from webhook_deliveries where delivery_id = ${deliveryId}`)[0] as { status: string } | undefined)?.status === 'done', 'the message is worked on')
}
interface Job { branch: string; look: number; status: string; minutes: number }
const jobs = async () =>
  [...(await g.w.t.admin`select payload ->> 'branch' as branch, (payload ->> 'look')::int as look, status, round(extract(epoch from run_at - (payload ->> 'since')::timestamptz) / 60)::int as minutes from jobs where kind = ${MAIN_BRANCH_JOB} order by created_at, id`)] as Job[]
/** The next look, now. */
const due = () => g.w.t.admin`update jobs set run_at = now() where kind = ${MAIN_BRANCH_JOB} and status = 'queued'`

beforeEach(async () => {
  await g.w.t.admin`delete from jobs where kind = ${MAIN_BRANCH_JOB}`
  await g.w.t.admin`update repositories set default_branch = 'main', earlier_branch = null, earlier_branch_until = null where id = ${(await row()).id}`
  fixture().defaultBranch = 'main'
  followed.length = 0
})

describe('the main branch got another name', () => {
  test('GitHub renames in one step: everything follows at once, and once', async () => {
    const { id } = await row()
    branch('trunk', 'main')
    gone('main')
    await edited('trunk')
    await g.until(10_000, async () => followed.length > 0, 'the parts follow')
    expect(followed).toEqual([{ repository: id, from: 'main', to: 'trunk' }])
    expect(await row()).toMatchObject({ branch: 'trunk', earlier: 'main', until: expect.any(Date) })
    await g.until(10_000, async () => (await logged()).length > 0, 'the audit log has it')
    expect(await logged()).toEqual([{ repository: id, actor: 'system', details: { from: 'main', to: 'trunk', reviews: 1, automations: 0, task_starts: 0, searches: 0, findings: 0 } }])
    // the same message again, and the list that says the same
    await edited('trunk')
    await syncInstallation(g.w.deps.git, g.org.id, installationId, 'schedule')
    await Bun.sleep(300)
    expect([followed.length, (await jobs()).filter((j) => j.status === 'queued')]).toEqual([1, []])
    branch('main', 'trunk')
    gone('trunk')
  })

  test('another branch took its place, and the earlier one is there: nothing follows, it is asked for some times within a day, and then no more', async () => {
    branch('next', 'main')
    await edited('next')
    for (let look = 1; look < LOOKS_MS.length; look++) {
      await g.until(10_000, async () => (await jobs()).some((j) => j.look === look), `look ${look}`)
      expect((await jobs()).filter((j) => j.look === look)).toMatchObject([{ branch: 'main', status: 'queued', minutes: LOOKS_MS[look]! / 60_000 }])
      await due()
    }
    await g.until(10_000, async () => (await jobs()).every((j) => j.status !== 'queued' && j.status !== 'running'), 'the last look')
    expect([(await jobs()).length, followed]).toEqual([LOOKS_MS.length, []])
    gone('next')
  })

  test('somebody made the new branch, chose it, and deleted the earlier one later: the next look finds it; the list told it, not a message', async () => {
    branch('trunk', 'main')
    fixture().defaultBranch = 'trunk'
    await syncInstallation(g.w.deps.git, g.org.id, installationId, 'schedule')
    await g.until(10_000, async () => (await jobs()).some((j) => j.look === 1), 'the first look')
    expect([followed, (await row()).earlier]).toEqual([[], 'main'])
    gone('main')
    await due()
    await g.until(10_000, async () => followed.length > 0, 'the parts follow')
    expect(followed).toMatchObject([{ from: 'main', to: 'trunk' }])
    branch('main', 'trunk')
    gone('trunk')
  })

  test('two names in a row: both earlier ones lead to the branch of now, in any order', async () => {
    branch('end', 'main')
    gone('main')
    const { id } = await row()
    await g.w.t.admin`update repositories set default_branch = 'end' where id = ${id}`
    const deps = { ...pushLookDeps(g.w.deps), audit: g.w.deps.auditSink, db: g.w.t.db, now: () => new Date(), follow: parts }
    for (const earlier of ['middle', 'main']) expect((await followMainBranch(deps, g.org.id, { id, branch: earlier })).result).toBe('followed')
    expect(followed.map((f) => [f.from, f.to])).toEqual([['middle', 'end'], ['main', 'end']])
    // and back again: the job of the change before has nothing to do
    expect((await followMainBranch(deps, g.org.id, { id, branch: 'end' })).result).toBe('same')
    branch('main', 'end')
    gone('end')
  })
})

describe('what a host says', () => {
  const ask = async (over: Partial<Parameters<typeof followMainBranch>[0]>) => {
    const { id } = await row()
    await g.w.t.admin`update repositories set default_branch = 'trunk' where id = ${id}`
    return followMainBranch({ ...pushLookDeps(g.w.deps), audit: g.w.deps.auditSink, db: g.w.t.db, now: () => new Date(1_800_000_000_000), follow: parts, ...over }, g.org.id, { id, branch: 'main' })
  }

  test('it knows neither of them, it is closed to us, or it is switched off: nothing follows on a guess', async () => {
    expect((await ask({ headOf: async () => null })).result).toBe('unknown')
    expect((await ask({ headOf: async () => Promise.reject(new Error('closed')), failureOf: () => 'refused' })).result).toBe('unknown')
    expect((await ask({ headOf: async () => 'a'.repeat(40), enabled: () => false })).result).toBe('unknown')
    expect(followed).toEqual([])
  })

  test('too many requests: it waits as long as the others; no answer: the job is tried again', async () => {
    const limited = ask({ headOf: async () => Promise.reject(new Error('later')), failureOf: () => 'limited' })
    await expect(limited).rejects.toBeInstanceOf(RetryJobAt)
    await expect(ask({ headOf: async () => Promise.reject(new Error('502')), failureOf: () => 'not_now' })).rejects.toThrow('502')
    expect(followed).toEqual([])
  })

  test('the default branch is another one again before the parts follow: they do not', async () => {
    const { id } = await row()
    const headOf = async (_org: string, _repo: unknown, name: string) => {
      if (name === 'main') await g.w.t.admin`update repositories set default_branch = 'other' where id = ${id}`
      return name === 'main' ? null : 'a'.repeat(40)
    }
    expect(await ask({ headOf })).toEqual({ result: 'followed', counts: { reviews: 0, automations: 0, task_starts: 0, searches: 0, findings: 0 } })
    expect(followed).toEqual([])
  })
})

describe('the messages of the other hosts', () => {
  const report = async (name: string | null, at = new Date()) => {
    const { id } = await row()
    return g.w.t.db.withOrg(g.org.id, (tx) => keepPushReported(tx, id, at, name))
  }
  const deletion = async (name: string, deliveryId: string): Promise<GitEvent> => ({
    provider: 'github', orgId: g.org.id, repositoryId: (await row()).id, event: 'push', action: null, deliveryId,
    payload: { ref: `refs/heads/${name}`, before: 'a'.repeat(40), after: '0'.repeat(40), deleted: true, created: false, forced: false, commits: [], repository: { default_branch: 'trunk' } },
  })

  test('a push names another default branch: the earlier one is kept and asked for; a push that names none changes nothing', async () => {
    expect(await report(null)).toBe(false)
    expect([(await row()).earlier, await jobs()]).toEqual([null, []])
    expect(await report('trunk')).toBe(true)
    expect(await row()).toMatchObject({ branch: 'trunk', earlier: 'main' })
    expect((await jobs()).map((j) => [j.branch, j.look])[0]).toEqual(['main', 0])
    expect(await report('trunk')).toBe(false)
    expect((await row()).earlier).toBe('main')
  })

  test('the earlier one is deleted weeks later: it is asked for once more; any other branch is not, and not a main branch of long ago', async () => {
    const { id } = await row()
    const now = Date.now()
    await g.w.t.admin`update repositories set default_branch = 'trunk', earlier_branch = 'main', earlier_branch_until = ${new Date(now - 20 * 86_400_000)} where id = ${id}`
    const told = async (name: string, delivery: string, at = now) => deletedMainBranch({ db: g.w.t.db, now: () => at }, await deletion(name, delivery))
    await told('feature/x', 'd-1')
    await told('trunk', 'd-2')
    await told('main', 'd-3', now + 11 * 86_400_000)
    expect(await jobs()).toEqual([])
    await told('main', 'd-4')
    await told('main', 'd-4')
    expect((await jobs()).map((j) => [j.branch, j.look])).toEqual([['main', LOOKS_MS.length]])
  })
})
