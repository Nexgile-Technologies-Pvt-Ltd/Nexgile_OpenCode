/**
 * DSI-2: exceptions from the company's standards (`design_standard_exceptions`). An Editor of a project asks to break
 * one rule in the project or in one of its designs, with a reason and a last day; the rule's owner decides. An approved
 * exception counts through its last day (UTC) and is read each time (`COVERS`), so a broken rule leaves the list the
 * moment it is approved and is back the day after its end, without a new check.
 *
 * - Who decides: the owner of the rule and nobody else, whatever their role in the project; without an owner in the
 *   organisation, its Owners and Admins. They need no role on the project: the request names the project, the design
 *   and the reason, and shows nothing else of it.
 * - One open request and one approved exception for a rule and what it is about. Approving a new one ends the one
 *   before it (a longer one is asked for before the first ends).
 * - The comments of the broken rules it covers are resolved when it is approved. When it ends (its day passed, or
 *   somebody ended it), `state` is `ended` and `ended_at` waits for the sweep (sweep.ts), which opens the comments again.
 */
import type { OrgTx } from '@nexgile/db'
import { STANDARDS_API_LIMITS, type AskStandardExceptionBody, type DecideStandardExceptionBody, type OrgRole, type StandardException } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { allowedSpecsActions, findLiveProject } from '../specs/authz.ts'
import { resolveAnsweredThread } from '../specs/comments.ts'
import type { SpecsChangeActor } from '../specs/store.ts'
import { recordInProject } from './activity.ts'
import type { StandardsEnv } from './audit.ts'
import { DESIGN_TITLE, FOR_PROJECT, FROM_RULES, invalid, person, RULE_COLUMNS, ruleRef, type RuleColumns } from './rules.ts'

const L = STANDARDS_API_LIMITS
const DAY_MS = 86_400_000

/** A day in UTC as the database and the API write it. */
export const utcDayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

/** Whether the exception `e` counts on `today` for the rule and design of a result or row `x` in project `p`. */
export const COVERS = (tx: OrgTx, today: string) => tx.fragment`(e.state = 'approved' and e.until >= ${today}::text::date)`

export interface ExceptionRow extends RuleColumns {
  id: string
  projectId: string
  projectKey: string
  projectName: string
  documentId: string | null
  documentTitle: string | null
  documentKind: 'design' | 'system_design' | null
  documentName: string | null
  specSlug: string | null
  reason: string
  until: string
  state: StandardException['state']
  requestedBy: string | null
  requestedByName: string | null
  requestedAt: Date
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: Date | null
  note: string | null
  version: number
}

const EXCEPTION_COLUMNS = (tx: OrgTx) => tx.fragment`
  ${RULE_COLUMNS(tx)}, e.id, e.project_id as "projectId", p.key as "projectKey", p.name as "projectName", e.document_id as "documentId", ${DESIGN_TITLE(tx)} as "documentTitle",
  d.kind as "documentKind", d.name as "documentName", ds.slug as "specSlug",
  e.reason, to_char(e.until, 'YYYY-MM-DD') as until, e.state, e.requested_by as "requestedBy", rq.display_name as "requestedByName", e.requested_at as "requestedAt",
  e.decided_by as "decidedBy", dc.display_name as "decidedByName", e.decided_at as "decidedAt", e.note, e.version`

const FROM_EXCEPTIONS = (tx: OrgTx) => tx.fragment`
  design_standard_exceptions e
  join spec_projects p on p.org_id = e.org_id and p.id = e.project_id and p.archived_at is null
  left join spec_documents d on d.org_id = e.org_id and d.id = e.document_id
  left join specs ds on ds.org_id = e.org_id and ds.id = d.spec_id
  left join users rq on rq.id = e.requested_by
  left join users dc on dc.id = e.decided_by
  join ${FROM_RULES(tx)} on r.org_id = e.org_id and r.id = e.rule_id`

const isOrgManager = (role: OrgRole | null | undefined): boolean => role === 'owner' || role === 'admin'

/** Whether a member with `orgRole` decides about exceptions of a rule owned by `ownerId`. */
export const mayDecideFor = (ownerId: string | null, userId: string, orgRole: OrgRole | null): boolean => (ownerId ? ownerId === userId : isOrgManager(orgRole))

export interface Reader {
  userId: string
  orgRole: OrgRole | null
  now: number
  /** Projects whose Admin or Owner the reader is. */
  adminOf?: ReadonlySet<string>
}

export function exceptionJson(r: ExceptionRow, reader: Reader): StandardException {
  const today = utcDayOf(reader.now)
  // an approved one whose day has passed is over, whether the sweep noted it yet or not
  const state = r.state === 'approved' && r.until < today ? 'ended' : r.state
  const owns = mayDecideFor(r.ownerId, reader.userId, reader.orgRole)
  return {
    id: r.id,
    rule: ruleRef(r),
    project: { id: r.projectId, key: r.projectKey, name: r.projectName },
    document: r.documentId ? { id: r.documentId, title: r.documentTitle ?? '', kind: r.documentKind ?? 'design', name: r.documentName, specSlug: r.specSlug } : null,
    reason: r.reason,
    until: r.until,
    state,
    endsSoon: state === 'approved' && r.until <= utcDayOf(reader.now + L.reminderDays * DAY_MS),
    requestedBy: person(r.requestedBy, r.requestedByName),
    requestedAt: r.requestedAt.toISOString(),
    decidedBy: person(r.decidedBy, r.decidedByName),
    decidedAt: r.decidedAt?.toISOString() ?? null,
    note: r.note,
    version: r.version,
    mayDecide: state === 'requested' && owns,
    mayWithdraw: (state === 'requested' || state === 'approved') && (owns || (state === 'requested' && r.requestedBy === reader.userId) || (reader.adminOf?.has(r.projectId) ?? false)),
  }
}

export async function readException(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<ExceptionRow | null> {
  if (opts.lock) await tx.named('standards.exception_lock')`select 1 from design_standard_exceptions where org_id = ${tx.orgId} and id = ${id} for update`
  const [row] = await tx.named('standards.exception_get')<ExceptionRow>`select ${EXCEPTION_COLUMNS(tx)} from ${FROM_EXCEPTIONS(tx)} where e.org_id = ${tx.orgId} and e.id = ${id}`
  return row ?? null
}

/** What a change of an exception answers with: 404 when somebody archived its project a moment ago. */
export async function requireException(tx: OrgTx, id: string): Promise<ExceptionRow> {
  const row = await readException(tx, id)
  if (!row) throw new ApiError('not_found')
  return row
}

/** A project's exceptions: the ones that wait, then the ones that count, then the others, each newest first. */
export function projectExceptions(tx: OrgTx, projectId: string, today: string): Promise<ExceptionRow[]> {
  return tx.named('standards.exceptions_of_project')<ExceptionRow>`
    select ${EXCEPTION_COLUMNS(tx)} from ${FROM_EXCEPTIONS(tx)} where e.org_id = ${tx.orgId} and e.project_id = ${projectId}
    order by case when e.state = 'requested' then 0 when ${COVERS(tx, today)} then 1 else 2 end, e.requested_at desc, e.id desc limit ${L.exceptionsPerProject}`
}

/** Requests that wait (oldest first) and exceptions that end within 30 days (soonest first), of the rules `userId` decides about. */
export async function exceptionsOverview(tx: OrgTx, reader: Reader): Promise<{ requests: ExceptionRow[]; ending: ExceptionRow[]; more: { requests: number; ending: number } }> {
  const today = utcDayOf(reader.now)
  const mine = isOrgManager(reader.orgRole) ? tx.fragment`true` : tx.fragment`ow.id = ${reader.userId}`
  const requests = await tx.named('standards.exceptions_requested')<ExceptionRow & { of: number }>`
    select ${EXCEPTION_COLUMNS(tx)}, count(*) over ()::int as of from ${FROM_EXCEPTIONS(tx)} where e.org_id = ${tx.orgId} and e.state = 'requested' and ${mine} order by e.requested_at, e.id limit ${L.overviewRows}`
  const ending = await tx.named('standards.exceptions_ending')<ExceptionRow & { of: number }>`
    select ${EXCEPTION_COLUMNS(tx)}, count(*) over ()::int as of from ${FROM_EXCEPTIONS(tx)}
    where e.org_id = ${tx.orgId} and ${COVERS(tx, today)} and e.until <= ${utcDayOf(reader.now + L.reminderDays * DAY_MS)}::text::date and ${mine} order by e.until, e.id limit ${L.overviewRows}`
  const left = (rows: ReadonlyArray<{ of: number }>) => (rows[0]?.of ?? 0) - rows.length
  return { requests, ending, more: { requests: left(requests), ending: left(ending) } }
}

const orgManagers = async (tx: OrgTx): Promise<string[]> => (await tx.named('standards.org_managers')<{ userId: string }>`select user_id as "userId" from memberships where org_id = ${tx.orgId} and role in ('owner', 'admin')`).map((r) => r.userId)

const noticePayload = (e: ExceptionRow) => ({ exceptionId: e.id, projectId: e.projectId, projectKey: e.projectKey, ruleNumber: e.number, until: e.until })

/** An Editor of the project asks; the route checked their right on it. Returns the request's id. */
export async function askException(tx: OrgTx, env: StandardsEnv, actor: SpecsChangeActor, projectId: string, body: AskStandardExceptionBody): Promise<string> {
  const now = env.now()
  if (Number.isNaN(Date.parse(body.until)) || utcDayOf(Date.parse(body.until)) !== body.until) throw invalid('body.until', 'is not a day')
  if (body.until < utcDayOf(now)) throw invalid('body.until', 'must not be in the past')
  if (body.until > utcDayOf(now + L.exceptionDays * DAY_MS)) throw invalid('body.until', `must be within ${L.exceptionDays} days`)
  const [rule] = await tx.named('standards.exception_rule')<{ ownerId: string | null }>`
    select ow.id as "ownerId" from ${FROM_RULES(tx)} join spec_projects p on p.org_id = r.org_id and p.id = ${projectId}
    where r.org_id = ${tx.orgId} and r.id = ${body.ruleId} and ${FOR_PROJECT(tx)}`
  if (!rule) throw invalid('body.ruleId', 'is not a rule for this project')
  const documentId = body.documentId ?? null
  if (documentId) {
    const [doc] = await tx.named('standards.exception_document')<{ one: number }>`
      select 1 as one from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and project_id = ${projectId} and kind in ('design', 'system_design') and deleted_at is null`
    if (!doc) throw invalid('body.documentId', 'is not a design of this project')
  }
  // one at a time in a project, so that two requests at once keep the limit
  await tx.named('standards.exceptions_lock')`select pg_advisory_xact_lock(hashtextextended(${`standard_exceptions:${tx.orgId}:${projectId}`}, 0))`
  const [count] = await tx.named('standards.exceptions_count')<{ n: number; waits: boolean }>`
    select count(*)::int as n, coalesce(bool_or(state = 'requested' and rule_id = ${body.ruleId} and document_id is not distinct from ${documentId}::uuid), false) as waits
    from design_standard_exceptions where org_id = ${tx.orgId} and project_id = ${projectId}`
  if (count?.waits) throw new ApiError('conflict', 'An exception from this rule was asked for already and waits for its owner.', { details: { reason: 'already_requested' } })
  if ((count?.n ?? 0) >= L.exceptionsPerProject) throw new ApiError('limit_reached', `A project keeps at most ${L.exceptionsPerProject} exceptions.`, { details: { limit: 'exceptions_per_project', max: L.exceptionsPerProject } })
  const id = Bun.randomUUIDv7()
  await tx.named('standards.exception_insert')`
    insert into design_standard_exceptions (id, org_id, project_id, document_id, rule_id, reason, until, requested_by, requested_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${documentId}, ${body.ruleId}, ${body.reason}, ${body.until}::text::date, ${actor.userId}, ${new Date(now)})`
  await recordInProject(tx, env, actor, 'specs.standards.exception_requested', { projectId, documentId }, id, { projectId, exceptionId: id, ruleId: body.ruleId, ...(documentId ? { documentId } : {}), until: body.until })
  const row = await readException(tx, id)
  const recipients = rule.ownerId ? [rule.ownerId] : await orgManagers(tx)
  if (row && recipients.length > 0) await env.notifier.notify(tx, { type: 'specs.standards.exception_requested', orgId: tx.orgId, recipients, payload: noticePayload(row), actorId: actor.userId, dedupeKey: `standard_exception:${id}:requested` })
  return id
}

/** The designs an exception covers that break its rule and have a comment about it. */
const coveredThreads = (tx: OrgTx, e: Pick<ExceptionRow, 'ruleId' | 'projectId' | 'documentId'>) => tx.named('standards.covered_threads')<{ documentId: string; threadId: string }>`
  select x.document_id as "documentId", x.thread_id as "threadId" from design_standard_results x
  join spec_documents d on d.org_id = x.org_id and d.id = x.document_id and d.project_id = ${e.projectId} and d.deleted_at is null
  where x.org_id = ${tx.orgId} and x.rule_id = ${e.ruleId} and x.verdict = 'breaks' and x.thread_id is not null and (${e.documentId}::uuid is null or d.id = ${e.documentId}::uuid)`

/** The rule's owner decides (403 for anybody else, the project's Owner too). */
export async function decideException(tx: OrgTx, env: StandardsEnv, actor: SpecsChangeActor, orgRole: OrgRole, id: string, body: DecideStandardExceptionBody): Promise<void> {
  const at = new Date(env.now())
  const e = await readException(tx, id, { lock: true })
  if (!e) throw new ApiError('not_found')
  if (!mayDecideFor(e.ownerId, actor.userId, orgRole)) throw new ApiError('forbidden', "Only the rule's owner decides about its exceptions.")
  if (e.version !== body.version) throw new ApiError('version_conflict', undefined, { details: { version: e.version } })
  if (e.state !== 'requested') throw new ApiError('conflict', 'This exception was decided already.', { details: { reason: 'decided' } })
  if (body.approve && e.until < utcDayOf(env.now())) throw new ApiError('conflict', 'The day this exception was asked for has passed.', { details: { reason: 'past' } })
  if (body.approve) {
    // the one before it ends with it; its comments stay resolved, so its end is noted at once
    await tx.named('standards.exception_replace')`
      update design_standard_exceptions set state = 'ended', ended_at = ${at}, version = version + 1
      where org_id = ${tx.orgId} and rule_id = ${e.ruleId} and project_id = ${e.projectId} and document_id is not distinct from ${e.documentId}::uuid and state = 'approved'`
  }
  await tx.named('standards.exception_decide')`
    update design_standard_exceptions set state = ${body.approve ? 'approved' : 'rejected'}, decided_by = ${actor.userId}, decided_at = ${at}, note = ${body.note ?? null}, version = version + 1
    where org_id = ${tx.orgId} and id = ${id}`
  if (body.approve) {
    for (const t of await coveredThreads(tx, e)) {
      await resolveAnsweredThread(env.comments, tx, { userId: actor.userId, source: 'person', ...(actor.meta ? { meta: actor.meta } : {}) }, { ...t, note: `An exception from rule ${e.number} was approved until ${e.until}: ${e.reason}` })
    }
  }
  await recordInProject(tx, env, actor, 'specs.standards.exception_decided', e, id, { projectId: e.projectId, exceptionId: id, ruleId: e.ruleId, decision: body.approve ? 'approved' : 'rejected', until: e.until })
  if (e.requestedBy) {
    await env.notifier.notify(tx, {
      type: 'specs.standards.exception_decided',
      orgId: tx.orgId,
      recipients: [e.requestedBy],
      payload: { ...noticePayload(e), decision: body.approve ? 'approved' : 'rejected' },
      actorId: actor.userId,
      dedupeKey: `standard_exception:${id}:decided`,
    })
  }
}

/**
 * Takes a request back, or ends an exception before its day: who asked (a request only), the project's Admins and
 * Owners, and the rule's owner. 404 for somebody who may not see the project and does not own the rule.
 */
export async function withdrawException(tx: OrgTx, env: StandardsEnv, actor: SpecsChangeActor, orgRole: OrgRole, id: string): Promise<void> {
  const e = await readException(tx, id, { lock: true })
  if (!e) throw new ApiError('not_found')
  const owns = mayDecideFor(e.ownerId, actor.userId, orgRole)
  const project = await findLiveProject(tx, e.projectId)
  const actions = project ? (await allowedSpecsActions(tx, actor, project)).allowed : []
  if (!owns && !actions.includes('project.view')) throw new ApiError('not_found')
  const json = exceptionJson(e, { userId: actor.userId, orgRole, now: env.now(), adminOf: new Set(actions.includes('project.manage') ? [e.projectId] : []) })
  if (json.state !== 'requested' && json.state !== 'approved') throw new ApiError('conflict', 'This exception is over already.', { details: { reason: 'decided' } })
  if (!json.mayWithdraw) throw new ApiError('forbidden')
  // `ended_at` stays empty: the sweep opens the comments again and notes the end
  await tx.named('standards.exception_end')`
    update design_standard_exceptions set state = ${json.state === 'requested' ? 'withdrawn' : 'ended'}, version = version + 1 where org_id = ${tx.orgId} and id = ${id}`
  await recordInProject(tx, env, actor, 'specs.standards.exception_ended', e, id, { projectId: e.projectId, exceptionId: id, ruleId: e.ruleId, was: json.state })
}

/** Exceptions of the organisation whose last day has passed end; returns how many. */
export async function endPastExceptions(tx: OrgTx, now: number): Promise<number> {
  const rows = await tx.named('standards.exceptions_end_past')<{ id: string }>`
    update design_standard_exceptions set state = 'ended', version = version + 1 where org_id = ${tx.orgId} and state = 'approved' and until < ${utcDayOf(now)}::text::date returning id`
  return rows.length
}

/**
 * Asks a project once, before an exception ends, whether it still needs it: who asked for it and the project's Owners.
 * 30 days before the end, or halfway for one that was approved for less than 60 days. Returns how many were asked about.
 */
export async function remindOfEndings(tx: OrgTx, env: StandardsEnv): Promise<number> {
  const now = env.now()
  const today = utcDayOf(now)
  const rows = await tx.named('standards.exceptions_remind')<ExceptionRow>`
    select ${EXCEPTION_COLUMNS(tx)} from ${FROM_EXCEPTIONS(tx)}
    where e.org_id = ${tx.orgId} and ${COVERS(tx, today)} and e.reminded_at is null
      and e.until - ${today}::text::date <= least(${L.reminderDays}::int, (e.until - (e.decided_at at time zone 'UTC')::date) / 2)
    order by e.until, e.id limit 200`
  for (const e of rows) {
    const owners = await tx.named('standards.project_owners')<{ userId: string }>`select user_id as "userId" from spec_project_members where org_id = ${tx.orgId} and project_id = ${e.projectId} and role = 'owner'`
    const recipients = [...new Set([...(e.requestedBy ? [e.requestedBy] : []), ...owners.map((o) => o.userId)])]
    if (recipients.length > 0) await env.notifier.notify(tx, { type: 'specs.standards.exception_ending', orgId: tx.orgId, recipients, payload: noticePayload(e), actorId: null, dedupeKey: `standard_exception:${e.id}:ending` })
    await tx.named('standards.exception_reminded')`update design_standard_exceptions set reminded_at = ${new Date(now)} where org_id = ${tx.orgId} and id = ${e.id}`
  }
  return rows.length
}
