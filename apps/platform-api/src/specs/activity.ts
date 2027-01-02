/**
 * Specs activity and audit (SPC-01 step 5): `recordSpecsEvent` is the one way a specs change is recorded. In the
 * transaction of the change it
 * 1. writes the project's `spec_activity` row (the project feed, and the event stream SPC-02 resumes from `id`);
 * 2. hands the same event to PLT-10's `AuditSink` (the audit log, the action from the catalogue, `details` = the
 *    activity row's `data`), so a change, its activity row and its audit row commit or roll back together;
 * 3. sends `NOTIFY spec_activity, '<project_id>:<id>'` (delivered when the change commits), which wakes the open
 *    event streams of the project (SPC-02 step 11, `collab/events.ts`).
 * What a module writes to the audit log itself, such as a knowledge file's new name, comes into the project's feed through the
 * audit sink (`audit/project-feed.ts` lists which). `tellKnowledgeChanged` wakes the streams for a change of the files that has
 * no row, so another person's open Knowledge page follows at once.
 * Event data are ids, codes and counts (the catalogue's schema for the verb); never a name, title or document text. Only the
 * name of what was deleted for good stands in the row (`objectName`); everything else is named when the feed is read
 * (`activity-about.ts`), in the transaction of the reader.
 * The project's feed (`specs.activity.list`, newest first) reads the rows back.
 *
 * `onSpecsActivity(name, verbs, handle)` is the one way to react to specs activity (SPC-10, SPC-12, SPC-14 and SAG-04
 * use it; nothing runs inside the transaction of the change). For each subscriber whose verbs include the event's,
 * `recordSpecsEvent` enqueues one PLT-02 job `specs.activity.<name>` (payload `{ activityId }`, dedupe key
 * `specs-activity:<name>:<activityId>`) in the change's transaction, so a rolled-back change runs nothing and a slow
 * or failing subscriber never slows or undoes the change. One that is `wanted` seldom says so with one quick question, asked in
 * that transaction: a no enqueues nothing. The worker reads the row inside `withOrg(orgId)` and calls
 * `handle`; a handler that throws is retried with PLT-02's backoff until the job is `dead`. Handlers must be
 * idempotent: a job can run again after a crash.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { PullRequestHost, SpecActivityArea, SpecActivityQuery, SPECS_ROUTES } from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../audit/catalogue.ts'
import { PROJECT_FEED_CHANNEL } from '../audit/project-feed.ts'
import type { AuditActorType, AuditSink } from '../audit/sink.ts'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import { ApiError } from '../http/errors.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import { type ActivityAbout, keptNames, namesOfActivity } from './activity-about.ts'
import { isInArea } from './activity-areas.ts'
import { VERBS_FOR_GUESTS } from './activity-for-guests.ts'
import { seesWhole } from './areas/reach.ts'
import type { SpecsActor } from './authz.ts'
import { projectResource, READS } from './http.ts'

/** The notification of a new activity row: `<project_id>:<id>` (SPC-02's event stream listens). */
export const SPECS_ACTIVITY_CHANNEL = PROJECT_FEED_CHANNEL
/** What stands in place of the row's id when a knowledge file of the project changed and no activity row says so. */
export const KNOWLEDGE_CHANGED = 'knowledge'
/** The same for its feedback: a message that was sorted, a theme that was made or changed. */
export const FEEDBACK_CHANGED = 'feedback'

/** Every specs verb is an audit action of the catalogue (src/audit/catalogue.ts). */
export type SpecsVerb = Extract<AuditAction, `specs.${string}`>

export type SpecsEventSource = SpecsActor['source'] | PullRequestHost | 'system'

/** The request that made the change, for the audit row (absent for jobs and seeds). */
export interface SpecsRequestMeta {
  requestId?: string | null
  ip?: string | null
  userAgent?: string | null
}

export interface SpecsEvent<V extends SpecsVerb = SpecsVerb> {
  projectId: string
  verb: V
  objectType: string
  objectId: string
  /** The spec the event is about, so purging the spec removes its activity. */
  specId?: string
  /** The document the event is about (an event of a `spec_document` is about that document without saying so). */
  documentId?: string
  /** The event stream's `type` (SPC-02 step 11), such as SPC-06's `document.restored`; `<object type>.changed` when absent. */
  eventType?: string
  source: SpecsEventSource
  /** The person the change acts for; null for `system` and what a pull request changed. */
  actorUserId?: string | null
  sourceRef?: string
  chainDepth?: number
  data: AuditDetailsOf<V>
  /**
   * The name of what was deleted for good, so that the feed can say which it was. Only of things of the project's plan, its words and its settings,
   * which every member may open: never of a file, a document or somebody's own view.
   */
  objectName?: string
  /** The time of the row is the one at which it is written, and not the one at which the transaction began. */
  atThisMoment?: boolean
  /** The audit row's actor when it is not `auditActorOf`'s: the token of a change made with an API token (SRC-1). */
  auditActor?: { type: AuditActorType; id: string | null }
  meta?: SpecsRequestMeta
}

/** One `spec_activity` row as the API answers it (`ActivityEntry`). */
export interface ActivityEntry {
  id: string
  verb: string
  objectType: string
  objectId: string
  source: SpecsEventSource
  sourceRef: string | null
  chainDepth: number
  actorUserId: string | null
  data: Record<string, unknown>
  at: Date
}

/** An entry with who did it: people who are no members (a guest, somebody who left) are in no list a page could look them up in. */
export interface ShownActivity extends ActivityEntry {
  actorName: string | null
  /** The person that the entry is about, as `actorName`: a member who was removed is in no list either. */
  personName: string | null
  /** SGN-2: the mail domain of who was a guest then. */
  guestDomain: string | null
  specId: string | null
  documentId: string | null
  /** The automation that did it, while it is there. */
  automationName: string | null
  /** What it is about, by its name (`activity-about.ts`); null where the reader may not open it, or it has none. */
  about: ActivityAbout | null
}

/** What the feed is narrowed to: one person's own acts, what an agent or an automation did, what it is about, and from when until when. */
export interface ActivityFilter {
  userId?: string | undefined
  source?: SpecActivityQuery['source']
  area?: SpecActivityArea | undefined
  since?: string | undefined
  until?: string | undefined
}

/** The audit actor of an event: a person (directly, or through an agent, automation or MCP client), a token, a Git host or the system. */
export function auditActorOf(source: SpecsEventSource, actorUserId: string | null | undefined): { type: AuditActorType; id: string | null } {
  switch (source) {
    case 'person':
    case 'agent':
    case 'automation':
    case 'mcp':
      return { type: 'user', id: actorUserId ?? null }
    case 'api':
      return { type: 'api_token', id: actorUserId ?? null }
    case 'github':
    case 'gitlab':
    case 'azure_devops':
    case 'bitbucket':
      return { type: 'webhook', id: source }
    case 'system':
      return { type: 'system', id: 'specs' }
  }
}

/** The event's actor fields from a `SpecsActor`. */
export function eventActor(actor: SpecsActor): Pick<SpecsEvent, 'source' | 'actorUserId' | 'sourceRef' | 'chainDepth'> {
  return {
    source: actor.source,
    actorUserId: actor.userId,
    ...(actor.sourceRef ? { sourceRef: actor.sourceRef.slice(0, 200) } : {}),
    ...(actor.chainDepth ? { chainDepth: actor.chainDepth } : {}),
  }
}

/** Where `recordSpecsEvent` writes besides the activity table: the audit sink, and the enqueued-jobs counter. */
export interface SpecsEventContext {
  audit: AuditSink
  /** Called once per subscriber job enqueued (`specs_activity_jobs_enqueued_total{subscriber}`). */
  onActivityJob?: (subscriber: string) => void
}

/**
 * Tells the project's open pages, once `tx` commits, that a knowledge file of it was changed by a change without an activity
 * row (renamed, deleted, trusted, withdrawn, …). It names no file, so nobody learns of one they cannot open. Many changes
 * of one transaction are told once. The organisation's own files (`projectId` null) have no stream: their pages read again
 * by themselves.
 */
export async function tellKnowledgeChanged(tx: OrgTx, projectId: string | null): Promise<void> {
  if (projectId === null) return
  await tx.named('specs.activity.knowledge_changed')`select pg_notify(${SPECS_ACTIVITY_CHANNEL}, ${`${projectId}:${KNOWLEDGE_CHANGED}`})`
}

/**
 * The same for the feedback of the project (QAL): a message was sorted, a theme was made, changed or merged. It names neither, and the
 * menu's "2 not sorted yet" and the open desk of a colleague follow at once.
 */
export async function tellFeedbackChanged(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.activity.feedback_changed')`select pg_notify(${SPECS_ACTIVITY_CHANNEL}, ${`${projectId}:${FEEDBACK_CHANGED}`})`
}

/**
 * Record a specs change in `tx`: the activity row, the audit row and one job per matching `onSpecsActivity`
 * subscriber. Returns the activity entry. Throws (and so fails the change) when any of these writes fails.
 */
export async function recordSpecsEvent<V extends SpecsVerb>(tx: OrgTx, ctx: SpecsEventContext, event: SpecsEvent<V>): Promise<ActivityEntry> {
  const actorUserId = event.actorUserId ?? null
  const sourceRef = event.sourceRef ?? null
  const chainDepth = Math.max(0, Math.min(100, Math.trunc(event.chainDepth ?? 0)))
  const data = event.data as Record<string, unknown>
  const documentId = event.documentId ?? (event.objectType === 'spec_document' ? event.objectId : null)
  const rows = await tx.named('specs.activity.insert')<{ id: string; at: Date }>`
    insert into spec_activity (org_id, project_id, actor_user_id, source, source_ref, chain_depth, verb, object_type, object_id, spec_id, document_id, event_type, object_name, data, at)
    values (${tx.orgId}, ${event.projectId}, ${actorUserId}::uuid, ${event.source}, ${sourceRef}, ${chainDepth}, ${event.verb}, ${event.objectType}, ${event.objectId},
            ${event.specId ?? null}::uuid, ${documentId}::uuid, ${event.eventType ?? null}, ${event.objectName?.slice(0, 200) || null}, ${data}::jsonb, ${event.atThisMoment ? tx.fragment`clock_timestamp()` : tx.fragment`now()`})
    returning id::text as id, at`
  const row = rows[0]
  if (!row) throw new Error('specs activity: the insert returned no row')
  await tx.named('specs.activity.notify')`select pg_notify(${SPECS_ACTIVITY_CHANNEL}, ${`${event.projectId}:${row.id}`})`
  await ctx.audit.record(
    {
      action: event.verb,
      orgId: tx.orgId,
      actor: event.auditActor ?? auditActorOf(event.source, actorUserId),
      target: { type: event.objectType, id: event.objectId },
      outcome: 'success',
      details: event.data,
      requestId: event.meta?.requestId ?? null,
      ip: event.meta?.ip ?? null,
      userAgent: event.meta?.userAgent ?? null,
      feed: null,
    },
    tx,
  )
  for (const sub of SUBSCRIBERS.values()) {
    if (!sub.verbs.has(event.verb) || (sub.wanted && !(await sub.wanted(tx, event)))) continue
    await IN_TX.enqueue({ kind: sub.kind, payload: { activityId: row.id }, dedupeKey: `specs-activity:${sub.name}:${row.id}` }, tx)
    ctx.onActivityJob?.(sub.name)
  }
  return {
    id: row.id,
    verb: event.verb,
    objectType: event.objectType,
    objectId: event.objectId,
    source: event.source,
    sourceRef,
    chainDepth,
    actorUserId,
    data,
    at: row.at,
  }
}

// ---- the project's activity feed (GET …/spec-projects/:projectId/activity) ----

const badCursor = () => new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })

export const encodeActivityCursor = (id: string) => Buffer.from(`a.${id}`, 'utf8').toString('base64url')

export function decodeActivityCursor(cursor: string | undefined): string | null {
  if (cursor === undefined) return null
  const text = /^[A-Za-z0-9_-]{1,40}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : ''
  const m = /^a\.([1-9][0-9]{0,17})$/.exec(text)
  if (!m) throw badCursor()
  return m[1] as string
}

/** What an item was linked to may be outside the part of the project that a person sees (SGN-7): they are told of the link, not of its target. */
const CONTEXT_VERBS = ['specs.work_item.context_linked', 'specs.work_item.context_unlinked'] as const

/**
 * The project's activity, newest first (by id, the order the rows were written). The id is read as text, so the
 * order names the column (`a.id`): a bare `order by id` would sort the text alias (99 before 100).
 * A guest reads what happened in the places that are theirs, and what they did (`activity-for-guests.ts`).
 * A person's own acts are those without an agent's or an automation's, which act in their name.
 */
export async function listActivity(tx: OrgTx, projectId: string, page: { limit: number; cursor?: string } & ActivityFilter): Promise<{ items: ShownActivity[]; nextCursor: string | null }> {
  const before = decodeActivityCursor(page.cursor)
  const rows = await tx.named('specs.activity.list')<Omit<ShownActivity, 'about'> & { objectName: string | null }>`
    select a.id::text as id, a.verb, a.object_type as "objectType", a.object_id as "objectId", a.source, a.source_ref as "sourceRef",
           a.chain_depth as "chainDepth", a.actor_user_id as "actorUserId", a.spec_id as "specId", a.document_id as "documentId",
           case when a.verb = any(${`{${CONTEXT_VERBS.join(',')}}`}::text[]) and not ${seesWhole(tx, projectId)} then a.data - 'targetId' else a.data end as data,
           a.at, nullif(left(u.display_name, 200), '') as "actorName",
           case when a.object_type = 'user' then (select nullif(left(o.display_name, 200), '') from users o where o.id::text = a.object_id) end as "personName",
           (select g.email_domain from org_guests g
             where g.org_id = a.org_id and g.user_id = a.actor_user_id and g.created_at <= a.at and (g.ended_at is null or g.ended_at >= a.at)
             order by g.created_at desc limit 1) as "guestDomain",
           case when a.source = 'automation' and a.source_ref ~ '^automation:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
             (select left(m.name, 200) from automations m
               where m.org_id = a.org_id and m.project_id = a.project_id
                 and m.id in (substr(a.source_ref, 12)::uuid, (select r.automation_id from automation_runs r where r.org_id = a.org_id and r.id = substr(a.source_ref, 12)::uuid))) end as "automationName",
           a.object_name as "objectName"
    from spec_activity a left join users u on u.id = a.actor_user_id
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and (${before}::bigint is null or a.id < ${before}::bigint)
      and (${page.userId ?? null}::uuid is null or (a.actor_user_id = ${page.userId ?? null}::uuid and a.source not in ('agent', 'automation')))
      and (${page.source ?? null}::text is null or a.source = ${page.source ?? null}::text)
      and ${page.area ? isInArea(tx, page.area) : tx.fragment`true`}
      and (${page.since ?? null}::timestamptz is null or a.at >= ${page.since ?? null}::timestamptz)
      and (${page.until ?? null}::timestamptz is null or a.at < ${page.until ?? null}::timestamptz)
      and ((select public.no_guest()) or a.verb = any(${`{${VERBS_FOR_GUESTS.join(',')}}`}::text[])
        or a.actor_user_id = coalesce(nullif(current_setting('app.user_id', true), ''), nullif(current_setting('app.reader_id', true), ''))::uuid)
    order by a.id desc
    limit ${page.limit + 1}`
  const more = rows.length > page.limit
  const shown = rows.slice(0, page.limit)
  const names = await namesOfActivity(tx, projectId, shown)
  // what was deleted for good has the name that it had then, also in the lines of before
  const kept = await keptNames(tx, projectId, shown.filter((e) => !e.objectName && !names.has(e.id)))
  const items = shown.map(({ objectName, ...entry }) => {
    const name = objectName ?? kept.get(entry.objectId)
    return { ...entry, about: names.get(entry.id) ?? (name ? { name, isGone: true as const } : null) }
  })
  const last = items[items.length - 1]
  return { items, nextCursor: more && last ? encodeActivityCursor(last.id) : null }
}

/** The feed route: newest first, for everyone who can view the project. */
export function activityHandlers(): Pick<Handlers<typeof SPECS_ROUTES>, 'specs.activity.list'> {
  return {
    'specs.activity.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const page = await listActivity(orgScope(ctx).tx, params.projectId, query)
        return {
          items: page.items.map((e) => ({
            id: e.id,
            verb: e.verb,
            objectType: e.objectType,
            objectId: e.objectId,
            source: e.source,
            sourceRef: e.sourceRef,
            chainDepth: e.chainDepth,
            actorUserId: e.actorUserId,
            ...(e.actorName ? { actorName: e.actorName } : {}),
            ...(e.personName ? { personName: e.personName } : {}),
            ...(e.guestDomain ? { guest: { domain: e.guestDomain } } : {}),
            ...(e.specId ? { specId: e.specId } : {}),
            ...(e.documentId ? { documentId: e.documentId } : {}),
            ...(e.automationName ? { automationName: e.automationName } : {}),
            ...(e.about ? { about: e.about } : {}),
            data: e.data,
            at: e.at.toISOString(),
          })),
          nextCursor: page.nextCursor,
        }
      },
    },
  }
}

// ---- reacting to specs activity: onSpecsActivity and its jobs ----

/** The entry a subscriber gets: the activity row with its organisation (and its spec, DOC-1.2, when it has one). */
export type SpecsActivityEntry = ActivityEntry & { orgId: string; projectId: string; specId?: string | null }

export type SpecsActivityHandler = (entry: SpecsActivityEntry) => Promise<void>

interface Subscriber {
  name: string
  kind: string
  verbs: ReadonlySet<string>
  handle: SpecsActivityHandler
  wanted?: Wanted | undefined
}
/** Whether a subscriber has anything to do with an event of this project; it may say yes without knowing. */
type Wanted = (tx: OrgTx, event: Pick<SpecsEvent, 'projectId' | 'verb'>) => Promise<boolean>

/** A subscriber name: dotted lower-case words, `-` allowed (`work-items.generate`), at most 60 characters. */
const SUBSCRIBER_NAME = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)*$/
/** A full event name as `spec_activity.verb` stores it (`specs.phase.approved`); no wildcard. */
const VERB = /^specs\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/

const SUBSCRIBERS = new Map<string, Subscriber>()
/** The job registries the subscribers' kinds are registered in (the worker's), so a later subscriber joins them. */
const REGISTRIES = new Set<JobRegistry>()

/**
 * Jobs are enqueued only inside the change's transaction (every call passes it), so this queue never opens a
 * connection of its own.
 */
export const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('specs activity jobs are enqueued in the transaction of the change only')
    },
  }),
)

/** The PLT-02 job kind of a subscriber: `specs.activity.<name>`, `-` written `_` (job kinds have no hyphen). */
export const specsActivityJobKind = (name: string): string => `specs.activity.${name.replaceAll('-', '_')}`

/**
 * React to specs activity: `handle` runs in a PLT-02 job for every activity row whose verb is one of `verbs`. Call
 * it at start-up, once per name (a second registration of a name throws). Returns a function that removes the
 * subscriber (tests).
 */
export function onSpecsActivity(name: string, verbs: readonly string[], handle: SpecsActivityHandler, opts: { wanted?: Wanted } = {}): () => void {
  if (name.length > 60 || !SUBSCRIBER_NAME.test(name)) throw new Error(`onSpecsActivity: "${name}" is not a subscriber name (lower-case words with dots or hyphens)`)
  if (SUBSCRIBERS.has(name)) throw new Error(`onSpecsActivity: a subscriber named "${name}" is already registered`)
  if (verbs.length === 0) throw new Error(`onSpecsActivity: "${name}" names no verb`)
  for (const verb of verbs) if (!VERB.test(verb)) throw new Error(`onSpecsActivity: "${verb}" of "${name}" is not a full specs event name (no wildcards)`)
  if (typeof handle !== 'function') throw new Error(`onSpecsActivity: "${name}" has no handler`)
  const kind = specsActivityJobKind(name)
  const clash = [...SUBSCRIBERS.values()].find((s) => s.kind === kind)
  if (clash) throw new Error(`onSpecsActivity: "${name}" and "${clash.name}" give the same job kind ${kind}`)
  const sub: Subscriber = { name, kind, verbs: new Set(verbs), handle, wanted: opts.wanted }
  SUBSCRIBERS.set(name, sub)
  for (const registry of REGISTRIES) registerSubscriberJob(registry, sub)
  return () => {
    if (SUBSCRIBERS.get(name) === sub) SUBSCRIBERS.delete(name)
  }
}

/** The registered subscribers: name, job kind and verbs, in registration order. */
export function specsActivitySubscribers(): Array<{ name: string; kind: string; verbs: string[] }> {
  return [...SUBSCRIBERS.values()].map((s) => ({ name: s.name, kind: s.kind, verbs: [...s.verbs] }))
}

/** The activity row of a job, read inside the organisation (null when it is gone: its spec or project was purged). */
async function readActivity(tx: OrgTx, activityId: string): Promise<SpecsActivityEntry | null> {
  const rows = await tx.named('specs.activity.get')<ActivityEntry & { projectId: string; specId: string | null }>`
    select id::text as id, project_id as "projectId", spec_id as "specId", verb, object_type as "objectType", object_id as "objectId", source,
           source_ref as "sourceRef", chain_depth as "chainDepth", actor_user_id as "actorUserId", data, at
    from spec_activity where org_id = ${tx.orgId} and id = ${activityId}::bigint`
  const row = rows[0]
  return row ? { ...row, orgId: tx.orgId } : null
}

function registerSubscriberJob(registry: JobRegistry, sub: Subscriber): void {
  if (registry.has(sub.kind)) return
  registry.register(sub.kind, {
    samplePayload: { activityId: '1042' },
    async handler(payload, ctx) {
      const activityId = typeof payload.activityId === 'string' && /^[1-9][0-9]{0,18}$/.test(payload.activityId) ? payload.activityId : null
      if (!ctx.orgId || !activityId) throw new Error(`${sub.kind} needs the job's organisation and payload.activityId`)
      const entry = await ctx.db.withOrg(ctx.orgId, (tx) => readActivity(tx, activityId), { name: 'specs.activity.get' })
      if (!entry) {
        ctx.log.info('The activity row is gone (purged); nothing to do', { event: 'specs.activity.row_gone', subscriber: sub.name, activity_id: activityId })
        return
      }
      try {
        await sub.handle(entry)
      } catch (err) {
        ctx.log.warn('A specs activity subscriber failed', { event: 'specs.activity.handler_failed', subscriber: sub.name, activity_id: activityId, attempt: ctx.attempt, err })
        throw err
      }
    },
  })
}

/**
 * The worker's specs jobs: one `specs.activity.<name>` kind per subscriber (also those registered later) and the
 * daily `specs.purge` (jobs.ts registers both).
 */
export function registerSpecsActivityJobs(registry: JobRegistry): void {
  REGISTRIES.add(registry)
  for (const sub of SUBSCRIBERS.values()) registerSubscriberJob(registry, sub)
}
