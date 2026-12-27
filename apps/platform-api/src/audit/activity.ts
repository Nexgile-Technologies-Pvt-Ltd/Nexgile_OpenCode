/**
 * The activity feed (PLT-10 step 10): a lighter record than the audit log that every member of an organisation reads.
 *
 * - Written in the same transaction as the change: `AuditSink.record` adds a row for every successful event whose
 *   catalogue entry has `activity` (catalogue.ts), and `activityRunnerEventSink` for the runner events
 *   `thread.finished`, `thread.failed` and `task.finished` (PLT-15 delivers them inside its own transaction).
 * - `summary` holds display fields only, checked against the verb's schema in `ACTIVITY_VERBS` (a title of at most
 *   200 characters, counts, roles); never message or tool content, never an address or a user agent.
 * - `org` rows are visible to every member. `resource` rows only to people the visibility rule of their
 *   `object_type` admits: `registerActivityVisibility(objectType, rule)` (PLT-07 registers `workspace`, SPC-01 its
 *   spec projects). A rule returns an `exists (…)` fragment over the row alias `a`, written with `tx.fragment`, so the
 *   user id stays a bound parameter. The rules are part of the list query (never applied after `LIMIT`), so a page
 *   is full whenever enough visible rows exist and nothing about hidden rows shows. A `resource` row whose type has
 *   no rule is visible to nobody.
 * Not chained and not exported; rows older than PLATFORM_ACTIVITY_RETENTION_DAYS are deleted by `audit.retention`.
 */
import type { Db, FragmentTag, OrgTx, SqlFragment, Tx } from '@nexgile/db'
import { INVITABLE_ROLES, ORG_ROLES, type ActivitySummary } from '@nexgile/platform-client'
import { z } from 'zod'
import { encodeCursor, type Cursor } from '../modules/orgs/store.ts'
import type { Counter } from '../observability/metrics.ts'
import type { RunnerEventSink } from './runner-event-sink.ts'
import { displayNames, isMemberNow, nameOf, planWithValues } from './search.ts'
import { cleanText } from './clean-text.ts'
import type { AuditActorType } from './sink.ts'

const Count = z.number().int().min(0).max(1_000_000_000)
/** A display title (a thread's or task's name), cut to 200 characters before it is checked. */
const Title = z.string().max(200)
const Role = z.enum(ORG_ROLES)
const Id = z.string().max(200)

/** Every verb of the feed and the display fields its `summary` may hold. */
export const ACTIVITY_VERBS = {
  'org.created': z.strictObject({ slug: z.string().max(40) }),
  'org.updated': z.strictObject({ fields: z.array(z.enum(['name', 'slug'])).max(2) }),
  'org.transferred': z.strictObject({}),
  'member.role_changed': z.strictObject({ from: Role, to: Role }),
  'member.left': z.strictObject({ role: Role }),
  'member.removed': z.strictObject({ role: Role }),
  'member.joined': z.strictObject({ role: z.enum(INVITABLE_ROLES) }),
  // Somebody who had asked to be let in: `actor` is the administrator, `object` the new member.
  'member.let_in': z.strictObject({ role: z.enum(INVITABLE_ROLES) }),
  // Runner events (PLT-15): the thread or task, its title and counts.
  'thread.finished': z.strictObject({ sessionId: Id.optional(), threadId: Id.optional(), title: Title.optional(), messages: Count.optional(), toolCalls: Count.optional(), durationMs: Count.optional() }),
  'thread.failed': z.strictObject({ sessionId: Id.optional(), threadId: Id.optional(), title: Title.optional(), durationMs: Count.optional() }),
  'task.finished': z.strictObject({ sessionId: Id.optional(), taskId: Id.optional(), title: Title.optional(), durationMs: Count.optional() }),
  // PLT-08: a person's gateway connection to a workspace ended (its close code, a short reason, how long it lasted).
  'workspace.disconnected': z.strictObject({ connectionId: Id, closeCode: z.number().int().min(1000).max(4999), reason: z.string().max(40), durationMs: Count }),
  // PLT-15: a runner reports a problem with its workspace (its disk is full: once per runner instance).
  'runner.warning': z.strictObject({ warning: z.enum(['disk_full']), runnerInstanceId: Id }),
} as const satisfies Record<string, z.ZodType>

export type ActivityVerb = keyof typeof ACTIVITY_VERBS

export function isActivityVerb(value: unknown): value is ActivityVerb {
  return typeof value === 'string' && Object.hasOwn(ACTIVITY_VERBS, value)
}

export interface ActivityInput {
  orgId: string
  actor: { type: AuditActorType; id: string | null }
  verb: ActivityVerb
  object: { type: string; id: string }
  workspaceId?: string | null
  visibility: 'org' | 'resource'
  summary: Record<string, unknown>
}

/** A summary that does not match its verb's schema (a programming error: the row is not written). */
export class ActivitySummaryInvalidError extends Error {
  constructor(
    readonly verb: string,
    readonly problems: string[],
  ) {
    super(`activity ${verb}: summary does not match the verb's schema (${problems.join('; ')})`)
    this.name = 'ActivitySummaryInvalidError'
  }
}

/** The summary fields of `details` that `verb`'s schema lists (the rest of an audit event's details stays out). */
export function summaryFromDetails(verb: ActivityVerb, details: Record<string, unknown>): Record<string, unknown> {
  const shape = (ACTIVITY_VERBS[verb] as unknown as { shape: Record<string, unknown> }).shape
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(shape)) if (details[key] !== undefined) out[key] = details[key]
  return out
}

/** At most `max` characters, never cutting a surrogate pair in two. */
export function cutTitle(value: string, max = 200): string {
  if (value.length <= max) return value
  let cut = value.slice(0, max)
  const last = cut.charCodeAt(cut.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1)
  return cut
}

/** Write one activity row in `tx` (the caller's transaction); throws `ActivitySummaryInvalidError` for a bad summary. */
export async function recordActivity(tx: Tx, a: ActivityInput, written?: Counter): Promise<void> {
  const parsed = ACTIVITY_VERBS[a.verb].safeParse(a.summary)
  if (!parsed.success) throw new ActivitySummaryInvalidError(a.verb, parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(root)'}: ${i.code}`))
  await tx.named('activity.insert')`
    insert into activity_events (id, org_id, actor_type, actor_id, verb, object_type, object_id, workspace_id, visibility, summary)
    values (${Bun.randomUUIDv7()}, ${a.orgId}, ${a.actor.type}, ${a.actor.id === null ? null : cleanText(a.actor.id).slice(0, 200)}, ${a.verb},
      ${cleanText(a.object.type).slice(0, 100)}, ${cleanText(a.object.id).slice(0, 200)}, ${a.workspaceId ?? null}::uuid, ${a.visibility}, ${parsed.data}::jsonb)`
  written?.inc({ verb: a.verb })
}

// --- Visibility of resource rows -----------------------------------------------------------------------------------

/** A rule: an `exists (…)` condition over the row alias `a` for `userId`, written with `sql` (tx.fragment). */
export type ActivityVisibilityRule = (sql: FragmentTag, userId: string) => SqlFragment

const OBJECT_TYPE = /^[a-z][a-z0-9_]{0,63}$/
const rules = new Map<string, ActivityVisibilityRule>()

/**
 * Who may see the `resource` rows of `objectType`. Registered once at startup by the module that owns the type;
 * registering a type twice is an error. Returns a function that removes the rule (tests).
 */
export function registerActivityVisibility(objectType: string, rule: ActivityVisibilityRule): () => void {
  if (!OBJECT_TYPE.test(objectType)) throw new TypeError(`activity: an object type is lower-case letters, digits and _: ${JSON.stringify(objectType)}`)
  if (rules.has(objectType)) throw new Error(`activity: a visibility rule for ${objectType} is already registered`)
  if (typeof rule !== 'function') throw new TypeError('activity: a visibility rule is a function')
  rules.set(objectType, rule)
  return () => {
    if (rules.get(objectType) === rule) rules.delete(objectType)
  }
}

/** The object types that have a rule. */
export function activityVisibilityTypes(): string[] {
  return [...rules.keys()].sort()
}

/** `(a.object_type = 't1' and (rule1)) or …`, or `false` without a viewer or without rules. */
export function resourceVisibility(sql: FragmentTag, userId: string | null): SqlFragment {
  if (userId === null || rules.size === 0) return sql`false`
  let condition: SqlFragment | null = null
  for (const [type, rule] of [...rules.entries()].sort(([x], [y]) => (x < y ? -1 : 1))) {
    const one: SqlFragment = sql`(a.object_type = ${type} and (${rule(sql, userId)}))`
    condition = condition === null ? one : sql`${condition} or ${one}`
  }
  return sql`(${condition})`
}

// --- The feed ------------------------------------------------------------------------------------------------------

interface ActivityRow {
  id: string
  occurred_at: Date
  us: string
  actor_type: ActivitySummary['actor']['type']
  actor_id: string | null
  verb: string
  object_type: string
  object_id: string
  workspace_id: string | null
  visibility: 'org' | 'resource'
  summary: Record<string, unknown> | null
}

/**
 * One page of the feed for `viewerId` (null: `org` rows only), newest first (`occurred_at desc, id desc`), optionally
 * one workspace's.
 *
 * Every reload of a page and every pause of the network ends a connection, so of the disconnects of one person from one
 * workspace only the last in 24 hours is given: they would hide everything else.
 */
export async function listActivity(
  tx: OrgTx,
  viewerId: string | null,
  q: { workspaceId: string | null; limit: number; cursor: Cursor | null },
): Promise<{ items: ActivitySummary[]; nextCursor: string | null }> {
  await planWithValues(tx)
  const visible = resourceVisibility(tx.fragment, viewerId)
  const after = q.cursor
  const rows = await tx.named('activity.list')<ActivityRow>`
    select a.id, a.occurred_at, (extract(epoch from a.occurred_at) * 1000000)::bigint::text as us, a.actor_type, a.actor_id, a.verb,
      a.object_type, a.object_id, a.workspace_id::text as workspace_id, a.visibility, a.summary
    from activity_events a
    where a.org_id = ${tx.orgId}
      and (${q.workspaceId}::uuid is null or a.workspace_id = ${q.workspaceId}::uuid)
      and (a.visibility = 'org' or (a.visibility = 'resource' and ${visible}))
      and (a.verb <> 'workspace.disconnected' or not exists (
        select 1 from activity_events later
        where later.org_id = a.org_id and later.workspace_id = a.workspace_id and later.verb = a.verb and later.actor_id is not distinct from a.actor_id
          and later.occurred_at <= a.occurred_at + interval '24 hours' and (later.occurred_at, later.id) > (a.occurred_at, a.id)))
      and (${after?.us ?? null}::bigint is null
           or (a.occurred_at <= to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond'
               and (a.occurred_at, a.id) < (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid)))
    order by a.occurred_at desc, a.id desc
    limit ${q.limit + 1}`
  const more = rows.length > q.limit
  const items = rows.slice(0, q.limit)
  const last = items[items.length - 1]
  // A runner event names the person who ran it: show their name as for a user actor.
  const person = (r: (typeof items)[number]) => ({ actor_type: r.actor_type === 'runner' ? 'user' : r.actor_type, actor_id: r.actor_id })
  // A change of a member names that member too: whose role it was, and who was removed while they are back in.
  const subject = (r: (typeof items)[number]) => ({ actor_type: r.object_type, actor_id: r.object_id })
  const names = await displayNames(tx, [...items.map(person), ...items.map(subject)])
  return {
    items: items.map((r) => ({
      id: r.id,
      occurredAt: r.occurred_at.toISOString(),
      actor: { type: r.actor_type, id: r.actor_id, displayName: nameOf(names, person(r)), isMember: isMemberNow(names, person(r)) },
      verb: r.verb,
      object: { type: r.object_type, id: r.object_id, displayName: nameOf(names, subject(r)) },
      workspaceId: r.workspace_id,
      visibility: r.visibility,
      summary: r.summary ?? {},
    })),
    nextCursor: more && last ? encodeCursor(last.us, last.id) : null,
  }
}

// --- Runner events -------------------------------------------------------------------------------------------------

/** The runner event types that become activity (PLT-15 delivers them; the payload is checked by PLT-15 first). */
export const ACTIVITY_RUNNER_EVENT_TYPES = ['thread.finished', 'thread.failed', 'task.finished'] as const

const countOf = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1_000_000_000 ? v : undefined)

/**
 * PLT-15's sink for the runner events of `ACTIVITY_RUNNER_EVENT_TYPES`: one `resource` row of the workspace (visible
 * through the `workspace` rule), actor `runner` with the person the event names. The summary takes the event's
 * title (cut to 200 characters) and counts; anything else in `data` (content above all) is not kept. Other event
 * types are ignored. PLT-15's `createRunnerControl` (modules/runners/control.ts) wires it as one of its default sinks:
 *   new RunnerEventSinks().add(ACTIVITY_RUNNER_EVENT_TYPES, activityRunnerEventSink())
 */
export function activityRunnerEventSink(written?: Counter): RunnerEventSink {
  return async (event, ctx) => {
    if (!(ACTIVITY_RUNNER_EVENT_TYPES as readonly string[]).includes(event.type)) return
    const verb = event.type as (typeof ACTIVITY_RUNNER_EVENT_TYPES)[number]
    const summary: Record<string, unknown> = {}
    if (event.sessionId) summary.sessionId = cleanText(event.sessionId).slice(0, 200)
    if (verb !== 'task.finished' && event.threadId) summary.threadId = cleanText(event.threadId).slice(0, 200)
    if (verb === 'task.finished' && typeof event.data.taskId === 'string') summary.taskId = cleanText(event.data.taskId).slice(0, 200)
    if (typeof event.title === 'string' && event.title.length > 0) summary.title = cutTitle(cleanText(event.title))
    const counts = verb === 'thread.finished' ? (['messages', 'toolCalls', 'durationMs'] as const) : (['durationMs'] as const)
    for (const key of counts) {
      const value = countOf(event.data[key])
      if (value !== undefined) summary[key] = value
    }
    await recordActivity(
      ctx.tx,
      {
        orgId: ctx.orgId,
        actor: { type: 'runner', id: event.userId ?? null },
        verb,
        object: { type: 'workspace', id: ctx.workspaceId },
        workspaceId: ctx.workspaceId,
        visibility: 'resource',
        summary,
      },
      written,
    )
  }
}

// --- Retention -----------------------------------------------------------------------------------------------------

export const ACTIVITY_RETENTION_BATCH_ROWS = 5000

/** Delete activity rows older than `cutoff` in batches (each its own transaction); returns how many went. */
export async function retainActivity(db: Db, cutoff: Date, batchRows = ACTIVITY_RETENTION_BATCH_ROWS): Promise<number> {
  let total = 0
  for (;;) {
    const deleted = await db.system(
      'audit.retention',
      (tx) => tx.named('activity.retention_delete')<{ id: string }>`
        delete from activity_events where id in (select id from activity_events where occurred_at < ${cutoff} order by occurred_at limit ${batchRows}) returning id`,
      { name: 'activity.retention' },
    )
    total += deleted.length
    if (deleted.length < batchRows) return total
  }
}
