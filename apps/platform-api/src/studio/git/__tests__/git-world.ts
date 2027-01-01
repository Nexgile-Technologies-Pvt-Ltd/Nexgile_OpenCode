/**
 * Two organisations and the fake GitHub, for the tests of a project's folder in a repository (STU-11): the routes, the jobs and the
 * webhooks as in production, and a person who works in the repository with Git itself, past the platform.
 */
import { expect } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { StudioGit, StudioPackage, StudioProject, StudioSaved, StudioSittingList, StudioVersionList, type StudioFileInput, type StudioGitConnect, type StudioGitConnection, type StudioGitDecide } from '@nexgile/platform-client'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { gitPerson, type Edit, type PushOptions } from '../../../../test/helpers/git-person.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { runWebhookJob, WEBHOOK_JOB } from '../../../modules/git/github/webhooks.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import type { GitHostClient } from '../../../specs/repo-sync/git-host.ts'
import type { StudioGitEnv } from '../env.ts'
import { registerStudioGitJobs, SWEEP_JOB } from '../jobs.ts'
import { SYNC_JOB } from '../links.ts'
import { registerPromotionJobs, REQUEST_JOB, REQUESTS_JOB } from '../../promotions/request.ts'
import { BRANCHES_JOB } from '../outside.ts'
import { registerStudioGitPushes } from '../pushes.ts'
import { studioGitEnv } from '../routes.ts'

export const REPO = 'octo-org/alpha'
const PERMISSIONS = { contents: 'write', metadata: 'read', pull_requests: 'write' }

export interface GitWorld {
  w: OrgsWorld
  c: TwoOrgContext
  gh: FakeGitHub
  A: string
  /** The connected repository of A. */
  repositoryId: string
  env: StudioGitEnv
  queue: JobQueue
  project(files?: StudioFileInput[], title?: string): Promise<string>
  save(id: string, files: StudioFileInput[], options?: { deleted?: string[]; message?: string; who?: Person }): Promise<number>
  versions(id: string): Promise<StudioVersionList['versions']>
  /** The lines of the list of versions, the newest first: "2-4", and what names the last one of it. */
  sittings(id: string): Promise<string[]>
  files(id: string, version?: number): Promise<Record<string, string>>
  connect(id: string, body: Partial<StudioGitConnect> & { folder: string }, who?: Person): ReturnType<OrgsWorld['call']>
  connection(id: string): Promise<StudioGitConnection>
  decide(id: string, body: Omit<StudioGitDecide, 'commit' | 'version'>, who?: Person): Promise<void>
  /** Runs the jobs that are due until none is left; the errors of those that failed. */
  work(): Promise<void>
  /** The jobs of one kind, due or not. */
  run(kind: string): Promise<Array<Error | null>>
  /** A person's commit on a branch, with Git, and the push GitHub tells of. */
  push(files: Record<string, Edit>, options?: PushOptions): Promise<string>
  /** The files of a folder on a branch, as a clone has them. */
  folder(folder: string, ref?: string, repo?: string): Record<string, string>
  git(args: string[], input?: string, repo?: string): string
  head(branch?: string, repo?: string): string
  /** The first lines of the commits of a branch, the newest first. */
  log(range: string, repo?: string): string[]
  /** A person takes a branch away with Git, and GitHub tells of it. */
  drop(branch: string, repo?: string): Promise<void>
  lines: string[]
  close(): Promise<void>
}

/** A host at whose calls something happens before the call is there, or before its answer is back. */
export const hostWith = (host: GitHostClient, happens: (when: 'before' | 'after', name: string) => Promise<void>): GitHostClient =>
  new Proxy(host, {
    get(target, name) {
      const value = Reflect.get(target, name, target) as unknown
      if (typeof value !== 'function') return value
      return async (...args: unknown[]) => {
        await happens('before', String(name))
        const answer = await (value as (...all: unknown[]) => Promise<unknown>).apply(target, args)
        await happens('after', String(name))
        return answer
      }
    },
  })

export async function gitWorld(tag: string): Promise<GitWorld> {
  let w: OrgsWorld
  const forwarder = Bun.serve({
    port: 0,
    async fetch(req) {
      const headers: Record<string, string> = {}
      for (const name of ['content-type', 'x-github-event', 'x-github-delivery', 'x-hub-signature-256', 'user-agent']) headers[name] = req.headers.get(name) ?? ''
      const answer = await w.fetch(`${BASE}/api/v1/webhooks/github`, { method: 'POST', headers, body: await req.text() })
      return new Response(await answer.text(), { status: answer.status })
    },
  })
  const gh = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true, webhookTarget: `http://127.0.0.1:${forwarder.port}/` })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  const c = await twoOrgs(w, tag)
  const A = c.orgA.id
  const queue = createJobQueue(w.t.db)
  const log = createCapturingLogger({ env: 'test', version: 'test' })

  const [installation, repositoryId, at] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date()]
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${c.members.A.owner.userId}, ${at}, ${at})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repositoryId}, ${A}, ${installation}, 'github', '50001', ${REPO}, 'main', true, ${`${gh.webUrl}/${REPO}`}, ${`${gh.webUrl}/${REPO}.git`}, ${at})`

  // as main.ts does it
  const env: StudioGitEnv = { ...studioGitEnv(w.deps), logger: log.logger, enabled: () => true }
  const registry = new JobRegistry()
  registry.register(WEBHOOK_JOB, { samplePayload: { provider: 'github', deliveryId: 'd' }, maxAttempts: 3, handler: (payload, ctx) => runWebhookJob(w.deps.git, payload, ctx) })
  registerStudioGitJobs(registry, () => env)
  registerPromotionJobs(registry, () => env)
  const removePushes = registerStudioGitPushes({ bus: w.deps.git.bus, db: w.t.db, queue, enabled: (orgId) => env.enabled(orgId), hasBranches: (orgId) => env.hasBranches(orgId) })

  const base = `/api/v1/orgs/${A}/studio/projects`
  const ok = async (call: ReturnType<OrgsWorld['call']>, status = 200): Promise<unknown> => {
    const answer = await call
    expect([answer.status, answer.text.slice(0, 800)]).toEqual([status, expect.any(String)])
    return answer.body
  }
  const claimAndRun = async (kinds: string[]): Promise<Array<Error | null>> => {
    const out: Array<Error | null> = []
    // The queue goes by the clock of the database. On a busy machine a minute has gone since the clock of this world was set: "again in a
    // minute" would be due at once, and a job that waits would ask for itself for ever.
    w.clock.now = Math.max(w.clock.now, Date.now())
    for (const job of await queue.claim('studio-git-test', kinds, 100, 60)) {
      const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
      try {
        await registry.get(job.kind)!.handler(job.payload, ctx)
        await queue.complete(job.id, 'studio-git-test')
        out.push(null)
      } catch (err) {
        await queue.fail(job.id, 'studio-git-test', err)
        out.push(err as Error)
      }
    }
    return out
  }

  const person = gitPerson(gh, REPO)
  const { git } = person

  const world: GitWorld = {
    w, c, gh, A, repositoryId, env, queue, git,
    lines: log.lines,
    async project(files = [], title = 'Refunds') {
      return StudioProject.parse(await ok(w.call(c.members.A.editor, 'POST', base, { title, files }), 201)).id
    },
    async save(id, files, { deleted = [], message = '', who = c.members.A.editor } = {}) {
      const { version } = StudioProject.parse(await ok(w.call(who, 'GET', `${base}/${id}`)))
      return StudioSaved.parse(await ok(w.call(who, 'POST', `${base}/${id}/versions`, { base: version, files, deleted, message }))).version.version
    },
    versions: async (id) => StudioVersionList.parse(await ok(w.call(c.members.A.viewer, 'GET', `${base}/${id}/versions`))).versions,
    async sittings(id) {
      const { sittings } = StudioSittingList.parse(await ok(w.call(c.members.A.viewer, 'GET', `${base}/${id}/sittings`)))
      return sittings.map(({ first, last, marks }) => [first === last.version ? `${first}` : `${first}-${last.version}`, ...marks].join(' '))
    },
    async files(id, version) {
      const newest = version ?? StudioProject.parse(await ok(w.call(c.members.A.viewer, 'GET', `${base}/${id}`))).version
      return Object.fromEntries(StudioPackage.parse(await ok(w.call(c.members.A.viewer, 'GET', `${base}/${id}/versions/${newest}/package`))).files.map((file) => [file.path, file.content]))
    },
    connect: (id, body, who = c.members.A.admin) => w.call(who, 'PUT', `${base}/${id}/git`, { repositoryId, ...body }),
    async connection(id) {
      const { connection } = StudioGit.parse(await ok(w.call(c.members.A.viewer, 'GET', `${base}/${id}/git`)))
      if (!connection) throw new Error('the project is not connected')
      return connection
    },
    async decide(id, body, who = c.members.A.editor) {
      const { problem } = await world.connection(id)
      await ok(w.call(who, 'POST', `${base}/${id}/git/decide`, { commit: problem!.commit, version: problem!.version, ...body }))
    },
    async work() {
      for (let round = 0; round < 50; round++) {
        const done = await claimAndRun([WEBHOOK_JOB, SYNC_JOB, SWEEP_JOB, BRANCHES_JOB, REQUEST_JOB, REQUESTS_JOB])
        expect(done.filter(Boolean)).toEqual([])
        if (done.length === 0) return
      }
      throw new Error('the jobs ask for each other for ever')
    },
    async run(kind) {
      await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
      return claimAndRun([kind])
    },
    push: person.push,
    folder: person.folder,
    head: (branch = 'main', repo = REPO) => gh.state.sha(repo, branch)!,
    log: person.log,
    async drop(branch, repo = REPO) {
      const before = gh.state.sha(repo, branch)!
      git(['update-ref', '-d', `refs/heads/${branch}`], undefined, repo)
      const payload = gh.webhookPayload('push', { repo, branch, before }) as Record<string, unknown>
      await fetch(`${gh.apiUrl}/_dev/webhooks/push`, { method: 'POST', body: JSON.stringify({ payload: { ...payload, sender: { id: 5001, login: 'octo-person', type: 'User' } } }) })
    },
    async close() {
      removePushes()
      // no text of a package and no token is ever in a line of the log
      const all = log.lines.join('\n')
      expect(all).not.toMatch(/ghs_[A-Za-z0-9]{20,}/)
      person.close()
      await w.close()
      await gh.stop()
      forwarder.stop(true)
    },
  }
  return world
}
