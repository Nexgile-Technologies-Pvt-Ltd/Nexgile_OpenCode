/**
 * An organisation's audit log (PLT-10): search it, and export it as a file the desktop "Verify a file…" can check.
 * Owners and admins only (`audit.read`); API tokens need the `audit:read` scope (PLT-14).
 *
 * - `audit.list`: newest first (`occurredAt`, then `id`), at most 400 days at a time (the last 30 by default);
 *   `action` takes up to 20 names, each exact (`member.removed`) or a prefix (`member.*`). `from` is inclusive and
 *   `to` exclusive. Rows hold ids; `actor.displayName` is read at answer time and is null for someone who is no longer
 *   a member. `sealed` is false until the row is in the organisation's hash chain (within seconds).
 * - `audit.export`: the sealed rows of a range, in chain order, as JSON Lines (`application/x-ndjson`, verifiable
 *   with `verifyAuditJsonl`) or CSV (`text/csv`). One export at a time per organisation (409 `export_running`),
 *   5 an hour, at most 1,000,000 rows (409 `export_too_large`). Download it with `client.download('audit.export', …)`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, Timestamp } from './common.ts'

export const AUDIT_ACTOR_TYPES = ['user', 'api_token', 'runner', 'system', 'webhook', 'anonymous', 'operator'] as const
export const AuditActorTypeSchema = z.enum(AUDIT_ACTOR_TYPES)
export type AuditActorTypeName = z.infer<typeof AuditActorTypeSchema>

export const AUDIT_OUTCOMES = ['success', 'denied', 'failure'] as const
export const AuditOutcomeSchema = z.enum(AUDIT_OUTCOMES)

/** Longest range one list call or export covers, and the default range of a list call. */
export const AUDIT_MAX_RANGE_DAYS = 400
export const AUDIT_DEFAULT_RANGE_DAYS = 30
/** Most `action` values in one filter. */
export const AUDIT_MAX_ACTION_FILTERS = 20

/** An action name (`member.removed`) or a prefix of one ending in `.*` (`member.*`, `auth.sign_in.*`). */
export const AuditActionFilter = z
  .string()
  .max(100)
  .regex(/^[a-z_]+(?:\.[a-z_]+)*(?:\.[a-z_]+|\.\*)$/, 'is not an action name or a prefix ending in .*')

/** A point in time with `Z` or an offset (`2026-11-29T08:00:00Z`, `2026-11-29T13:30:00+05:30`). */
export const AuditTime = z.iso.datetime({ offset: true })

/** The filters shared by search and export (all optional; they combine with AND, the `action` values with OR). */
export const AuditFilterFields = {
  actorType: AuditActorTypeSchema.optional(),
  actorId: z.string().min(1).max(200).optional(),
  targetType: z.string().min(1).max(100).optional(),
  targetId: z.string().min(1).max(200).optional(),
  outcome: AuditOutcomeSchema.optional(),
}

export const AuditListQuery = PageQuery.extend({
  from: AuditTime.optional(),
  to: AuditTime.optional(),
  /** One value (`?action=member.*`) or several (`?action=org.created&action=member.*`). */
  action: z.union([AuditActionFilter, z.array(AuditActionFilter).min(1).max(AUDIT_MAX_ACTION_FILTERS)]).optional(),
  ...AuditFilterFields,
})

export const AuditExportFilters = z.strictObject({
  action: z.array(AuditActionFilter).max(AUDIT_MAX_ACTION_FILTERS).optional(),
  ...AuditFilterFields,
})

export const AuditExportFormat = z.enum(['jsonl', 'csv'])

export const AuditExportBody = z.strictObject({
  format: AuditExportFormat,
  from: AuditTime,
  to: AuditTime,
  filters: AuditExportFilters.optional(),
})

/** The content types of `audit.export`, by format. */
export const AUDIT_EXPORT_CONTENT_TYPES = { jsonl: 'application/x-ndjson', csv: 'text/csv' } as const

export const AuditEventItem = z.strictObject({
  id: Id,
  occurredAt: Timestamp,
  actor: z.strictObject({
    type: AuditActorTypeSchema,
    id: z.string().max(200).nullable(),
    /** The person's display name now (null for anyone but a current member, for a member who gave none, and for non-person actors). */
    displayName: z.string().max(200).nullable(),
    /** Whether the person is a member now: without a name, this tells them from somebody who left. */
    isMember: z.boolean(),
  }),
  action: z.string().max(100),
  target: z.strictObject({ type: z.string().max(100), id: z.string().max(200) }).nullable(),
  outcome: AuditOutcomeSchema,
  ip: z.string().max(64).nullable(),
  userAgent: z.string().max(512).nullable(),
  requestId: z.string().max(64).nullable(),
  /** The action's details (its schema is in docs/cloud/audit-log.md). */
  details: z.record(z.string().max(200), z.unknown()),
  /** In the organisation's hash chain. */
  sealed: z.boolean(),
  /** Its position in the chain (null until sealed). */
  chainSeq: z.number().int().min(1).nullable(),
})

export const AuditEventsPage = Page(AuditEventItem)

export type AuditEventSummary = z.infer<typeof AuditEventItem>
export type AuditListFilters = z.input<typeof AuditListQuery>
export type AuditExportRequest = z.input<typeof AuditExportBody>

const OrgParams = z.strictObject({ orgId: Id })

export const AUDIT_ROUTES = {
  'audit.list': defineRoute({
    id: 'audit.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/audit-events',
    params: OrgParams,
    query: AuditListQuery,
    response: AuditEventsPage,
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['audit:read'],
  }),
  'audit.export': defineRoute({
    id: 'audit.export',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/audit-events/export',
    params: OrgParams,
    body: AuditExportBody,
    response: { kind: 'stream', contentTypes: [AUDIT_EXPORT_CONTENT_TYPES.jsonl, AUDIT_EXPORT_CONTENT_TYPES.csv] },
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['audit:read'],
  }),
} as const
