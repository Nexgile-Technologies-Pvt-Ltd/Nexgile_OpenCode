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
 * The row then goes through PLT-02's `AuditWriter` (packages/db), which redacts `details` and inserts it.
 */
import { createAuditWriter, type AuditWriter, type Db, type Tx } from '@nexgile/db'
import type { NexgileEnv } from '../config.ts'
import type { Logger } from '../observability/logger.ts'
import { MetricsRegistry, type Counter, type Gauge, type Histogram } from '../observability/metrics.ts'
import { AUDIT_ACTIONS, isAuditAction, type AuditAction, type AuditActionSpec, type AuditDetailsOf } from './catalogue.ts'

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
}

export interface AuditSink {
  record<A extends AuditAction>(event: AuditEventInput<A>, tx?: Tx): Promise<void>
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
      exports: registry.counter('audit_exports_total', 'Audit exports, by format and result (success, aborted, error, running, too_large, rate_limited).', ['format', 'result']),
    }
    metricsByRegistry.set(registry, metrics)
  }
  return metrics
}

// --- Text the database would refuse -------------------------------------------------------------------------------

const REPLACEMENT = '�'

/** NUL and unpaired UTF-16 surrogates become U+FFFD; PostgreSQL refuses both in `text` and `jsonb`. */
export function cleanText(value: string): string {
  // Fast path: no NUL and no surrogate code unit at all.
  if (!/[\u0000\uD800-\uDFFF]/.test(value)) return value
  let out = ''
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i)
    if (c === 0) {
      out += REPLACEMENT
    } else if (c >= 0xd800 && c <= 0xdbff) {
      const next = value.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += value[i]! + value[i + 1]!
        i++
      } else {
        out += REPLACEMENT
      }
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      out += REPLACEMENT
    } else {
      out += value[i]!
    }
  }
  return out
}

/** `cleanText` on every string of a JSON-like value, keys included; other values are kept. Depth is capped at 32. */
export function cleanValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return cleanText(value)
  if (depth > 32 || value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((v) => cleanValue(v, depth + 1))
  if (value instanceof Date) return value
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[cleanText(k)] = cleanValue(v, depth + 1)
  return out
}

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
}

/** Problems of an event's details and target against its catalogue entry; empty when it matches. */
export function auditEventProblems(spec: AuditActionSpec, event: { details: unknown; target?: { type: string; id: string } }): string[] {
  const problems: string[] = []
  const parsed = spec.details.safeParse(event.details)
  if (!parsed.success) for (const issue of parsed.error.issues.slice(0, 10)) problems.push(`${issue.path.join('.') || '(root)'}: ${issue.code}`)
  if (spec.targetType !== null && event.target && event.target.type !== spec.targetType) {
    problems.push(`target.type: expected ${spec.targetType}`)
  }
  return problems
}

export function createAuditSink(options: AuditSinkOptions): AuditSink {
  const writer = options.writer ?? createAuditWriter(options.db)
  const metrics = auditMetricsFor(options.registry ?? new MetricsRegistry())
  const lenient = options.env === 'staging' || options.env === 'production'
  return {
    async record(event, tx) {
      if (!isAuditAction(event.action)) throw new TypeError(`audit action is not in the catalogue: ${JSON.stringify(event.action)}`)
      if (!AUDIT_ACTOR_TYPES.includes(event.actor?.type)) throw new TypeError(`unknown audit actor type: ${String(event.actor?.type)}`)
      if (!OUTCOMES.includes(event.outcome)) throw new TypeError(`unknown audit outcome: ${String(event.outcome)}`)
      const spec: AuditActionSpec = AUDIT_ACTIONS[event.action]
      const target = event.target ? { type: cleanText(event.target.type), id: cleanText(event.target.id) } : undefined
      let details = cleanValue(event.details ?? {}) as Record<string, unknown>
      const problems = auditEventProblems(spec, { details, target })
      if (problems.length > 0) {
        if (!lenient) throw new AuditDetailsInvalidError(event.action, problems)
        metrics.detailsInvalid.inc({ action: event.action })
        options.logger?.warn('Audit details do not match the catalogue', { event: 'audit_details_invalid', action: event.action, problems })
        details = { invalidDetails: true }
      }
      await writer.record(
        {
          orgId: event.orgId,
          actorType: event.actor.type,
          actorId: cleanNullable(event.actor.id),
          action: event.action,
          targetType: target?.type ?? null,
          targetId: target?.id ?? null,
          outcome: event.outcome,
          requestId: cleanNullable(event.requestId),
          ip: event.ip ?? null,
          userAgent: cleanNullable(event.userAgent),
          details,
        },
        tx,
      )
      metrics.written.inc({ outcome: event.outcome })
    },
  }
}
