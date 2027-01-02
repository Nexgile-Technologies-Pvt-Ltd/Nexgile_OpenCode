/**
 * An organisation's audit log (PLT-10): search it, follow it, and export it as a file the desktop "Verify a file…" can check.
 * For owners, admins and auditors (`audit.read`); API tokens need the `audit:read` scope (PLT-14).
 *
 * - `audit.list`: newest first (`occurredAt`, then `id`), at most 400 days at a time (the last 30 by default);
 *   `action` takes up to 20 names, each exact (`member.removed`) or a prefix (`member.*`). `from` is inclusive and
 *   `to` exclusive. Rows hold ids; `actor.displayName` is read at answer time and is null for someone who is no longer
 *   a member. `sealed` is false until the row is in the organisation's hash chain (within seconds).
 * - `audit.follow`: for a monitoring system (SIEM) that asks again and again: the sealed rows after a place in the hash chain, oldest
 *   first, up to 1,000 at a time. The chain only ever grows at its end, so asking with the `after` of the last answer misses
 *   nothing and brings nothing twice.
 * - `audit.export`: the sealed rows of a range, in chain order, as JSON Lines (`application/x-ndjson`, verifiable
 *   with `verifyAuditJsonl`) or CSV (`text/csv`). One export at a time per organisation (409 `export_running`),
 *   5 an hour, at most 1,000,000 rows (409 `export_too_large`). Download it with `client.download('audit.export', …)`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { ForSpreadsheet, Id, Page, PageQuery, Timestamp } from './common.ts'
import { TimeZone } from './workspaces.ts'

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

/**
 * What kind of thing an event is (SEE-6): it follows from its action. `taken_out`: an export, a download. `other`: an action that this version of the
 * platform does not know.
 */
export const AUDIT_KINDS = ['changed', 'read', 'signed_in', 'released', 'rights', 'taken_out', 'refused', 'other'] as const
export const AuditKindSchema = z.enum(AUDIT_KINDS)
export type AuditKind = z.infer<typeof AuditKindSchema>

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
  kind: AuditKindSchema.optional(),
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
  /** Of a CSV file. */
  separator: ForSpreadsheet,
  /** The clock of the times in a CSV file. Left out, they stay as they are in JSON. */
  timeZone: TimeZone.optional(),
})

/** The content types of `audit.export`, by format. */
export const AUDIT_EXPORT_CONTENT_TYPES = { jsonl: 'application/x-ndjson', csv: 'text/csv' } as const

/**
 * What a thing is called that an entry names by its id: the name that it has now. `was`: what it was called until after the entry was written, when that is
 * another one; the entry of a new name has the old one here. `isGone`: it is deleted, and this was its last name.
 */
export const AuditNamed = z.strictObject({ name: z.string().max(500), was: z.string().max(500).optional(), isGone: z.literal(true).optional() })
export type AuditNamed = z.infer<typeof AuditNamed>

export const AuditEventItem = z.strictObject({
  id: Id,
  occurredAt: Timestamp,
  actor: z.strictObject({
    type: AuditActorTypeSchema,
    id: z.string().max(200).nullable(),
    /** The person's display name now (null for anyone but a current member, for a member who gave none, and for non-person actors). A `runner` has the name of whoever it worked for, where it knows one. */
    displayName: z.string().max(200).nullable(),
    /** Whether the person is a member now: without a name, this tells them from somebody who left. */
    isMember: z.boolean(),
    /**
     * For an API token: what it is called, and to whom it belongs (null: a service token, which belongs to nobody). Left out for everybody else,
     * and for a token that nobody knows any more: what somebody called theirs goes with the person (OPN-1).
     */
    token: z.strictObject({ name: z.string().max(80), owner: z.strictObject({ id: Id, displayName: z.string().max(200).nullable() }).nullable() }).optional(),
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
  /** What the action means, in English. Only in `audit.list`, and left out for an action that this version of the platform does not know. */
  means: z.string().max(2000).optional(),
  /**
   * The names of the people, the groups, the units and the things of Studio that the target and the details name by their ids, by id (END-5). Only in `audit.list`; an id
   * without a name is of something else, or of something that the caller may not see.
   */
  names: z.record(Id, AuditNamed).optional(),
})

export const AuditEventsPage = Page(AuditEventItem)

/** Words of a name, or an id. Without them: what something happened to last. */
export const AuditThingsQuery = z.strictObject({ q: z.string().trim().max(200).default('') })
/** A thing that the log is about: its name, and when something happened to it last. */
export const AuditThing = z.strictObject({ id: Id, type: z.string().max(100), named: AuditNamed, lastAt: Timestamp })
export type AuditThing = z.infer<typeof AuditThing>
/** At most 20, those whose name begins with the words first. */
export const AuditThings = z.strictObject({ items: z.array(AuditThing).max(20) })

/** Most rows of one answer of `audit.follow`, and how many it has without `limit`. */
export const AUDIT_FOLLOW_MAX = 1000

export const AuditFollowQuery = z.strictObject({
  /** The place in the chain after which to read: the `after` of the last answer; 0, the default: from the oldest row kept; `latest`: only what comes from now on. */
  after: z.union([z.literal('latest'), z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER)]).default(0),
  limit: z.coerce.number().int().min(1).max(AUDIT_FOLLOW_MAX).default(AUDIT_FOLLOW_MAX),
})

export const AuditFollowPage = z.strictObject({
  /** Every one with its `chainSeq`, each one more than the one before it. */
  items: z.array(AuditEventItem).max(AUDIT_FOLLOW_MAX),
  /** What the next call sends as `after`; the same as was sent when there was nothing new. */
  after: z.number().int().min(0),
  /** More rows are there already: ask again at once. Otherwise wait, for example a minute. */
  more: z.boolean(),
})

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
  'audit.follow': defineRoute({
    id: 'audit.follow',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/audit-events/follow',
    params: OrgParams,
    query: AuditFollowQuery,
    response: AuditFollowPage,
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['audit:read'],
  }),
  /** What the log is about, by its name of today or of before, also when it is deleted: for the `targetId` of the other routes (END-5). */
  'audit.things': defineRoute({
    id: 'audit.things',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/audit-events/things',
    params: OrgParams,
    query: AuditThingsQuery,
    response: AuditThings,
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
