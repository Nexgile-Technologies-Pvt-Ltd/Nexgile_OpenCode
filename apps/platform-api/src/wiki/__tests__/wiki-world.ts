/** The service with wikis in it: people of two organisations, repositories in memory, a made-up model, and its jobs, which run when a test says so. */
import type { OrgRole, Wiki, WikiPage } from '@nexgile/platform-client'
import { createJobQueue } from '@nexgile/db'
import { addMember, orgsWorld, twoOrgs, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../jobs/registry.ts'
import { InMemoryGitEventBus, type GitEvent } from '../../modules/git/event-bus.ts'
import { InMemoryGitHostClient } from '../../specs/repo-sync/__tests__/memory-host.ts'
import { WIKI_FLAG, wikiEnv, type WikiEnv } from '../env.ts'
import { wikiHandlers } from '../handlers.ts'
import { registerWikiJobs, WIKI_DUE_JOB, WIKI_RUN_JOB } from '../jobs.ts'
import { registerWikiGit } from '../pushes.ts'
import { testModel } from './wiki-run-world.ts'

export async function wikiWorld() {
  // the clock stands still: limits of a minute would count the whole file
  const w = await orgsWorld({ config: { rateLimitFactor: 1_000 } })
  const c = await twoOrgs(w, 'wiki')
  const A = c.orgA.id
  const { asked, model, models } = testModel()
  const hosts = new Map<string, InMemoryGitHostClient>()
  let env!: WikiEnv
  const apps: WorldApp[] = []
  const flag = async (isOn: boolean, rule: object = {}) => {
    await w.t.admin`
      insert into feature_flags (key, rules, updated_at, updated_by) values (${WIKI_FLAG}, ${{ enabled: isOn, percent: 100, ...rule }}::jsonb, now(), 'test')
      on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await w.deps.flags.refresh()
  }
  await flag(true)
  const makeApp = (over: Partial<WikiEnv> = {}): WorldApp => {
    const app = w.app({ deps: { flags: w.deps.flags }, handlers: {} })
    apps.push(app)
    env = { ...wikiEnv(app.deps), models, host: (_, { gitRepositoryId }) => hosts.get(gitRepositoryId)!, writeHost: (_, { gitRepositoryId }) => hosts.get(gitRepositoryId)!, ...over }
    const own = env
    return w.app({ deps: { ...app.deps, flags: w.deps.flags }, handlers: wikiHandlers({ ...app.deps, flags: w.deps.flags }, own) })
  }
  const api = makeApp()

  // ── jobs, by hand ──
  const registry = new JobRegistry()
  registerWikiJobs(registry, () => ({ ...env, audit: w.deps.auditSink }))
  const queue = createJobQueue(w.t.db)
  const runJob = async (kind: string, orgId: string | null, payload: Record<string, unknown>) => {
    const ctx = { jobId: Bun.randomUUIDv7(), kind, orgId, attempt: 1, maxAttempts: 5, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) } as JobContext
    await registry.get(kind)!.handler(payload as never, ctx)
  }
  /** The steps of runs that are ordered, the time that they wait passes at once. Answers how many there were. */
  async function work(most = 60): Promise<number> {
    for (let n = 0; n < most; n++) {
      const [job] = (await w.t.admin`select id, org_id as "orgId", payload, run_at as "runAt" from jobs where kind = ${WIKI_RUN_JOB} and status = 'queued' order by run_at, id limit 1`) as Array<{ id: string; orgId: string; payload: Record<string, unknown>; runAt: Date }>
      if (!job) return n
      w.clock.now = Math.max(w.clock.now, job.runAt.getTime())
      await w.t.admin`update jobs set status = 'done', finished_at = now() where id = ${job.id}`
      await runJob(WIKI_RUN_JOB, job.orgId, job.payload).catch((err) => {
        if (!(err instanceof RetryJobAt)) throw err
      })
    }
    return most
  }
  const due = () => runJob(WIKI_DUE_JOB, null, {})

  // ── what the Git host tells ──
  const bus = new InMemoryGitEventBus()
  const stopFollowing = registerWikiGit({ bus, db: w.t.db, now: () => w.clock.now, isOn: (orgId) => env.isOn(orgId) })
  const tell = async (event: Partial<GitEvent> & Pick<GitEvent, 'event' | 'repositoryId' | 'payload'>) => void (await bus.publish({ provider: 'github', orgId: A, action: null, deliveryId: Bun.randomUUIDv7(), ...event } as GitEvent))
  /** Somebody pushes, and the host says so. */
  async function push(repositoryId: string, files: Record<string, string | null>, branch = 'main'): Promise<string> {
    const host = hosts.get(repositoryId)!
    const before = host.branches.get(branch)!
    const after = host.push(branch, files)
    await tell({ event: 'push', repositoryId, payload: { ref: `refs/heads/${branch}`, before, after, repository: { default_branch: 'main' }, commits: [] } })
    return after
  }

  // ── repositories ──
  const installations = new Map<string, string>()
  let count = 0
  async function repository(files: Record<string, string | Uint8Array> = {}, opts: { orgId?: string; provider?: string; branch?: string | null; isPrivate?: boolean; name?: string; at?: number } = {}): Promise<{ id: string; host: InMemoryGitHostClient; name: string }> {
    const orgId = opts.orgId ?? A
    const provider = opts.provider ?? 'github'
    const place = `${orgId}:${provider}`
    if (!installations.has(place)) {
      const id = Bun.randomUUIDv7()
      installations.set(place, id)
      await w.t.admin`
        insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
        values (${id}, ${orgId}, ${provider}, ${id}, 'northwind', 'organization', 'all', '{}'::jsonb, null, now(), now())`
    }
    const id = Bun.randomUUIDv7('hex', opts.at ?? w.clock.now)
    const host = new InMemoryGitHostClient('main', files)
    hosts.set(id, host)
    const name = opts.name ?? `northwind/shop-${++count}`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
      values (${id}, ${orgId}, ${installations.get(place)!}, ${provider}, ${id}, ${name}, ${opts.branch === undefined ? 'main' : opts.branch}, ${opts.isPrivate ?? true}, ${`https://github.com/${name}`}, ${`https://github.com/${name}.git`}, ${new Date(w.clock.now)}, now())`
    return { id, host, name }
  }

  const at = (repositoryId: string, orgId = A) => `/api/v1/orgs/${orgId}/repositories/${repositoryId}/wiki`
  const P: Record<OrgRole, Person> = c.members.A
  const wiki = async (repositoryId: string, who: Person = P.viewer): Promise<Wiki> => {
    const res = await api.call(who, 'GET', at(repositoryId))
    if (res.status !== 200) throw new Error(`the wiki answered ${res.status} ${res.text}`)
    return res.body.wiki as Wiki
  }
  const page = async (repositoryId: string, slug: string, who: Person = P.viewer): Promise<WikiPage> => {
    const res = await api.call(who, 'GET', `${at(repositoryId)}/pages/${encodeURIComponent(slug)}`)
    if (res.status !== 200) throw new Error(`the page answered ${res.status} ${res.text}`)
    return res.body.page as WikiPage
  }
  /** A repository with its wiki written. */
  async function written(files: Record<string, string | Uint8Array>, opts: Parameters<typeof repository>[1] = {}) {
    const repo = await repository(files, opts)
    const res = await api.call(P.admin, 'POST', `${at(repo.id)}/runs`, {})
    if (res.status !== 202) throw new Error(`asking for the wiki answered ${res.status} ${res.text}`)
    await work()
    return repo
  }
  const audits = async (repositoryId: string) =>
    ((await w.t.admin`select action, actor_type as "actor", actor_id as "by", details from audit_events where target_id = ${repositoryId} and action like 'wiki.%' order by occurred_at, id`) as Array<{ action: string; actor: string; by: string | null; details: Record<string, unknown> }>).map((row) => ({ ...row }))

  return {
    w, c, A, P, api, makeApp, asked, model, models, hosts, flag, work, due, tell, push, repository, written, at, wiki, page, audits, env: () => env, runJob, bus,
    outsider: c.members.B.owner,
    /** Every line that the service wrote. */
    logs: () => [w, ...apps].flatMap((app) => app.logs()).map((line) => JSON.stringify(line)),
    async member(role: OrgRole, name: string) {
      const who = await w.signIn(`wiki-${name}-${Date.now().toString(36)}@a.test`)
      await addMember(w, A, who, role)
      return who
    },
    async close() {
      stopFollowing()
      await w.close()
    },
  }
}
export type WikiWorld = Awaited<ReturnType<typeof wikiWorld>>
