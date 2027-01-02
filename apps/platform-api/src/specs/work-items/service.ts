/**
 * Changing work items (SPC-10): create, update (with the item's `version`), cancel, restore, delete, dependencies,
 * links, comments, and unassigning a person who leaves the project. Each function runs on a transaction of one
 * organisation (the route's `orgScope(ctx).tx`, or `withOrg` in a job), writes one `work_item_events` row per field it
 * changes and records the change with `recordSpecsEvent` (activity and audit, object type `work_item`, so the
 * project's event stream carries `work_item.changed`) in the same transaction. Refusals and no-ops write neither.
 *
 * Keys: the item's number is taken from `spec_projects.next_item_number` with an update that returns it, which locks
 * the project's row until the transaction ends, so parallel creates of one project get different numbers, and the
 * item count under that lock is exact (20,000 a project). The first item locks the project's key (`key_locked`).
 *
 * Who may do what is the route's `authorize()` (`specs.workItem.write`, `specs.workItem.delete`,
 * `specs.document.comment`); the status rules of programs are rules.ts's `statusRefusal`, the claim rule of a move to
 * In progress claims.ts's `claimInProgress`. Text fields refuse control characters (the client schemas), and titles
 * count characters as PostgreSQL does.
 *
 * `tasks.md` (M2): an item linked to a task line takes its title, parent and requirement ids from the line (a change of
 * them on the record is refused, 400), and a status change, a cancel or a restore of it, like an item made on the
 * record for a spec, enqueues the spec's write-back (queue.ts) in the same transaction. `applyFromTasks` is the other
 * way: what the document changed, with history source `tasks_md` and no actor.
 *
 * Tickets of a tracker (JSY-2): a field that the item's ticket sets is changed by `applyFromTicket` only. Everybody else who
 * sends another value of it, a person, an agent, a client or a rule, is refused with one sentence (409 `set_in_tracker`).
 */
import { wholeProject, type OrgTx } from '@nexgile/db'
import {
  COMMENT_LIMITS,
  normalizeExternalUrl,
  TICKET_KIND_NAMES,
  ticketKindOf,
  ticketRef,
  trackerName,
  WORK_ITEM_ACTOR_SOURCES,
  WORK_ITEM_LIMITS,
  WORK_ITEM_REF_PATTERN,
  type AddWorkItemLinkBody,
  type CreateWorkItemBody,
  type ModelWord,
  type PullRequestHost,
  type TrackerConnectionKind,
  type UpdateWorkItemBody,
  type WorkItemActorSource,
  type WorkItemDependencyOrigin,
  type WorkItemEventSource,
  type WorkItemField,
  type WorkItemLinkOrigin,
  type WorkItemStatus,
  type WorkItemTicketField,
} from '@nexgile/platform-client'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { renderedTemplateBytes, renderTemplate } from '@nexgile/spec-model/template-render'
import { outsideArea } from '../../authz/authorize.ts'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import type { RateLimitStore } from '../../http/middleware/rate-limit.ts'
import type { Logger } from '../../observability/logger.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext, type SpecsRequestMeta } from '../activity.ts'
import { partRoleOn } from '../areas/reach.ts'
import { allowedSpecsActions, findLiveProject, specsActionsOf, type SpecsActor } from '../authz.ts'
import { lockCircles, refuseCircleOfDependency, requestsFollowItem, requestsLoseItem } from '../project-requests/links.ts'
import { connectedPullRequest } from '../repo-sync/connected-pull-request.ts'
import { pullRequestPage } from '../repo-sync/host-pages.ts'
import { getProject, touchProject } from '../store.ts'
import { keepWords, sayItFits } from './begun-with.ts'
import { carryLineTests } from './lines.ts'
import { projectTemplateText } from '../templates.ts'
import { claimInProgress } from './claims.ts'
import { findCycle, graphOf } from './dependencies.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { notifyItemChange } from './notify.ts'
import { enqueueReconcile } from './queue.ts'
import { findItem, hasTaskLine, itemJson, keyOf, keysOf, lockItems, namesOfPlaces, readItem, ticketJson, type CommentRow, type LinkRow, type WorkItemRow } from './records.ts'
import { chars, DEFAULT_WORK_ITEM_LIMITS, historyValue, isSection, isTooLongForSection, labelColour, OPEN_STATUSES, sameValue, sectionThatFits, statusRefusal, textArray, uuidArray, type WorkItemLimitName, type WorkItemLimits } from './rules.ts'
import { defaultStatus, statusOfProject, type StatusRow } from './statuses.ts'
import type { StoredTaskRef } from './tasks-doc.ts'
import { sendSoon } from '../../trackers/send/queue.ts'
import { applyAgain, applySoonFor } from '../../trackers/sync/queue.ts'
import type { FromTicket } from '../../trackers/sync/rules.ts'
import { unpair } from '../../trackers/sync/store.ts'
import { countingStates, isBlockedByProgram, type LinkedRequestState } from '../github/status-rules.ts'
import { ofToday } from '../past-work/today.ts'

/** Where a work item change writes besides its rows: the audit sink, the clock and the limits (tests lower them). */
export interface WorkItemsContext extends SpecsEventContext {
  now: () => number
  workItemLimits?: Partial<WorkItemLimits>
  /** Called each time a limit refuses a change (`specs_limit_reached_total{limit}`). */
  onLimit?: (limit: WorkItemLimitName) => void
  /** The routes' rate-limit store, for the comments' 30 a minute (SPC-05's limit); without one nobody is limited by it. */
  rateLimits?: Pick<RateLimitStore, 'hit'>
  logger?: Pick<Logger, 'info' | 'warn'>
  /** PLT-12's notifier for the `specs.work_item.*` types (notify.ts); without one nobody is notified. */
  notifier?: SpecsNotifier
}

/** Who makes a change: a person, or a program acting for one (`source`), with the request for the audit row. */
export type WorkItemActor = SpecsActor & { meta?: SpecsRequestMeta; /** What a program of its own shows on its badge (`SuggestionActor`): of an automation, its name. */ sourceDetails?: { automationName?: string } }
/** JSY-2.2: a ticket that becomes an item by a rule. Nobody did it. */
export interface TicketRule {
  source: 'tracker'
  userId: null
}

const limitsOf = (c: WorkItemsContext): WorkItemLimits => ({ ...DEFAULT_WORK_ITEM_LIMITS, ...c.workItemLimits })

function limitReached(c: WorkItemsContext, limit: WorkItemLimitName, max: number): ApiError {
  c.onLimit?.(limit)
  c.logger?.info('Work item limit reached', { event: 'specs.limit_reached', limit })
  return new ApiError('limit_reached', `The limit ${limit} (${max}) is reached.`, { details: { limit, max } })
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

// ---- history ----

interface Change {
  /** WI-4's `customStatus`: the item's own status before and after (`{ id, name }`), in a project with its own statuses. */
  field: WorkItemField | 'created' | 'copiedFrom' | 'customStatus' | 'putRight'
  old: unknown
  new: unknown
}

/** Events that are written as given; the value of any other is a field's. */
const RAW_EVENTS: ReadonlySet<string> = new Set(['created', 'copiedFrom', 'customStatus', 'putRight'] satisfies Array<Change['field']>)

// JSON values are bound as text and cast (`${JSON.stringify(v)}::text::jsonb`): a string bound to `::jsonb` would be
// stored as a JSON string, and numbers or booleans cannot be bound to it at all.
/** The rows of the item's history for a change that was made, and with them the words of the requirements that the work rests on (begun-with.ts). */
async function writeEvents(tx: OrgTx, item: Pick<WorkItemRow, 'id' | 'projectId'> & Partial<Pick<WorkItemRow, 'requirementIds'>>, source: WorkItemEventSource, actorUserId: string | null, changes: readonly Change[], at: Date, sourceRef: string | null = null): Promise<void> {
  const named = await namesOfPlaces(tx, changes.flatMap((ch) => (ch.field === 'phase' || ch.field === 'parent' ? [ch.old, ch.new].flatMap((id) => (typeof id === 'string' ? [{ field: ch.field as 'phase' | 'parent', id }] : [])) : [])))
  for (const ch of changes) {
    const field = ch.field as WorkItemField
    const raw = RAW_EVENTS.has(ch.field)
    const old = raw ? ch.old : named(field, historyValue(field, ch.old))
    const value = raw ? ch.new : named(field, historyValue(field, ch.new))
    // what a section said is kept beside the row, for who gives it back (program-work.ts)
    const words = isSection(field) ? (ch.old ?? null) : null
    await tx.named('specs.work_items.event_insert')`
      insert into work_item_events (id, org_id, project_id, item_id, actor_user_id, source, source_ref, field, old, new, old_words, at)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${item.projectId}, ${item.id}, ${actorUserId}::uuid, ${source}, ${sourceRef ? sourceRef.slice(0, 300) : null}, ${ch.field},
              ${old === null || old === undefined ? null : JSON.stringify(old)}::text::jsonb, ${value === null || value === undefined ? null : JSON.stringify(value)}::text::jsonb,
              ${words === null ? null : JSON.stringify(words)}::text::jsonb, ${at})`
  }
  if (changes.some((ch) => isSection(ch.field as WorkItemField))) await forgetOldWords(tx, item.id)
  // most lines of a plan name no criterion, and an item that was made without one has no words to keep
  if (item.requirementIds?.length === 0 && changes.every((ch) => ch.field === 'created')) return
  await keepWords(tx, item.id, changes, at)
}

/** The newest changes of an item keep what a section said before; the ones before them say only that it changed. */
const OLD_WORDS_KEPT = 50

async function forgetOldWords(tx: OrgTx, itemId: string): Promise<void> {
  await tx.named('specs.work_items.forget_old_words')`
    update work_item_events set old_words = null
    where org_id = ${tx.orgId} and item_id = ${itemId} and old_words is not null
      and id not in (select id from work_item_events where org_id = ${tx.orgId} and item_id = ${itemId} and old_words is not null order by at desc, id desc limit ${OLD_WORDS_KEPT})`
}

/**
 * WI-4: the history row of a change of the item's own status (`customStatus`, the status's id and name before and
 * after), when its status id changed: a move between two statuses of one category, or a category change in a project
 * with its own statuses. A project without them writes none (its `status` row says it all).
 */
async function writeStatusEvent(tx: OrgTx, before: WorkItemRow, after: WorkItemRow, source: WorkItemEventSource, actorUserId: string | null, at: Date, sourceRef: string | null = null): Promise<void> {
  const was = before.statusId ?? null
  const now = after.statusId ?? null
  if (was === now) return
  const view = (id: string | null, name: string | null | undefined) => (id ? { id, name: name ?? null } : null)
  await writeEvents(tx, after, source, actorUserId, [{ field: 'customStatus', old: view(was, before.statusName), new: view(now, after.statusName) }], at, sourceRef)
}

/**
 * WI-4: `status` and `statusId` of a body as one status: the category and the status asked for (`statusId` null: the
 * category's first status), or undefined when neither is given. 400 for a status of another project, a `status`
 * that is not its category, or (`canceled: false`) a status of category Canceled.
 */
export async function resolveStatus(tx: OrgTx, projectId: string, body: { status?: WorkItemStatus; statusId?: string }, path: string, opts: { canceled?: boolean } = {}): Promise<{ status: WorkItemStatus; statusId: string | null; row: StatusRow | null } | undefined> {
  if (body.statusId === undefined) return body.status === undefined ? undefined : { status: body.status, statusId: null, row: null }
  const row = await statusOfProject(tx, projectId, body.statusId)
  if (!row) throw invalid(`${path}.statusId`, 'must be a status of this project')
  if (body.status !== undefined && body.status !== row.category) throw invalid(`${path}.status`, 'must be the category of statusId, or left out')
  if (opts.canceled === false && row.category === 'canceled') throw invalid(`${path}.statusId`, 'must not be a status of category canceled')
  return { status: row.category, statusId: row.id, row }
}

/**
 * The `source_ref` of a history row or comment an actor makes: for source `mcp`, the MCP client's name (HND-01), so
 * the history says "via Claude Code"; for an Ask the agent turn (AGT-2, source `agent`), its chat
 * (`agent-chat:<chat id>`); for what an automation's agent writes (AUTO-1), the automation's name; null otherwise (and
 * for a client without a name, shown as "MCP").
 */
function clientRefOf(actor: Pick<WorkItemActor, 'source' | 'clientName' | 'sourceRef' | 'sourceDetails'> | null | undefined, source: WorkItemEventSource | SpecsActor['source'] = actor?.source ?? 'system'): string | null {
  if (!actor || actor.source !== source) return null
  if (actor.source === 'mcp') return actor.clientName ?? null
  if (actor.source === 'agent' && actor.sourceRef?.startsWith('agent-chat:')) return actor.sourceRef.slice(0, 300)
  if (actor.source === 'automation') return actor.sourceDetails?.automationName ?? null
  return null
}

type ItemVerb = 'specs.work_item.created' | 'specs.work_item.updated' | 'specs.work_item.canceled' | 'specs.work_item.restored' | 'specs.work_item.deleted'

/** CWK-6: the labels that a change put on an item or took off, by id. `by`: who did it in the tracker the labels come from. */
interface LabelChange {
  before: ReadonlyArray<{ id: string }>
  after: ReadonlyArray<{ id: string }>
  by?: LabeledThere
}
/** Who put each new label on in the tracker of the item's ticket, in the order of the labels. */
export interface LabeledThere {
  kind: TrackerConnectionKind
  /** The member who is linked to the account; `unlinked`: nobody is; `unknown`: the tracker did not say whose it was. */
  who: string[]
}

const labelDetails = ({ before, after, by }: LabelChange) => {
  const added = after.filter((l) => !before.some((b) => b.id === l.id)).map((l) => l.id)
  const removed = before.filter((l) => !after.some((a) => a.id === l.id)).map((l) => l.id)
  return {
    ...(added.length > 0 ? { labelsAdded: added } : {}),
    ...(removed.length > 0 ? { labelsRemoved: removed } : {}),
    ...(by && added.length > 0 ? { labeledIn: by.kind, labeledBy: by.who } : {}),
  }
}

/** The activity and audit row of a change: the key, the field names, a status change's words, the ids of labels put on and taken off. */
async function recordItem(tx: OrgTx, c: WorkItemsContext, verb: ItemVerb, item: WorkItemRow, actor: { source: WorkItemEventSource | SpecsActor['source']; userId: string | null; actor?: WorkItemActor }, fields: readonly WorkItemField[], status?: { from?: WorkItemStatus; to: WorkItemStatus }, labels?: LabelChange): Promise<void> {
  const source = actor.source === 'tasks_md' || actor.source === 'tracker' ? 'system' : actor.source
  await recordSpecsEvent(tx, c, {
    projectId: item.projectId,
    verb,
    objectType: 'work_item',
    objectId: item.id,
    ...(item.specId ? { specId: item.specId } : {}),
    ...(actor.actor ? eventActor(actor.actor) : { source: source as 'system' | 'github', actorUserId: actor.userId }),
    data: {
      item: keyOf(item),
      fields: [...new Set(fields)],
      ...(status?.from && status.from !== status.to ? { statusFrom: status.from } : {}),
      ...(status && status.from !== status.to ? { statusTo: status.to } : {}),
      ...(labels ? labelDetails(labels) : {}),
    },
    ...(verb === 'specs.work_item.deleted' ? { objectName: item.title } : {}),
    meta: actor.actor?.meta,
  })
  // SGN-5: a request of another project that this item answers, or was sent for, follows its status and due date
  if (verb !== 'specs.work_item.created' && verb !== 'specs.work_item.deleted' && (status || fields.includes('dueDate'))) await requestsFollowItem(tx, c, item, status?.from ?? item.status, actor.userId)
  // JSY-2.2: its ticket gets what is set here
  if (item.ticket?.sending && ticketJson(item)!.sends.length > 0) await sendSoon(tx, item.ticket.trackerId)
}

// ---- checks shared by create and update ----

interface ProjectRef {
  id: string
  orgId: string
  visibility: 'private' | 'organisation'
}

/** 400 unless `userId` may edit work items of the project (an editor or above), or this item in the part of it they have a role on (SGN-7). */
async function checkAssignee(tx: OrgTx, project: ProjectRef, userId: string, item: { itemId: string } | { specId: string | null }): Promise<void> {
  const { allowed } = await allowedSpecsActions(tx, { userId }, project)
  if (allowed.includes('workItem.write')) return
  const role = 'itemId' in item ? await partRoleOn(tx, userId, item) : item.specId ? await partRoleOn(tx, userId, { specId: item.specId }) : null
  if (role === null || !specsActionsOf(role, null).includes('workItem.write')) throw invalid('body.assigneeId', 'must be a member of the project who may edit work items')
}

/** The item `ref` names in the project, or 400. */
async function itemOfProject(tx: OrgTx, projectId: string, ref: string, path: string): Promise<string> {
  const found = WORK_ITEM_REF_PATTERN.test(ref) ? await findItem(tx, ref) : null
  if (!found || found.projectId !== projectId) throw notOfProject(path)
  return found.id
}

const notOfProject = (path: string) => invalid(path, 'must be a work item of the same project')

/** 400 when setting `parentId` as the parent of `itemId` would make the item its own ancestor. AGT-2.2's `propose_move` checks it too. */
export async function checkParent(tx: OrgTx, itemId: string, parentId: string): Promise<void> {
  if (parentId === itemId) throw invalid('body.parent', 'must not be the item itself')
  const rows = await tx.named('specs.work_items.ancestors')<{ id: string }>`
    with recursive up(id, depth) as (
      select parent_id, 1 from work_items where id = ${parentId} and org_id = ${tx.orgId}
      union all
      select w.parent_id, up.depth + 1 from work_items w join up on w.id = up.id where w.org_id = ${tx.orgId} and up.depth < 1000
    )
    select id from up where id = ${itemId} limit 1`
  if (rows[0]) throw invalid('body.parent', 'must not be one of the items under this one')
}

async function checkPhase(tx: OrgTx, projectId: string, phaseId: string): Promise<void> {
  const rows = await tx.named('specs.work_items.phase')<{ id: string }>`select id from spec_project_phases where id = ${phaseId} and org_id = ${tx.orgId} and project_id = ${projectId}`
  if (!rows[0]) throw invalid('body.phaseId', 'must be a phase of the project')
}

/** The ids of the project's labels with these names, made (with the next colours) when the project has none yet (TST-1's test cases use it too). */
export async function labelIds(tx: OrgTx, c: WorkItemsContext, actor: { userId: string | null }, projectId: string, names: readonly string[]): Promise<string[]> {
  if (names.length === 0) return []
  // a label has its name once in the project, also one that somebody with a part of it does not see (SGN-7)
  return wholeProject(tx, () => labelsNamed(tx, c, actor, projectId, names))
}

async function labelsNamed(tx: OrgTx, c: WorkItemsContext, actor: { userId: string | null }, projectId: string, names: readonly string[]): Promise<string[]> {
  await tx.named('specs.work_items.label_lock')`select pg_advisory_xact_lock(hashtextextended(${`work_item_labels:${projectId}`}, 0))`
  const lower = names.map((n) => n.toLowerCase())
  const existing = await tx.named('specs.work_items.labels_by_name')<{ id: string; lname: string }>`
    select id, lower(name) as lname from work_item_labels where org_id = ${tx.orgId} and project_id = ${projectId} and lower(name) = any(${`{${lower.map((n) => `"${n.replace(/["\\]/g, (ch) => `\\${ch}`)}"`).join(',')}}`}::text[])`
  const byName = new Map(existing.map((r) => [r.lname, r.id]))
  const missing = names.filter((n) => !byName.has(n.toLowerCase()))
  if (missing.length > 0) {
    const count = async () => (await tx.named('specs.work_items.label_count')<{ n: number }>`select count(*)::int as n from work_item_labels where org_id = ${tx.orgId} and project_id = ${projectId}`)[0]!.n
    const max = limitsOf(c).labelsPerProject
    let n = await count()
    if (n + missing.length > max) {
      // no page deletes a label: those that nothing has any more make room (the lock above keeps others from using one now)
      await tx.named('specs.work_items.labels_unused')`
        delete from work_item_labels l
         where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and not (l.id = any(${`{${[...byName.values()].join(',')}}`}::uuid[]))
           and not exists (select 1 from work_item_label_links k where k.org_id = l.org_id and k.label_id = l.id)
           and not exists (select 1 from test_case_labels k where k.org_id = l.org_id and k.label_id = l.id)
           and not exists (select 1 from feedback_theme_labels k where k.org_id = l.org_id and k.label_id = l.id)`
      n = await count()
    }
    if (n + missing.length > max) throw limitReached(c, 'labels_per_project', max)
    let i = n
    for (const name of missing) {
      const id = Bun.randomUUIDv7()
      await tx.named('specs.work_items.label_insert')`
        insert into work_item_labels (id, org_id, project_id, name, colour, created_by, created_at)
        values (${id}, ${tx.orgId}, ${projectId}, ${name}, ${labelColour(i++)}, ${actor.userId}::uuid, ${new Date(c.now())})`
      byName.set(name.toLowerCase(), id)
    }
  }
  return names.map((n) => byName.get(n.toLowerCase()) as string)
}

async function setLabels(tx: OrgTx, itemId: string, ids: readonly string[]): Promise<void> {
  await tx.named('specs.work_items.labels_clear')`delete from work_item_label_links where org_id = ${tx.orgId} and item_id = ${itemId}`
  for (const id of ids) {
    await tx.named('specs.work_items.label_link')`insert into work_item_label_links (org_id, item_id, label_id) values (${tx.orgId}, ${itemId}, ${id}) on conflict do nothing`
  }
}

/** Whether a merged pull request did the item's work, and none that was merged later took it back (status-rules.ts). */
async function hasMergedPullRequest(tx: OrgTx, itemId: string): Promise<boolean> {
  const rows = await tx.named('specs.work_items.merged_pr')<LinkedRequestState>`
    select ref->>'state' as state, ref->>'mergedAt' as "mergedAt", ref->>'takesBack' = 'true' as "takesBack"
    from work_item_links where org_id = ${tx.orgId} and item_id = ${itemId} and kind = 'pull_request' and unlinked_at is null and ref->>'state' = 'merged'`
  return countingStates(rows).includes('merged')
}

const isActorSource = (source: WorkItemEventSource): source is WorkItemActorSource => (WORK_ITEM_ACTOR_SOURCES as readonly string[]).includes(source)

const nonEmpty = (s: string | null | undefined): string | null => (s && s.trim() ? s.trim() : null)

// ---- create ----

export interface CreateOptions {
  /** The task line the item is made from (generation). */
  taskRef?: StoredTaskRef | null
  /** Generation commits items before their `_Item:` line is written. */
  pendingLink?: boolean
  /** History source when not the actor's (`tasks_md` for generation). */
  source?: WorkItemEventSource
  /** The key the line's `_Item:` held when it belonged to another item (history: "copied from NEX-12"). */
  copiedFrom?: string
  /** The source reference of the `created` history row, or of a comment (SAG-09: `agent-chat:<chatId>`, an item made from Ask the agent). */
  sourceRef?: string
  /** One of many items of a project that one transaction makes (`ManyItems`). */
  many?: ManyItems
}

/**
 * What stays the same while one transaction makes many items of a project, read once for all of them: the first item locks the
 * project's row, and everybody else who makes one waits for it. Whoever passes it calls `touchProject` after the last item.
 */
export interface ManyItems {
  project?: ProjectRef
  specTypes?: Map<string, string>
  /** So many items the project has by now. */
  count?: number
}

/**
 * A new item of the project (a backlog item, or one of `specId`'s). 404 for a project that is not there, 400 for a
 * spec, parent, phase or assignee that does not fit, 422 `limit_reached` past 20,000 items, 422
 * `blocked_reason_required`, 403 `needs_person` for a status a program may not set.
 */
export async function createWorkItem(tx: OrgTx, c: WorkItemsContext, by: WorkItemActor | TicketRule, projectId: string, body: CreateWorkItemBody, opts: CreateOptions = {}): Promise<WorkItemRow> {
  const actor = by.source === 'tracker' ? null : by
  const { many } = opts
  const project = many?.project ?? (await findLiveProject(tx, projectId))
  if (!project) throw new ApiError('not_found')
  if (many) many.project = project
  let specType: string | null = (body.specId && many?.specTypes?.get(body.specId)) || null
  if (body.specId && specType === null) {
    const specs = await tx.named('specs.work_items.spec_of_project')<{ type: string }>`
      select type from specs where id = ${body.specId} and org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null`
    if (!specs[0]) throw invalid('body.specId', 'must be a spec of this project')
    specType = specs[0].type
    if (many) (many.specTypes ??= new Map()).set(body.specId, specType)
  }
  // WI-4: a status asked for, or the project's default (Backlog without its own statuses), which is no program's choice
  const asked = await resolveStatus(tx, projectId, body, 'body', { canceled: false })
  const fallback = asked ? null : await defaultStatus(tx, projectId)
  const status: WorkItemStatus = asked?.status ?? fallback?.category ?? 'backlog'
  const statusId = asked ? asked.statusId : (fallback?.id ?? null)
  const blockedReason = status === 'blocked' ? nonEmpty(body.blockedReason) : null
  // an item made from a line takes the status its checkbox says (generation), whoever runs it, and one of a ticket the ticket's
  const refusal = opts.source === 'tasks_md' || !actor || !asked ? null : statusRefusal({ source: actor.source, from: 'backlog', to: status, blockedReason, hasMergedPullRequest: false })
  if (refusal) throw refusal
  if (body.assigneeId) await checkAssignee(tx, project, body.assigneeId, { specId: body.specId ?? null })
  const parentId = body.parent ? await itemOfProject(tx, projectId, body.parent, 'body.parent') : null
  if (body.phaseId) await checkPhase(tx, projectId, body.phaseId)
  if (body.startDate && body.dueDate && body.dueDate < body.startDate) throw invalid('body.dueDate', 'must not be before the start date')
  if (chars(body.title) > WORK_ITEM_LIMITS.titleChars) throw invalid('body.title', `must be at most ${WORK_ITEM_LIMITS.titleChars} characters`)

  // The number, and with it the project's row lock: parallel creates of the project wait here, so the count is exact.
  const taken = await tx.named('specs.work_items.next_number')<{ number: number }>`
    update spec_projects set next_item_number = next_item_number + 1
    where id = ${projectId} and org_id = ${tx.orgId} and archived_at is null
    returning next_item_number - 1 as number`
  const number = taken[0]?.number
  if (!number) throw new ApiError('not_found')
  const n = many?.count ?? (await wholeProject(tx, () => tx.named('specs.work_items.count')<{ n: number }>`select count(*)::int as n from work_items where org_id = ${tx.orgId} and project_id = ${projectId} and ${ofToday(tx, 'work_items')}`))[0]!.n
  if (many) many.count = n + 1
  const max = limitsOf(c).itemsPerProject
  if (n >= max) throw limitReached(c, 'work_items_per_project', max)

  const id = Bun.randomUUIDv7()
  const at = new Date(c.now())
  const d = { ...(body.description ?? {}) }
  // DOC-5: an item made without a purpose starts from the project's work item template (not one made from a task line)
  if (d.purpose === undefined && !opts.taskRef) {
    const template = await projectTemplateText(tx, projectId, 'work-item')
    // a text over a section's size is not built (many placeholders and a long title would make megabytes), nor used
    const values = { title: body.title }
    const purpose = template !== undefined && renderedTemplateBytes(template, values) <= WORK_ITEM_LIMITS.sectionBytes ? renderTemplate(template, values) : ''
    if (purpose.trim()) d.purpose = purpose
  }
  for (const key of ['purpose', 'outOfScope'] as const) if (d[key]) d[key] = sectionThatFits(d[key])
  const type = body.type ?? (specType === 'bugfix' ? 'bug' : 'feature')
  const source = opts.source ?? by.source
  await tx.named('specs.work_items.insert')`
    insert into work_items (id, org_id, project_id, spec_id, number, title, status, status_id, priority, type, assignee_user_id, parent_id, phase_id,
                            start_date, due_date, purpose, acceptance, out_of_scope, requirement_ids, blocked_reason, blocked_by, blocked_source,
                            task_ref, pending_link, model_word, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${body.specId ?? null}::uuid, ${number}, ${body.title}, ${status}, ${statusId}::uuid, ${body.priority ?? 'none'}, ${type},
            ${body.assigneeId ?? null}::uuid, ${parentId}::uuid, ${body.phaseId ?? null}::uuid, ${body.startDate ?? null}::date, ${body.dueDate ?? null}::date,
            ${d.purpose ?? ''}, ${JSON.stringify(d.acceptance ?? [])}::text::jsonb, ${d.outOfScope ?? ''}, ${textArray(body.requirementIds ?? [])}::text[],
            ${blockedReason}, ${status === 'blocked' ? by.userId : null}::uuid, ${status === 'blocked' ? (actor?.source ?? 'system') : null},
            ${opts.taskRef ? JSON.stringify(opts.taskRef) : null}::text::jsonb, ${opts.pendingLink ?? false}, ${storedWord(body.model)}, ${by.userId}::uuid, ${at}, ${at})`
  if (body.labels?.length) await setLabels(tx, id, await labelIds(tx, c, by, projectId, body.labels))
  const row = await readItem(tx, id)
  // SGN-7: an item of no spec, or of one that is not theirs, is one that somebody with a role on a part would not see again
  if (!row) throw outsideArea('specs.workItem.write')
  const set = (Object.keys(body) as Array<keyof CreateWorkItemBody>).filter((k) => k !== 'title' && body[k] !== undefined && body[k] !== null && !(k === 'statusId' && body.status !== undefined) && !(k === 'model' && body.model === 'recommended'))
  const fields = set.flatMap((k): WorkItemField[] => {
    if (k === 'specId') return ['spec']
    if (k === 'statusId') return ['status']
    if (k === 'assigneeId') return ['assignee']
    if (k === 'phaseId') return ['phase']
    if (k === 'description') return (['purpose', 'acceptance', 'outOfScope'] as const).filter((s) => d[s] !== undefined)
    return [k as WorkItemField]
  })
  await writeEvents(tx, row, source, by.userId, [{ field: 'created', old: null, new: { key: keyOf(row), title: row.title, status: row.status } }], at, opts.sourceRef ?? clientRefOf(actor, source))
  if (opts.copiedFrom) await writeEvents(tx, row, source, by.userId, [{ field: 'copiedFrom', old: opts.copiedFrom, new: keyOf(row) }], at, clientRefOf(actor, source))
  await recordItem(tx, c, 'specs.work_item.created', row, { source, userId: by.userId, actor: actor && source === actor.source ? actor : undefined }, fields, { to: status },
    // CWK-6: nobody put a label on what arrives with it from a tracker, so that starts nothing
    actor ? { before: [], after: row.labels } : undefined)
  // an item of a spec made on the record gets its task line (sync.ts writes it after this commits)
  if (body.specId && !opts.taskRef) await enqueueReconcile(tx, body.specId, { itemId: id, version: row.version })
  // the tracker tells its people itself
  if (actor) await notifyItemChange(tx, c.notifier, actor, null, row, source, at.getTime())
  if (!many) await touchProject(tx, projectId, at)
  return row
}

// ---- update ----

export interface UpdateOptions {
  /** History source when not the actor's (`tasks_md` for sync, `system` for member removal). */
  source?: WorkItemEventSource
  /** Skip the version check (sync and the system apply what the document or the platform says). */
  ignoreVersion?: boolean
  /** What wrote it in a person's name, for the history (`difference:<id>`); else what the actor says of itself. */
  sourceRef?: string
}

export type ItemPatch = Omit<UpdateWorkItemBody, 'version' | 'takeOver'> & { version?: number; takeOver?: boolean; detached?: boolean }

/** CWK-7: a word as an item keeps it: Recommended is no choice. */
const storedWord = (word: ModelWord | undefined) => (word === undefined || word === 'recommended' ? null : word)

/** The fields a patch changes, with their old and new values as stored. */
function diff(row: WorkItemRow, patch: ItemPatch, resolved: { parentId?: string | null; labels?: Array<{ id: string; name: string }> }): Change[] {
  const out: Change[] = []
  const add = (field: WorkItemField, old: unknown, value: unknown) => {
    if (!sameValue(old, value)) out.push({ field, old, new: value })
  }
  if (patch.title !== undefined) add('title', row.title, patch.title)
  if (patch.status !== undefined) add('status', row.status, patch.status)
  if (patch.priority !== undefined) add('priority', row.priority, patch.priority)
  if (patch.type !== undefined) add('type', row.type, patch.type)
  if (patch.assigneeId !== undefined) add('assignee', row.assigneeId, patch.assigneeId)
  if (resolved.parentId !== undefined) add('parent', row.parentId, resolved.parentId)
  if (patch.phaseId !== undefined) add('phase', row.phaseId, patch.phaseId)
  if (patch.startDate !== undefined) add('startDate', row.startDate, patch.startDate)
  if (patch.dueDate !== undefined) add('dueDate', row.dueDate, patch.dueDate)
  if (resolved.labels !== undefined) {
    const before = row.labels.map((l) => l.name.toLowerCase()).sort()
    const after = resolved.labels.map((l) => l.name.toLowerCase()).sort()
    if (!sameValue(before, after)) out.push({ field: 'labels', old: row.labels.map((l) => l.name), new: resolved.labels.map((l) => l.name) })
  }
  if (patch.description?.purpose !== undefined) add('purpose', row.purpose, patch.description.purpose)
  if (patch.description?.acceptance !== undefined) add('acceptance', row.acceptance, patch.description.acceptance)
  if (patch.description?.outOfScope !== undefined) add('outOfScope', row.outOfScope, patch.description.outOfScope)
  if (patch.requirementIds !== undefined) add('requirementIds', row.requirementIds, patch.requirementIds)
  if (patch.model !== undefined) add('model', row.model ?? null, storedWord(patch.model))
  if (patch.detached !== undefined) add('detached', row.detachedAt !== null, patch.detached)
  return out
}

/**
 * Change an item. `patch.version` must be the item's current version (409 `version_conflict` with the current item
 * in `details.current`, unless `ignoreVersion`). A status change follows `statusRefusal`; Blocked keeps the reason
 * given (or the one the item has), and any other status clears it. Canceled remembers the status it came from.
 * Returns the item as it is after the change (unchanged, with no rows written, when nothing differs).
 */
export async function updateWorkItem(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, itemId: string, patch: ItemPatch, opts: UpdateOptions = {}): Promise<WorkItemRow> {
  const row = await readItem(tx, itemId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  if (!opts.ignoreVersion && patch.version !== undefined && patch.version !== row.version) throw await versionConflict(tx, row)
  const project = (await findLiveProject(tx, row.projectId)) as ProjectRef | null
  if (!project) throw new ApiError('not_found')
  if (opts.source !== 'tasks_md' && hasTaskLine(row)) refuseTaskOwned(row, patch)
  const inTicket = setByTicket(row)
  // WI-4: a status of the project's own sets its category too
  const asked = await resolveStatus(tx, row.projectId, patch, 'body')
  if (asked) patch = { ...patch, status: asked.status }
  const wantedStatusId = asked?.statusId ?? undefined
  refuseTicketOwned(row, inTicket, patch)

  const to = patch.status ?? row.status
  if (to === 'in_progress' && row.status !== 'in_progress') {
    const claim = await claimInProgress(tx, row, actor, { takeOver: patch.takeOver === true, ...(patch.assigneeId !== undefined ? { assigneeId: patch.assigneeId } : {}) })
    // a claim says who works on it, unless its ticket does
    if (claim.assigneeId && !inTicket.has('assignee')) patch = { ...patch, assigneeId: claim.assigneeId }
  }
  if (patch.title !== undefined && chars(patch.title) > WORK_ITEM_LIMITS.titleChars) throw invalid('body.title', `must be at most ${WORK_ITEM_LIMITS.titleChars} characters`)
  for (const key of ['purpose', 'outOfScope'] as const) {
    if (isTooLongForSection(patch.description?.[key])) throw invalid(`body.description.${key}`, `must be at most ${WORK_ITEM_LIMITS.sectionBytes} bytes`)
  }
  const reasonGiven = patch.blockedReason !== undefined ? nonEmpty(patch.blockedReason) : undefined
  const blockedReason = to === 'blocked' ? (reasonGiven !== undefined ? reasonGiven : row.status === 'blocked' ? row.blockedReason : null) : null
  if (to !== row.status || (to === 'blocked' && reasonGiven !== undefined)) {
    const refusal = statusRefusal({ source: actor.source, from: row.status, to, blockedReason, hasMergedPullRequest: to === 'done' && actor.source !== 'person' ? await hasMergedPullRequest(tx, row.id) : false })
    if (refusal) throw refusal
    if (to === 'blocked' && !blockedReason) throw new ApiError('blocked_reason_required')
  }
  if (patch.assigneeId) await checkAssignee(tx, project, patch.assigneeId, { itemId: row.id })
  let parentId: string | null | undefined
  if (patch.parent !== undefined) {
    parentId = patch.parent === null ? null : await itemOfProject(tx, row.projectId, patch.parent, 'body.parent')
    if (parentId) await checkParent(tx, row.id, parentId)
  }
  if (patch.phaseId) await checkPhase(tx, row.projectId, patch.phaseId)
  const start = patch.startDate !== undefined ? patch.startDate : row.startDate
  const due = patch.dueDate !== undefined ? patch.dueDate : row.dueDate
  if (start && due && due < start) throw invalid('body.dueDate', 'must not be before the start date')
  let labels: Array<{ id: string; name: string }> | undefined
  if (patch.labels !== undefined) {
    const ids = await labelIds(tx, c, actor, row.projectId, patch.labels)
    labels = patch.labels.map((name, i) => ({ id: ids[i] as string, name }))
  }

  const changes = diff(row, patch, { parentId, labels })
  const reasonChanged = to === 'blocked' && blockedReason !== row.blockedReason
  if (reasonChanged) changes.push({ field: 'blockedReason', old: row.blockedReason, new: blockedReason })
  else if (to !== 'blocked' && row.blockedReason !== null && changes.some((ch) => ch.field === 'status')) changes.push({ field: 'blockedReason', old: row.blockedReason, new: null })
  // WI-4: another status of the same category is a change too (its own history row, `customStatus`)
  const ownStatusChanged = wantedStatusId !== undefined && wantedStatusId !== (row.statusId ?? null)
  if (changes.length === 0 && !ownStatusChanged) return row

  const at = new Date(c.now())
  const set = (f: WorkItemField) => changes.some((ch) => ch.field === f)
  const statusChanged = set('status')
  const d = patch.description ?? {}
  const blockedBy = to === 'blocked' ? (statusChanged || reasonChanged ? actor.userId : row.blockedBy) : null
  const blockedSource = to === 'blocked' ? (statusChanged || reasonChanged ? (opts.source && isActorSource(opts.source) ? opts.source : actor.source) : row.blockedSource) : null
  const canceledFrom = to === 'canceled' ? (row.status === 'canceled' ? row.canceledFrom : row.status) : null
  const canceledFromStatusId = to === 'canceled' ? (row.status === 'canceled' ? (row.canceledFromStatusId ?? null) : (row.statusId ?? null)) : null
  // the trigger keeps the status with its category: the one asked for, the one it had (a restore: the one before the
  // cancel), and otherwise the category's first
  const statusIdTo = wantedStatusId !== undefined ? wantedStatusId : row.status === 'canceled' && to !== 'canceled' ? (row.canceledFromStatusId ?? null) : (row.statusId ?? null)
  await tx.named('specs.work_items.update')`
    update work_items set
      title = ${set('title') ? (patch.title as string) : row.title},
      status = ${to},
      status_id = ${statusIdTo}::uuid,
      canceled_from_status_id = ${canceledFromStatusId}::uuid,
      priority = ${patch.priority ?? row.priority},
      type = ${patch.type ?? row.type},
      assignee_user_id = ${patch.assigneeId !== undefined ? patch.assigneeId : row.assigneeId}::uuid,
      parent_id = ${parentId !== undefined ? parentId : row.parentId}::uuid,
      phase_id = ${patch.phaseId !== undefined ? patch.phaseId : row.phaseId}::uuid,
      start_date = ${start}::date,
      due_date = ${due}::date,
      purpose = ${d.purpose ?? row.purpose},
      acceptance = ${JSON.stringify(d.acceptance ?? row.acceptance)}::text::jsonb,
      out_of_scope = ${d.outOfScope ?? row.outOfScope},
      requirement_ids = ${textArray(patch.requirementIds ?? row.requirementIds)}::text[],
      model_word = ${patch.model !== undefined ? storedWord(patch.model) : (row.model ?? null)},
      blocked_reason = ${blockedReason},
      blocked_by = ${blockedBy}::uuid,
      blocked_source = ${blockedSource},
      canceled_from = ${canceledFrom},
      detached_at = ${patch.detached === undefined ? row.detachedAt : patch.detached ? (row.detachedAt ?? at) : null},
      version = version + 1,
      updated_at = ${at}
    where id = ${row.id} and org_id = ${tx.orgId}`
  if (labels !== undefined && set('labels')) await setLabels(tx, row.id, labels.map((l) => l.id))
  // WRK-3: the tests of a line of its own go with the line when it is worded anew
  if (d.acceptance && set('acceptance')) await carryLineTests(tx, row.id, row.acceptance, d.acceptance)
  const source = opts.source ?? actor.source
  if (statusChanged && row.taskRef && source !== 'tasks_md') {
    // a restored item asks for its line back; any status change of a linked item is written to its checkbox
    if (row.status === 'canceled') await setTaskRef(tx, row.id, { ...(row.taskRef as StoredTaskRef), line: 'wanted' })
    await enqueueReconcile(tx, row.taskRef.specId, { itemId: row.id, version: row.version + 1 })
  }
  await writeEvents(tx, row, source, actor.userId, changes, at, opts.sourceRef ?? clientRefOf(actor, source))
  const after = (await readItem(tx, row.id)) as WorkItemRow
  await writeStatusEvent(tx, row, after, source, actor.userId, at, opts.sourceRef ?? clientRefOf(actor, source))
  const verb: ItemVerb = statusChanged && to === 'canceled' ? 'specs.work_item.canceled' : statusChanged && row.status === 'canceled' ? 'specs.work_item.restored' : 'specs.work_item.updated'
  const fields = changes.map((ch) => ch.field as WorkItemField)
  if ((after.statusId ?? null) !== (row.statusId ?? null) && !fields.includes('status')) fields.push('status')
  await recordItem(tx, c, verb, after, { source, userId: actor.userId, actor: source === actor.source ? actor : undefined }, fields, statusChanged ? { from: row.status, to } : undefined, { before: row.labels, after: after.labels })
  await notifyItemChange(tx, c.notifier, actor, row, after, source, at.getTime())
  await touchProject(tx, row.projectId, at)
  return after
}

/** A person read what the item's requirements say since the work on it began, and says that it still fits. No new version, as with a tick; doing it twice says it once. */
export async function itemStillFits(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, itemId: string, key: string): Promise<WorkItemRow> {
  if (actor.source !== 'person') throw new ApiError('forbidden', 'Only a person says that an item still fits.')
  const row = await readItem(tx, itemId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  const at = new Date(c.now())
  const criteria = await sayItFits(tx, row.id, key, at)
  if (criteria.length === 0) return row
  await writeEvents(tx, row, actor.source, actor.userId, [{ field: 'stillFits', old: null, new: criteria.slice(0, WORK_ITEM_LIMITS.rewordedNamed) }], at, clientRefOf(actor, actor.source))
  await recordItem(tx, c, 'specs.work_item.updated', row, { source: actor.source, userId: actor.userId, actor }, ['stillFits'])
  await touchProject(tx, row.projectId, at)
  return (await readItem(tx, row.id)) as WorkItemRow
}

/** WRK-3: a person ticked a line of Done when (`ticks.ts`), or took the tick off. `place`: `#2` for the item's second own line, else the criterion's id. No new version: nobody's open edit of the item is about it. */
export async function recordTick(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, row: WorkItemRow, place: string, isTicked: boolean): Promise<void> {
  await writeEvents(tx, row, actor.source, actor.userId, [{ field: 'ticked', old: isTicked ? null : place, new: isTicked ? place : null }], new Date(c.now()), clientRefOf(actor, actor.source))
  await recordItem(tx, c, 'specs.work_item.updated', row, { source: actor.source, userId: actor.userId, actor }, ['ticked'])
  await touchProject(tx, row.projectId, new Date(c.now()))
}

/** The fields that the line of tasks.md sets, whose values `refuseTaskOwned` refuses. */
export function taskLineSets(row: WorkItemRow): ReadonlySet<WorkItemField> {
  return new Set(hasTaskLine(row) ? (['title', 'requirementIds', 'parent'] as const) : [])
}

/** 400 for a change of a field the item's task line owns (title, parent, requirement ids): it is edited in tasks.md. */
function refuseTaskOwned(row: WorkItemRow, patch: ItemPatch): void {
  const owned = 'is set by its task line in tasks.md'
  if (patch.title !== undefined && patch.title !== row.title) throw invalid('body.title', owned)
  if (patch.requirementIds !== undefined && !sameValue(patch.requirementIds, row.requirementIds)) throw invalid('body.requirementIds', owned)
  if (patch.parent !== undefined) {
    const same = patch.parent === null ? row.parentId === null : patch.parent === row.parentId || (row.parentNumber !== null && patch.parent.toUpperCase() === keyOf({ projectKey: row.projectKey, number: row.parentNumber }))
    if (!same) throw invalid('body.parent', owned)
  }
}

/** JSY-2: the fields that the item's ticket sets. */
export function setByTicket(row: Parameters<typeof ticketJson>[0]): ReadonlySet<WorkItemField> {
  return new Set(ticketJson(row)?.sets)
}

/** 409 for another value of a field that the item's ticket sets, the same sentence for everybody who sends one. */
function refuseTicketOwned(row: WorkItemRow, owned: ReadonlySet<WorkItemField>, patch: ItemPatch): void {
  const ticket = ticketJson(row)
  if (owned.size === 0 || !ticket) return
  const labels = (names: readonly string[]) => names.map((n) => n.toLowerCase()).sort()
  const wanted: Partial<Record<WorkItemField, boolean>> = {
    // the category, which the ticket sets; which of its own statuses of that category an item has is Nexgile's matter
    status: patch.status !== undefined && patch.status !== row.status,
    assignee: patch.assigneeId !== undefined && patch.assigneeId !== row.assigneeId,
    title: patch.title !== undefined && patch.title !== row.title,
    purpose: patch.description?.purpose !== undefined && patch.description.purpose !== row.purpose,
    priority: patch.priority !== undefined && patch.priority !== row.priority,
    dueDate: patch.dueDate !== undefined && patch.dueDate !== row.dueDate,
    labels: patch.labels !== undefined && !sameValue(labels(patch.labels), labels(row.labels.map((l) => l.name))),
    phase: patch.phaseId !== undefined && patch.phaseId !== row.phaseId,
  }
  const fields = [...owned].filter((f) => wanted[f])
  if (fields.length === 0) return
  const { key, url } = ticket
  throw new ApiError('set_in_tracker', `${TICKET_KIND_NAMES[ticket.kind]} sets this field. Change it in ${key}.`, { details: { fields, key, url, tracker: ticket.kind } })
}

/**
 * Before a sync writes the lines that items of a spec ask for (made on the record, restored, put back): they are marked, so
 * nobody changes a title, a parent or the criteria of an item between the sync's reading it and its line, which would win
 * over the change as soon as it is read. No history: it is the link, not a field people change.
 */
export async function claimLines(tx: OrgTx, spec: { specId: string; documentId: string }): Promise<void> {
  await tx.named('specs.work_items.claim_lines')`
    update work_items
    set task_ref = coalesce(task_ref, '{"taskId": ""}'::jsonb) || ${JSON.stringify({ specId: spec.specId, documentId: spec.documentId, line: 'writing' })}::text::jsonb
    where org_id = ${tx.orgId} and spec_id = ${spec.specId} and status <> 'canceled' and not pending_link
      and (task_ref is null or (task_ref->>'documentId' = ${spec.documentId} and task_ref->>'line' = 'wanted'))`
}

/** Store an item's `task_ref` (sync.ts and restore; no history: it is the link, not a field people change). */
export async function setTaskRef(tx: OrgTx, itemId: string, ref: StoredTaskRef, opts: { clearPending?: boolean } = {}): Promise<void> {
  await tx.named('specs.work_items.task_ref')`
    update work_items set task_ref = ${JSON.stringify(ref)}::text::jsonb, pending_link = case when ${opts.clearPending === true} then false else pending_link end
    where id = ${itemId} and org_id = ${tx.orgId}`
}

/** The links of items whose lines were just written (generate.ts), in one statement: a plan of 300 lines has 300. */
export async function linesWritten(tx: OrgTx, refs: ReadonlyArray<{ id: string; ref: StoredTaskRef }>): Promise<void> {
  if (refs.length === 0) return
  await tx.named('specs.work_items.task_refs')`
    update work_items w set task_ref = r.ref, pending_link = false
    from jsonb_to_recordset((${{ v: refs }}::jsonb) -> 'v') as r(id uuid, ref jsonb)
    where w.id = r.id and w.org_id = ${tx.orgId}`
}

/** What the document changed on an item (sync.ts): its title, parent, requirement ids, status or detached state. */
export interface FromTasks {
  title?: string
  parentId?: string | null
  requirementIds?: string[]
  status?: WorkItemStatus
  detached?: boolean
}

/**
 * Apply what the task line says to its item: one history event of source `tasks_md` per field (no actor: the document
 * is the author), the activity and audit row, and a new version, so a page that read the item before gets 409. A status
 * set from a checkbox leaves Blocked's reason behind like any other status change. Answers the item after the change.
 */
export async function applyFromTasks(tx: OrgTx, c: WorkItemsContext, itemId: string, change: FromTasks): Promise<WorkItemRow | null> {
  const row = await readItem(tx, itemId, { forUpdate: true })
  if (!row) return null
  const changes: Change[] = []
  const add = (field: WorkItemField, old: unknown, value: unknown) => {
    if (!sameValue(old, value)) changes.push({ field, old, new: value })
  }
  if (change.title !== undefined) add('title', row.title, change.title)
  if (change.parentId !== undefined) add('parent', row.parentId, change.parentId)
  if (change.requirementIds !== undefined) add('requirementIds', row.requirementIds, change.requirementIds)
  // its ticket sets the status: the sync puts the box back
  if (change.status !== undefined && row.status !== 'canceled' && !setByTicket(row).has('status')) add('status', row.status, change.status)
  if (change.detached !== undefined) add('detached', row.detachedAt !== null, change.detached)
  const to = changes.some((ch) => ch.field === 'status') ? (change.status as WorkItemStatus) : row.status
  if (to !== 'blocked' && row.status === 'blocked' && row.blockedReason !== null) changes.push({ field: 'blockedReason', old: row.blockedReason, new: null })
  if (changes.length === 0) return row
  const at = new Date(c.now())
  const parentId = change.parentId !== undefined ? change.parentId : row.parentId
  if (parentId && parentId !== row.parentId) await checkParent(tx, row.id, parentId)
  await tx.named('specs.work_items.from_tasks')`
    update work_items set
      title = ${change.title ?? row.title},
      parent_id = ${parentId}::uuid,
      requirement_ids = ${textArray(change.requirementIds ?? row.requirementIds)}::text[],
      status = ${to},
      blocked_reason = ${to === 'blocked' ? row.blockedReason : null},
      blocked_by = ${to === 'blocked' ? row.blockedBy : null}::uuid,
      blocked_source = ${to === 'blocked' ? row.blockedSource : null},
      detached_at = ${change.detached === undefined ? row.detachedAt : change.detached ? (row.detachedAt ?? at) : null},
      version = version + 1,
      updated_at = ${at}
    where id = ${row.id} and org_id = ${tx.orgId}`
  await writeEvents(tx, row, 'tasks_md', null, changes, at)
  const after = (await readItem(tx, row.id)) as WorkItemRow
  // the line set the title until now, or does so again
  if (row.ticket && change.detached !== undefined) await applyAgain(tx, row.id, row.projectId)
  await writeStatusEvent(tx, row, after, 'tasks_md', null, at)
  const statusChanged = to !== row.status
  await recordItem(tx, c, 'specs.work_item.updated', after, { source: 'tasks_md', userId: null }, changes.map((ch) => ch.field as WorkItemField), statusChanged ? { from: row.status, to } : undefined)
  await touchProject(tx, row.projectId, at)
  return after
}

// ---- its ticket in the tracker (JSY-2) ----

/** The most a person reads of why an item is blocked there: the ticket says it. `kind`: of its connection. */
export const blockedThere = (kind: string, key: string) => `Blocked in ${trackerName(kind)} (${key}).`

/**
 * Applies what the item's ticket `key` says (trackers/sync): one history event of source `tracker` a field, with the
 * ticket as `source_ref` (`ticketRef`) and no actor, the activity and audit row, a new version, and the task line's checkbox
 * written back. The tracker's rules are not ours: Done needs no merged pull request here and nobody claims anything. Nobody is
 * notified, because the tracker tells its people itself. `labeledBy` says who put these labels on there, when that is known
 * (CWK-6), and null for a label that the ticket had before the item followed its labels: nobody put that one on now. Answers
 * why nothing of it was applied, or null.
 */
export async function applyFromTicket(tx: OrgTx, c: WorkItemsContext, row: WorkItemRow, change: FromTicket, key: string, labeledBy?: (added: readonly string[]) => Promise<Array<string | null>>): Promise<'children_open' | 'labels_too_many' | null> {
  const to = change.status ?? row.status
  if (to === 'canceled' && row.status !== 'canceled' && hasTaskLine(row) && (await openLinkedChildren(tx, row.id)).length > 0) return 'children_open'
  let labels: Array<{ id: string; name: string }> | undefined
  if (change.labels !== undefined) {
    try {
      const ids = await labelIds(tx, c, { userId: null }, row.projectId, change.labels)
      labels = change.labels.map((name, i) => ({ id: ids[i] as string, name }))
    } catch (err) {
      if (err instanceof ApiError && err.code === 'limit_reached') return 'labels_too_many'
      throw err
    }
  }
  const { purpose, ...fields } = change
  const changes = diff(row, { ...fields, ...(purpose !== undefined ? { description: { purpose } } : {}) }, { labels })
  if (changes.length === 0) return null
  const blockedReason = to !== 'blocked' ? null : row.status === 'blocked' ? row.blockedReason : blockedThere(row.ticket?.kind ?? '', key)
  if (blockedReason !== row.blockedReason) changes.push({ field: 'blockedReason', old: row.blockedReason, new: blockedReason })
  const at = new Date(c.now())
  const statusChanged = to !== row.status
  await tx.named('specs.work_items.from_ticket')`
    update work_items set
      title = ${change.title ?? row.title},
      status = ${to},
      status_id = ${row.status === 'canceled' && statusChanged ? (row.canceledFromStatusId ?? null) : (row.statusId ?? null)}::uuid,
      canceled_from = ${to !== 'canceled' ? null : statusChanged ? row.status : row.canceledFrom},
      canceled_from_status_id = ${to !== 'canceled' ? null : statusChanged ? (row.statusId ?? null) : (row.canceledFromStatusId ?? null)}::uuid,
      priority = ${change.priority ?? row.priority},
      assignee_user_id = ${change.assigneeId !== undefined ? change.assigneeId : row.assigneeId}::uuid,
      phase_id = ${change.phaseId !== undefined ? change.phaseId : row.phaseId}::uuid,
      due_date = ${change.dueDate !== undefined ? change.dueDate : row.dueDate}::date,
      purpose = ${purpose ?? row.purpose},
      blocked_reason = ${blockedReason},
      blocked_by = ${to === 'blocked' && !statusChanged ? row.blockedBy : null}::uuid,
      blocked_source = ${to !== 'blocked' ? null : statusChanged ? 'system' : row.blockedSource},
      version = version + 1,
      updated_at = ${at}
    where id = ${row.id} and org_id = ${tx.orgId}`
  if (labels !== undefined && changes.some((ch) => ch.field === 'labels')) await setLabels(tx, row.id, labels.map((l) => l.id))
  if (statusChanged && row.taskRef) {
    if (row.status === 'canceled') await setTaskRef(tx, row.id, { ...(row.taskRef as StoredTaskRef), line: 'wanted' })
    await enqueueReconcile(tx, row.taskRef.specId, { itemId: row.id, version: row.version + 1 })
  }
  const ref = ticketRef(ticketKindOf(row.ticket?.kind ?? ''), key)
  await writeEvents(tx, row, 'tracker', null, changes, at, ref)
  const after = (await readItem(tx, row.id)) as WorkItemRow
  await writeStatusEvent(tx, row, after, 'tracker', null, at, ref)
  const verb: ItemVerb = !statusChanged ? 'specs.work_item.updated' : to === 'canceled' ? 'specs.work_item.canceled' : row.status === 'canceled' ? 'specs.work_item.restored' : 'specs.work_item.updated'
  const added = after.labels.filter((l) => !row.labels.some((b) => b.id === l.id))
  const who = added.length > 0 ? ((await labeledBy?.(added.map((l) => l.name))) ?? added.map(() => 'unknown')) : []
  const had = [...row.labels, ...added.filter((_, i) => who[i] === null)]
  const by = row.ticket && had.length < row.labels.length + added.length ? { kind: row.ticket.kind as TrackerConnectionKind, who: who.filter((w) => w !== null) } : undefined
  await recordItem(tx, c, verb, after, { source: 'tracker', userId: null }, changes.map((ch) => ch.field as WorkItemField), statusChanged ? { from: row.status, to } : undefined, { before: had, after: after.labels, ...(by ? { by } : {}) })
  await touchProject(tx, row.projectId, at)
  return null
}

/** JSY-2: the item's ticket is there, or is not any more, or something else of it cannot be applied: the item's page shows it. */
export async function recordTicketChange(tx: OrgTx, c: WorkItemsContext, item: WorkItemRow, to: { there: boolean; problems: readonly WorkItemTicketField[] }): Promise<void> {
  await recordSpecsEvent(tx, c, {
    projectId: item.projectId,
    verb: 'specs.work_item.ticket_changed',
    objectType: 'work_item',
    objectId: item.id,
    ...(item.specId ? { specId: item.specId } : {}),
    source: 'system',
    data: { item: keyOf(item), there: to.there, problems: [...to.problems] },
  })
}

/**
 * JSY-2.2: the link by which an item has the ticket `ref` (`ticketRef`) at `url`: the one that is there, or a new one that nobody made
 * by hand. Null when the item has all the links it can have. The caller holds the item's row.
 */
export async function linkTicket(tx: OrgTx, c: WorkItemsContext, item: WorkItemRow, url: string, ticket: string): Promise<LinkRow | null> {
  const ref = { url, title: null }
  const there = await sameLink(tx, item.id, 'external', ref)
  if (there) return there
  try {
    await requireRoomForLink(tx, c, item.id, 'external')
  } catch (err) {
    if (err instanceof ApiError && err.code === 'limit_reached') return null
    throw err
  }
  const link: LinkRow = { id: Bun.randomUUIDv7(), itemId: item.id, kind: 'external', ref, origin: 'mention', createdBy: null, createdAt: new Date(c.now()) }
  await insertLink(tx, item, link)
  await writeEvents(tx, item, 'tracker', null, [{ field: 'links', old: null, new: linkSummary(link) }], link.createdAt, ticket)
  await recordSpecsEvent(tx, c, {
    projectId: item.projectId,
    verb: 'specs.work_item.linked',
    objectType: 'work_item',
    objectId: item.id,
    ...(item.specId ? { specId: item.specId } : {}),
    source: 'system',
    data: { item: keyOf(item), fields: ['links'], linkId: link.id, linkKind: link.kind, origin: link.origin },
  })
  return link
}

/** JSY-2.2: somebody changed these fields in the ticket `key`, and Nexgile put them right there: the history says what they were. A text is not kept. */
export async function recordPutRight(tx: OrgTx, c: WorkItemsContext, item: WorkItemRow, fields: ReadonlyArray<{ field: WorkItemTicketField; from: string | null; to: string | null }>, key: string): Promise<void> {
  const said = (field: WorkItemTicketField, value: string | null) => ({ field, value: historyValue(field, value) })
  await writeEvents(tx, item, 'tracker', null, fields.map(({ field, from, to }) => ({ field: 'putRight', old: said(field, from), new: said(field, to) })), new Date(c.now()), ticketRef(ticketKindOf(item.ticket?.kind ?? ''), key))
}

// ---- pull requests (SPC-12) ----

/** A pull request as the reason of a change: its host is the history's source, its name (`acme/web#12`) the `source_ref`; nobody is the actor. */
export interface PullRequestSource {
  host: PullRequestHost
  name: string
}

/**
 * Link pull request `ref` to an item because the pull request names its key (origin `mention`). Answers the new link, or null when the item is gone, the pull request
 * is linked to it already, or the item has its links' limit (counted like any refusal; a mention never fails the read).
 */
export async function linkMentioned(tx: OrgTx, c: WorkItemsContext, itemId: string, ref: Record<string, unknown> & { repo: string; number: number }, by: PullRequestSource): Promise<{ id: string } | null> {
  const row = await readItem(tx, itemId, { forUpdate: true })
  if (!row) return null
  if (await sameLink(tx, row.id, 'pull_request', ref)) return null
  const [{ n }] = (await tx.named('specs.work_items.link_count_active')<{ n: number }>`
    select count(*)::int as n from work_item_links where org_id = ${tx.orgId} and item_id = ${row.id} and unlinked_at is null`) as [{ n: number }]
  const max = limitsOf(c).linksPerItem
  if (n >= max) {
    limitReached(c, 'links_per_item', max)
    return null
  }
  const at = new Date(c.now())
  const link: LinkRow = { id: Bun.randomUUIDv7(), itemId: row.id, kind: 'pull_request', ref, origin: 'mention', createdBy: null, createdAt: at }
  if (!(await insertLink(tx, row, link))) return null
  await writeEvents(tx, row, by.host, null, [{ field: 'links', old: null, new: linkSummary(link) }], at, by.name)
  await recordSpecsEvent(tx, c, {
    projectId: row.projectId,
    verb: 'specs.work_item.linked',
    objectType: 'work_item',
    objectId: row.id,
    ...(row.specId ? { specId: row.specId } : {}),
    source: by.host,
    actorUserId: null,
    sourceRef: by.name.slice(0, 200),
    data: { item: keyOf(row), fields: ['links'], linkId: link.id, linkKind: link.kind, origin: link.origin },
  })
  return { id: link.id }
}

/**
 * Take the link `linkId` of a pull request away from an item because the pull request's description leaves the item out
 * (`leftOut` of `github/apply.ts`, #1835): a cloud run had linked it for a task of its story that the agent did not do.
 * The history's source is the pull request's host with the pull request as `source_ref`, no actor; the row stays with `unlinked_at`, so
 * neither a mention nor the run links it again. The item goes back to Ready when the run had moved it: it is In
 * progress or In review, an agent set that, and no other pull request is linked. Answers the item's key and the status
 * it left (null: it kept its status), or null when nothing was unlinked: the item is gone, Done or Canceled, or the
 * link is not an active one of it.
 */
export async function unlinkLeftOut(tx: OrgTx, c: WorkItemsContext, itemId: string, linkId: string, by: PullRequestSource): Promise<{ key: string; from: WorkItemStatus | null } | null> {
  const row = await readItem(tx, itemId, { forUpdate: true })
  if (!row || row.status === 'done' || row.status === 'canceled') return null
  const at = new Date(c.now())
  const rows = await tx.named('specs.work_items.link_unlink_left_out')<LinkRow>`
    update work_item_links set unlinked_at = ${at}, unlinked_by = null
    where org_id = ${tx.orgId} and id = ${linkId} and item_id = ${row.id} and kind = 'pull_request' and unlinked_at is null
    returning id, item_id as "itemId", kind, ref, origin, created_by as "createdBy", created_at as "createdAt"`
  const link = rows[0]
  if (!link) return null
  await writeEvents(tx, row, by.host, null, [{ field: 'links', old: linkSummary(link), new: null }], at, by.name)
  await recordSpecsEvent(tx, c, {
    projectId: row.projectId,
    verb: 'specs.work_item.unlinked',
    objectType: 'work_item',
    objectId: row.id,
    ...(row.specId ? { specId: row.specId } : {}),
    source: by.host,
    actorUserId: null,
    sourceRef: by.name.slice(0, 200),
    data: { item: keyOf(row), fields: ['links'], linkId: link.id, linkKind: link.kind, origin: link.origin },
  })
  if (row.status !== 'in_progress' && row.status !== 'in_review') return { key: keyOf(row), from: null }
  const [last] = await tx.named('specs.work_items.last_status_source')<{ source: string }>`
    select source from work_item_events where org_id = ${tx.orgId} and item_id = ${row.id} and field = 'status' order by at desc, id desc limit 1`
  const [{ n }] = (await tx.named('specs.work_items.pr_links_active')<{ n: number }>`
    select count(*)::int as n from work_item_links where org_id = ${tx.orgId} and item_id = ${row.id} and kind = 'pull_request' and unlinked_at is null`) as [{ n: number }]
  if (last?.source !== 'agent' || n > 0) return { key: keyOf(row), from: null }
  const moved = await applyStatusFromPullRequest(tx, c, row.id, 'ready', by)
  return { key: keyOf(row), from: moved ? row.status : null }
}

/**
 * Set the status the pull request rules gave (status-rules.ts): one history event of the pull request, the activity and audit row, a new version, and the task line's checkbox written
 * back like any status change. Done only with a merged pull request linked, like any program; Blocked and Canceled are
 * never set or left. Answers the item after the change, or null when nothing changed.
 */
export async function applyStatusFromPullRequest(tx: OrgTx, c: WorkItemsContext, itemId: string, to: WorkItemStatus, by: PullRequestSource): Promise<WorkItemRow | null> {
  const row = await readItem(tx, itemId, { forUpdate: true })
  if (!row || row.status === to || setByTicket(row).has('status')) return null
  if (to === 'blocked' || to === 'canceled' || row.status === 'canceled') return null
  if (row.status === 'blocked' && !(to === 'done' && isBlockedByProgram(row))) return null
  if (to === 'done' && !(await hasMergedPullRequest(tx, row.id))) return null
  const at = new Date(c.now())
  await tx.named('specs.work_items.from_pull_request')`
    update work_items set status = ${to}, blocked_reason = null, blocked_by = null, blocked_source = null, version = version + 1, updated_at = ${at}
    where id = ${row.id} and org_id = ${tx.orgId}`
  if (row.taskRef) await enqueueReconcile(tx, row.taskRef.specId, { itemId: row.id, version: row.version + 1 })
  await writeEvents(tx, row, by.host, null, [
    { field: 'status', old: row.status, new: to },
    ...(row.blockedReason !== null ? [{ field: 'blockedReason', old: row.blockedReason, new: null } as const] : []),
  ], at, by.name)
  const after = (await readItem(tx, row.id)) as WorkItemRow
  await writeStatusEvent(tx, row, after, by.host, null, at, by.name)
  await recordSpecsEvent(tx, c, {
    projectId: row.projectId,
    verb: 'specs.work_item.updated',
    objectType: 'work_item',
    objectId: row.id,
    ...(row.specId ? { specId: row.specId } : {}),
    source: by.host,
    actorUserId: null,
    sourceRef: by.name.slice(0, 200),
    data: { item: keyOf(after), fields: ['status'], statusFrom: row.status, statusTo: to },
  })
  await requestsFollowItem(tx, c, after, row.status, null)
  await touchProject(tx, row.projectId, at)
  return after
}

/** The items not done that are linked to the sub-tasks of the item's line. */
const openLinkedChildren = (tx: OrgTx, itemId: string) => tx.named('specs.work_items.open_linked_children')<{ id: string; number: number }>`
  select id, number from work_items
  where org_id = ${tx.orgId} and parent_id = ${itemId} and status not in ('canceled', 'done') and task_ref is not null and detached_at is null
  order by number`

/** `openLinkedChildren` of the item, of those, and so on. */
const openLinkedBelow = async (tx: OrgTx, itemId: string): Promise<string[]> => (await tx.named('specs.work_items.open_linked_below')<{ id: string }>`
  with recursive below(id) as (
    select id from work_items where org_id = ${tx.orgId} and parent_id = ${itemId} and status not in ('canceled', 'done') and task_ref is not null and detached_at is null
    union
    select w.id from work_items w join below b on w.parent_id = b.id where w.org_id = ${tx.orgId} and w.status not in ('canceled', 'done') and w.task_ref is not null and w.detached_at is null
  )
  select id from below`).map((w) => w.id)

/** 409 `version_conflict` carrying the item as it is now. */
async function versionConflict(_tx: OrgTx, row: WorkItemRow): Promise<ApiError> {
  return new ApiError('version_conflict', undefined, { details: { current: itemJson(row) } })
}

/**
 * Cancel an item (people only; the status it had is kept for restore). An item canceled already is answered as it is.
 * Its task line goes (sync.ts), with the lines of its sub-tasks: while items not done are linked to those, the cancel
 * answers 409 `conflict` (reason `has_children`, their keys) unless `children: true` says to cancel them too (a Done
 * sub-task keeps its status; its line goes with the block and it is detached).
 */
export async function cancelWorkItem(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, itemId: string, version?: number, opts: { children?: boolean; statusId?: string } = {}): Promise<WorkItemRow> {
  // the whole family at once and by id, as every change of several items takes them: one by one, the item would come before a sub-task that is older
  if (opts.children) await lockItems(tx, [itemId, ...(await openLinkedBelow(tx, itemId))])
  return cancelWithChildren(tx, c, actor, itemId, version, opts)
}

async function cancelWithChildren(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, itemId: string, version: number | undefined, opts: { children?: boolean; statusId?: string }): Promise<WorkItemRow> {
  const row = await readItem(tx, itemId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  if (version !== undefined && version !== row.version) throw await versionConflict(tx, row)
  if (row.status !== 'canceled' && hasTaskLine(row)) {
    const children = await openLinkedChildren(tx, row.id)
    if (children.length > 0 && opts.children !== true) {
      throw new ApiError('conflict', 'Its task line has sub-tasks with open items; cancel them too (children: true) or move them first.', {
        details: { reason: 'has_children', children: children.slice(0, 100).map((ch) => keyOf({ projectKey: row.projectKey, number: ch.number })) },
      })
    }
    for (const child of children) await cancelWithChildren(tx, c, actor, child.id, undefined, { children: true })
  }
  // WI-4: a board column of category Canceled names its status
  return updateWorkItem(tx, c, actor, itemId, { status: 'canceled', ...(opts.statusId ? { statusId: opts.statusId } : {}) })
}

/**
 * Restore an item. A canceled item gets the status it had (Blocked without its reason comes back as Ready) and its task
 * line back. An item whose task line was deleted from tasks.md ("Put back in tasks.md") is attached again and the sync
 * writes a new line for it under its parent's, with its key. 409 `conflict` when it is neither.
 */
export async function restoreWorkItem(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, itemId: string, version?: number): Promise<WorkItemRow> {
  const row = await readItem(tx, itemId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  if (version !== undefined && version !== row.version) throw await versionConflict(tx, row)
  if (row.status !== 'canceled' && row.detachedAt && row.taskRef) {
    await setTaskRef(tx, row.id, { ...(row.taskRef as StoredTaskRef), line: 'wanted' })
    const after = await updateWorkItem(tx, c, actor, itemId, { detached: false })
    await enqueueReconcile(tx, row.taskRef.specId, { itemId: row.id, version: after.version })
    return after
  }
  if (row.status !== 'canceled') throw new ApiError('conflict', 'This item is not canceled.', { details: { reason: 'not_canceled', status: row.status } })
  const back: WorkItemStatus = row.canceledFrom && row.canceledFrom !== 'blocked' ? row.canceledFrom : row.canceledFrom === 'blocked' ? 'ready' : 'backlog'
  return updateWorkItem(tx, c, actor, itemId, { status: back })
}

/**
 * Delete an item (admins): refused (409 `work_item_linked`) while pull requests, threads or web addresses are linked, unless they go
 * with it (`withLinks`: a card of the chat is taken back, with the address it gave the item). Its number is never used again.
 * 409 `run_active` while an agent builds it, whoever deletes it: the run would go with the item, and nobody could stop the agent.
 */
export async function deleteWorkItem(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, itemId: string, opts: { withLinks?: boolean } = {}): Promise<void> {
  const row = await readItem(tx, itemId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  const [run] = await tx.named('specs.work_items.run_at_work')<{ id: string; status: string }>`
    select id, status from work_item_runs where org_id = ${tx.orgId} and work_item_id = ${row.id} and status in ('starting', 'running', 'needs_you') limit 1`
  if (run) throw new ApiError('run_active', `An agent builds ${keyOf(row)}: stop its run first.`, { details: { item: keyOf(row), runId: run.id, status: run.status } })
  const links = await tx.named('specs.work_items.link_count')<{ n: number }>`
    select count(*)::int as n from work_item_links where org_id = ${tx.orgId} and item_id = ${row.id} and unlinked_at is null`
  if (!opts.withLinks && (links[0]?.n ?? 0) > 0) throw new ApiError('work_item_linked', undefined, { details: { links: links[0]?.n ?? 0 } })
  await requestsLoseItem(tx, c, row.id, actor.userId)
  await tx.named('specs.work_items.delete')`delete from work_items where id = ${row.id} and org_id = ${tx.orgId}`
  await recordItem(tx, c, 'specs.work_item.deleted', row, { source: actor.source, userId: actor.userId, actor }, [])
  await touchProject(tx, row.projectId, new Date(c.now()))
}

// ---- dependencies ----

/**
 * `itemId` waits for the item `waitsFor` names (same project; 400 otherwise). Adding one that exists changes nothing;
 * 422 `limit_reached` past 50; 409 `dependency_cycle` (with the loop's keys in `details.path`) when the other item
 * already waits, directly or not, for this one; the same with the projects' names (`details.projects`) when the loop
 * goes through a request to another project (SGN-5).
 */
export async function addDependency(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor | null, itemId: string, waitsFor: string, origin: WorkItemDependencyOrigin = 'record', opts: { source?: WorkItemEventSource } = {}): Promise<void> {
  const row = await readItem(tx, itemId)
  if (!row) throw new ApiError('not_found')
  const otherId = await itemOfProject(tx, row.projectId, waitsFor, 'body.waitsFor')
  // SGN-5: a loop may go through other projects
  await lockCircles(tx, row.projectId)
  // one change of a project's graph at a time, so two adds cannot close a loop between them
  await tx.named('specs.work_items.dependency_lock')`select pg_advisory_xact_lock(hashtextextended(${`work_item_dependencies:${row.projectId}`}, 0))`
  // both stay until this is stored: one that somebody deleted since it was read answers as one that never was
  const there = await tx.named('specs.work_items.dependency_ends')<{ id: string }>`
    select id from work_items where org_id = ${tx.orgId} and id = any(${uuidArray([row.id, otherId])}::uuid[]) order by id for key share`
  if (!there.some((item) => item.id === row.id)) throw new ApiError('not_found')
  if (!there.some((item) => item.id === otherId)) throw notOfProject('body.waitsFor')
  const exists = await tx.named('specs.work_items.dependency_exists')<{ origin: string }>`
    select origin from work_item_dependencies where org_id = ${tx.orgId} and item_id = ${row.id} and waits_for_id = ${otherId}`
  if (exists[0]) return
  if (otherId === row.id) throw new ApiError('dependency_cycle', undefined, { details: { path: [keyOf(row), keyOf(row)] } })
  const [{ n }] = (await tx.named('specs.work_items.dependency_count')<{ n: number }>`
    select count(*)::int as n from work_item_dependencies where org_id = ${tx.orgId} and item_id = ${row.id}`) as [{ n: number }]
  const max = limitsOf(c).dependenciesPerItem
  if (n >= max) throw limitReached(c, 'dependencies_per_item', max)
  const edges = await wholeProject(
    tx,
    () => tx.named('specs.work_items.dependency_graph')<{ itemId: string; waitsForId: string }>`
      select item_id as "itemId", waits_for_id as "waitsForId" from work_item_dependencies where org_id = ${tx.orgId} and project_id = ${row.projectId}`,
  )
  const loop = findCycle(graphOf(edges), row.id, otherId)
  if (loop) {
    // the way round may lead through items outside the part of the project that the person sees (SGN-7): those are not named
    const keys = await keysOf(tx, loop)
    throw new ApiError('dependency_cycle', undefined, { details: { path: [keyOf(row), ...loop.flatMap((id) => keys.get(id) ?? [])] } })
  }
  await refuseCircleOfDependency(tx, row.id, otherId, row.projectId)
  const at = new Date(c.now())
  await tx.named('specs.work_items.dependency_insert')`
    insert into work_item_dependencies (org_id, project_id, item_id, waits_for_id, origin, created_by, created_at)
    values (${tx.orgId}, ${row.projectId}, ${row.id}, ${otherId}, ${origin}, ${actor?.userId ?? null}::uuid, ${at})`
  const otherKey = (await keysOf(tx, [otherId])).get(otherId) as string
  const source = opts.source ?? actor?.source ?? 'system'
  await writeEvents(tx, row, source, actor?.userId ?? null, [{ field: 'dependencies', old: null, new: { waitsFor: otherKey, origin } }], at, clientRefOf(actor, source))
  await recordItem(tx, c, 'specs.work_item.updated', row, { source, userId: actor?.userId ?? null, actor: actor && source === actor.source ? actor : undefined }, ['dependencies'])
}

/** `itemId` no longer waits for the item `otherRef` names (404 when it did not). */
export async function removeDependency(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor | null, itemId: string, otherRef: string, opts: { source?: WorkItemEventSource; origin?: WorkItemDependencyOrigin } = {}): Promise<void> {
  const row = await readItem(tx, itemId)
  if (!row) throw new ApiError('not_found')
  const other = await findItem(tx, otherRef)
  if (!other) throw new ApiError('not_found')
  const gone = await tx.named('specs.work_items.dependency_delete')<{ origin: string }>`
    delete from work_item_dependencies where org_id = ${tx.orgId} and item_id = ${row.id} and waits_for_id = ${other.id}
      and (${opts.origin ?? null}::text is null or origin = ${opts.origin ?? null}::text)
    returning origin`
  if (!gone[0]) throw new ApiError('not_found')
  const at = new Date(c.now())
  const otherKey = (await keysOf(tx, [other.id])).get(other.id) as string
  const source = opts.source ?? actor?.source ?? 'system'
  await writeEvents(tx, row, source, actor?.userId ?? null, [{ field: 'dependencies', old: { waitsFor: otherKey, origin: gone[0].origin }, new: null }], at, clientRefOf(actor, source))
  await recordItem(tx, c, 'specs.work_item.updated', row, { source, userId: actor?.userId ?? null, actor: actor && source === actor.source ? actor : undefined }, ['dependencies'])
}

// ---- links ----

/** 422 `limit_reached` for an item that has all the links it can have. */
export async function requireRoomForLink(tx: OrgTx, c: WorkItemsContext, itemId: string, kind: LinkRow['kind']): Promise<void> {
  const [{ n, external }] = (await tx.named('specs.work_items.link_count_by_kind')<{ n: number; external: number }>`
    select count(*)::int as n, (count(*) filter (where kind = 'external'))::int as external
    from work_item_links where org_id = ${tx.orgId} and item_id = ${itemId} and unlinked_at is null`) as [{ n: number; external: number }]
  const max = limitsOf(c).linksPerItem
  if (n >= max) throw limitReached(c, 'links_per_item', max)
  if (kind === 'external' && external >= WORK_ITEM_LIMITS.externalLinksPerItem) throw limitReached(c, 'external_links_per_item', WORK_ITEM_LIMITS.externalLinksPerItem)
}

/** The pull request that an address names, of a repository that is connected to the project; what its host says of it is not read yet. */
async function pullRequestRefOf(tx: OrgTx, projectId: string, url: string): Promise<Record<string, unknown> & { repo: string; number: number }> {
  const found = await connectedPullRequest(tx, projectId, url)
  if (!found) throw invalid('body.url', 'is not the address of a pull request')
  const { repository, number } = found
  if (!repository) throw new ApiError('repository_not_connected', undefined, { details: { repo: found.named.slice(0, 200) } })
  return {
    ...(repository.provider === 'github' ? {} : { provider: repository.provider }),
    repo: repository.fullName,
    number,
    url: repository.provider === 'github' ? `https://github.com/${repository.fullName}/pull/${number}` : (pullRequestPage(repository, number) ?? repository.htmlUrl),
    title: null,
    state: null,
    checks: null,
    review: null,
  }
}

/** False when the item has this link already. */
async function insertLink(tx: OrgTx, item: Pick<WorkItemRow, 'id' | 'projectId'>, link: LinkRow): Promise<boolean> {
  const inserted = await tx.named('specs.work_items.link_insert')<{ id: string }>`
    insert into work_item_links (id, org_id, project_id, item_id, kind, ref, origin, created_by, created_at)
    values (${link.id}, ${tx.orgId}, ${item.projectId}, ${item.id}, ${link.kind}, ${JSON.stringify(link.ref)}::text::jsonb, ${link.origin}, ${link.createdBy}::uuid, ${link.createdAt})
    on conflict do nothing
    returning id`
  return inserted.length > 0
}

/**
 * Link a pull request (its repository must be connected to the project: 422 `repository_not_connected`; its host is not
 * asked here, SPC-12 reads its title and state later) or a cloud thread. The same pull request or thread linked already is
 * answered with that link (`created: false`). 422 `limit_reached` past 50 links.
 */
export async function addLink(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, itemId: string, body: AddWorkItemLinkBody, origin: WorkItemLinkOrigin = 'manual'): Promise<{ link: LinkRow; created: boolean }> {
  const row = await readItem(tx, itemId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  let ref: Record<string, unknown>
  if (body.kind === 'pull_request') {
    ref = await pullRequestRefOf(tx, row.projectId, body.url)
  } else if (body.kind === 'external') {
    // WI-7: stored as `new URL(...).href`, so one address typed two ways is one link; never fetched
    const url = normalizeExternalUrl(body.url)
    if (!url) throw invalid('body.url', 'must be an https address with a host')
    ref = { url, title: body.title ?? null }
  } else {
    ref = { workspaceId: body.workspaceId, threadId: body.threadId, url: body.url ?? null }
  }
  // the item's row lock (above) keeps two requests from adding the same link, or one past a limit, at once
  const existing = await sameLink(tx, row.id, body.kind, ref)
  if (existing) return { link: existing, created: false }
  await requireRoomForLink(tx, c, row.id, body.kind)
  const at = new Date(c.now())
  const link: LinkRow = { id: Bun.randomUUIDv7(), itemId: row.id, kind: body.kind, ref, origin, createdBy: actor.userId, createdAt: at }
  if (!(await insertLink(tx, row, link))) {
    const other = await sameLink(tx, row.id, body.kind, ref)
    if (other) return { link: other, created: false }
    throw new ApiError('conflict')
  }
  await writeEvents(tx, row, actor.source, actor.userId, [{ field: 'links', old: null, new: linkSummary(link) }], at, clientRefOf(actor))
  await recordLink(tx, c, 'specs.work_item.linked', row, actor, link)
  // JSY-2: a ticket's address makes the two a pair
  if (body.kind === 'external') await applySoonFor(tx, row.projectId)
  return { link, created: true }
}

/** Unlink (the row stays with `unlinked_at`). 404 when the link is not an active one of the item. */
export async function removeLink(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, itemId: string, linkId: string): Promise<void> {
  // the item before its link, as whoever deletes the item has them: the history below names the item
  const row = await readItem(tx, itemId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  const at = new Date(c.now())
  const rows = await tx.named('specs.work_items.link_unlink')<LinkRow>`
    update work_item_links set unlinked_at = ${at}, unlinked_by = ${actor.userId}::uuid
    where org_id = ${tx.orgId} and id = ${linkId} and item_id = ${row.id} and unlinked_at is null
    returning id, item_id as "itemId", kind, ref, origin, created_by as "createdBy", created_at as "createdAt"`
  const link = rows[0]
  if (!link) throw new ApiError('not_found')
  await writeEvents(tx, row, actor.source, actor.userId, [{ field: 'links', old: linkSummary(link), new: null }], at, clientRefOf(actor))
  await recordLink(tx, c, 'specs.work_item.unlinked', row, actor, link)
  // the item follows its next ticket, and the ticket has room for another item
  if (link.kind === 'external' && (await unpair(tx, link.id))) await applySoonFor(tx, row.projectId)
}

const linkSummary = (l: Pick<LinkRow, 'kind' | 'ref'>) =>
  l.kind === 'pull_request'
    ? { kind: l.kind, ...(l.ref.provider ? { provider: l.ref.provider } : {}), repo: l.ref.repo, number: l.ref.number }
    : l.kind === 'external'
      ? { kind: l.kind, url: l.ref.url }
      : { kind: l.kind, workspaceId: l.ref.workspaceId, threadId: l.ref.threadId }

async function sameLink(tx: OrgTx, itemId: string, kind: string, ref: Record<string, unknown>): Promise<LinkRow | null> {
  const rows =
    kind === 'pull_request'
      ? await tx.named('specs.work_items.link_same_pr')<LinkRow>`
          select id, item_id as "itemId", kind, ref, origin, created_by as "createdBy", created_at as "createdAt" from work_item_links
          where org_id = ${tx.orgId} and item_id = ${itemId} and kind = 'pull_request' and unlinked_at is null
            and coalesce(ref->>'provider', 'github') = ${String(ref.provider ?? 'github')} and lower(ref->>'repo') = lower(${String(ref.repo)}) and ref->>'number' = ${String(ref.number)}`
      : kind === 'external'
        ? await tx.named('specs.work_items.link_same_external')<LinkRow>`
          select id, item_id as "itemId", kind, ref, origin, created_by as "createdBy", created_at as "createdAt" from work_item_links
          where org_id = ${tx.orgId} and item_id = ${itemId} and kind = 'external' and unlinked_at is null and ref->>'url' = ${String(ref.url)}`
        : await tx.named('specs.work_items.link_same_thread')<LinkRow>`
          select id, item_id as "itemId", kind, ref, origin, created_by as "createdBy", created_at as "createdAt" from work_item_links
          where org_id = ${tx.orgId} and item_id = ${itemId} and kind = 'thread' and unlinked_at is null
            and ref->>'workspaceId' = ${String(ref.workspaceId)} and ref->>'threadId' = ${String(ref.threadId)}`
  return rows[0] ?? null
}

async function recordLink(tx: OrgTx, c: WorkItemsContext, verb: 'specs.work_item.linked' | 'specs.work_item.unlinked', item: WorkItemRow, actor: WorkItemActor, link: LinkRow): Promise<void> {
  await recordSpecsEvent(tx, c, {
    projectId: item.projectId,
    verb,
    objectType: 'work_item',
    objectId: item.id,
    ...(item.specId ? { specId: item.specId } : {}),
    ...eventActor(actor),
    data: { item: keyOf(item), fields: ['links'], linkId: link.id, linkKind: link.kind, origin: link.origin },
    meta: actor.meta,
  })
}

/**
 * WI-3: the history row and the activity of a Context change (context.ts makes it): `summary` names the target, as the
 * history shows it (`{ kind, title, key?, heading? }`); the activity and audit rows hold ids and the kind only.
 */
export async function recordContextChange(
  tx: OrgTx,
  c: WorkItemsContext,
  actor: WorkItemActor,
  item: WorkItemRow,
  change: { verb: 'specs.work_item.context_linked' | 'specs.work_item.context_unlinked'; linkId: string; kind: string; targetId: string; summary: Record<string, unknown> },
  at: Date,
): Promise<void> {
  const linked = change.verb === 'specs.work_item.context_linked'
  await writeEvents(tx, item, actor.source, actor.userId, [{ field: 'context', old: linked ? null : change.summary, new: linked ? change.summary : null }], at, clientRefOf(actor))
  await recordSpecsEvent(tx, c, {
    projectId: item.projectId,
    verb: change.verb,
    objectType: 'work_item',
    objectId: item.id,
    ...(item.specId ? { specId: item.specId } : {}),
    ...eventActor(actor),
    data: { item: keyOf(item), fields: ['context'], linkId: change.linkId, contextKind: change.kind as never, targetId: change.targetId },
    meta: actor.meta,
  })
}

// ---- comments ----

/** Comments (new ones) per person a minute, SPC-05's limit. */
export const COMMENT_RATE = { limit: COMMENT_LIMITS.perMinute, windowSeconds: 60 } as const

/**
 * A comment in an item's discussion: 422 `secret_in_comment` (naming the rule, never the value) for a body that looks
 * like a credential, 422 `limit_reached` past 200 comments, 429 past 30 a minute; nothing is stored then.
 */
export async function addComment(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, itemId: string, input: { body: string }, opts: Pick<CreateOptions, 'sourceRef'> = {}): Promise<CommentRow> {
  const written = input.body.trim()
  const found = findSecretsInContent(written)
  if (found.length > 0) {
    const first = found[0]!
    c.logger?.info('Work item comment refused', { event: 'specs.work_items.comment_refused', reason: 'secret', item_id: itemId })
    throw new ApiError('secret_in_comment', `The comment looks like it holds a credential (${first.label}); it was not posted.`, { details: { rule: first.rule } })
  }
  if (c.rateLimits) {
    const hit = await c.rateLimits.hit(`specs.work_items.comment:user:${actor.userId}`, COMMENT_RATE.limit, COMMENT_RATE.windowSeconds)
    if (!hit.allowed) {
      const seconds = Math.max(1, Math.ceil((hit.resetAt - c.now()) / 1000))
      throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(seconds) }, details: { retryAfterSeconds: seconds } })
    }
  }
  const row = await readItem(tx, itemId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  const [{ n }] = (await tx.named('specs.work_items.comment_count')<{ n: number }>`
    select count(*)::int as n from work_item_comments where org_id = ${tx.orgId} and item_id = ${row.id}`) as [{ n: number }]
  if (n >= COMMENT_LIMITS.commentsPerThread) throw limitReachedComments(c)
  // DSI-6: what the organisation's policy refuses is refused, what it masks is hidden
  const body = await enforceText(tx, written, COMMENT_LIMITS.bodyChars)
  const id = Bun.randomUUIDv7()
  const at = new Date(c.now())
  const sourceRef = opts.sourceRef ?? clientRefOf(actor)
  await tx.named('specs.work_items.comment_insert')`
    insert into work_item_comments (id, org_id, project_id, item_id, author_user_id, source, source_ref, body, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${row.projectId}, ${row.id}, ${actor.userId}::uuid, ${actor.source}, ${sourceRef}, ${body}, ${at}, ${at})`
  await recordSpecsEvent(tx, c, {
    projectId: row.projectId,
    verb: 'specs.work_item.commented',
    objectType: 'work_item',
    objectId: row.id,
    ...(row.specId ? { specId: row.specId } : {}),
    ...eventActor(actor),
    data: { item: keyOf(row), commentId: id, source: actor.source, body_chars: body.length },
    meta: actor.meta,
  })
  const names = await tx.named('specs.work_items.comment_author')<{ name: string | null }>`select display_name as name from users where id = ${actor.userId}`
  return { id, authorUserId: actor.userId, authorName: names[0]?.name ?? null, source: actor.source, sourceRef, body, createdAt: at }
}

function limitReachedComments(c: WorkItemsContext): ApiError {
  c.logger?.info('Work item limit reached', { event: 'specs.limit_reached', limit: 'comments_per_item' })
  return new ApiError('limit_reached', 'This item has as many comments as it may.', { details: { limit: 'comments_per_item', max: COMMENT_LIMITS.commentsPerThread } })
}

// ---- members ----

/**
 * A person removed from the project (SPC-01's member route) is unassigned from their open items there, in the same
 * transaction: one history event of source `system` per item, an activity row, and no notification. With `outside`, only from
 * those that are not in the part of the project they have a role on (SGN-7: the part became smaller).
 */
export async function unassignRemovedMember(tx: OrgTx, c: WorkItemsContext, projectId: string, userId: string, opts: { outside?: boolean } = {}): Promise<number> {
  const at = new Date(c.now())
  const items = await tx.named('specs.work_items.unassign')<{ id: string; projectId: string }>`
    with theirs as (
      select id from work_items where org_id = ${tx.orgId} and project_id = ${projectId} and assignee_user_id = ${userId} and status = any(${`{${OPEN_STATUSES.join(',')}}`}::text[])
        ${opts.outside ? tx.fragment`and id not in (select item_id from area_items_of(${userId}))` : tx.fragment``}
      order by id for no key update)
    update work_items w set assignee_user_id = null, version = version + 1, updated_at = ${at} from theirs where w.org_id = ${tx.orgId} and w.id = theirs.id
    returning w.id, w.project_id as "projectId"`
  for (const it of items) {
    await writeEvents(tx, it, 'system', null, [{ field: 'assignee', old: userId, new: null }], at)
    const row = (await readItem(tx, it.id)) as WorkItemRow
    await recordItem(tx, c, 'specs.work_item.updated', row, { source: 'system', userId: null }, ['assignee'])
  }
  return items.length
}

/** The project's row, for callers that need its key (generation, the seed). */
export async function projectKeyOf(tx: OrgTx, projectId: string): Promise<string | null> {
  return (await getProject(tx, projectId))?.key ?? null
}

export { uuidArray }
