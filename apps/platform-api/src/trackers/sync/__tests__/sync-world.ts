/**
 * JSY-2.1 (#1090): what the integration tests of the sync share, over the world of the trackers' tests: work items with a
 * link to a ticket, the settings, the jobs that apply and read, and Jira's messages, which a test brings, loses or doubles.
 */
import { expect } from 'bun:test'
import { TrackerSyncResult, TrackerWebhookMade, WorkItemDetail, type TrackerSync, type TrackerSyncBody } from '@nexgile/platform-client'
import type { JiraMessage } from '../../../../test/fakes/fake-jira.ts'
import type { Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { startDueReads } from '../../read.ts'
import { A, answers, app, capture, call, connections, drain, metrics, one, P, project, readDeps, w, type Job } from '../../__tests__/trackers-world.ts'
import { createApplyHandler, type Applied, type ApplyDeps } from '../apply.ts'
import { createHearHandler, type HearOptions, type HearOutcome } from '../hear.ts'
import { TRACKER_APPLY_JOB, TRACKER_HEAR_JOB } from '../queue.ts'

const registry = new MetricsRegistry()
export const changes = registry.counter('tracker_changes_total', 'x', ['result'])
export const checks = registry.counter('tracker_webhook_checks_total', 'x', ['result'])
/** What the jobs' switch says. */
export const syncing = { on: true }
export const applyDeps = (): ApplyDeps => ({ enabled: () => syncing.on, auditSink: w.deps.auditSink, changes })

export async function clearItems(): Promise<void> {
  syncing.on = true
  await w.t.admin`delete from work_items`
  await w.t.admin`delete from work_item_labels`
  await w.t.admin`delete from spec_project_phases`
  await w.t.admin`delete from tracker_people`
}

// ── work items ───────────────────────────────────────────────────────────────

export const itemPath = (key: string) => `/api/v1/orgs/${A}/work-items/${key}`
/** Makes a work item, linked to the ticket at this address. */
export async function item(body: Record<string, unknown>, url: string | null, to = project): Promise<string> {
  const a = await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${to}/work-items`, { title: 'Mine', ...body })
  if (a.status !== 201) throw new Error(`making an item answered ${a.status} ${a.text}`)
  const { key } = a.body as { key: string }
  if (url) await link(key, url)
  return key
}
export async function link(key: string, url: string): Promise<string> {
  const a = await app.call(P.owner, 'POST', `${itemPath(key)}/links`, { kind: 'external', url, title: 'Ticket' })
  if (a.status !== 201 && a.status !== 200) throw new Error(`linking answered ${a.status} ${a.text}`)
  return (a.body as { id: string }).id
}
export async function read(key: string, who: Person = P.owner): Promise<WorkItemDetail> {
  const a = await app.call(who, 'GET', itemPath(key))
  if (a.status !== 200) throw new Error(`reading ${key} answered ${a.status} ${a.text}`)
  return WorkItemDetail.parse(a.body)
}
export async function patch(key: string, body: Record<string, unknown>, who: Person = P.owner) {
  const { version } = await read(key)
  return app.call(who, 'PATCH', itemPath(key), { version, ...body })
}
/** The history of an item: `field: old > new`, with who did it when it was not Jira. */
export async function history(key: string, source?: string): Promise<string[]> {
  const rows = (await w.t.admin`
    select e.field, e.old, e.new, e.source, e.source_ref, e.actor_user_id from work_item_events e join work_items i on i.id = e.item_id join spec_projects p on p.id = i.project_id
    where p.key || '-' || i.number = ${key} and (${source ?? null}::text is null or e.source = ${source ?? null}) order by e.at, e.id`) as Array<{ field: string; old: unknown; new: unknown; source: string; source_ref: string | null }>
  return rows.map((r) => `${r.field}: ${JSON.stringify(r.old)} > ${JSON.stringify(r.new)}${r.source === 'tracker' ? ` (${r.source_ref})` : ` by ${r.source}`}`)
}

// ── the settings ─────────────────────────────────────────────────────────────

export const syncPath = (trackerId: string) => `${one(trackerId)}/sync`
export async function settings(trackerId: string, who: Person = P.owner): Promise<TrackerSync> {
  const a = await app.call(who, 'GET', syncPath(trackerId))
  if (a.status !== 200) throw new Error(`the settings answered ${a.status} ${a.text}`)
  answers.push(a.text)
  return TrackerSyncResult.parse(a.body).sync
}
export async function set(trackerId: string, body: TrackerSyncBody, on: WorldApp = app): Promise<TrackerSync> {
  const a = await on.call(P.owner, 'PATCH', syncPath(trackerId), body)
  if (a.status !== 200) throw new Error(`changing the settings answered ${a.status} ${a.text}`)
  return TrackerSyncResult.parse(a.body).sync
}
/** Every field from Jira. */
export const ALL = { status: 'jira', assignee: 'jira', title: 'jira', purpose: 'jira', priority: 'jira', dueDate: 'jira', labels: 'jira', phase: 'jira' } as const

// ── the jobs ─────────────────────────────────────────────────────────────────

/** Runs the jobs that apply tickets and read named ones, waits included, until none is left. */
export async function settleAll(o: HearOptions & { turnMs?: number } = {}): Promise<Array<Applied | HearOutcome>> {
  const out: Array<Applied | HearOutcome> = []
  for (let i = 0; i < 2_000; i++) {
    const [job] = (await w.t.admin`select id, org_id, kind, payload, run_at, attempts from jobs where kind in (${TRACKER_APPLY_JOB}, ${TRACKER_HEAR_JOB}) and status = 'queued' order by run_at, created_at limit 1`) as Job[]
    if (!job) return out
    if (job.run_at.getTime() > w.clock.now) w.clock.now = job.run_at.getTime()
    out.push(await runSyncJob(job, o))
  }
  throw new Error('the jobs did not end')
}
export async function runSyncJob(job: Job, o: HearOptions & { turnMs?: number; attempt?: number } = {}): Promise<Applied | HearOutcome> {
  const { attempt = 1, ...options } = o
  const ctx = { orgId: job.org_id, db: w.t.db, log: capture.logger, signal: new AbortController().signal, now: () => new Date(w.clock.now), attempt, maxAttempts: 8 }
  const result = job.kind === TRACKER_APPLY_JOB ? await createApplyHandler(applyDeps(), options)(job.payload, ctx) : await createHearHandler({ connections, comments: () => true, apply: applyDeps(), metrics }, { random: () => 0, ...options })(job.payload, ctx)
  await w.t.admin`update jobs set status = 'done', attempts = attempts + 1 where id = ${job.id}`
  return result
}
/** The schedule at this moment, and everything that follows from it. */
export async function minute(trackerId: string): Promise<number> {
  const { started } = await startDueReads(readDeps(), { db: w.t.db, log: capture.logger, now: () => new Date(w.clock.now) })
  await drain(trackerId)
  await settleAll()
  return started
}
/** Time goes by, minute after minute, until the project was read again. */
export async function untilRead(trackerId: string): Promise<number> {
  for (let minutes = 1; minutes <= 90; minutes++) {
    w.clock.now += 60_000
    if ((await minute(trackerId)) > 0) return minutes
  }
  throw new Error('the project was not read')
}

// ── Jira's messages ──────────────────────────────────────────────────────────

export async function bring(message: JiraMessage, change: { body?: string | Uint8Array<ArrayBuffer>; signature?: string | null } = {}): Promise<Response> {
  const headers: Record<string, string> = { ...message.headers }
  if (change.signature === null) delete headers['x-hub-signature']
  else if (change.signature !== undefined) headers['x-hub-signature'] = change.signature
  return app.fetch(message.url, { method: 'POST', headers, body: change.body ?? message.body })
}
/** Makes a webhook by hand, with the address and secret that Nexgile gives. */
export async function hookByHand(trackerId: string): Promise<{ url: string; secret: string }> {
  const a = await app.call(P.owner, 'POST', `${syncPath(trackerId)}/webhook`, { by: 'person' })
  expect(a.status).toBe(200)
  const { sync, secret } = TrackerWebhookMade.parse(a.body)
  return { url: sync.webhook!.url!, secret: secret! }
}
export { call }
