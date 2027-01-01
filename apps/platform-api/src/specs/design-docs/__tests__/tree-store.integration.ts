/**
 * RPO-2.1 on PostgreSQL: the file lists of repositories whose host gives them in pages (tree-store.ts), with a host in
 * memory that counts every page and comparison it is asked for (paged-host.ts).
 *
 * - 30,000 files are read once: 20 pages by the first caller, the rest by the job, nothing again after a restart.
 * - A rate limit, a host that is busy and a worker that dies go on from what was saved; two readers read no page twice.
 * - The next commit's list comes from one comparison; a comparison the host cut or could not make is never used.
 * - What cannot be read is not asked for again at once, and the documents' checks are told.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { RetryJobAt } from '../../../jobs/registry.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import type { RepoRef } from '../../repo-sync/git-host.ts'
import { GitLabHostRateLimitError, GitLabHostRequestError, GitLabScopeError } from '../../repo-sync/gitlab-host-client.ts'
import { connectedRepository, type ConnectedRepository } from '../../repo-sync/store.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, disconnectRepository, type SpecsContext } from '../../store.ts'
import { defaultBranchTree } from '../link-check.ts'
import { TreeCache } from '../tree-cache.ts'
import { forgetTrees, loadTree, readyCommit, runTreeRead, TREE_READ_JOB, TreeFailedError, TreeReadingError, type TreeReadJobDeps, type TreeStoreEnv } from '../tree-store.ts'
import { PagedHost } from './paged-host.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let A = ''
let owner: Person
let sctx: SpecsContext
let installation = ''
let n = 0
const log = createCapturingLogger({ env: 'test', version: 'test' })

const many = (count: number, folder = 'src'): Map<string, string> => new Map(Array.from({ length: count }, (_, i) => [`${folder}/part-${String(Math.floor(i / 1000)).padStart(3, '0')}/file-${String(i).padStart(6, '0')}.ts`, `export const n = ${i}\n`]))

interface Made {
  projectId: string
  repo: ConnectedRepository
  ref: RepoRef
  host: PagedHost
  checks: string[]
  env: TreeStoreEnv
  deps: (o?: { env?: TreeStoreEnv; enabled?: boolean }) => TreeReadJobDeps
  key: (commitSha: string) => { orgId: string; gitRepositoryId: string; commitSha: string }
  /** `readyCommit` as an instance that has just started would ask. */
  ready: (o?: { commit?: string; stale?: boolean; env?: TreeStoreEnv }) => Promise<string>
}

/** A project connected to a GitLab repository whose files are the memory host's. */
async function made(limits: TreeStoreEnv['limits'] = {}): Promise<Made> {
  const i = ++n
  const gitRepositoryId = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${gitRepositoryId}, ${A}, ${installation}, 'gitlab', ${`${9000 + i}@gitlab.test`}, ${`group/sub/repo-${i}`}, 'main', true, ${`https://gitlab.test/group/sub/repo-${i}`}, ${`https://gitlab.test/group/sub/repo-${i}.git`}, ${now})`
  const actor = { userId: owner.userId, source: 'person' as const }
  const { projectId, repositoryId } = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: `Trees ${i}`, key: `TR${i}`, description: 'RPO-2.1', visibility: 'private' })
      const connection = await connectRepository(tx, sctx, actor, project.id, { gitRepositoryId })
      return { projectId: project.id, repositoryId: connection.id }
    },
    { userId: owner.userId },
  )
  const repo = await w.t.db.withOrg(A, (tx) => connectedRepository(tx, projectId, repositoryId))
  const ref = { orgId: A, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  const host = new PagedHost()
  const checks: string[] = []
  const env: TreeStoreEnv = { db: w.t.db, now: () => w.clock.now, logger: log.logger, limits }
  return {
    projectId,
    repo,
    ref,
    host,
    checks,
    env,
    deps: (o = {}) => ({
      env: () => o.env ?? env,
      host: () => host.client(),
      enabled: () => o.enabled ?? true,
      queueChecks: async (_tx, c) => void checks.push(`${c.after} ${c.commit.slice(0, 8)} ${c.projectId === projectId && c.repositoryId === repositoryId ? 'here' : 'elsewhere'}`) as unknown as number,
    }),
    key: (commitSha) => ({ orgId: A, gitRepositoryId, commitSha }),
    ready: (o = {}) => readyCommit(o.env ?? env, { orgId: A, repo, ref, host: host.client(), commitSha: o.commit ?? host.head, stale: o.stale ?? false }),
  }
}

const caught = (p: Promise<unknown>): Promise<unknown> => p.then(() => { throw new Error('nothing was thrown') }, (e: unknown) => e)
const row = async (m: Made, commit: string) =>
  ((await w.t.admin`select state, entries, truncated, patches, next_page as "nextPage", error, busy_until as "busyUntil", length(data) as bytes from repository_trees where org_id = ${A} and repository_id = ${m.repo.gitRepositoryId} and commit_sha = ${commit}`)[0] ?? null) as
    | { state: string; entries: number; truncated: boolean; patches: number; nextPage: string | null; error: string | null; busyUntil: Date | null; bytes: number }
    | null
const jobs = async (m: Made) =>
  (await w.t.admin`select payload, run_at as "runAt", max_attempts as "maxAttempts" from jobs where kind = ${TREE_READ_JOB} and payload->>'repositoryId' = ${m.repo.gitRepositoryId} order by created_at`) as Array<{ payload: { commit: string }; runAt: Date; maxAttempts: number }>
const run = (m: Made, commit: string, o: Parameters<Made['deps']>[0] & { attempt?: number; maxAttempts?: number } = {}) => runTreeRead(m.deps(o), m.key(commit), { attempt: o.attempt ?? 1, maxAttempts: o.maxAttempts ?? 20 })
const paths = async (m: Made, commit: string) => ((await loadTree(w.t.db, m.key(commit)))?.entries ?? []).filter((e) => e.type !== 'tree').map((e) => e.path).sort()
const once = (list: readonly string[]) => new Set(list).size === list.length

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'trees')
  A = c.orgA.id
  owner = c.members.A.owner
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  installation = Bun.randomUUIDv7()
  const now = new Date()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'gitlab', ${`trees-${installation}`}, 'group', 'organization', 'selected', '{}'::jsonb, ${owner.userId}, ${now}, ${now})`
}, 120_000)

beforeEach(() => {
  w.clock.now += 3_600_000
})

afterAll(async () => {
  const lines = log.lines.join('\n')
  expect(lines).toContain('specs.trees.read')
  // no path and no repository name in a log line
  for (const word of ['part-000', 'file-0000', 'group/sub']) expect(lines).not.toContain(word)
  await w?.close()
}, 60_000)

describe('30,000 files', () => {
  test('the first caller reads 20 pages and is told it takes a while; the job reads the rest; each page is read once, also after a restart', async () => {
    const m = await made({ savePages: 50 })
    const commit = m.host.commit(many(30_000))
    const pages = Math.ceil(m.host.entries(commit).length / 100)
    expect(pages).toBe(301)
    const err = await caught(m.ready())
    expect(err).toBeInstanceOf(TreeReadingError)
    expect((err as TreeReadingError).entries).toBe(2000)
    expect(m.host.pages).toHaveLength(20)
    expect(await row(m, commit)).toMatchObject({ state: 'reading', entries: 2000, busyUntil: null })
    const queued = await jobs(m)
    expect(queued).toHaveLength(1)
    expect(queued[0]).toMatchObject({ payload: { commit }, maxAttempts: 20 })

    await run(m, commit)
    expect(m.host.pages).toHaveLength(pages)
    expect(once(m.host.pages)).toBe(true)
    expect(await row(m, commit)).toMatchObject({ state: 'ready', entries: 30_031, truncated: false, nextPage: null, busyUntil: null })
    expect(m.checks).toEqual([`read ${commit.slice(0, 8)} here`])
    const list = await loadTree(w.t.db, m.key(commit))
    expect(list!.entries).toHaveLength(30_031)
    expect(new Set(list!.entries.map((e) => `${e.mode} ${e.sha} ${e.path}`))).toEqual(new Set(m.host.entries(commit).map((e) => `${e.mode} ${e.sha} ${e.path}`)))

    // a new instance: nothing in memory, the list in the database
    const started = performance.now()
    const tree = await defaultBranchTree({ ...m.env, trees: new TreeCache() }, m.host.client(), m.ref, m.repo)
    expect(tree.files.size).toBe(30_000)
    expect(tree.commitSha).toBe(commit)
    expect(performance.now() - started).toBeLessThan(3000)
    expect(m.host.pages).toHaveLength(pages)
    // the job delivered again only tells the documents again (their checks are queued once for each commit)
    await run(m, commit)
    expect(m.host.pages).toHaveLength(pages)
  })

  test('the next commit is one comparison, not 301 pages', async () => {
    const m = await made({ inlinePages: 400, inlineMs: 60_000 })
    const files = many(30_000)
    const first = m.host.commit(files)
    expect(await m.ready()).toBe(first)
    const next = new Map(files)
    next.delete('src/part-000/file-000000.ts')
    next.set('src/part-000/file-000001.ts', 'changed\n').set('src/new/place.ts', 'new\n')
    const second = m.host.commit(next)
    m.host.pages.length = 0
    expect(await m.ready()).toBe(second)
    expect(m.host.pages).toEqual([])
    expect(m.host.compared).toEqual([`${first.slice(0, 8)} ${second.slice(0, 8)}`])
    expect(await paths(m, second)).toEqual([...next.keys()].sort())
    expect(await row(m, second)).toMatchObject({ state: 'ready', patches: 1, truncated: false })
    const changed = (await loadTree(w.t.db, m.key(second)))!.entries
    expect(changed.find((e) => e.path === 'src/part-000/file-000001.ts')!.sha).toBe('')
    expect(changed.find((e) => e.path === 'src/part-000/file-000002.ts')!.sha).toMatch(/^[0-9a-f]{40}$/)
  })
})

describe('interrupted', () => {
  test('a rate limit: what was read is saved, nobody asks before it is over, then the reading goes on from there', async () => {
    const m = await made({ inlinePages: 5 })
    const commit = m.host.commit(many(2500))
    const pages = Math.ceil(m.host.entries(commit).length / 100)
    await caught(m.ready())
    const until = w.clock.now + 120_000
    m.host.fail('page', new GitLabHostRateLimitError('tree.list', 429, until), { after: 7 })
    const err = await caught(run(m, commit))
    expect(err).toBeInstanceOf(RetryJobAt)
    expect((err as RetryJobAt).retryAt.getTime()).toBe(until)
    expect(await row(m, commit)).toMatchObject({ state: 'reading', entries: 1200, busyUntil: new Date(until) })
    const asked = m.host.pages.length + m.host.failed.length
    // a link check and the job meanwhile: not one call, and the time when it goes on
    w.clock.now += 60_000
    const waiting = await caught(m.ready())
    expect(waiting).toBeInstanceOf(TreeReadingError)
    expect((waiting as TreeReadingError).resumeAt).toBe(until)
    expect((await jobs(m)).at(-1)!.runAt.getTime()).toBe(until)
    const early = await caught(run(m, commit))
    expect((early as RetryJobAt).retryAt.getTime()).toBe(until + 1000)
    expect(m.host.pages.length + m.host.failed.length).toBe(asked)
    w.clock.now = until + 1000
    await run(m, commit)
    expect(await row(m, commit)).toMatchObject({ state: 'ready', entries: 2504 })
    expect(m.host.pages).toHaveLength(pages)
    expect(once(m.host.pages)).toBe(true)
  })

  test('503 with Retry-After waits as long; a 502 goes back to the queue; the last attempt gives up and tells the documents', async () => {
    const m = await made({ inlinePages: 1 })
    const commit = m.host.commit(many(500))
    await caught(m.ready())
    m.host.fail('page', new GitLabHostRequestError('tree.list', 503, 'busy', true, w.clock.now + 30_000))
    expect(((await caught(run(m, commit))) as RetryJobAt).retryAt.getTime()).toBe(w.clock.now + 30_000)
    w.clock.now += 31_000
    const down = new GitLabHostRequestError('tree.list', 502, 'down', true)
    m.host.fail('page', down)
    expect(await caught(run(m, commit, { attempt: 2 }))).toBe(down)
    expect(await row(m, commit)).toMatchObject({ state: 'reading', entries: 100, busyUntil: null })
    m.host.fail('page', down)
    await run(m, commit, { attempt: 20 })
    expect(await row(m, commit)).toMatchObject({ state: 'failed', error: 'host_unavailable' })
    expect(m.checks).toEqual([`failed ${commit.slice(0, 8)} here`])
    // told again without a call for ten minutes, then it is tried again, from where it stopped
    const asked = m.host.pages.length
    expect(((await caught(m.ready())) as TreeFailedError).error).toBe('host_unavailable')
    await run(m, commit)
    expect(m.host.pages).toHaveLength(asked)
    w.clock.now += 600_000
    await caught(m.ready())
    await run(m, commit)
    expect(await row(m, commit)).toMatchObject({ state: 'ready', entries: 502, error: null })
    expect(once(m.host.pages)).toBe(true)
  })

  test('a worker that dies: its list is free after 90 seconds, and at most the pages since the last save are read again', async () => {
    const m = await made({ inlinePages: 1, savePages: 4 })
    const commit = m.host.commit(many(2000))
    const pages = Math.ceil(m.host.entries(commit).length / 100)
    await caught(m.ready())
    let dead = false
    const dying = { ...m.env, db: { ...w.t.db, withOrg: ((...args: Parameters<Db['withOrg']>) => (dead ? Promise.reject(new Error('the worker is gone')) : w.t.db.withOrg(...args))) as Db['withOrg'] } as Db }
    m.host.onPage = (page) => {
      if (page !== 11) return
      dead = true
      throw new Error('killed')
    }
    await caught(run(m, commit, { env: dying }))
    m.host.onPage = null
    // 1 page of the first caller and two saves of 4
    expect(await row(m, commit)).toMatchObject({ state: 'reading', entries: 900 })
    // a second worker finds it taken until the lease is over
    const early = await caught(run(m, commit))
    expect(early).toBeInstanceOf(RetryJobAt)
    expect((early as RetryJobAt).retryAt.getTime()).toBe(w.clock.now + 91_000)
    w.clock.now += 91_000
    await run(m, commit)
    expect(await row(m, commit)).toMatchObject({ state: 'ready', entries: 2003 })
    expect(await paths(m, commit)).toHaveLength(2000)
    expect(m.host.pages.length - pages).toBeLessThanOrEqual(4)
  })

  test.each(['goes on reading', 'meets an error'] as const)('a worker that was away for longer than its lease, and then %s: nothing of the other reader is undone, and no file is there twice', async (then) => {
    const m = await made({ inlinePages: 1, savePages: 4 })
    const commit = m.host.commit(many(2000))
    await caught(m.ready())
    const away = Promise.withResolvers<void>()
    const reached = Promise.withResolvers<void>()
    let first = true
    m.host.onPage = async (page) => {
      if (page !== 11 || !first) return
      first = false
      reached.resolve()
      await away.promise
      if (then === 'meets an error') throw new GitLabScopeError('tree.list', 'read_api')
    }
    const slow = run(m, commit)
    await reached.promise
    expect(await row(m, commit)).toMatchObject({ state: 'reading', entries: 900 })
    w.clock.now += 91_000
    // the second one goes on from there and is in the middle of it when the first one comes back
    const middle = Promise.withResolvers<void>()
    const back = Promise.withResolvers<void>()
    m.host.onPage = async (page) => {
      if (page !== 16) return
      middle.resolve()
      await back.promise
    }
    const second = run(m, commit)
    await middle.promise
    const now = await row(m, commit)
    expect(now).toMatchObject({ state: 'reading', entries: 1300 })
    away.resolve()
    await slow
    expect(await row(m, commit)).toEqual(now)
    expect(m.checks).toEqual([])
    back.resolve()
    await second
    expect(await row(m, commit)).toMatchObject({ state: 'ready', entries: 2003, error: null })
    const list = await paths(m, commit)
    expect(list).toHaveLength(2000)
    expect(once(list)).toBe(true)
  })

  test('the database saves a part, and the connection breaks before it says so: the part is not saved twice', async () => {
    const m = await made({ inlinePages: 1, savePages: 4 })
    const commit = m.host.commit(many(2000))
    await caught(m.ready())
    let lost = false
    const withOrg = (async (...args: Parameters<Db['withOrg']>) => {
      const answer = await w.t.db.withOrg(...args)
      if (lost || args[2]?.name !== 'specs.trees.save') return answer
      lost = true
      throw new Error('connection closed')
    }) as Db['withOrg']
    expect(await caught(run(m, commit, { env: { ...m.env, db: { ...w.t.db, withOrg } as Db } }))).toMatchObject({ message: 'connection closed' })
    expect(await row(m, commit)).toMatchObject({ state: 'reading', entries: 500 })
    w.clock.now += 91_000
    await run(m, commit)
    expect(await row(m, commit)).toMatchObject({ state: 'ready', entries: 2003 })
    const list = await paths(m, commit)
    expect(list).toHaveLength(2000)
    expect(once(list)).toBe(true)
  })

  /** Runs the job of the list, and does something just before it takes the list. */
  async function runWhile(m: Made, commit: string, what: () => Promise<unknown>): Promise<void> {
    let todo = true
    const withOrg = (async (...args: Parameters<Db['withOrg']>) => {
      if (todo && args[2]?.name === 'specs.trees.claim') {
        todo = false
        await what()
      }
      return w.t.db.withOrg(...args)
    }) as Db['withOrg']
    try {
      await run(m, commit, { env: { ...m.env, db: { ...w.t.db, withOrg } } })
    } finally {
      expect(todo).toBe(false)
    }
  }

  test('#2506: a request reads the last pages just before the job takes the list: the job has the links of the documents checked', async () => {
    const m = await made()
    const commit = m.host.commit(many(3000))
    expect(await caught(m.ready())).toBeInstanceOf(TreeReadingError)
    await runWhile(m, commit, async () => expect(await m.ready()).toBe(commit))
    expect(await row(m, commit)).toMatchObject({ state: 'ready', busyUntil: null })
    expect(once(m.host.pages)).toBe(true)
    expect(m.checks).toEqual([`read ${commit.slice(0, 8)} here`])
  })

  test('#2506: another one takes the list just before the job does: the job looks again once that one must have ended', async () => {
    const m = await made()
    const commit = m.host.commit(many(3000))
    expect(await caught(m.ready())).toBeInstanceOf(TreeReadingError)
    const until = new Date(w.clock.now + 90_000)
    const err = await caught(runWhile(m, commit, () => w.t.admin`update repository_trees set busy_until = ${until} where org_id = ${A} and repository_id = ${m.repo.gitRepositoryId} and commit_sha = ${commit}`))
    expect(err).toBeInstanceOf(RetryJobAt)
    expect((err as RetryJobAt).retryAt.getTime()).toBe(until.getTime() + 1000)
    // that one has died: the job reads the rest
    w.clock.now += 91_000
    await run(m, commit)
    expect(await row(m, commit)).toMatchObject({ state: 'ready' })
    expect(m.checks).toEqual([`read ${commit.slice(0, 8)} here`])
  })

  test('two readers at once: no page twice', async () => {
    const m = await made({ inlinePages: 3 })
    const commit = m.host.commit(many(1500))
    const pages = Math.ceil(m.host.entries(commit).length / 100)
    m.host.onPage = () => Bun.sleep(2)
    // this instance's callers share one reading; the job of another instance finds the list taken
    const all = await Promise.allSettled([m.ready(), m.ready(), m.ready(), run(m, commit), run(m, commit)])
    expect(all.slice(0, 3).every((r) => r.status === 'rejected' && r.reason instanceof TreeReadingError)).toBe(true)
    await Promise.allSettled([run(m, commit), run(m, commit)])
    expect(await row(m, commit)).toMatchObject({ state: 'ready', entries: 1503 })
    expect(m.host.pages).toHaveLength(pages)
    expect(once(m.host.pages)).toBe(true)
  })

  test('a host that does not take the place to go on from any more: read from the beginning, no entry twice', async () => {
    const m = await made({ inlinePages: 2 })
    const commit = m.host.commit(many(500))
    await caught(m.ready())
    m.host.fail('page', new GitLabHostRequestError('tree.list', 400, 'page_token is invalid', false))
    await caught(run(m, commit))
    expect(await row(m, commit)).toMatchObject({ state: 'reading', entries: 0, nextPage: null, bytes: 0 })
    await run(m, commit)
    expect(await row(m, commit)).toMatchObject({ state: 'ready', entries: 502 })
    expect(await paths(m, commit)).toHaveLength(500)
  })

  test('a job that has read long enough leaves the rest to the next one', async () => {
    const m = await made({ inlinePages: 1, sliceMs: 5000 })
    const commit = m.host.commit(many(1000))
    await caught(m.ready())
    m.host.onPage = () => void (w.clock.now += 1000)
    await run(m, commit)
    expect(await row(m, commit)).toMatchObject({ state: 'reading', busyUntil: null })
    expect(m.checks).toEqual([])
    expect(await jobs(m)).toHaveLength(2)
    await run(m, commit)
    await run(m, commit)
    expect(await row(m, commit)).toMatchObject({ state: 'ready' })
    expect(once(m.host.pages)).toBe(true)
  })
})

describe('a push', () => {
  test('while the list is read: the list is of the commit it began with, and the new head is a comparison with it', async () => {
    const m = await made({ inlinePages: 2 })
    const files = many(1000)
    const first = m.host.commit(files)
    await caught(m.ready())
    const next = new Map(files).set('src/late.ts', 'late\n')
    const second = m.host.commit(next)
    await run(m, first)
    expect(await paths(m, first)).toEqual([...files.keys()].sort())
    expect(await m.ready()).toBe(second)
    expect(await paths(m, second)).toContain('src/late.ts')
    expect(m.host.pages.every((p) => p.startsWith(first.slice(0, 8)))).toBe(true)
  })

  test('a comparison GitLab cut is not used: the whole list is read, and meanwhile the last one says which commit it is', async () => {
    const m = await made({ inlinePages: 5 })
    const files = many(3000)
    const first = m.host.commit(files)
    await caught(m.ready())
    await run(m, first)
    m.host.cutComparisons = true
    w.clock.now += 1000
    const second = m.host.commit(new Map([...files, ['src/a.ts', 'a\n'], ['src/b.ts', 'b\n']]))
    // the path search and the coverage show the commit they have; a link check waits
    expect(await m.ready({ stale: true })).toBe(first)
    expect(await caught(m.ready())).toBeInstanceOf(TreeReadingError)
    await run(m, second)
    expect(await m.ready({ stale: true })).toBe(second)
    expect(await paths(m, second)).toContain('src/b.ts')
    expect(await row(m, second)).toMatchObject({ patches: 0 })
  })

  test('a comparison that fails, or a commit the host no longer knows: the whole list; a rate limit there: the last list, or the limit', async () => {
    const m = await made()
    const first = m.host.commit(many(300))
    await m.ready()
    m.host.fail('compare', new GitLabHostRequestError('repository.compare', 500, 'x', true))
    w.clock.now += 1000
    const second = m.host.commit(many(301))
    expect(await m.ready()).toBe(second)
    expect(m.host.pages.filter((p) => p.startsWith(second.slice(0, 8)))).toHaveLength(4)
    const limited = new GitLabHostRateLimitError('repository.compare', 429, w.clock.now + 60_000)
    m.host.fail('compare', limited, { times: 2 })
    w.clock.now += 1000
    const third = m.host.commit(many(302))
    expect(await m.ready({ stale: true })).toBe(second)
    expect(await caught(m.ready())).toBe(limited)
    expect(await row(m, third)).toBeNull()
    expect(await m.ready()).toBe(third)
    expect(first).not.toBe(third)
  })

  test('two lists of a repository are kept; none once no project is connected to it', async () => {
    const m = await made()
    const commits: string[] = []
    for (let i = 0; i < 4; i++) {
      w.clock.now += 1000
      commits.push(m.host.commit(many(10 + i)))
      await m.ready()
    }
    expect(await Promise.all(commits.map(async (c) => (await row(m, c))?.state ?? null))).toEqual([null, null, 'ready', 'ready'])
    // another repository's lists stay
    const other = await made()
    const kept = other.host.commit(many(5))
    await other.ready()
    await w.t.db.withOrg(A, async (tx) => {
      await disconnectRepository(tx, sctx, { userId: owner.userId, source: 'person' }, m.projectId, m.repo.id)
      await forgetTrees(tx)
    }, { userId: owner.userId })
    expect(await row(m, commits[3]!)).toBeNull()
    expect(await row(other, kept)).toMatchObject({ state: 'ready' })
    // a job that was queued before finds nothing to do
    await run(m, commits[3]!)
    expect(m.checks).toEqual([])
  })

  test('after many comparisons in a row the whole list is read again', async () => {
    const m = await made({ patches: 2 })
    for (let i = 0; i < 4; i++) {
      w.clock.now += 1000
      m.host.commit(many(20 + i))
      await m.ready()
    }
    expect(m.host.compared).toHaveLength(2)
    expect(m.host.pages).toHaveLength(2)
  })
})

describe('what cannot be read, and the edges', () => {
  test('a token without the scope: named, not asked again for ten minutes', async () => {
    const m = await made()
    const commit = m.host.commit(many(10))
    const scope = new GitLabScopeError('tree.list', 'read_api')
    m.host.fail('page', scope)
    expect(await caught(m.ready())).toBe(scope)
    expect(await row(m, commit)).toMatchObject({ state: 'failed', error: 'missing_scope' })
    expect(((await caught(m.ready())) as TreeFailedError).error).toBe('missing_scope')
    expect(m.host.failed).toHaveLength(1)
    w.clock.now += 600_000
    expect(await m.ready()).toBe(commit)
  })

  test('a commit that is gone: repository_removed; a repository without any file: an empty list', async () => {
    const m = await made()
    m.host.commit(many(3))
    await caught(m.ready({ commit: 'c'.repeat(40) }))
    expect(await row(m, 'c'.repeat(40))).toMatchObject({ state: 'failed', error: 'repository_removed' })
    const empty = await made()
    const commit = empty.host.commit(new Map())
    expect(await empty.ready()).toBe(commit)
    expect(await row(empty, commit)).toMatchObject({ state: 'ready', entries: 0, truncated: false })
    expect(await loadTree(w.t.db, empty.key(commit))).toEqual({ entries: [], truncated: false })
  })

  test('more entries than are read: the list says it is not whole, also the ones made from it', async () => {
    const m = await made({ entries: 250 })
    const files = many(400)
    const first = m.host.commit(files)
    expect(await m.ready()).toBe(first)
    expect(await row(m, first)).toMatchObject({ state: 'ready', entries: 250, truncated: true })
    expect(m.host.pages).toHaveLength(3)
    const exact = await made({ entries: 200 })
    const whole = exact.host.commit(many(198))
    await exact.ready()
    expect(await row(exact, whole)).toMatchObject({ entries: 200, truncated: false })
    w.clock.now += 1000
    const second = m.host.commit(new Map(files).set('z.ts', 'z\n'))
    expect(await m.ready()).toBe(second)
    expect(await row(m, second)).toMatchObject({ truncated: true, entries: 250 })
  })

  test('a page the host did not give whole (RPO-6): the list says so, also when another reader finishes it', async () => {
    const m = await made({ inlinePages: 2 })
    const commit = m.host.commit(many(500))
    m.host.cutPages.add(2)
    await caught(m.ready())
    expect(await row(m, commit)).toMatchObject({ state: 'reading', truncated: true })
    await run(m, commit)
    expect(await row(m, commit)).toMatchObject({ state: 'ready', entries: 502, truncated: true })
    expect(await loadTree(w.t.db, m.key(commit))).toMatchObject({ truncated: true })
  })

  test('switched off, the job reads nothing and leaves the list where it is', async () => {
    const m = await made({ inlinePages: 1 })
    const commit = m.host.commit(many(500))
    await caught(m.ready())
    await run(m, commit, { enabled: false })
    expect(m.host.pages).toHaveLength(1)
    expect(await row(m, commit)).toMatchObject({ state: 'reading', entries: 100 })
  })

  test("another organisation's people and queries never see a list", async () => {
    const m = await made()
    const commit = m.host.commit(many(10))
    await m.ready()
    const other = await w.signIn(`trees-${Date.now().toString(36)}@b.test`)
    const orgB = (await w.t.admin`select id from organizations where id <> ${A} order by created_at desc limit 1`)[0] as { id: string }
    await addMember(w, orgB.id, other, 'owner')
    expect(await loadTree(w.t.db, { ...m.key(commit), orgId: orgB.id })).toBeNull()
  })
})
