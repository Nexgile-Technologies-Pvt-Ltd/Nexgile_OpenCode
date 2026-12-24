/**
 * An organisation's activity feed (PLT-10 step 10): what happened, for every member (`org.read`). Lighter than the
 * audit log: display fields only, no addresses or user agents, not chained and not exportable. A `resource` item
 * appears only for people its resource admits (a workspace's members, PLT-07); pages are always full.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, Timestamp } from './common.ts'
import { AuditActorTypeSchema } from './audit.ts'

export const ActivityQuery = PageQuery.extend({
  /** Only the activity of one workspace. */
  workspaceId: Id.optional(),
})

export const ActivityItem = z.strictObject({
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
  /** `org.created`, `member.joined`, `thread.finished`, … (docs/cloud/audit-log.md, "Activity"). */
  verb: z.string().max(100),
  object: z.strictObject({
    type: z.string().max(100),
    id: z.string().max(200),
    /** For a person (`user`): their display name now, as `actor.displayName`. Null for anything else. */
    displayName: z.string().max(200).nullable(),
  }),
  workspaceId: Id.nullable(),
  visibility: z.enum(['org', 'resource']),
  /** Display fields of the verb (a title of at most 200 characters, counts, roles). */
  summary: z.record(z.string().max(100), z.unknown()),
})

export const ActivityPage = Page(ActivityItem)

export type ActivitySummary = z.infer<typeof ActivityItem>

export const ACTIVITY_ROUTES = {
  'activity.list': defineRoute({
    id: 'activity.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/activity',
    params: z.strictObject({ orgId: Id }),
    query: ActivityQuery,
    response: ActivityPage,
    auth: 'session_or_token',
    scopes: ['org:read'],
    scope: 'org',
  }),
} as const
