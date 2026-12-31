/** Two organisations, a SonarQube, the SonarQube of the cloud and a Snyk, all made up, and the platform's own jobs, for the tests of other scanners (SCN-3). */
import { expect } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { createFakeNetwork, type FakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { createFakeSnyk, createFakeSonar, type FakeSnyk, type FakeSonar } from '../../../../test/fakes/fake-scanners.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import type { Answer, Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { type JobContext, JobRegistry, RetryJobAt } from '../../../jobs/registry.ts'
import { type BatchesEnv } from '../../batches/run.ts'
import { batchesEnv } from '../../batches/env.ts'
import { findingsWorld, type FindingsWorld } from '../../findings/__tests__/world.ts'
import type { SourcesEnv } from '../env.ts'
import { registerSourceJobs } from '../jobs.ts'
import { sourcesEnv } from '../readers.ts'
import { runPullRequests, type RunPullRequests } from '../../../handoff/pull-requests.ts'

export const SONAR = 'https://sonar.fabrikam.test'
export const KEYS = { sonar: 'made-up-sonar-key', cloud: 'made-up-cloud-key', snyk: 'made-up-snyk-key' } as const
export const SNYK_ORG = '4a18d42f-0706-4ad0-b127-24078731fbed'

export interface SourcesWorld {
  f: FindingsWorld
  app: WorldApp
  net: FakeNetwork
  server: SourceServer
  sonar: FakeSonar
  cloud: FakeSonar
  snyk: FakeSnyk
  env: SourcesEnv
  batches: BatchesEnv
  queue: JobQueue
  pullRequests: { of: RunPullRequests }
  ask(who: Person | null, method: string, path: string, body?: unknown, org?: string): Promise<Answer>
  /** Runs what is due until nothing is, as the workers do; answers what failed. A job that waits for its time is run when the clock is there. */
  jobs(options?: { kinds?: readonly string[]; most?: number; signal?: AbortSignal }): Promise<Error[]>
  /** A SonarQube that the organisation reads, read to its end. */
  sonarSource(more?: object): Promise<string>
  snykSource(more?: object): Promise<string>
  flag(key: string, on: boolean): Promise<void>
  close(): Promise<void>
}

export const KINDS = ['security.sources_due', 'security.source_read', 'security.source_write', 'security.batch_next', 'security.batches_due', 'security.repair_names'] as const

export async function sourcesWorld(tag: string, on?: FindingsWorld): Promise<SourcesWorld> {
  const f = on ?? (await findingsWorld(tag))
  const { w } = f
  const now = () => w.clock.now
  const [sonar, cloud, snyk] = [createFakeSonar({ host: 'sonar.fabrikam.test', now }), createFakeSonar({ host: 'sonarcloud.io', organization: 'fabrikam', now }), createFakeSnyk({ now })]
  const server = await serveSources([sonar, cloud, snyk])
  const net = createFakeNetwork()
  for (const host of ['sonar.fabrikam.test', 'sonarcloud.io', 'api.snyk.io', 'api.eu.snyk.io']) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  net.route('sonar.inside.test', { addresses: ['10.0.0.5'], port: server.port })
  sonar.token(KEYS.sonar, { administer: true })
  cloud.token(KEYS.cloud, { administer: true })
  snyk.token(KEYS.snyk, { orgs: [SNYK_ORG], write: true })
  sonar.rule('typescript:S2077', 'Queries should not be put together out of texts', [89])
  const app = w.app({ deps: { gitTokens: { ...w.deps.gitTokens, fetchRules: { resolve: net.resolve, fetch: net.fetch } } } })
  const queue = createJobQueue(w.t.db)
  const env = sourcesEnv(app.deps)
  const batches = batchesEnv(app.deps)
  const pullRequests = { of: runPullRequests(app.deps) }
  const registry = new JobRegistry()
  registerSourceJobs(registry, env, batches, {
    db: w.t.db,
    pullRequests: { repository: (tx, id) => pullRequests.of.repository(tx, id), read: (org, repository, n) => pullRequests.of.read(org, repository, n), write: (org, repository, n, body) => pullRequests.of.write(org, repository, n, body) },
  })
  const flag = async (key: string, isOn: boolean) => {
    await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: isOn, percent: isOn ? 100 : 0 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await w.deps.flags.refresh()
    await app.deps.flags.refresh()
  }
  const world: SourcesWorld = {
    f, app, net, server, sonar, cloud, snyk, env, batches, queue, pullRequests, flag,
    ask: (who, method, path, body, org = f.org) => app.call(who, method, `/api/v1/orgs/${org}/security${path}`, body),
    async jobs({ kinds = KINDS, most = 500, signal = new AbortController().signal } = {}) {
      const failed: Error[] = []
      // time goes by between a press and its job
      w.clock.now += 1_000
      // the queue has the clock of the database, the test its own
      await w.t.admin`update jobs set run_at = now() - interval '1 second' where kind = any(${w.t.admin.array([...kinds], 'TEXT')}) and status in ('queued', 'failed') and run_at <= ${new Date(w.clock.now)}`
      for (let n = 0; n < most; n++) {
        const [job] = await queue.claim('test-worker', [...kinds], 1, 60)
        if (!job) return failed
        const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
        try {
          await registry.get(job.kind)!.handler(job.payload, ctx)
          await queue.complete(job.id, 'test-worker')
        } catch (error) {
          if (error instanceof RetryJobAt) await w.t.admin`update jobs set status = 'queued', run_at = ${error.retryAt}, locked_by = null, locked_until = null where id = ${job.id}`
          else {
            await queue.fail(job.id, 'test-worker', error)
            failed.push(error as Error)
          }
        }
      }
      throw new Error('the jobs do not end')
    },
    async sonarSource(more = {}) {
      const added = await world.ask(f.ctx.members.A.admin, 'POST', '/sources', { kind: 'sonarqube', address: SONAR, key: KEYS.sonar, ...more })
      expect([added.status, added.text.slice(0, 300)]).toEqual([201, added.text.slice(0, 300)])
      expect(await world.jobs()).toEqual([])
      return added.body.id
    },
    async snykSource(more = {}) {
      const added = await world.ask(f.ctx.members.A.admin, 'POST', '/sources', { kind: 'snyk', account: SNYK_ORG, key: KEYS.snyk, ...more })
      expect([added.status, added.text.slice(0, 300)]).toEqual([201, added.text.slice(0, 300)])
      expect(await world.jobs()).toEqual([])
      return added.body.id
    },
    async close() {
      await server.stop()
      if (!on) await f.close()
    },
  }
  await flag('cloud.findings', true)
  return world
}
