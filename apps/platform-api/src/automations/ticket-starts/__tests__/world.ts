/**
 * DOR-7 (#2312): what the integration tests of the agents in tickets share: the made-up Jiras of the trackers' tests (Cloud and Data
 * Center) and the made-up runner of the threads from outside, over the same two organisations; a project of Jira that Specs follows, with
 * its webhook, an account that writes and linked people; and one worker that runs every job which belongs to it, whose clock moves with them.
 *
 * `settle` brings every message of Jira to its address and runs the jobs until nothing is left to do now; `later` lets time go by.
 */
import { createJobQueue } from '@nexgile/db'
import type { FlagKey, UpdateTicketStartsBody } from '@nexgile/platform-client'
import { jiraMention, jiraText, type FakeJira, type JiraMessage, type JiraPerson } from '../../../../test/fakes/fake-jira.ts'
import { threadsWorld, type RunnerThread, type ThreadSays, type ThreadsWorld } from '../../../../test/helpers/threads-world.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../../specs/activity.ts'
import { automationsEnvOf } from '../../routes.ts'
import { registerAutomationJobs, startAutomationTriggers } from '../../triggers/index.ts'
import { EVENT_JOB } from '../../triggers/queue.ts'
import { registerCoworkThreadJobs } from '../../../cowork/threads/dispatcher.ts'
import { ROOM_JOB } from '../../../cowork/threads/store.ts'
import { STOP_JOB, WORK_JOB } from '../../../cowork/threads/service.ts'
import { changeFlag } from '../../../flags/store.ts'
import { workItemsEnv } from '../../../specs/work-items/live.ts'
import { A, add, app, c, capture, clear, closed, cloud, closeWorld, connect, connections, drain, linear, openWorld, own, P, project, w, type Job } from '../../../trackers/__tests__/trackers-world.ts'
import { runJob, sending, started, writerIn, writerTokens } from '../../../trackers/send/__tests__/send-world.ts'
import { bring, clearItems, hookByHand, item, minute, set, syncing } from '../../../trackers/sync/__tests__/sync-world.ts'
import { savePeople } from '../../../trackers/sync/store.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { createTicketHearHandler } from '../decide.ts'
import { tidyTicketAgents } from '../jobs.ts'
import { createTicketLookHandler } from '../lost.ts'
import { TICKET_HEAR_JOB, TICKET_LOOK_JOB, TICKET_WRITE_JOB } from '../queue.ts'
import { createTicketWriteHandler, watchTicketRuns, type TicketWriteDeps } from '../writing.ts'

export { A, app, bring, c, capture, cloud, connections, item, jiraMention, jiraText, minute, own, P, project, w }
export type { FakeJira, JiraMessage, JiraPerson, Person, RunnerThread, Answer }

export let T: ThreadsWorld
/** What the switch says. */
export const agents = { on: true, comments: true }
const registry = new MetricsRegistry()
export const heard = registry.counter('ticket_agent_news_total', 'x', ['result'])
export const wrote = registry.counter('ticket_agent_comments_total', 'x', ['kind', 'result'])
export const PUBLIC = 'https://app.nexgile.test'
export const deps = (): TicketWriteDeps => ({ connections, enabled: () => agents.on && syncing.on && sending.on, comments: () => agents.comments, publicUrl: PUBLIC, heard, wrote })

let unwatch: () => void = () => undefined
/** Editors' workspaces, with the repository of the project in them. */
export const WS = { editor: '', owner: '' }

export async function open(tag: string): Promise<void> {
  await openWorld(tag)
  T = await threadsWorld(tag, { w, c })
  WS.editor = await T.workspace(P.editor, [T.repos.app.id])
  WS.owner = await T.workspace(P.owner, [T.repos.app.id])
  await flag('cloud.ticket_agents', true)
  await flag('cloud.start_outside', true)
  unwatch = watchTicketRuns({ now: () => w.clock.now, logger: capture.logger, workItems: { ...workItemsEnv(w.deps).work, now: () => w.clock.now } })
}
export async function flag(key: FlagKey, on: boolean): Promise<void> {
  await changeFlag(w.t.db, key, () => ({ enabled: on, ...(on ? { allowOrgs: [A, c.orgB.id] } : {}) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'DOR-7 test' })
  await app.deps.flags.refresh()
}
export async function close(): Promise<void> {
  unwatch()
  await T?.close()
  await closeWorld()
}
export async function fresh(): Promise<void> {
  agents.on = agents.comments = sending.on = webhooks.arrive = true
  Object.assign(T.instead, { start: null, send: null, read: null })
  Object.assign(T.config, { defaultBudgetUsd: 5, maxBudgetUsd: 50, personRunsPerHour: 1000, activePerOrg: 1000, orgDailyBudgetUsd: 1_000_000 })
  for (const table of ['cowork_threads', 'ticket_agent_settings', 'spec_project_repositories', 'automations']) await w.t.admin.unsafe(`delete from ${table}`)
  await w.t.admin`delete from jobs where kind like 'ticket_agents.%' or kind like 'cowork_threads.%'`
  await clear()
  await clearItems()
  T.at.clear()
  T.starts.length = T.sends.length = 0
}

// ── a project that is followed ───────────────────────────────────────────────

export interface Shop {
  jira: FakeJira
  trackerId: string
  address: string
  /** Of the connection: the one that writes. */
  agent: JiraPerson
  /** Linked to the editor, to the viewer, and to nobody. */
  ann: JiraPerson
  vic: JiraPerson
  stranger: JiraPerson
  p: ReturnType<FakeJira['project']>
}
export const settingsPath = (trackerId: string) => `/api/v1/orgs/${A}/ticket-starts/${trackerId}`
export async function change(trackerId: string, body: Omit<UpdateTicketStartsBody, 'version'>, who: Person = P.owner): Promise<Answer> {
  const now = await app.call(P.owner, 'GET', settingsPath(trackerId))
  if (now.status !== 200) throw new Error(`the settings answered ${now.status} ${now.text}`)
  return app.call(who, 'PATCH', settingsPath(trackerId), { ...body, version: now.body.item.version })
}
export const link = (address: string, who: JiraPerson, userId: string, jira: FakeJira) =>
  w.t.db.withOrg(A, (tx) => savePeople(tx, address, [{ accountId: jira.product === 'cloud' ? who.accountId : who.key, name: who.name, userId }], P.owner.userId, new Date(w.clock.now)))

export async function repository(id: string, to = project): Promise<void> {
  await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, created_at) values (${Bun.randomUUIDv7()}, ${A}, ${to}, ${id}, ${new Date(w.clock.now)})`
}

/** A project of Jira with everything there that an agent needs, and both ways switched on unless `on` says otherwise. */
export async function shop(o: { of?: 'cloud' | 'own'; on?: Partial<UpdateTicketStartsBody>; hook?: boolean; repositories?: string[]; without?: string[] } = {}): Promise<Shop> {
  const { of = 'cloud' } = o
  const jira = of === 'cloud' ? cloud : own
  const p = jira.project('SHOP', 'Web shop')
  p.addTicket({ title: 'An old one' })
  const agent = writerIn(jira, { ...(o.without ? { without: o.without } : {}), scopes: ['read:jira-work', 'write:jira-work', 'read:jira-user'] })
  const tracker = await add(await connect(of), p.id)
  await drain(tracker.id)
  await set(tracker.id, { on: true })
  await drain(tracker.id)
  await started(tracker.id, { credential: { token: writerTokens[of] } })
  const people = {
    ann: jira.person('Ann Editor', 'ann@fabrikam.test', { editor: true }),
    vic: jira.person('Vic Viewer', 'vic@fabrikam.test', { editor: true }),
    stranger: jira.person('A Stranger', 'stranger@elsewhere.test', { editor: true }),
  }
  await link(tracker.address, people.ann, P.editor.userId, jira)
  await link(tracker.address, people.vic, P.viewer.userId, jira)
  for (const id of o.repositories ?? [T.repos.app.id]) await repository(id)
  if (o.hook !== false) jira.webhook({ ...(await hookByHand(tracker.id)), project: 'SHOP' })
  const turned = await change(tracker.id, { assigned: true, mentioned: true, ...o.on })
  if (turned.status !== 200) throw new Error(`switching on answered ${turned.status} ${turned.text}`)
  await settle()
  jira.messages()
  jira.writes.length = 0
  return { jira, trackerId: tracker.id, address: tracker.address, agent, ...people, p }
}

/** Another connection of the same organisation follows the same project, in another project of Specs, with a webhook and an agent of its own. */
export async function secondConnection(s: Shop): Promise<string> {
  const other = closed
  const twin = await add(await connect('cloud'), s.p.id, other)
  await drain(twin.id)
  await set(twin.id, { on: true })
  await drain(twin.id)
  await started(twin.id, { credential: { token: writerTokens.cloud } })
  s.jira.webhook({ ...(await hookByHand(twin.id)), project: 'SHOP' })
  await repository(T.repos.app.id, other)
  const turned = await change(twin.id, { assigned: true, mentioned: true })
  if (turned.status !== 200) throw new Error(`the second one answered ${turned.status} ${turned.text}`)
  return twin.id
}

// ── the worker ───────────────────────────────────────────────────────────────

const threadJobs = new JobRegistry()
registerCoworkThreadJobs(threadJobs)
const MINE = [TICKET_HEAR_JOB, TICKET_LOOK_JOB, TICKET_WRITE_JOB, WORK_JOB, STOP_JOB, ROOM_JOB, 'trackers.apply', 'trackers.hear', 'trackers.send']
/** Of the jobs of the agents, what they came to. */
export const outcomes: string[] = []

async function runOne(job: Job): Promise<void> {
  if (!job.kind.startsWith('ticket_agents.')) {
    if (!job.kind.startsWith('cowork_threads.')) return void (await runJob(job))
    // not with `T.jobs`, which puts the jobs of all other threads off
    const queue = createJobQueue(w.t.db)
    try {
      await threadJobs.get(job.kind)!.handler(job.payload, { jobId: job.id, kind: job.kind, orgId: job.org_id, attempt: job.attempts + 1, maxAttempts: 5, log: capture.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) })
      return void (await w.t.admin`update jobs set status = 'done', attempts = attempts + 1 where id = ${job.id}`)
    } catch (err) {
      outcomes.push(`${job.kind}: ${err instanceof Error ? err.message : 'error'}`)
      return void (await w.t.admin`update jobs set attempts = attempts + 1, run_at = ${new Date(w.clock.now + 1_000)} where id = ${job.id}`)
    }
  }
  const ctx = { orgId: job.org_id, db: w.t.db, log: capture.logger, signal: new AbortController().signal, now: () => new Date(w.clock.now), jobId: job.id, attempt: job.attempts + 1, maxAttempts: 5 }
  const handler = { [TICKET_HEAR_JOB]: createTicketHearHandler, [TICKET_LOOK_JOB]: createTicketLookHandler }[job.kind] ?? createTicketWriteHandler
  try {
    outcomes.push(`${job.kind.replace('ticket_agents.', '')}: ${await handler(deps(), { random: () => 0 })(job.payload, ctx)}`)
    await w.t.admin`update jobs set status = 'done', attempts = attempts + 1 where id = ${job.id}`
  } catch (err) {
    outcomes.push(`${job.kind}: ${err instanceof Error ? `${err.message} ${(err.stack ?? '').split('\n').slice(1, 4).join(' ')}` : 'error'}`)
    await w.t.admin`update jobs set attempts = attempts + 1, run_at = ${new Date(w.clock.now + 1_000)} where id = ${job.id}`
  }
}

/** False: no message of a webhook arrives. */
export const webhooks = { arrive: true }
/** Every message of Jira and of Linear to its address. */
export async function bringAll(): Promise<number> {
  let n = 0
  if (!webhooks.arrive) for (const lost of [cloud, own, linear]) lost.messages()
  for (const m of linear.messages()) {
    const { status } = await bring(m)
    w.clock.now += 25
    // Linear takes nothing else for an answer
    if (status !== 200) throw new Error(`a message was answered ${status}`)
    n++
  }
  for (const jira of [cloud, own]) {
    for (const m of jira.messages()) {
      let { status } = await bring(m)
      // so many in one moment of this clock are more than one address may send
      while (status === 429) {
        w.clock.now += 5_000
        status = (await bring(m)).status
      }
      // and at most 50 in a second of one webhook are heard
      w.clock.now += 25
      if (status !== 202) throw new Error(`a message was answered ${status}`)
      n++
    }
  }
  return n
}

/** Until nothing is left that is due within `forMs` of now; the clock goes to each job's time. */
export async function settle(forMs = 5_000, max = 2_000): Promise<void> {
  let until = w.clock.now + forMs
  for (let i = 0; i < max; i++) {
    const brought = await bringAll()
    if (brought > 0) until = Math.max(until, w.clock.now + Math.min(forMs, 5_000))
    const [job] = (await w.t.admin`select id, org_id, kind, payload, run_at, attempts from jobs where kind = any(${`{${MINE.join(',')}}`}::text[]) and status in ('queued', 'failed') order by run_at, created_at limit 1`) as Job[]
    if (!job || job.run_at.getTime() > Math.max(until, w.clock.now)) {
      if (brought === 0) return
      continue
    }
    if (job.run_at.getTime() > w.clock.now) w.clock.now = job.run_at.getTime()
    await runOne(job)
  }
  throw new Error(`the jobs did not end: ${outcomes.slice(-20).join('; ')}`)
}
/** Time goes by. */
export async function later(ms: number): Promise<void> {
  const until = w.clock.now + ms
  await settle(ms)
  w.clock.now = Math.max(until, w.clock.now)
  await settle(1_000)
}

/** Five minutes go by, the copy asks what changed, and what follows from it happens. No webhook is needed for that. */
export async function asked(trackerId: string): Promise<void> {
  await later(5 * 60_000 + 1_000)
  if ((await minute(trackerId)) === 0) {
    w.clock.now += 60_000
    if ((await minute(trackerId)) === 0) throw new Error('nothing was asked')
  }
  await later(60_000)
}

// ── what a test does and reads ───────────────────────────────────────────────

/** The thread at the runner that works on the ticket last. */
export const lastThread = (): RunnerThread => {
  const thread = [...T.at.values()].at(-1)
  if (!thread) throw new Error('no thread at the runner')
  return thread
}
/** The runner tells something of a thread, and what follows from it happens. */
export async function says(what: ThreadSays, thread = lastThread()): Promise<void> {
  await T.say(thread.outside.id, what)
  await settle()
}
export const report = (summary: string, outcome: 'finished' | 'blocked' | 'failed' | 'stopped' = 'finished', question?: { text: string; suggestions: string[] }) => T.report(outcome, summary, question)

const wordsOf = (node: unknown): string => {
  const n = node as { type?: string; text?: string; attrs?: Record<string, string>; content?: unknown[] }
  if (n.type === 'text') return n.text ?? ''
  if (n.type === 'hardBreak') return '\n'
  if (n.type === 'status') return `[${n.attrs?.text}]`
  if (n.type === 'mention') return `@<${n.attrs?.text?.slice(1)}>`
  const inside = (n.content ?? []).map(wordsOf)
  if (n.type === 'doc' || n.type === 'bulletList' || n.type === 'orderedList') return inside.join('\n')
  return inside.join('')
}
/** The comments of a ticket as a person reads them, each in one text; the ones of `by` only. */
export function commentsOf(s: Shop, key: string, by: JiraPerson | null = null): string[] {
  return s.jira.commentsOf(key).filter((c) => by === null || c.by === by.name).map((c) => (s.jira.product === 'cloud' ? wordsOf(c.text.adf) : (c.text.wiki ?? '')))
}
export const ours = (s: Shop, key: string) => commentsOf(s, key, s.agent)

export async function assign(s: Shop, key: string, to: JiraPerson | null, by: JiraPerson = s.ann): Promise<void> {
  s.jira.change(key, { assignee: to, by })
  await settle()
}
export async function comment(s: Shop, key: string, text: string | Parameters<typeof jiraMention>, by: JiraPerson = s.ann, o: { answers?: string; group?: string } = {}): Promise<string> {
  const id = s.jira.comment(key, { text: typeof text === 'string' ? text : jiraMention(...text), by, ...o })
  await settle()
  return id
}
export const runs = async () => [...(await w.t.admin`select r.*, t.state as thread_state, t.acts_for, t.title from ticket_agent_runs r join cowork_threads t on t.id = r.thread_id order by r.created_at`)] as Array<Record<string, unknown> & { id: string; state: string; round: number; thread_id: string; ended_as: string | null; how: string; asked_by: string; title: string; thread_state: string; item_id: string | null }>
export const results = async () => ((await w.t.admin`select kind, result from ticket_agent_news order by told_at, id`) as Array<{ kind: string; result: string | null }>).map((r) => `${r.kind}: ${r.result}`)
export const tidy = () => tidyTicketAgents(w.t.db, w.clock.now)

/** What happens to work items reaches the automations of Specs, as the worker brings it. Until `stop`. */
export function automationEvents(): { run(): Promise<void>; stop(): void } {
  const stop = startAutomationTriggers({ db: w.t.db, logger: capture.logger, bus: null })
  const registry = new JobRegistry()
  registerSpecsActivityJobs(registry)
  registerAutomationJobs(registry, () => automationsEnvOf(w.deps))
  const kinds = [specsActivityJobKind('automations'), EVENT_JOB]
  return {
    stop,
    async run() {
      const queue = createJobQueue(w.t.db)
      for (;;) {
        await w.t.admin`update jobs set run_at = now() - interval '1 second' where kind = any(${`{${kinds.join(',')}}`}::text[]) and status = 'queued'`
        const jobs = await queue.claim('events', kinds, 100, 60)
        if (jobs.length === 0) return
        for (const job of jobs) {
          await registry.get(job.kind)!.handler(job.payload, { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: 1, maxAttempts: 5, log: capture.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) })
          await queue.complete(job.id, 'events')
        }
      }
    },
  }
}
