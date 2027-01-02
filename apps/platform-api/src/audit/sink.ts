/**
 * `AuditSink` (PLT-10): the one interface every product writes audit events through. Modules get it from the request
 * or job context and never write `audit_events` themselves (catalogue.test.ts fails when another file names it).
 *
 * `record(event, tx)` writes the row in the caller's transaction, so a change and its audit row commit or roll back
 * together: a failed audit write fails the change (T21 in docs/security/threat-model.md). Before the row is written:
 * - the action must be in the catalogue (`AUDIT_ACTIONS`), the actor type and outcome known;
 * - every string (details keys and values, actor and target ids, request id, user agent) has NUL and unpaired UTF-16
 *   surrogates replaced with U+FFFD, which PostgreSQL would otherwise refuse, dropping the row;
 * - `details` is parsed with the action's schema, and `target.type` checked against the catalogue's. In development
 *   and test a mismatch throws; in staging and production the row is stored with `details = { invalidDetails: true }`
 *   and `audit_details_invalid_total{action}` counts it, so a wrong schema never blocks the person's action.
 * The row then goes through PLT-02's `AuditWriter` (packages/db), which redacts `details` and inserts it. A successful
 * event whose catalogue entry has `activity` also writes its activity row (activity.ts) in the same transaction: the
 * verb's summary fields taken from `details`. In staging and production a summary that does not match its verb's
 * schema leaves the activity row out (counted and logged) rather than failing the change. In the same way an action that a
 * project's page "What happened" has to tell writes that row (project-feed.ts).
 */
import { createAuditWriter, type AuditWriter, type Db, type Tx } from '@nexgile/db'
import type { NexgileEnv } from '../config.ts'
import { auditedAs } from '../http/acting.ts'
import type { Logger } from '../observability/logger.ts'
import { MetricsRegistry, type Counter, type Gauge, type Histogram } from '../observability/metrics.ts'
import { ACTIVITY_VERBS, recordActivity, summaryFromDetails, type ActivityInput } from './activity.ts'
import { AUDIT_ACTIONS, isAuditAction, type AuditAction, type AuditActionSpec, type AuditDetailsOf } from './catalogue.ts'
import { cleanText, cleanValue } from './clean-text.ts'
import { type FeedHint, toldInProject, writeProjectFeed } from './project-feed.ts'

export type AuditActorType = 'user' | 'api_token' | 'runner' | 'system' | 'webhook' | 'anonymous' | 'operator'
export type AuditOutcome = 'success' | 'denied' | 'failure'

export const AUDIT_ACTOR_TYPES: readonly AuditActorType[] = ['user', 'api_token', 'runner', 'system', 'webhook', 'anonymous', 'operator']
const OUTCOMES: readonly AuditOutcome[] = ['success', 'denied', 'failure']

export interface AuditEventInput<A extends AuditAction = AuditAction> {
  action: A
  /** The organisation whose log this is; null for platform events (sign-ins, refusals of outsiders). */
  orgId: string | null
  actor: { type: AuditActorType; id: string | null }
  target?: { type: string; id: string }
  outcome: AuditOutcome
  details: AuditDetailsOf<A>
  ip?: string | null
  userAgent?: string | null
  requestId?: string | null
  /**
   * For an action that a project's page **What happened** tells too (`project-feed.ts`): what the entry does not say, such as the agent that did it
   * for the person. `null` from whoever wrote the project's row already (`recordSpecsEvent`).
   */
  feed?: FeedHint | null
}

export interface AuditSink {
  record<A extends AuditAction>(event: AuditEventInput<A>, tx?: Tx): Promise<void>
  /** The same as `record` for each of them, for a change that is thousands of entries: their rows are written in one go. */
  recordAll<A extends AuditAction>(events: ReadonlyArray<AuditEventInput<A>>, tx: Tx): Promise<void>
}

/** A details object that does not match its action's schema (development and test only; see the file comment). */
export class AuditDetailsInvalidError extends Error {
  constructor(
    readonly action: string,
    readonly problems: string[],
  ) {
    super(`audit ${action}: details do not match the catalogue (${problems.join('; ')})`)
    this.name = 'AuditDetailsInvalidError'
  }
}

export interface AuditMetrics {
  written: Counter
  detailsInvalid: Counter
  /** Sealing time minus `occurred_at`, per sealed row. */
  sealLag: Histogram
  /** Rows not sealed yet, over every chain. */
  unsealed: Gauge
  /** Broken chains found by the weekly `audit.verify` job. */
  verifyFailures: Counter
  /** Exports by format and result: success, aborted, error (streamed), running, too_large, rate_limited (refused). */
  exports: Counter
  /** Activity rows written, by verb. */
  activityWritten: Counter
}

/** Seal lag buckets, 0.1 s to 5 min (the alert: p99 above 60 s for 10 minutes). */
export const AUDIT_SEAL_LAG_BUCKETS = [0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300] as const

const metricsByRegistry = new WeakMap<MetricsRegistry, AuditMetrics>()

/** The audit metrics of a registry, made once per registry (a metric name can be registered only once). */
export function auditMetricsFor(registry: MetricsRegistry): AuditMetrics {
  let metrics = metricsByRegistry.get(registry)
  if (!metrics) {
    metrics = {
      written: registry.counter('audit_events_written_total', 'Audit events written, by outcome.', ['outcome']),
      detailsInvalid: registry.counter('audit_details_invalid_total', "Audit events whose details did not match their action's schema (stored as invalidDetails), by action.", ['action']),
      sealLag: registry.histogram('audit_seal_lag_seconds', 'Time from an audit event to its sealing into the hash chain.', [], AUDIT_SEAL_LAG_BUCKETS),
      unsealed: registry.gauge('audit_unsealed_rows', 'Audit rows not sealed into their chain yet.'),
      verifyFailures: registry.counter('audit_chain_verify_failures_total', 'Audit chains the weekly verification found broken.'),
      activityWritten: registry.counter('activity_events_written_total', 'Activity events written, by verb.', ['verb']),
      exports: registry.counter('audit_exports_total', 'Audit exports, by format and result (success, aborted, error, running, too_large, rate_limited).', ['format', 'result']),
    }
    metricsByRegistry.set(registry, metrics)
  }
  return metrics
}

// --- Text the database would refuse (clean-text.ts) ---------------------------------------------------------------

export { cleanText, cleanValue } from './clean-text.ts'

function cleanNullable(value: string | null | undefined): string | null {
  return value === undefined || value === null ? null : cleanText(value)
}

// --- The sink ------------------------------------------------------------------------------------------------------

export interface AuditSinkOptions {
  db: Db
  env: NexgileEnv
  /** Where `audit_events_written_total` and `audit_details_invalid_total` are counted (a private registry if absent). */
  registry?: MetricsRegistry
  logger?: Logger
  /** PLT-02's writer (tests may pass another). */
  writer?: AuditWriter
  /** Writes an event's activity row in its transaction (`recordActivity` by default; tests may pass another). */
  activity?: (tx: Tx, input: ActivityInput) => Promise<void>
}

/**
 * Problems of an event's details and target against its catalogue entry; empty when it matches. An attempt that was refused or
 * failed may lack details: many are known only once the change is made (how many versions a deletion took).
 */
export function auditEventProblems(spec: AuditActionSpec, event: { details: unknown; target?: { type: string; id: string }; outcome?: AuditOutcome }): string[] {
  const problems: string[] = []
  const parsed = spec.details.safeParse(event.details)
  const attempt = event.outcome === 'denied' || event.outcome === 'failure'
  const missing = (path: readonly PropertyKey[]) => path.length === 1 && !Object.hasOwn(event.details as object, path[0]!)
  if (!parsed.success) for (const issue of parsed.error.issues.filter((i) => !(attempt && missing(i.path))).slice(0, 10)) problems.push(`${issue.path.join('.') || '(root)'}: ${issue.code}`)
  if (spec.targetType !== null && event.target && event.target.type !== spec.targetType) {
    problems.push(`target.type: expected ${spec.targetType}`)
  }
  return problems
}

export function createAuditSink(options: AuditSinkOptions): AuditSink {
  const writer = options.writer ?? createAuditWriter(options.db)
  const metrics = auditMetricsFor(options.registry ?? new MetricsRegistry())
  const lenient = options.env === 'staging' || options.env === 'production'
  const writeActivityRow = options.activity ?? ((tx: Tx, input: ActivityInput) => recordActivity(tx, input, metrics.activityWritten))
  /** Checks an event; answers its row, and what else it writes beside it (null: nothing). */
  const prepared = (event: AuditEventInput): { row: Parameters<AuditWriter['record']>[0]; beside: ((t: Tx) => Promise<void>) | null } => {
    if (!isAuditAction(event.action)) throw new TypeError(`audit action is not in the catalogue: ${JSON.stringify(event.action)}`)
    if (!AUDIT_ACTOR_TYPES.includes(event.actor?.type)) throw new TypeError(`unknown audit actor type: ${String(event.actor?.type)}`)
    if (!OUTCOMES.includes(event.outcome)) throw new TypeError(`unknown audit outcome: ${String(event.outcome)}`)
    const spec: AuditActionSpec = AUDIT_ACTIONS[event.action]
    const target = event.target ? { type: cleanText(event.target.type), id: cleanText(event.target.id) } : undefined
    const actor = auditedAs(event.actor, event.orgId)
    let details = cleanValue(event.details ?? {}) as Record<string, unknown>
    const problems = auditEventProblems(spec, { details, target, outcome: event.outcome })
    if (problems.length > 0) {
      if (!lenient) throw new AuditDetailsInvalidError(event.action, problems)
      metrics.detailsInvalid.inc({ action: event.action })
      options.logger?.warn('Audit details do not match the catalogue', { event: 'audit_details_invalid', action: event.action, problems })
      details = { invalidDetails: true }
    }
    const detailsInvalid = problems.length > 0
    const row = {
      orgId: event.orgId,
      actorType: actor.type,
      actorId: cleanNullable(actor.id),
      action: event.action,
      targetType: target?.type ?? null,
      targetId: target?.id ?? null,
      outcome: event.outcome,
      requestId: cleanNullable(event.requestId),
      ip: event.ip ?? null,
      userAgent: cleanNullable(event.userAgent),
      details,
    }
    const activity = spec.activity && event.outcome === 'success' && event.orgId !== null ? spec.activity : null
    const summary = activity ? summaryFromDetails(activity.verb, details) : null
    // Details already replaced with { invalidDetails: true } (lenient) give no summary: the activity row is left out.
    let writeActivity = activity !== null && !detailsInvalid
    if (activity && writeActivity && !ACTIVITY_VERBS[activity.verb].safeParse(summary).success) {
      if (!lenient) throw new AuditDetailsInvalidError(event.action, [`activity summary of ${activity.verb} does not match its schema`])
      metrics.detailsInvalid.inc({ action: event.action })
      options.logger?.warn('Activity summary does not match its verb', { event: 'activity_summary_invalid', action: event.action, verb: activity.verb })
      writeActivity = false
    }
    const orgId = event.orgId
    const told = event.outcome === 'success' && orgId !== null && event.feed !== null && !detailsInvalid ? toldInProject(event.action, details, target?.id ?? null) : []
    if (told.length === 0 && !writeActivity) return { row, beside: null }
    const beside = async (t: Tx) => {
      for (const one of told) await writeProjectFeed(t, orgId!, one, { actor: { type: actor.type, id: row.actorId }, target: target ?? { type: 'spec_project', id: one.projectId }, details, feed: event.feed ?? undefined })
      if (writeActivity && activity && event.orgId !== null) {
        await writeActivityRow(t, {
          orgId: event.orgId,
          actor: { type: actor.type, id: row.actorId },
          verb: activity.verb,
          object: target ?? { type: 'organization', id: event.orgId },
          visibility: activity.visibility,
          summary: summary ?? {},
        })
      }
    }
    return { row, beside }
  }
  return {
    async record(event, tx) {
      const { row, beside } = prepared(event)
      const both = async (t: Tx) => {
        await writer.record(row, t)
        await beside?.(t)
      }
      if (tx) await both(tx)
      else if (beside && event.orgId !== null) await options.db.withOrg(event.orgId, both, { name: 'audit.insert' })
      else await writer.record(row)
      metrics.written.inc({ outcome: event.outcome })
    },
    async recordAll(events, tx) {
      const all = events.map((event) => prepared(event))
      await writer.recordAll(all.map((one) => one.row), tx)
      for (const { beside } of all) await beside?.(tx)
      for (const { outcome } of events) metrics.written.inc({ outcome })
    },
  }
}
