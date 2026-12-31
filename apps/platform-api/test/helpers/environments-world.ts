/**
 * The world of the tests of environments (MCH-3): PostgreSQL, the API, the runner services with the fake provider, and machines that answer as the
 * runner does (`apps/cloud-runner/src/environment`) without doing the work: what each says is written by the test (`machines.says`).
 *
 * `pass()` is one look of the worker: what is due begins, each build goes a step further, the machines follow, and the copies that were asked for are
 * made. The clock is the world's, so nothing waits.
 */
import { createJobQueue } from '@nexgile/db'
import type { EnvironmentBuildView } from '@nexgile/platform-client'
import { createAuditSink } from '../../src/audit/sink.ts'
import { testConfig, type PlatformConfig } from '../../src/config.ts'
import { advanceBuilds, COPY_JOB } from '../../src/environments/advance.ts'
import { diskChooser } from '../../src/environments/choose.ts'
import { copyDisk } from '../../src/environments/copy.ts'
import { beginDueBuilds } from '../../src/environments/due.ts'
import type { AppDeps } from '../../src/http/deps.ts'
import { environmentsEnvOf, ENVIRONMENTS_FLAG, type EnvironmentsEnv } from '../../src/environments/env.ts'
import { FlagService } from '../../src/flags/flags.ts'
import { dbFlagSource } from '../../src/flags/store.ts'
import { FLAGS } from '../../src/flags/registry.ts'
import { RunnerCallError, type RunnerCallDeps } from '../../src/modules/runners/call-runner.ts'
import { createRunnerServices, type RunnerServices } from '../../src/modules/runners/index.ts'
import { FakeRunnerProvider, type FakeRunnerProviderOptions } from '../../src/modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../../src/observability/logger.ts'
import { createHttpMetrics } from '../../src/observability/metrics.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './two-orgs.ts'

export interface Asked {
  workspaceId: string
  channel: string
  request: Record<string, any>
}

/** What a machine says next: a part of its answer, or an error that it throws. `asked`: how often this machine was asked before. */
export type Script = (asked: number, call: Asked) => Record<string, unknown> | Error

export const GOOD: Record<string, unknown> = { phase: 'good', bytes: 5_000_000_000, times: { cloning: 1_000, steps: 2_000 } }
export const COMMIT = 'c'.repeat(40)

/** Clones, then two steps with a line each, then well. */
export const goesWell: Script = (asked, { request }) => {
  if (asked === 0) return { phase: 'cloning' }
  if (asked === 1) return { phase: 'steps', steps: stepsOf('done', 'running'), lines: [lineOf(1, 'added 1200 packages')] }
  return { ...GOOD, steps: stepsOf('done', 'done'), lines: [lineOf(1, 'added 1200 packages'), lineOf(2, 'built')].filter((l) => l.seq > (request.after ?? 0)) }
}

export const stepsOf = (...states: string[]) => states.map((state, i) => ({ kind: 'step', label: `step ${i}`, repository: 'acct/repo', folder: '', minutes: 10, state }))
export const lineOf = (seq: number, text: string) => ({ seq, step: 0, at: '2026-12-31T01:00:00.000Z', text })
export const silent = () => new RunnerCallError('timeout', 'the runner did not answer')
export const refuses = (reason: string) => new RunnerCallError('refused', 'the runner refused', 'HANDLER_ERROR', { cause: { data: { reason } } })

export class FakeBuilders {
  readonly asked: Asked[] = []
  says: Script = goesWell
  private readonly counts = new Map<string, number>()

  readonly callRunner: RunnerCallDeps['callRunner'] = (async (target: { workspaceId: string }, channel: string, args: readonly unknown[]) => {
    const call: Asked = { workspaceId: target.workspaceId, channel, request: args[1] as Record<string, any> }
    this.asked.push(call)
    if (channel === 'environmentBuild:stop') return { stopping: true }
    const n = this.counts.get(call.workspaceId) ?? 0
    this.counts.set(call.workspaceId, n + 1)
    const said = this.says(n, call)
    if (said instanceof Error) throw said
    const repositories = (this.asked.find((a) => a.workspaceId === call.workspaceId && a.channel === 'environmentBuild:start')?.request.repositories ?? []) as Array<{ id: string }>
    return {
      buildId: call.request.buildId, phase: 'cloning', reading: null, times: {}, steps: [], error: null, bytes: null, lines: [], more: false,
      commits: n === 0 ? [] : repositories.map(({ id }) => ({ repositoryId: id, branch: 'main', commit: COMMIT })),
      ...said,
    }
  }) as RunnerCallDeps['callRunner']

  of(channel: string): Asked[] {
    return this.asked.filter((a) => a.channel === `environmentBuild:${channel}`)
  }
}

export interface EnvironmentsWorld {
  w: OrgsWorld
  ctx: TwoOrgContext
  app: WorldApp
  env: EnvironmentsEnv
  /** What the service has, with these machines and switches. */
  deps: AppDeps
  fake: FakeRunnerProvider
  runners: RunnerServices
  machines: FakeBuilders
  logs: ReturnType<typeof createCapturingLogger>
  /** Another worker with its own memory and, with `db`, its own way to the database. */
  worker(changes?: Partial<EnvironmentsEnv>): EnvironmentsEnv
  /** One look, two seconds after the last one. `copies: false`: the jobs that copy disks do not run. */
  pass(env?: EnvironmentsEnv, opts?: { copies?: boolean }): Promise<void>
  /** Looks until no build is under way, at most `max` times. */
  finish(environmentId: string, max?: number): Promise<EnvironmentBuildView>
  repository(orgId: string, opts?: { name?: string; provider?: 'github' | 'generic'; isRemoved?: boolean }): Promise<{ id: string; fullName: string }>
  /** Adds one through the API, as the organisation's admin. */
  environment(orgId: string, body?: Record<string, unknown>): Promise<{ id: string; repositoryId: string }>
  path(orgId: string, tail?: string): string
  who(orgId: string): Person
  /** A new app, whose limits of requests a minute begin again. */
  freshApp(): WorldApp
  copyJobs(): Promise<number>
  close(): Promise<void>
}

/** A time zone in which it is noon: the build of the night is far away, whenever the tests run. */
const zoneAtNoon = (now: number): string => {
  const ahead = 12 - new Date(now).getUTCHours()
  // The names of these zones count the other way round: Etc/GMT-3 is three hours ahead of UTC
  return ahead === 0 ? 'Etc/UTC' : `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`
}

/** Every switch as it is, but this one on. */
export const OPEN_FLAGS = FLAGS.map((flag) => (flag.key === ENVIRONMENTS_FLAG || flag.key.startsWith('studio.') ? { ...flag, defaultOn: true } : flag))

export async function environmentsWorld(tag: string, o: { provider?: FakeRunnerProviderOptions; runners?: Partial<PlatformConfig['runners']> } = {}): Promise<EnvironmentsWorld> {
  const w = await orgsWorld()
  const ctx = await twoOrgs(w, tag)
  const base = testConfig()
  const config: PlatformConfig = { ...base, runners: { ...base.runners, startTimeoutSeconds: 60, maxRunning: 1_000, maxRunningRunners: 1_000, maxWorkspaces: 1_000, ...o.runners } }
  const logs = createCapturingLogger({ env: 'test', version: 'test' })
  const fake = new FakeRunnerProvider(o.provider)
  const auditSink = createAuditSink({ db: w.t.db, env: 'test' })
  const runners = createRunnerServices({ config, db: w.t.db, logger: logs.logger, metrics: createHttpMetrics(), auditSink, keys: w.deps.keys, now: () => w.clock.now, provider: fake, inProcess: false, chooseDisk: diskChooser((orgId) => flags.isEnabled(ENVIRONMENTS_FLAG, { orgId })) })
  const machines = new FakeBuilders()
  const runnerCalls: RunnerCallDeps = { callRunner: machines.callRunner, subscribeRunner: () => { throw new Error('nobody listens to a build') } }
  const flags = new FlagService({ env: 'test', source: dbFlagSource(w.t.db), logger: logs.logger, now: () => w.clock.now, definitions: OPEN_FLAGS })
  const deps = { runners, runnerCalls: { ...runnerCalls, openConnections: () => 0, close: async () => {} } as AppDeps['runnerCalls'], flags }
  const freshApp = () => w.app({ config: { runners: config.runners }, deps })
  let app = freshApp()
  const all = { ...w.deps, ...deps, auditSink, logger: logs.logger } as unknown as AppDeps
  const worker: EnvironmentsWorld['worker'] = (changes = {}) => ({ ...environmentsEnvOf(all), ...changes })
  const env = worker()
  const queue = createJobQueue(w.t.db)
  let n = 0

  const pass: EnvironmentsWorld['pass'] = async (by = env, { copies = true } = {}) => {
    w.clock.now += 2_000
    await beginDueBuilds(by)
    await advanceBuilds(by, queue)
    await runners.reconciler!.pass()
    if (!copies) return
    const jobs = (await w.t.admin`delete from jobs where kind = ${COPY_JOB} returning org_id, payload`) as Array<{ org_id: string; payload: { build_id: string } }>
    for (const job of jobs) await copyDisk(by, job.org_id, job.payload.build_id)
  }
  const path = (orgId: string, tail = '') => `/api/v1/orgs/${orgId}/environments${tail}`
  const who = (orgId: string) => (orgId === ctx.orgB.id ? ctx.members.B.admin : ctx.members.A.admin)

  const repository: EnvironmentsWorld['repository'] = async (orgId, opts = {}) => {
    const k = ++n
    const [installation, id] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const now = new Date(w.clock.now)
    const fullName = opts.name ?? `acct-${tag}-${k}/repo-${k}`
    const provider = opts.provider ?? 'github'
    if (provider === 'github') {
      await w.t.admin`
        insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
        values (${installation}, ${orgId}, 'github', ${`env-${tag}-${k}`}, ${`acct-${tag}-${k}`}, 'organization', 'selected', ${now}, ${now})`
    }
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at, removed_at)
      values (${id}, ${orgId}, ${installation}, 'github', ${`env-${tag}-${k}`}, ${fullName}, 'main', true, ${`https://github.com/${fullName}`}, ${`https://github.com/${fullName}.git`}, ${now}, ${opts.isRemoved ? now : null})`
    return { id, fullName }
  }

  return {
    w, ctx, env, deps: all, fake, runners, machines, logs, worker, pass, path, who, repository, freshApp,
    get app() { return app },
    async finish(environmentId, max = 60) {
      for (let i = 0; i < max; i++) {
        const [row] = (await w.t.admin`select org_id, number, is_active from environment_builds where environment_id = ${environmentId} order by number desc limit 1`) as Array<{ org_id: string; number: number; is_active: boolean }>
        if (row && !row.is_active) {
          app = freshApp()
          return (await app.call(who(row.org_id), 'GET', path(row.org_id, `/${environmentId}/builds/${row.number}`))).body.build
        }
        await pass()
      }
      throw new Error(`the build of ${environmentId} did not end in ${max} looks`)
    },
    async environment(orgId, body = {}) {
      const repositoryId = (body.repositoryId as string | undefined) ?? (body.description === undefined ? (await repository(orgId)).id : '')
      app = freshApp()
      const res = await app.call(who(orgId), 'POST', path(orgId), { timeZone: zoneAtNoon(w.clock.now), ...(repositoryId ? { repositoryId } : {}), ...body })
      if (res.status !== 201) throw new Error(`adding an environment answered ${res.status} ${res.text}`)
      return { id: res.body.environment.id, repositoryId }
    },
    async copyJobs() {
      const [row] = (await w.t.admin`select count(*)::int as n from jobs where kind = ${COPY_JOB}`) as Array<{ n: number }>
      return row!.n
    },
    async close() {
      await runners.close()
      fake.close()
      await w.close()
    },
  }
}
