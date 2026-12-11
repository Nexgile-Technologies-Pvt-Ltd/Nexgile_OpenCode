/**
 * L9, events, mail and files (OPS-08 step 3): at beta scale 50 runners each send 2 events a second while people upload
 * 20 files of 1 MB a second. Runner events are accepted within 200 ms (p95), their in-app notifications reach the
 * person within 5 s (p95), no email waits in the outbox more than 2 minutes, an upload is ready within 5 s of its
 * `complete` (p95), and the organisation's stored storage use equals the sum of its objects afterwards (no race).
 *
 * - **Events** (`driver/runner-events.ts`): each running load workspace's runner instance gets a session credential
 *   of its own for the run, and the driver sends its events one call each, paced open-loop at 2 a second, in
 *   `EVENT_MIX` (turn usage, thread notices, `thread.needs_you` with its email). Accepted p95 is of the calls answered
 *   200 with the event accepted.
 * - **Notifications**: every workspace owner's notification stream is open as the web app holds it (`driver/sse.ts`);
 *   a notifying event's notification is timed from the start of its call to its arrival on the stream. One that has
 *   not arrived 15 s after the load ends is missing, and the percentiles are then not measured.
 * - **Mail**: `email_outbox_oldest_seconds` at its highest over the run (OPS-04's store; platform-api sets it on every
 *   `email.send`, every 5 s), and the messages Mailpit received locally.
 * - **Files** (`driver/uploads.ts`): work item attachments of 1 MB, paced open-loop, spread over the organisations;
 *   ready is PLT-17's object `ready`, and the attachment's inspection is timed too. Afterwards each organisation's
 *   `storage.usage` must equal the sum of its counted objects (`usageDiff`), before and after the run's attachments
 *   and work items are deleted.
 *
 * A notifying event checks every member of its organisation (PLT-12's `notify()` with workspace recipients, #593), so
 * the result records the largest organisation's members (`limits.membersPerOrganisation`): beta's load organisations
 * have 20 people each, and with 455 members locally the notifying events took 150 to 250 ms each.
 *
 * Staging needs the internal listener, which is not public: L9 runs there from inside the cluster (#580 A).
 */
import { countingClasses } from '../../../apps/platform-api/src/modules/storage/quota.ts'
import { ensureRunningWorkspaces, localOrgs, localStack, membersOf, stopWorkspaces, type OrgRef } from '../driver/local.ts'
import { paced, type PaceOutcome } from '../driver/pace.ts'
import { eventTypeAt, loadEvent, localInternalUrl, mintLocalRunnerTokens, NOTIFYING, postEvents, revokeLocalRunnerTokens, type LoadRunnerToken } from '../driver/runner-events.ts'
import { openNotificationStream, type NotificationStream } from '../driver/sse.ts'
import { metric, Samples, Tally } from '../driver/stats.ts'
import { QUERIES, type Window } from '../driver/store.ts'
import { ATTACHMENTS_PER_ITEM, cleanUploadTarget, ensureUploadTarget, uploadBody, uploadOnce, usageDiff, type UploadTarget } from '../driver/uploads.ts'
import type { Scenario, ScenarioContext, ScenarioRun } from './types.ts'

export function planL9(scale: number) {
  return {
    runners: Math.max(1, Math.round(50 * scale)),
    eventsPerRunnerPerSecond: 2,
    uploadsPerSecond: Math.max(0.1, Math.round(20 * scale * 100) / 100),
    uploadBytes: 1_000_000,
  }
}

/** Work items each organisation needs for `uploads` spread round robin over `orgs` organisations. */
export function itemsPerOrg(uploads: number, orgs: number): number[] {
  return Array.from({ length: orgs }, (_, i) => Math.ceil(Math.ceil((uploads - i) / orgs) / ATTACHMENTS_PER_ITEM))
}

const num = (v: string | undefined, fallback: number) => (v && Number.isFinite(Number(v)) ? Number(v) : fallback)

/** Messages Mailpit holds (local), or null when it does not answer. */
async function mailpitTotal(env: Record<string, string>): Promise<number | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${env.NEXGILE_DEV_MAIL_UI_PORT || '8025'}/api/v1/messages?limit=1`, { signal: AbortSignal.timeout(3_000) })
    if (!res.ok) return null
    return ((await res.json()) as { total?: number }).total ?? null
  } catch {
    return null
  }
}

export const L9: Scenario = {
  id: 'L9',
  title: 'Events, mail and files',
  defaultDurationSeconds: { local: 120, staging: 600 },
  plan: planL9,
  async run(ctx: ScenarioContext): Promise<ScenarioRun> {
    if (ctx.env !== 'local') throw new Error('L9 in staging posts runner events to the internal listener, which is not public: it runs from inside the cluster with the load people (#580 A)')
    const plan = planL9(ctx.scale)
    const stack = localStack()
    const databaseUrl = stack.env.DATABASE_URL
    if (!databaseUrl) throw new Error('infra/.env.local has no DATABASE_URL: start the stack (bun run cloud:dev)')
    const perOrgRunning = num(stack.env.PLATFORM_DEFAULT_MAX_RUNNING, 3)
    const orgs = await localOrgs(stack.target)
    const members = await membersOf(stack, orgs.map((o) => o.id))
    const workspaces = await ensureRunningWorkspaces(stack.target, orgs, plan.runners, perOrgRunning, ctx.log)
    const internal = localInternalUrl(stack.env)
    const counting = countingClasses()
    const problems = new Tally()
    const runLabel = new Date().toISOString().slice(0, 19)
    const uploads = Math.max(1, Math.round((plan.uploadsPerSecond * ctx.durationMs) / 1000))
    const perOrgItems = itemsPerOrg(uploads, orgs.length)

    let tokens: LoadRunnerToken[] = []
    const streams: NotificationStream[] = []
    const targets: UploadTarget[] = []
    const attachments = new Map<OrgRef, string[]>()
    try {
      tokens = await mintLocalRunnerTokens(databaseUrl, workspaces)
      for (const [i, org] of orgs.entries()) {
        targets.push(await ensureUploadTarget(stack.target, org, perOrgItems[i]!, runLabel))
        attachments.set(org, [])
      }
      // Each owner's stream, as the web app holds it; a notification is matched to its event by the thread it names
      const waiting = new Map<string, number>()
      const notifyMs = new Samples()
      let expected = 0
      let received = 0
      const owners = [...new Map(workspaces.map((w) => [w.org.owner.email, w.org.owner])).values()]
      for (const owner of owners) {
        const s = openNotificationStream(stack.target.web, owner, (item, at) => {
          const thread = item.payload?.threadId
          if (typeof thread !== 'string') return
          const sent = waiting.get(thread)
          if (sent === undefined) return
          waiting.delete(thread)
          received++
          notifyMs.add(at - sent)
        })
        await s.opened
        streams.push(s)
      }
      const usageBefore = await Promise.all(orgs.map((o) => usageDiff(stack.target, o, counting)))
      const mailBefore = await mailpitTotal(stack.env)

      ctx.log(`L9: ${tokens.length} runners × ${plan.eventsPerRunnerPerSecond} events/s, ${plan.uploadsPerSecond} uploads/s of ${plan.uploadBytes / 1e6} MB (${uploads} in all) for ${Math.round(ctx.durationMs / 1000)} s; ${owners.length} notification streams`)
      const accepted = new Samples()
      let sent = 0
      let acceptedCount = 0
      let rejected = 0
      let errors = 0
      const ready = new Samples()
      const inspected = new Samples()
      const uploadMs = new Samples()
      let uploaded = 0
      let uploadFailed = 0
      const body = uploadBody(plan.uploadBytes)
      // Round robin over the organisations, then over each one's work items
      const order = Array.from({ length: uploads }, (_, i) => {
        const t = targets[i % targets.length]!
        const n = Math.floor(i / targets.length)
        return { t, key: t.items[Math.floor(n / ATTACHMENTS_PER_ITEM)]! }
      })
      if (order.some((o) => !o.key)) throw new Error('not enough work items for the uploads')

      const start = new Date()
      const loads: Array<Promise<PaceOutcome>> = tokens.map((tk, r) =>
        paced({ ratePerSecond: plan.eventsPerRunnerPerSecond, durationMs: ctx.durationMs, maxInFlight: 20 }, async (i) => {
          const event = loadEvent(eventTypeAt(i + r * 3), new Date(), `load-session-${r}`)
          const t0 = performance.now()
          if (NOTIFYING.has(event.type)) {
            waiting.set(event.threadId!, t0)
            expected++
          }
          sent++
          const out = await postEvents(internal, tk.token, [event])
          if (out.status === 200 && out.accepted === 1) {
            acceptedCount++
            accepted.add(out.ms)
          } else {
            if (NOTIFYING.has(event.type)) {
              waiting.delete(event.threadId!)
              expected--
            }
            if (out.rejected.length > 0) {
              rejected++
              problems.add('event rejected', `${event.type}: ${out.rejected[0]!.reason}`)
            } else {
              errors++
              problems.add('event error', `${out.status} ${out.error ?? ''}`)
            }
          }
        }),
      )
      const uploadLoad = paced({ ratePerSecond: plan.uploadsPerSecond, durationMs: ctx.durationMs, maxInFlight: 100 }, async (i) => {
        const slot = order[i]
        if (!slot) return
        const out = await uploadOnce(stack.target, slot.t, slot.t.org.owner, slot.key, body)
        if (out.attachmentId) attachments.get(slot.t.org)!.push(out.attachmentId)
        if (out.ok) {
          uploaded++
          uploadMs.add(out.uploadMs)
          ready.add(out.readyMs!)
          inspected.add(out.attachmentReadyMs!)
        } else {
          uploadFailed++
          problems.add(`upload failed at ${out.step}`, out.error)
        }
      })
      const eventPaces = await Promise.all(loads)
      const uploadPace = await uploadLoad
      const end = new Date()
      // Notifications still on their way
      for (let waited = 0; waiting.size > 0 && waited < 15_000; waited += 250) await Bun.sleep(250)
      const missing = waiting.size
      if (missing > 0) problems.add('notifications missing', `${missing} not on the stream 15 s after the load ended`)
      const resyncs = streams.reduce((sum, s) => sum + s.resyncs, 0)
      for (const s of streams.splice(0)) s.close()

      // No race in the storage counter: after the run, and after the clean-up
      const usageAfter = await Promise.all(orgs.map((o) => usageDiff(stack.target, o, counting)))
      const diff = usageAfter.reduce((sum, u) => sum + Math.abs(u.diff), 0)
      const grew = usageAfter.reduce((sum, u, i) => sum + (u.stored - usageBefore[i]!.stored), 0)
      for (const t of targets.splice(0)) for (const p of await cleanUploadTarget(stack.target, t, attachments.get(t.org) ?? [])) problems.add('clean-up', p)
      const usageCleaned = await Promise.all(orgs.map((o) => usageDiff(stack.target, o, counting)))
      const diffCleaned = usageCleaned.reduce((sum, u) => sum + Math.abs(u.diff), 0)
      const mailAfter = await mailpitTotal(stack.env)

      await ctx.settle()
      const w: Window = { start, end: new Date(end.getTime() + 15_000) }
      await ctx.server.read('email.outbox_oldest_ms', QUERIES.emailOutboxOldest(w), w.end, (v) => v * 1000)
      await ctx.server.read('email.sent_server', QUERIES.emailsSent(w), w.end)
      await ctx.server.read('events.stored_server', QUERIES.runnerEvents(w), w.end)
      await ctx.server.read('events.rejected_server', QUERIES.runnerEventsRejected(w), w.end)
      await ctx.server.read('notifications.created_server', QUERIES.notificationsCreated(w), w.end)

      const a = accepted.summary()
      const n = notifyMs.summary()
      const rd = ready.summary()
      const ins = inspected.summary()
      const up = uploadMs.summary()
      const achieved = eventPaces.reduce((sum, p) => sum + p.achievedPerSecond, 0)
      return {
        load: { ...plan, uploads },
        limits: { perOrgRunning, attachmentsPerItem: ATTACHMENTS_PER_ITEM, uploadsPerPersonHour: 60 * num(stack.env.PLATFORM_RATE_LIMIT_FACTOR, 1), membersPerOrganisation: Math.max(...members) },
        environment: { web: stack.target.web, internal, runners: workspaces.map((w) => `${w.org.slug}/${w.name}`).join(', '), notificationStreams: owners.length, uploadProject: 'LOADF' },
        metrics: {
          'events.sent': sent,
          'events.accepted': acceptedCount,
          'events.rejected': rejected,
          'events.errors': errors,
          'events.achieved_per_second': Math.round(achieved * 100) / 100,
          'events.skipped_starts': eventPaces.reduce((sum, p) => sum + p.skipped, 0),
          'events.accepted.p50_ms': metric(a.p50),
          'events.accepted.p95_ms': metric(a.p95),
          'events.accepted.p99_ms': metric(a.p99),
          'notifications.expected': expected,
          'notifications.received': received,
          'notifications.missing': missing,
          'notifications.created.p50_ms': missing === 0 ? metric(n.p50) : null,
          'notifications.created.p95_ms': missing === 0 ? metric(n.p95) : null,
          'notifications.created.max_ms': metric(n.max),
          'notifications.stream_resyncs': resyncs,
          'email.mailpit_received': mailBefore !== null && mailAfter !== null ? mailAfter - mailBefore : null,
          'uploads.count': uploaded,
          'uploads.failed': uploadFailed,
          'uploads.achieved_per_second': uploadPace.achievedPerSecond,
          'uploads.skipped_starts': uploadPace.skipped,
          'uploads.upload.p95_ms': metric(up.p95),
          'uploads.ready.p50_ms': uploadFailed === 0 ? metric(rd.p50) : null,
          'uploads.ready.p95_ms': uploadFailed === 0 ? metric(rd.p95) : null,
          'uploads.attachment_ready.p95_ms': metric(ins.p95),
          'storage_usage.grew_bytes': grew,
          'storage_usage.diff_bytes': diff,
          'storage_usage.diff_after_delete_bytes': diffCleaned,
        },
        notes: problems.notes(),
      }
    } finally {
      for (const s of streams) s.close()
      for (const t of targets) await cleanUploadTarget(stack.target, t, attachments.get(t.org) ?? []).catch(() => [])
      await revokeLocalRunnerTokens(databaseUrl, tokens).catch((error) => ctx.log(`could not revoke the load runner credentials: ${error instanceof Error ? error.message : String(error)}`))
      if (!process.env.NEXGILE_LOAD_KEEP_RUNNERS) await stopWorkspaces(stack.target, workspaces)
    }
  },
}
