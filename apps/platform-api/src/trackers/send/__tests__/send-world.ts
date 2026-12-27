/**
 * JSY-2.2 (#1091): what the integration tests of the sending share, over the world of the sync's tests: an account of Jira
 * that may write, Start and Stop, and a worker that runs every job of the trackers, whose clock a test moves.
 */
import { TrackerChanges, TrackerSyncResult, WorkItem, type MakeWorkItemTicketBody, type TrackerOwners, type TrackerSync } from '@nexgile/platform-client'
import type { FakeJira, JiraPerson } from '../../../../test/fakes/fake-jira.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { A, add, answers, app, capture, cloud, connect, connections, drain, metrics, own, P, server, w, type Job } from '../../__tests__/trackers-world.ts'
import { startDueReads } from '../../read.ts'
import { createApplyHandler } from '../../sync/apply.ts'
import { createHearHandler } from '../../sync/hear.ts'
import { TRACKER_APPLY_JOB, TRACKER_HEAR_JOB } from '../../sync/queue.ts'
import { applyDeps, item, itemPath, set, syncing, syncPath } from '../../sync/__tests__/sync-world.ts'
import { specsCheckOf } from '../../../specs/authz.ts'
import { createFollowHandler, startDueLevels } from '../../levels/follow.ts'
import { createLevelsHandler, type LevelsDeps, type LevelsOutcome } from '../../levels/make.ts'
import { TRACKER_LEVELS_FOLLOW_JOB, TRACKER_LEVELS_JOB } from '../../levels/queue.ts'
import { TRACKER_SEND_JOB } from '../queue.ts'
import { createSendHandler, startDueSends, type SendDeps, type SendOptions, type SendOutcome } from '../send.ts'

const registry = new MetricsRegistry()
export const sends = registry.counter('tracker_sends_total', 'x', ['result'])
/** What the switch of the sending says. */
export const sending = { on: true }
export const PUBLIC = 'https://app.nexgile.test'
export const sendDeps = (): SendDeps => ({ connections, enabled: () => syncing.on && sending.on, auditSink: w.deps.auditSink, publicUrl: PUBLIC, sends })
export const levelsDeps = (): LevelsDeps => ({ ...sendDeps(), check: specsCheckOf(w.deps), scope: () => true })

export const SITE = 'https://fabrikam.atlassian.net'
export const OWN_SITE = 'https://jira.fabrikam.test/tracker'
export const at = (key: string) => `${SITE}/browse/${key}`
/** Made up, and in no answer, log line or audit row. */
export const writerTokens = { cloud: `made-up-writer-${crypto.randomUUID()}`, own: `made-up-own-writer-${crypto.randomUUID()}` }

/** The account that may write, with its token. */
export function writerIn(jira: FakeJira, o: { without?: string[]; editor?: boolean; scopes?: string[] } = {}): JiraPerson {
  const account = jira.person('Nexgile Writer', 'writer@fabrikam.test', { editor: o.editor ?? true, ...(o.without ? { without: o.without } : {}) })
  const of = jira.product === 'cloud' ? 'cloud' : 'own'
  jira.token(writerTokens[of], { account, ...(of === 'cloud' ? { scopes: o.scopes ?? ['read:jira-work', 'write:jira-work'] } : {}) })
  return account
}

/** Every field that can be set here. */
export const HERE: TrackerOwners = { status: 'nexgile', assignee: 'nexgile', title: 'nexgile', purpose: 'nexgile', priority: 'nexgile', dueDate: 'nexgile', labels: 'nexgile', phase: 'none' }
export const NOBODY: TrackerOwners = { status: 'none', assignee: 'none', title: 'none', purpose: 'none', priority: 'none', dueDate: 'none', labels: 'none', phase: 'none' }

export const sendingPath = (trackerId: string) => `${syncPath(trackerId)}/sending`
export async function start(trackerId: string, body: Record<string, unknown> = { credential: { token: writerTokens.cloud } }, who: Person = P.owner): Promise<Answer> {
  return app.call(who, 'POST', sendingPath(trackerId), body)
}
export async function started(trackerId: string, body?: Record<string, unknown>): Promise<TrackerSync> {
  const a = await start(trackerId, body)
  if (a.status !== 200) throw new Error(`Start answered ${a.status} ${a.text}`)
  answers.push(a.text)
  return TrackerSyncResult.parse(a.body).sync
}
export async function stop(trackerId: string, query = ''): Promise<TrackerSync> {
  const a = await app.call(P.owner, 'DELETE', `${sendingPath(trackerId)}${query}`)
  if (a.status !== 200) throw new Error(`Stop answered ${a.status} ${a.text}`)
  answers.push(a.text)
  return TrackerSyncResult.parse(a.body).sync
}
export async function changesOf(trackerId: string, who: Person = P.owner, sends?: readonly string[]): Promise<TrackerChanges> {
  const a = await app.call(who, 'GET', `${syncPath(trackerId)}/changes${sends ? `?sends=${sends.join()}` : ''}`)
  if (a.status !== 200) throw new Error(`the changes answered ${a.status} ${a.text}`)
  answers.push(a.text)
  return TrackerChanges.parse(a.body)
}
/** The changes as a person reads them: `NEX-1 status: To Do > In Progress`; `sends`: with these fields set here, which nobody saved. */
export const told = async (trackerId: string, sends?: readonly string[]) => (await changesOf(trackerId, P.owner, sends)).changes.map((c) => `${c.ticket.key} ${c.field}: ${c.from ?? '-'} > ${c.to ?? '-'}${c.putsBack ? ' (put right)' : ''}`)

/** A Jira project with these tickets, each with a work item, kept in step unless `on` is false; nothing is sent yet. */
export async function shop(tickets: Array<Parameters<ReturnType<FakeJira['project']>['addTicket']>[0] & { item?: Record<string, unknown> }>, owners: Partial<TrackerOwners> = {}, of: 'cloud' | 'own' = 'cloud', on = true) {
  const jira = of === 'cloud' ? cloud : own
  const p = jira.project('SHOP', 'Web shop')
  const keys = tickets.map(({ item: _item, ...t }) => p.addTicket(t))
  const t = await add(await connect(of), p.id)
  await drain(t.id)
  const items: string[] = []
  for (const [i, { title, item: body }] of tickets.entries()) {
    // a person makes 60 a minute at most
    if (i > 0 && i % 50 === 0) w.clock.now += 60_000
    items.push(await item({ title, ...body }, `${of === 'cloud' ? SITE : OWN_SITE}/browse/${keys[i]}`))
  }
  await set(t.id, { on, owners: { ...NOBODY, ...owners } })
  await drain(t.id)
  await settle()
  return { id: t.id, p, keys, items, connectionId: t.connectionId! }
}

const KINDS = [TRACKER_APPLY_JOB, TRACKER_HEAR_JOB, TRACKER_SEND_JOB, TRACKER_LEVELS_JOB, TRACKER_LEVELS_FOLLOW_JOB]
/** What the makings of a whole spec's tickets came to, in their order. */
export const makings: LevelsOutcome[] = []
export interface SettleOptions extends SendOptions {
  /** Jobs that wait for a later time are run too, at that time, up to this one; `false`: none of them. */
  later?: boolean | number
  /** Before each job. */
  before?: (job: Job) => void | Promise<void>
}
/** Runs the jobs of the trackers as a worker does, one after the other, until none is left; what the sending jobs came to. */
export async function settle(o: SettleOptions = {}): Promise<SendOutcome[]> {
  const { later = true, before, ...options } = o
  const until = later === true ? Number.POSITIVE_INFINITY : later === false ? null : later
  const out: SendOutcome[] = []
  for (let i = 0; i < 3_000; i++) {
    const [job] = (await w.t.admin`select id, org_id, kind, payload, run_at, attempts from jobs where kind in (${KINDS[0]}, ${KINDS[1]}, ${KINDS[2]}, ${KINDS[3]}, ${KINDS[4]}) and status = 'queued' order by run_at, created_at limit 1`) as Job[]
    if (!job || job.run_at.getTime() > (until ?? w.clock.now)) return out
    if (job.run_at.getTime() > w.clock.now) w.clock.now = job.run_at.getTime()
    await before?.(job)
    const came = await runJob(job, options)
    if (job.kind === TRACKER_SEND_JOB) out.push(came as SendOutcome)
    if (job.kind === TRACKER_LEVELS_JOB) makings.push(came as LevelsOutcome)
  }
  throw new Error('the jobs did not end')
}
export async function runJob(job: Job, options: SendOptions & { signal?: AbortSignal } = {}): Promise<unknown> {
  const ctx = { orgId: job.org_id, db: w.t.db, log: capture.logger, signal: options.signal ?? new AbortController().signal, now: () => new Date(w.clock.now), attempt: job.attempts + 1, maxAttempts: 8 }
  try {
    const result =
      job.kind === TRACKER_SEND_JOB
        ? await createSendHandler(sendDeps(), { random: () => 0, ...options })(job.payload, ctx)
        : job.kind === TRACKER_LEVELS_JOB
          ? await createLevelsHandler(levelsDeps(), { random: () => 0, ...options })(job.payload, ctx)
        : job.kind === TRACKER_LEVELS_FOLLOW_JOB
          ? await createFollowHandler(levelsDeps(), { random: () => 0, ...options })(job.payload, ctx)
        : job.kind === TRACKER_APPLY_JOB
          ? await createApplyHandler(applyDeps())(job.payload, ctx)
          : await createHearHandler({ connections, comments: () => true, apply: applyDeps(), metrics }, { random: () => 0 })(job.payload, ctx)
    await w.t.admin`update jobs set status = 'done', attempts = attempts + 1 where id = ${job.id}`
    return result
  } catch (err) {
    await w.t.admin`update jobs set attempts = attempts + 1, run_at = ${new Date(w.clock.now + 1_000)} where id = ${job.id}`
    return err
  }
}
export const queued = async (): Promise<number> => ((await w.t.admin`select count(*)::int as n from jobs where kind = ${TRACKER_SEND_JOB} and status = 'queued'`) as Array<{ n: number }>)[0]!.n

const scheduled = () => ({ db: w.t.db, log: capture.logger, now: () => new Date(w.clock.now) })
/** What the two schedules start at this moment, and everything that follows from it. */
export async function minute(trackerId: string): Promise<void> {
  await startDueReads({ enabled: () => syncing.on, comments: () => true, metrics }, scheduled())
  await startDueSends(sendDeps(), scheduled())
  await startDueLevels(levelsDeps(), scheduled())
  await drain(trackerId)
  await settle({ later: w.clock.now + 30_000 })
}
export async function minutes(trackerId: string, count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    w.clock.now += 60_000
    await minute(trackerId)
  }
}

export const ticketPath = (key: string, more = '') => `${itemPath(key)}/ticket${more}`
export async function makeTicket(key: string, body: MakeWorkItemTicketBody, who: Person = P.owner) {
  const a = await app.call(who, 'POST', ticketPath(key), body)
  return { status: a.status, item: a.status === 201 ? WorkItem.parse(a.body) : null, error: a.body?.error as { code: string; details?: any } | undefined }
}
/** The audit entries of this action, the oldest first, about this project. */
export const audit = async (action: string, trackerId: string) => (await w.t.admin`select details from audit_events where org_id = ${A} and action = ${action} and target_id = ${trackerId} order by occurred_at, id`).map((r: { details: Record<string, unknown> }) => r.details)
