/**
 * Security findings that named people only can see (IMP-10), and a project's security contacts: the
 * `specs.findings.*` and `specs.securityContacts.*` routes (`packages/platform-client/src/schemas/specs-findings.ts`)
 * and the functions behind them. The agent reports a finding with `report_security_finding` (mcp/tools).
 *
 * - **Contacts.** New findings go to a project's security contacts: the people a project Owner named, or the project's
 *   Owners while nobody is named (or nobody named has a role on the project any more), or the organisation's Owners
 *   when the project has none. Everyone on the project may read who they are; it says nothing about findings.
 * - **Who sees one.** A person sees a finding when they have a role on its project and are on its list: as `contact`
 *   (only while they are one of the project's contacts) or as `added`. When nobody on the list can see it any more, the
 *   project's contacts can, so no finding is lost. `visibleTo` is this rule in SQL, and every read of the table for a
 *   person goes through it: the resolver of the type `spec_security_finding` (404 for anyone else), the list, a work item's
 *   link. A role on the project alone, an organisation Admin's too, shows nothing.
 * - **No trace.** A change of a finding writes no activity (`recordSpecsEvent` is never used here), wakes no stream and
 *   sends no text by email. The audit log keeps who reported, saw and changed which finding, by its id, never its words;
 *   the organisation's Owners and Admins read that log. No MCP tool, search, export or agent context reads the table.
 * - **One entry.** A report that says what another one said (`sameFinding`) adds its places to that finding and counts
 *   (`report_count`): one open or dismissed stays as it is, a fixed one is open again and its people are told.
 */
import type { OrgTx } from '@nexgile/db'
import {
  SECURITY_FINDING_LIMITS,
  type MakeSecurityWorkItemBody,
  type SPECS_FINDING_ROUTES,
  type SecurityContacts,
  type SecurityFinding,
  type SecurityFindingEvidence,
  type SecurityFindingKind,
  type SecurityFindingSeverity,
  type SecurityFindingState,
  type SecurityFindingSummary,
  type SpecsRole,
  type UpdateSecurityFindingBody,
  workItemKey,
} from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { orgScope, type ResourceRef } from '../authz/authorize.ts'
import type { AuditDetailsOf } from '../audit/catalogue.ts'
import type { AuditSink } from '../audit/sink.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { requireUnchanged } from '../http/unchanged.ts'
import { decodeCursor, encodeCursor } from '../modules/orgs/store.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../notifications/producers.ts'
import { auditActorOf } from './activity.ts'
import { effectiveAccess, findLiveProject, specsActionsOf, type ProjectAccess } from './authz.ts'
import { contactsOf, FINDING_COLUMNS, FINDING_FROM, isContact, peopleOf, requireFinding, seenBySomebody, visibleTo, type FindingRow } from './finding-access.ts'
import { mergedEvidence, sameFinding } from './finding-match.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, WRITES } from './http.ts'
import type { SpecsChangeActor } from './store.ts'
import { workItemsContext } from './work-items/routes.ts'
import { uuidArray } from './work-items/rules.ts'
import { createWorkItem, type WorkItemsContext } from './work-items/service.ts'

type R = typeof SPECS_FINDING_ROUTES

/** What the functions here write with: the audit log, the notifications and the service clock. */
export interface FindingsEnv {
  audit: AuditSink
  notifier: SpecsNotifier
  now: () => number
}

export const findingsEnv = (deps: AppDeps): FindingsEnv => ({ audit: deps.auditSink, notifier: createSpecsNotifier(deps.notifier), now: deps.now })

const L = SECURITY_FINDING_LIMITS

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

// ── audit ───────────────────────────────────────────────────────────────────

type FindingAction =
  | 'specs.security_contacts.changed'
  | 'specs.finding.reported'
  | 'specs.findings.listed'
  | 'specs.finding.viewed'
  | 'specs.finding.updated'
  | 'specs.finding.person_added'
  | 'specs.finding.person_removed'
  | 'specs.finding.work_item_made'

/** The audit row alone: activity rows and streams are read by the whole project. */
async function audit<A extends FindingAction>(tx: OrgTx, env: FindingsEnv, actor: SpecsChangeActor, action: A, target: { type: 'spec_project' | 'spec_security_finding'; id: string }, details: AuditDetailsOf<A>): Promise<void> {
  await env.audit.record(
    {
      action,
      orgId: tx.orgId,
      actor: auditActorOf(actor.source, actor.userId),
      target,
      outcome: 'success',
      details,
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
}

// ── contacts ────────────────────────────────────────────────────────────────

/** Only an Owner of the project, or of the organisation, names its security contacts, and nobody while it is read only (RPL-9). */
const mayChangeContacts = (access: ProjectAccess): boolean => access.heldRole === null && (access.role === 'owner' || access.orgRole === 'owner')

async function contactsJson(tx: OrgTx, projectId: string, userId: string): Promise<SecurityContacts> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  const { people, source } = await contactsOf(tx, projectId)
  return {
    people: people.map((p) => ({ userId: p.userId, displayName: p.displayName, mayChangeFindings: p.mayChange })),
    source,
    mayChange: mayChangeContacts(await effectiveAccess(tx, { userId }, project)),
  }
}

/** Replace the project's named contacts (an empty list: its Owners again). Each must have a role on the project. */
export async function setContacts(tx: OrgTx, env: FindingsEnv, actor: SpecsChangeActor, projectId: string, userIds: readonly string[], expected?: readonly string[]): Promise<void> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  if (!mayChangeContacts(await effectiveAccess(tx, actor, project))) throw new ApiError('forbidden')
  const wanted = [...new Set(userIds.map((id) => id.toLowerCase()))]
  for (const userId of wanted) await requirePersonOfProject(tx, projectId, userId, 'body.userIds')
  await lockProject(tx, projectId)
  const before = (await tx.named('specs.findings.named_contacts')<{ userId: string }>`select user_id as "userId" from spec_security_contacts where org_id = ${tx.orgId} and project_id = ${projectId}`).map((r) => r.userId)
  requireUnchanged(expected?.map((id) => id.toLowerCase()), before)
  const added = wanted.filter((id) => !before.includes(id))
  const removed = before.filter((id) => !wanted.includes(id))
  if (added.length === 0 && removed.length === 0) return
  if (removed.length > 0) await tx.named('specs.findings.contacts_delete')`delete from spec_security_contacts where org_id = ${tx.orgId} and project_id = ${projectId} and user_id = any(${uuidArray(removed)}::uuid[])`
  if (added.length > 0) {
    await tx.named('specs.findings.contacts_insert')`
      insert into spec_security_contacts (org_id, project_id, user_id, added_by, created_at)
      select ${tx.orgId}::uuid, ${projectId}::uuid, id, ${actor.userId}::uuid, ${new Date(env.now())}::timestamptz from unnest(${uuidArray(added)}::uuid[]) as id`
  }
  await audit(tx, env, actor, 'specs.security_contacts.changed', { type: 'spec_project', id: projectId }, { projectId, added, removed })
}

/** Reports and changes of who sees what run one at a time in a project: two runs report the same finding at once. */
async function lockProject(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.findings.lock')`select pg_advisory_xact_lock(hashtextextended(${`restricted_findings:${tx.orgId}:${projectId}`}, 0))`
}

const findingResource = (i: { params: { orgId: string; findingId: string } }): ResourceRef => ({ type: 'spec_security_finding', id: i.params.findingId, orgId: i.params.orgId })

function summaryJson(r: FindingRow): SecurityFindingSummary {
  return {
    id: r.id,
    projectId: r.projectId,
    title: r.title,
    kind: r.kind,
    severity: r.severity,
    state: r.state,
    workItem: r.itemId && r.itemNumber !== null ? { id: r.itemId, key: workItemKey(r.projectKey, r.itemNumber), title: r.itemTitle ?? '', status: r.itemStatus ?? '' } : null,
    reports: r.reports,
    createdAt: r.createdAt.toISOString(),
    lastReportedAt: r.lastReportedAt.toISOString(),
  }
}

async function findingJson(tx: OrgTx, findingId: string, userId: string): Promise<SecurityFinding> {
  const { row, contacts } = await requireFinding(tx, findingId, userId)
  const people = await peopleOf(tx, row, contacts)
  const project = await findLiveProject(tx, row.projectId)
  const { role, orgRole } = project ? await effectiveAccess(tx, { userId }, project) : { role: null, orgRole: null }
  const actions = role ? specsActionsOf(role, orgRole) : []
  return {
    ...summaryJson(row),
    description: row.description,
    evidence: row.evidence,
    people: people.map((p) => ({ userId: p.userId, displayName: p.displayName, via: p.via, addedAt: p.addedAt.toISOString() })),
    reportedFor: row.reportedBy ? { userId: row.reportedBy, displayName: row.reporterName } : null,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
    mayMakeWorkItem: actions.includes('workItem.write'),
    mayChange: actions.includes('document.comment'),
    someoneMayChange: people.some((p) => p.mayChange),
  }
}

// ── the agent's report ──────────────────────────────────────────────────────

export interface NewFinding {
  title: string
  description: string
  kind: SecurityFindingKind
  severity: SecurityFindingSeverity
  evidence: SecurityFindingEvidence[]
}

export type ReportOutcome = { kind: 'created' | 'repeated' | 'reopened'; findingId: string } | { kind: 'refused'; limit: 'turn' | 'hour' | 'project' }

/**
 * The agent's report of a weakness, for the person it works for (`actor`) in the answer `turnRef`. It never says to the
 * caller whether the finding was there before: the tool answers the same either way.
 */
export async function reportFinding(tx: OrgTx, env: FindingsEnv, actor: SpecsChangeActor, project: { id: string; key: string }, input: NewFinding, turnRef: string | null): Promise<ReportOutcome> {
  await lockProject(tx, project.id)
  const at = new Date(env.now())
  const text = (s: string, max: number) => [...redactSecretsInText(s).trim()].slice(0, max).join('')
  const report: NewFinding = { ...input, title: text(input.title, L.titleChars), description: text(input.description, L.descriptionChars) }
  // the newest first: of two entries somebody left double, the one people look at
  const known = await tx.named('specs.findings.known')<Pick<FindingRow, 'id' | 'title' | 'kind' | 'state' | 'evidence' | 'reports'>>`
    select id, title, kind, state, evidence, report_count as reports from restricted_findings where org_id = ${tx.orgId} and project_id = ${project.id} order by created_at desc, id desc`
  const same = known.find((k) => sameFinding(k, report))
  const contacts = await contactsOf(tx, project.id)
  if (same) {
    const reopened = same.state === 'fixed'
    await tx.named('specs.findings.repeat')`
      update restricted_findings
      set report_count = report_count + 1, last_reported_at = ${at}, updated_at = ${at}, version = version + 1,
          evidence = ${JSON.stringify(mergedEvidence(same.evidence, report.evidence, L.evidence))}::text::jsonb, state = ${reopened ? 'open' : same.state}
      where org_id = ${tx.orgId} and id = ${same.id}`
    await audit(tx, env, actor, 'specs.finding.reported', { type: 'spec_security_finding', id: same.id }, { projectId: project.id, findingId: same.id, outcome: reopened ? 'reopened' : 'repeated' })
    if (reopened) await tell(tx, env, 'specs.security_finding.reported', project, same.id, (await peopleOf(tx, { id: same.id, createdAt: at }, contacts)).map((p) => p.userId), null, `reopened:${same.reports}`)
    return { kind: reopened ? 'reopened' : 'repeated', findingId: same.id }
  }
  const [recent] = await tx.named('specs.findings.recent')<{ turn: number; hour: number }>`
    select count(*) filter (where source_ref = ${turnRef})::int as turn,
           count(*) filter (where reported_by = ${actor.userId} and created_at > ${new Date(env.now() - 3_600_000)})::int as hour
    from restricted_findings where org_id = ${tx.orgId} and project_id = ${project.id}`
  if ((recent?.turn ?? 0) >= L.perTurn) return { kind: 'refused', limit: 'turn' }
  if ((recent?.hour ?? 0) >= L.perPersonHour) return { kind: 'refused', limit: 'hour' }
  if (known.length >= L.perProject) return { kind: 'refused', limit: 'project' }
  const id = Bun.randomUUIDv7()
  await tx.named('specs.findings.insert')`
    insert into restricted_findings (id, org_id, project_id, title, description, kind, severity, evidence, reported_by, source_ref, last_reported_at, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${project.id}, ${report.title}, ${report.description}, ${report.kind}, ${report.severity}, ${JSON.stringify(report.evidence)}::text::jsonb,
            ${actor.userId}, ${turnRef}, ${at}, ${at}, ${at})`
  await addPeople(tx, id, contacts.people.slice(0, L.people).map((c) => c.userId), 'contact', null, at)
  await audit(tx, env, actor, 'specs.finding.reported', { type: 'spec_security_finding', id }, { projectId: project.id, findingId: id, outcome: 'created' })
  await tell(tx, env, 'specs.security_finding.reported', project, id, contacts.people.map((c) => c.userId), null, 'new')
  return { kind: 'created', findingId: id }
}

/** One notification each, with ids only: the text never leaves the finding's page. */
async function tell(tx: OrgTx, env: FindingsEnv, type: 'specs.security_finding.reported' | 'specs.security_finding.shared', project: { id: string; key: string }, findingId: string, recipients: string[], actorId: string | null, event: string): Promise<void> {
  if (recipients.length === 0) return
  await env.notifier.notify(tx, { type, orgId: tx.orgId, recipients, payload: { projectId: project.id, projectKey: project.key, findingId }, actorId, dedupeKey: `security_finding:${findingId}:${event}` })
}

// ── people ──────────────────────────────────────────────────────────────────

async function addPeople(tx: OrgTx, findingId: string, userIds: readonly string[], via: 'contact' | 'added', addedBy: string | null, at: Date): Promise<void> {
  await tx.named('specs.findings.people_insert')`
    insert into restricted_finding_people (org_id, finding_id, user_id, via, added_by, created_at)
    select ${tx.orgId}::uuid, ${findingId}::uuid, id, ${via}, ${addedBy}::uuid, ${at}::timestamptz from unnest(${uuidArray(userIds)}::uuid[]) as id
    on conflict (org_id, finding_id, user_id) do update set via = excluded.via, added_by = excluded.added_by, created_at = excluded.created_at`
}

/** 422 `not_org_member`, or 400 for a member of the organisation who has no role on the project. */
async function requirePersonOfProject(tx: OrgTx, projectId: string, userId: string, path: string): Promise<void> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  const { role, orgRole } = await effectiveAccess(tx, { userId }, project)
  if (!orgRole) throw new ApiError('not_org_member')
  if (!role) throw invalid(path, 'must have a role on this project')
}

/**
 * The finding for a change of `actor`, its row locked. When the caller sees it only because nobody on its list can any
 * more, the project's contacts go onto the list first, so that the change does not take it from them.
 */
async function lockFinding(tx: OrgTx, actor: SpecsChangeActor, findingId: string, at: Date) {
  const { row: seen } = await requireFinding(tx, findingId, actor.userId)
  await lockProject(tx, seen.projectId)
  await tx.named('specs.findings.row_lock')`select 1 from restricted_findings where id = ${findingId} and org_id = ${tx.orgId} for update`
  const { row, contacts } = await requireFinding(tx, findingId, actor.userId)
  const [list] = await tx.named('specs.findings.has_people')<{ ok: boolean }>`select ${seenBySomebody(tx, contacts)} as ok from restricted_findings f where f.id = ${findingId} and f.org_id = ${tx.orgId}`
  if (!list?.ok) await addPeople(tx, findingId, contacts.people.slice(0, L.people).map((c) => c.userId), 'contact', null, at)
  return { row, contacts, project: { id: row.projectId, key: row.projectKey } }
}

export async function addPerson(tx: OrgTx, env: FindingsEnv, actor: SpecsChangeActor, findingId: string, userId: string): Promise<void> {
  const at = new Date(env.now())
  const { row, contacts, project } = await lockFinding(tx, actor, findingId, at)
  await requirePersonOfProject(tx, row.projectId, userId, 'params.userId')
  const people = await peopleOf(tx, row, contacts)
  if (people.some((p) => p.userId === userId)) return
  if (people.length >= L.people) throw new ApiError('limit_reached', `At most ${L.people} people can see one finding.`, { details: { limit: 'people_per_finding', max: L.people } })
  await addPeople(tx, findingId, [userId], 'added', actor.userId, at)
  await audit(tx, env, actor, 'specs.finding.person_added', { type: 'spec_security_finding', id: findingId }, { projectId: row.projectId, findingId, userId })
  await tell(tx, env, 'specs.security_finding.shared', project, findingId, [userId], actor.userId, `shared:${userId}:${at.getTime()}`)
}

/** Takes a person off the finding's list: they cannot see it from the next request on. The last one stays (409). */
export async function removePerson(tx: OrgTx, env: FindingsEnv, actor: SpecsChangeActor, findingId: string, userId: string): Promise<void> {
  const { row, contacts } = await lockFinding(tx, actor, findingId, new Date(env.now()))
  const people = await peopleOf(tx, row, contacts)
  if (!people.some((p) => p.userId === userId)) throw new ApiError('not_found')
  if (people.length === 1) throw new ApiError('conflict', 'Somebody must be able to see the finding: add another person first.', { details: { reason: 'last_person' } })
  await tx.named('specs.findings.person_delete')`delete from restricted_finding_people where org_id = ${tx.orgId} and finding_id = ${findingId} and user_id = ${userId}`
  await audit(tx, env, actor, 'specs.finding.person_removed', { type: 'spec_security_finding', id: findingId }, { projectId: row.projectId, findingId, userId })
}

// ── changes ─────────────────────────────────────────────────────────────────

export async function updateFinding(tx: OrgTx, env: FindingsEnv, actor: SpecsChangeActor, findingId: string, body: UpdateSecurityFindingBody): Promise<void> {
  const at = new Date(env.now())
  const { row } = await lockFinding(tx, actor, findingId, at)
  if (row.version !== body.version) throw new ApiError('version_conflict', undefined, { details: { version: row.version } })
  const state = body.state ?? row.state
  const severity = body.severity ?? row.severity
  if (state === row.state && severity === row.severity) return
  await tx.named('specs.findings.update')`
    update restricted_findings set state = ${state}, severity = ${severity}, version = version + 1, updated_at = ${at} where id = ${findingId} and org_id = ${tx.orgId}`
  await audit(tx, env, actor, 'specs.finding.updated', { type: 'spec_security_finding', id: findingId }, {
    projectId: row.projectId,
    findingId,
    ...(state !== row.state ? { stateFrom: row.state, stateTo: state } : {}),
    ...(severity !== row.severity ? { severityFrom: row.severity, severityTo: severity } : {}),
  })
}

/** Text without case, marks and spacing, to find one text in another. */
const plain = (s: string): string => s.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')

/** Words as they are written between spaces, so that a path is one, without case and the marks around them. */
const wordsOf = (s: string): string[] => s.normalize('NFKC').toLowerCase().split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|(?<![^\p{L}\p{N}])[^\p{L}\p{N}]+$/gu, '')).filter(Boolean)

/** So many words in a row, taken from the finding, say what it is; the title is nothing but that. */
const TOLD_BY = { title: 3, description: 5 } as const

/** Whether the words say what the finding is: they hold its title or description, or a part of one. */
function tells(words: string, finding: { title: string; description: string }): boolean {
  const said = ` ${wordsOf(words).join(' ')} `
  return (['title', 'description'] as const).some((from) => {
    const secret = finding[from]
    if (plain(secret) !== '' && plain(words).includes(plain(secret))) return true
    const own = wordsOf(secret)
    return own.some((_, i) => i + TOLD_BY[from] <= own.length && said.includes(` ${own.slice(i, i + TOLD_BY[from]).join(' ')} `))
  })
}

/**
 * A work item for the fix, which the whole project reads: 400 when its words say what the finding is.
 * Its page links to the finding for the finding's people only (`findingOfWorkItem`). One item per finding (409).
 */
export async function makeWorkItem(tx: OrgTx, env: FindingsEnv, items: WorkItemsContext, actor: SpecsChangeActor, findingId: string, body: MakeSecurityWorkItemBody): Promise<void> {
  const at = new Date(env.now())
  const { row } = await lockFinding(tx, actor, findingId, at)
  if (row.itemId) throw new ApiError('conflict', 'This finding has a work item already.', { details: { reason: 'has_work_item' } })
  for (const [path, words] of [['body.title', body.title], ['body.purpose', body.purpose ?? '']] as const) {
    if (tells(words, row)) throw invalid(path, 'must not say what the finding is: everyone in the project reads it')
  }
  const item = await createWorkItem(tx, items, actor, row.projectId, { title: body.title, type: 'chore', ...(body.purpose?.trim() ? { description: { purpose: body.purpose.trim() } } : {}) })
  await tx.named('specs.findings.work_item')`update restricted_findings set work_item_id = ${item.id}, version = version + 1, updated_at = ${at} where id = ${findingId} and org_id = ${tx.orgId}`
  await audit(tx, env, actor, 'specs.finding.work_item_made', { type: 'spec_security_finding', id: findingId }, { projectId: row.projectId, findingId, workItemId: item.id })
}

// ── routes ──────────────────────────────────────────────────────────────────

async function listFindings(tx: OrgTx, userId: string, projectId: string, query: { limit: number; cursor?: string; state?: SecurityFindingState }) {
  const after = decodeCursor(query.cursor)
  const contacts = await contactsOf(tx, projectId)
  const rows = await tx.named('specs.findings.list')<FindingRow>`
    select ${FINDING_COLUMNS(tx)} from ${FINDING_FROM(tx)}
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and ${visibleTo(tx, userId, contacts)}
      and (${query.state ?? null}::text is null or f.state = ${query.state ?? null})
      and (${after?.us ?? null}::text is null or (f.created_at, f.id) < (to_timestamp(${after?.us ?? '0'}::bigint / 1000000.0), ${after?.id ?? projectId}::uuid))
    order by f.created_at desc, f.id desc
    limit ${query.limit + 1}`
  const items = rows.slice(0, query.limit)
  const last = items.at(-1)
  return { items, nextCursor: rows.length > items.length && last ? encodeCursor(last.createdUs, last.id) : null, contact: isContact(contacts, userId) }
}

export function findingHandlers(deps: AppDeps): Handlers<R> {
  const env = findingsEnv(deps)
  const see = { action: 'specs.project.view', orgFrom: 'params.orgId', resource: findingResource } as const
  const change = { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: findingResource } as const
  const answer = (ctx: RequestContext, tx: OrgTx, findingId: string) => findingJson(tx, findingId, actorOf(ctx).userId)
  return {
    'specs.securityContacts.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => contactsJson(orgScope(ctx).tx, params.projectId, actorOf(ctx).userId),
    },
    'specs.securityContacts.set': {
      authz: { action: 'specs.members.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await setContacts(tx, env, actorOf(ctx), params.projectId, body.userIds, body.expected)
        return contactsJson(tx, params.projectId, actorOf(ctx).userId)
      },
    },
    'specs.findings.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const { items, nextCursor, contact } = await listFindings(tx, actor.userId, params.projectId, query)
        // the titles are the findings' words, so a page of them is a view of each
        if (items.length > 0) await audit(tx, env, actor, 'specs.findings.listed', { type: 'spec_project', id: params.projectId }, { projectId: params.projectId, findingIds: items.map((i) => i.id) })
        return { items: items.map(summaryJson), nextCursor, contact }
      },
    },
    'specs.findings.get': {
      authz: see,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const finding = await answer(ctx, tx, params.findingId)
        await audit(tx, env, actorOf(ctx), 'specs.finding.viewed', { type: 'spec_security_finding', id: finding.id }, { projectId: finding.projectId, findingId: finding.id })
        return finding
      },
    },
    'specs.findings.update': {
      authz: change,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await updateFinding(tx, env, actorOf(ctx), params.findingId, body)
        return answer(ctx, tx, params.findingId)
      },
    },
    'specs.findings.addPerson': {
      authz: change,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await addPerson(tx, env, actorOf(ctx), params.findingId, params.userId.toLowerCase())
        return answer(ctx, tx, params.findingId)
      },
    },
    'specs.findings.removePerson': {
      authz: change,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await removePerson(orgScope(ctx).tx, env, actorOf(ctx), params.findingId, params.userId.toLowerCase())
        return undefined
      },
    },
    'specs.findings.makeWorkItem': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: findingResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await makeWorkItem(tx, env, workItemsContext(deps, ctx), actorOf(ctx), params.findingId, body)
        return answer(ctx, tx, params.findingId)
      },
    },
  }
}
