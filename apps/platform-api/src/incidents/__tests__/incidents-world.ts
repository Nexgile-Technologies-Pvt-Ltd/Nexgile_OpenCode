/**
 * A world for the tests of the incidents (AUT-6): alarms come in through the public address of a project as Grafana posts them, the jobs run as the worker runs them, the
 * threads are DOR-1's at a made-up runner (test/helpers/threads-world.ts), and a made-up channel takes what is told and answers as Slack's webhook does.
 *
 * The clock does not move by itself. `jobs` lets time go by until nothing is left to do within the next minute.
 */
import { createJobQueue } from '@nexgile/db'
import type { AddIncidentAgentBody, Incident, IncidentAgent, Incidents } from '@nexgile/platform-client'
import type { IncidentReport } from '@nexgile/shared/threads/incident-report'
import { threadsWorld, type RunnerThread, type ThreadsWorld } from '../../../test/helpers/threads-world.ts'
import { BASE, type Answer, type Person } from '../../../test/helpers/two-orgs.ts'
import { handoffConfigOf } from '../../agent-limits/limits.ts'
import { WORK_JOB } from '../../cowork/threads/service.ts'
import { budgetBounds } from '../../handoff/service.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../jobs/registry.ts'
import type { FetchRules } from '../../knowledge/connections/session.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../specs/store.ts'
import { watchIncidents } from '../follow.ts'
import { registerIncidentJobs } from '../jobs.ts'
import { BEGIN_JOB, GATHER_JOB, REPAIR_JOB, REPAIR_OVER_JOB, SAY_JOB, TELL_JOB, TIDY_JOB } from '../queue.ts'
import type { SetUpEnv } from '../service.ts'
import { incidentsEnvOf } from '../setup.ts'

const KINDS = [GATHER_JOB, BEGIN_JOB, SAY_JOB, TELL_JOB, REPAIR_JOB, REPAIR_OVER_JOB, TIDY_JOB, WORK_JOB]
export const HOOK = 'https://hooks.slack.com/services/T0/B0/'

export interface AlarmSays {
  /** What makes it another alarm. */
  name: string
  service?: string | null
  environment?: string
  severity?: string
  summary?: string
  description?: string
  state?: 'firing' | 'resolved'
  link?: string
}
export interface IncidentsWorld {
  t: ThreadsWorld
  env: SetUpEnv
  A: string
  P: ThreadsWorld['P']
  /** A project of everybody in the organisation, and its address for alarms. */
  project: { id: string; secret: string }
  /** Where the threads of `agent` work: the owner's, in which Dana and the admin work too. */
  workspace: string
  flag(key: string, on: boolean): Promise<void>
  ask(who: Person | null, method: string, path: string, body?: unknown, org?: string): Promise<Answer>
  newProject(visibility?: 'private' | 'organisation'): Promise<{ id: string; secret: string }>
  agent(more?: Partial<AddIncidentAgentBody>, who?: Person): Promise<IncidentAgent>
  alarm(says: AlarmSays | readonly AlarmSays[], to?: { secret: string }): Promise<void>
  /** Runs the jobs that are due; `forMs`: lets so much time go by, step by step. Answers what failed. */
  jobs(forMs?: number): Promise<Error[]>
  /** What the channel took, and what it answers instead of "ok". */
  channel: { got: Array<{ url: string; body: Record<string, any> }>; answer: (() => Response) | null }
  texts(): string[]
  list(who?: Person, query?: string): Promise<Incidents>
  get(id: string, who?: Person): Promise<Incident>
  /** The only incident there is. */
  one(): Promise<Incident>
  /** The thread of an incident at the runner, by the platform's id. */
  thread(id: string): RunnerThread
  reports(threadId: string, report: IncidentReport, ends?: boolean): Promise<void>
  /** Everything of the incidents goes, for the next test. */
  clear(): Promise<void>
  close(): Promise<void>
}

export const reportOf = (more: Partial<IncidentReport> = {}): IncidentReport => ({
  title: 'Checkout answers 500 since 3:02',
  since: '2026-12-28T02:02:00.000Z',
  found: true,
  summary: 'Every order opened its own connection to the database until there were none left.',
  effect: 'Every third order failed.',
  causes: [
    {
      what: 'Orders open a connection each', kind: 'code', change: { name: '#209', url: 'https://github.com/acme/app/pull/209', at: '2026-12-28T01:58:00.000Z' },
      speaksFor: [{ text: 'too many clients already', source: { name: 'log of checkout', url: 'https://grafana.shop.example/explore?1' } }], speaksAgainst: [],
    },
    { what: 'The database is too small', kind: 'setting', speaksFor: [{ text: '100 connections', source: { name: 'numbers of the database' } }], speaksAgainst: [{ text: 'It was enough for a year', source: { name: 'numbers of the database' } }] },
  ],
  doNow: 'Take #209 back.',
  repair: 'Use the pool in orders.ts again.',
  notLooked: [],
  times: [{ at: '2026-12-28T01:58:00.000Z', text: '#209 went live', source: { name: 'deployments', url: 'https://github.com/acme/app/pull/209' } }],
  later: ['A test that opens 200 orders at once'],
  ...more,
})

export async function incidentsWorld(tag: string): Promise<IncidentsWorld> {
  const t = await threadsWorld(tag)
  const { w, A, P } = t
  const channel: IncidentsWorld['channel'] = { got: [], answer: null }
  Object.assign(w.deps.incidentWebhooks, {
    resolve: async () => ['93.184.215.14'],
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      channel.got.push({ url: String(url instanceof Request ? url.url : url), body: JSON.parse(String(init?.body)) })
      return channel.answer?.() ?? new Response('ok')
    }) as unknown as typeof fetch,
  } satisfies FetchRules)
  const env: SetUpEnv = {
    ...incidentsEnvOf(w.deps),
    // the limits and the switch of the threads are those of their world
    mostUsd: async (tx) => budgetBounds(await handoffConfigOf(tx, t.config)).maxBudgetUsd,
    enabled: (orgId) => w.deps.flags.isEnabled('cloud.incident_agent', { orgId }) && t.flags['cloud.start_outside'],
  }
  const queue = createJobQueue(w.t.db)
  const registry = new JobRegistry()
  registerIncidentJobs(registry, env)
  const stop = watchIncidents(env)
  const flag = async (key: string, on: boolean) => {
    if (key in t.flags) t.flags[key as keyof typeof t.flags] = on
    await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: on, percent: on ? 100 : 0 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await w.deps.flags.refresh()
  }
  const ask: IncidentsWorld['ask'] = async (who, method, path, body, org = A) => {
    const answer = await w.call(who, method, `/api/v1/orgs/${org}${path}`, body)
    if (answer.status >= 500) console.error(w.logs().filter(({ level }) => level === 'error').at(-1))
    return answer
  }
  let projects = 0
  const newProject: IncidentsWorld['newProject'] = async (visibility = 'organisation') => {
    const key = `IN${String.fromCharCode(65 + (projects % 26))}${String.fromCharCode(65 + (Math.floor(projects++ / 26) % 26))}`
    const id = await w.t.db.withOrg(
      A,
      async (tx) => {
        const actor = { userId: P.owner.userId, source: 'person' as const }
        const sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
        const p = await createProject(tx, sctx, actor, { name: `Shop ${key}`, key, description: 'AUT-6', visibility })
        await putMember(tx, sctx, actor, p.id, P.dana.userId, 'editor')
        return p.id
      },
      { userId: P.owner.userId },
    )
    const made = await ask(P.dana, 'POST', `/spec-projects/${id}/feedback-alarms`, { madeAt: null })
    if (made.status !== 201) throw new Error(`no address: ${made.text}`)
    return { id, secret: new URL(made.body.url).pathname.split('/').at(-1)! }
  }
  await flag('cloud.incident_agent', true)
  await flag('cloud.start_outside', true)
  const project = await newProject()
  let agents = 0
  // Dana works there too
  const workspace = await t.workspace(P.owner, [t.repos.app.id], { editors: [P.dana, P.admin] })

  const step = async (): Promise<{ failed: Error[]; ran: number }> => {
    const failed: Error[] = []
    let ran = 0
    // the queue has the clock of the database, the test its own
    await w.t.admin`update jobs set run_at = now() - interval '1 second' where kind = any(${w.t.admin.array(KINDS, 'TEXT')}) and status in ('queued', 'failed') and run_at <= ${new Date(w.clock.now)}`
    for (const job of await queue.claim('test-worker', KINDS.filter((kind) => kind !== WORK_JOB), 200, 60)) {
      ran++
      const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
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
    const threads = await t.jobs(WORK_JOB)
    failed.push(...threads.filter((error) => error !== null))
    return { failed, ran: ran + threads.length }
  }
  const world: IncidentsWorld = {
    t, env, A, P, project, workspace, flag, ask, newProject, channel,
    async agent(more = {}, who = P.owner) {
      const added = await ask(who, 'POST', '/incident-agents', {
        name: `Look into alerts ${++agents}`, projectIds: [project.id], repositoryIds: [t.repos.app.id], workspaceId: workspace, tell: { to: 'webhook', address: `${HOOK}${agents}` }, timeZone: 'Europe/Berlin', ...more,
      })
      if (added.status !== 201) throw new Error(`${added.status} ${added.text}`)
      return added.body
    },
    async alarm(says, to = project) {
      const at = new Date(w.clock.now).toISOString()
      const body = {
        receiver: 'nexgile', status: 'firing', externalURL: 'https://grafana.shop.example/', version: '1', orgId: 1,
        alerts: [says].flat().map(({ name, service = 'checkout', environment = 'production', severity = 'critical', summary = name, description = 'More than 2 % for 5 minutes.', state = 'firing', link = 'https://grafana.shop.example/alerting/1' }: AlarmSays) => ({
          status: state, labels: { alertname: name, ...(service ? { service_name: service } : {}), deployment_environment: environment, severity }, annotations: { summary, description }, startsAt: at,
          endsAt: state === 'resolved' ? at : '0001-01-01T00:00:00Z', generatorURL: link, fingerprint: new Bun.CryptoHasher('md5').update(`${name} ${service}`).digest('hex').slice(0, 16),
        })),
      }
      const res = await w.fetch(`${BASE}/api/v1/feedback/alarms/${to.secret}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      if (res.status >= 300) throw new Error(`the alarm was refused: ${res.status} ${await res.text()}`)
    },
    async jobs(forMs = 45_000) {
      const failed: Error[] = []
      const end = w.clock.now + forMs
      for (;;) {
        const { failed: some, ran } = await step()
        failed.push(...some)
        if (ran > 0) continue
        if (w.clock.now >= end) return failed
        w.clock.now = Math.min(end, w.clock.now + 5_000)
      }
    },
    texts: () => channel.got.map(({ body }) => String(body.text ?? JSON.stringify(body))),
    async list(who = P.owner, query = '') {
      const answer = await ask(who, 'GET', `/incidents${query}`)
      if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text}`)
      return answer.body
    },
    async get(id, who = P.owner) {
      const answer = await ask(who, 'GET', `/incidents/${id}`)
      if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text}`)
      return answer.body
    },
    async one() {
      const { items } = await world.list()
      if (items.length !== 1) throw new Error(`there are ${items.length} incidents`)
      return world.get(items[0]!.id)
    },
    thread(id) {
      const thread = t.at.get(id)
      if (!thread) throw new Error(`the runner has no thread ${id}`)
      return thread
    },
    reports: (threadId, incident, ends = true) => t.say(threadId, { incident, ...(ends ? t.report('finished', 'I reported it.') : {}) }),
    async clear() {
      for (const table of ['incidents', 'incident_agents', 'feedback_items', 'cowork_threads']) await w.t.admin.unsafe(`delete from ${table} where org_id = '${A}'`)
      await w.t.admin`delete from jobs`
      channel.got.length = 0
      channel.answer = null
      t.starts.length = 0
      t.sends.length = 0
      t.at.clear()
      t.instead.start = t.instead.send = null
      // the limits of a person and of an address start again
      w.clock.now += 3_601_000
    },
    async close() {
      stop()
      await t.close()
    },
  }
  return world
}
