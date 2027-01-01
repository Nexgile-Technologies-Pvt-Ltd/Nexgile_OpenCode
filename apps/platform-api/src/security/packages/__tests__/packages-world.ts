/** Organisations with repositories at a made-up Git host, a made-up open database of weaknesses, and the jobs of the packages (SCN-4). */
import { createJobQueue, type JobQueue } from '@nexgile/db'
import type { PackageAnswer, PackageOverview, PackageRepositories } from '@nexgile/platform-client'
import { FakeAdvisories, type MadeUpAdvisory } from '../../../../../../infra/dev/fake-advisories.ts'
import type { Answer, Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { type JobContext, JobRegistry, RetryJobAt } from '../../../jobs/registry.ts'
import type { GitEvent } from '../../../modules/git/event-bus.ts'
import { InMemoryGitHostClient } from '../../../specs/repo-sync/__tests__/memory-host.ts'
import { findingsWorld, type FindingsWorld } from '../../findings/__tests__/world.ts'
import { packagesEnv, type PackagesEnv } from '../env.ts'
import { followPush, registerPackageJobs } from '../jobs.ts'

export const ADVISORIES = 'https://advisories.example.test'
export type Files = Record<string, string | null | Uint8Array>

/** A `package-lock.json` with these packages: `name@version`, of which the project asks for those with a `!` at the end; `a@1>b@2` says that `a` needs `b`. */
export function npmLock(...packages: string[]): string {
  const root: Record<string, string> = {}
  const all: Record<string, { version: string; dependencies?: Record<string, string>; dev?: boolean }> = {}
  for (const entry of packages) {
    const [one, needs] = entry.split('>') as [string, string | undefined]
    const isDirect = one.endsWith('!')
    const at = one.lastIndexOf('@')
    const [name, version] = [one.slice(0, at), one.slice(at + 1).replace('!', '')]
    if (isDirect) root[name] = `^${version}`
    all[`node_modules/${name}`] = { version, ...(needs ? { dependencies: { [needs.slice(0, needs.lastIndexOf('@'))]: `^${needs.slice(needs.lastIndexOf('@') + 1)}` } } : {}) }
  }
  return JSON.stringify({ name: 'made-up', version: '1.0.0', lockfileVersion: 3, packages: { '': { name: 'made-up', dependencies: root }, ...all } }, null, 1)
}
/** A weakness of one package, from the first version on until `fixed`. */
export const weak = (id: string, name: string, fixed: string | null, more: Partial<MadeUpAdvisory> & { ecosystem?: string; severity?: never; level?: string } = {}): MadeUpAdvisory => {
  const { ecosystem = 'npm', level = 'HIGH', severity: _severity, ...rest } = more
  return {
    id, published: '2026-11-20T08:00:00Z', summary: `A made-up weakness of ${name}`, affected: [{ package: { ecosystem, name }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, ...(fixed ? [{ fixed }] : [])] }] }], database_specific: { severity: level }, ...rest,
  }
}

export interface PackagesWorld {
  f: FindingsWorld
  app: WorldApp
  env: PackagesEnv
  queue: JobQueue
  advisories: FakeAdvisories
  hosts: Map<string, InMemoryGitHostClient>
  /** When each path was changed last, as the host says it: `<repository>:<path>`. */
  changedAt: Map<string, Date>
  repository(name: string, files?: Files, options?: { orgId?: string; defaultBranch?: string }): Promise<{ id: string; host: InMemoryGitHostClient; name: string }>
  /** A push that the Git host tells of; answers the places that are read because of it. */
  push(repositoryId: string, files: Files, branch?: string): Promise<string[]>
  ask(who: Person | null, method: string, path: string, body?: unknown, org?: string): Promise<Answer>
  question(q: string, who?: Person | null, more?: string): Promise<PackageAnswer>
  overview(who?: Person | null): Promise<PackageOverview>
  repositories(query?: string, who?: Person | null): Promise<PackageRepositories>
  /** What is due now, as the workers do it, until nothing is. Answers what failed. */
  work(options?: { kinds?: readonly string[]; signal?: AbortSignal }): Promise<Error[]>
  /** The clock goes on, and what is due then is done. */
  later(ms: number): Promise<void>
  flag(key: string, on: boolean): Promise<void>
  registry: JobRegistry
  close(): Promise<void>
}

export const KINDS = ['security.packages_places', 'security.packages_due', 'security.packages_read', 'security.packages_look', 'security.advisories_read'] as const
const SCHEDULED = ['security.packages_places', 'security.packages_due'] as const

export async function packagesWorld(tag: string): Promise<PackagesWorld> {
  const f = await findingsWorld(tag)
  const { w } = f
  const advisories = new FakeAdvisories()
  const hosts = new Map<string, InMemoryGitHostClient>()
  const changedAt = new Map<string, Date>()
  const app = w.app({ config: { ...w.deps.config, advisoriesUrl: ADVISORIES } })
  const queue = createJobQueue(w.t.db)
  const env: PackagesEnv = { ...packagesEnv(app.deps), advisoriesUrl: ADVISORIES, fetch: advisories.fetch, hostOf: (_org, { id }) => hosts.get(id) ?? null }
  const registry = new JobRegistry()
  registerPackageJobs(registry, env, app.deps)
  const flag = async (key: string, isOn: boolean) => {
    await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: isOn, percent: isOn ? 100 : 0 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await w.deps.flags.refresh()
    await app.deps.flags.refresh()
  }
  let deliveries = 0
  /** Whoever comes back after days has signed in again. */
  const signedIn = () => w.t.admin`update user_sessions set idle_expires_at = ${new Date(w.clock.now + 3_600_000)}, absolute_expires_at = ${new Date(w.clock.now + 86_400_000)}, last_seen_at = ${new Date(w.clock.now)}`
  const world: PackagesWorld = {
    f, app, env, queue, advisories, hosts, changedAt, flag, registry,
    async repository(name, files = {}, { orgId, defaultBranch = 'main' } = {}) {
      const id = await f.newRepository(name, { defaultBranch, ...(orgId ? { orgId } : {}) })
      const host = new InMemoryGitHostClient(defaultBranch, files as Record<string, string>)
      ;(host as { lastChangeOf?: unknown }).lastChangeOf = async (_repo: unknown, commitSha: string, path: string) => ({ commitSha, at: changedAt.get(`${id}:${path}`) ?? null })
      hosts.set(id, host)
      return { id, host, name }
    },
    async push(repositoryId, files, branch = 'main') {
      const host = hosts.get(repositoryId)!
      const before = host.branches.get(branch)
      const after = host.push(branch, files)
      for (const path of Object.keys(files)) changedAt.set(`${repositoryId}:${path}`, new Date(w.clock.now))
      const [row] = await w.t.admin`select org_id, installation_id, full_name from repositories where id = ${repositoryId}`
      return followPush(env, {
        provider: 'github', orgId: row.org_id, installationId: row.installation_id, repositoryId, deliveryId: `d-${++deliveries}`, event: 'push', action: null,
        payload: { ref: `refs/heads/${branch}`, before, after, repository: { full_name: row.full_name, default_branch: 'main' }, commits: [] },
      } as unknown as GitEvent)
    },
    async ask(who, method, path, body, org = f.org) {
      await signedIn()
      return app.call(who, method, `/api/v1/orgs/${org}/security/packages${path}`, body)
    },
    async question(q, who = f.ctx.members.A.editor, more = '') {
      const answer = await world.ask(who, 'GET', `/answer?q=${encodeURIComponent(q)}${more}`)
      if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text.slice(0, 400)}`)
      return answer.body
    },
    async overview(who = f.ctx.members.A.editor) {
      const answer = await world.ask(who, 'GET', '')
      if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text.slice(0, 400)}`)
      return answer.body
    },
    async repositories(query = '', who = f.ctx.members.A.editor) {
      const answer = await world.ask(who, 'GET', `/repositories${query}`)
      if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text.slice(0, 400)}`)
      return answer.body
    },
    async work({ kinds = KINDS, signal = new AbortController().signal } = {}) {
      const failed: Error[] = []
      for (let round = 0; round < 40; round++) {
        let ran = 0
        for (const kind of SCHEDULED) if (kinds.includes(kind)) await registry.get(kind)!.handler({}, contextOf({ id: Bun.randomUUIDv7(), kind, orgId: null, attempt: 1, maxAttempts: 1 }, signal))
        await w.t.admin`update jobs set run_at = now() - interval '1 second' where kind = any(${w.t.admin.array([...kinds], 'TEXT')}) and status in ('queued', 'failed') and run_at <= ${new Date(w.clock.now + 1_000)}`
        for (;;) {
          const [job] = await queue.claim('test-worker', [...kinds], 1, 60)
          if (!job) break
          ran++
          try {
            await registry.get(job.kind)!.handler(job.payload, contextOf(job, signal))
            await queue.complete(job.id, 'test-worker')
          } catch (error) {
            if (error instanceof RetryJobAt) await w.t.admin`update jobs set status = 'queued', run_at = ${error.retryAt}, locked_by = null, locked_until = null where id = ${job.id}`
            else {
              await queue.fail(job.id, 'test-worker', error)
              failed.push(error as Error)
            }
          }
        }
        if (ran === 0) return failed
      }
      throw new Error('the jobs do not end')
    },
    async later(ms) {
      w.clock.now += ms
      const failed = await world.work()
      if (failed.length > 0) throw failed[0]
    },
    close: () => f.close(),
  }
  const contextOf = (job: { id: string; kind: string; orgId: string | null; attempt: number; maxAttempts: number }, signal: AbortSignal): JobContext => ({
    jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal, db: w.t.db, queue, now: () => new Date(w.clock.now),
  })
  await flag('cloud.findings', true)
  return world
}
