/**
 * The lists of `needsAttention` on a project's home (ACC-3, project-home.ts says what each one holds): one query each on the existing
 * tables, with its count and its first `PROJECT_HOME_LIMITS.items` entries. The merged list "Waits for you" (SHL-3, home-waits/) has
 * the same things in another order: what is worked out here in the program, and not in a query, it takes whole.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { DEMAND_LIMITS, PROJECT_HOME_LIMITS, type ApprovalPolicy, type ProjectHome, type ProjectHomeApproval, type ProjectHomeContractClause, type ProjectHomeQuestionSet } from '@nexgile/platform-client'
import { currentPhase, parseWorkflowState } from '@nexgile/spec-model/flows'
import type { Logger } from '../observability/logger.ts'
import { roleMayUseRiskySettings } from '../automations/authz.ts'
import { policyOf } from './approval-policy.ts'
import { approvedTextChanged, deputyMayApprovePhase, roleMayApprovePhase } from './approvals.ts'
import { effectiveRole, readOnlyRow, type SpecsProjectRef, type SpecsRole } from './authz.ts'
import { deliveriesOf, NOT_STARTED } from './demands/delivery.ts'
import { standsInFor, type DeputiesAt } from './deputies/store.ts'
import { mineJson } from './expert-interviews/read.ts'
import { queueOf } from './rule-checks/store.ts'
import { waitingThreads } from './waiting-threads.ts'
import { ofToday } from './past-work/today.ts'

const ITEMS = PROJECT_HOME_LIMITS.items

/** What a document of an entry carries for its link (the same as an Ask the agent change's document). */
export const DOCUMENT_COLUMNS = (tx: OrgTx) => tx.fragment`
  d.id as "documentId", d.spec_id as "specId", s.slug as "specSlug", left(s.title, 200) as "specName", d.kind, d.name, left(d.title, 200) as title`

export interface HomeList<T> {
  count: number
  items: T[]
}
/** A list with nothing in it. */
export const EMPTY = { count: 0, items: [] }

/**
 * The list, or an empty one when it cannot be read; whatever else the transaction reads is there.
 *
 * The savepoint is not released: the next one of its name takes its place, the transaction only reads, and one question less for each
 * part of the home is a fifth of all that it asks (home-stages.ts and home-waits/read.ts do the same).
 */
export async function orEmpty<T>(logger: Pick<Logger, 'warn'>, tx: OrgTx, read: () => Promise<HomeList<T>>): Promise<HomeList<T>> {
  await tx.named('specs.home.list_begin')`savepoint home_list`
  try {
    return await read()
  } catch (err) {
    await tx.named('specs.home.list_undo')`rollback to savepoint home_list`
    logger.warn('A list of the project home could not be read', { event: 'specs.home.list_failed', err })
    return EMPTY
  }
}

interface Counted {
  total: number
}

function listOf<T extends Counted>(rows: T[]): { count: number; items: Array<Omit<T, 'total'>> } {
  return { count: rows[0]?.total ?? 0, items: rows.slice(0, ITEMS).map(({ total: _total, ...rest }) => rest) }
}

export const iso = (d: Date | string) => new Date(d).toISOString()

interface ApprovalRow {
  requestId: string
  specId: string
  specSlug: string
  specName: string
  phase: ProjectHome['needsAttention']['approvals']['items'][number]['phase']
  documentId: string
  requestedAt: Date
  requestedByName: string | null
  approvalPolicy: unknown
  approvalSteps: unknown
  workflow: unknown
}

/**
 * Open review requests naming the person, newest per spec and phase, that they may and did not yet approve; and those of
 * the people they stand in for (SGN-8).
 */
export async function openApprovals(tx: OrgTx, project: SpecsProjectRef, userId: string, role: SpecsRole, deputies: DeputiesAt = null): Promise<ProjectHomeApproval[]> {
  const open = await requestsTo(tx, project.id, userId, userId, (policy, phase) => roleMayApprovePhase(policy, phase, userId, role))
  for (const p of await standsInFor(tx, userId, project.id, deputies)) {
    const person = { userId: p.userId, role: await effectiveRole(tx, p, project) }
    const theirs = await requestsTo(tx, project.id, p.userId, userId, (policy, phase) => deputyMayApprovePhase(policy, phase, person, role))
    open.push(...theirs.filter((r) => !open.some((o) => o.specId === r.specId && o.phase === r.phase)).map((r) => ({ ...r, standsInFor: { userId: p.userId, displayName: p.displayName } })))
  }
  return open.sort((a, b) => (a.requestedAt === b.requestedAt ? 0 : a.requestedAt < b.requestedAt ? 1 : -1))
}

export async function approvalsFor(tx: OrgTx, project: SpecsProjectRef, userId: string, role: SpecsRole, deputies: DeputiesAt = null): Promise<ProjectHome['needsAttention']['approvals']> {
  const open = await openApprovals(tx, project, userId, role, deputies)
  return { count: open.length, items: open.slice(0, ITEMS) }
}

/** The open requests to `userId` that `approverId`, the same person or their deputy, can answer with an approval. */
async function requestsTo(tx: OrgTx, projectId: string, userId: string, approverId: string, mayApprove: (policy: ApprovalPolicy, phase: ApprovalRow['phase']) => boolean): Promise<ProjectHomeApproval[]> {
  const rows = await tx.named('specs.home.approvals')<ApprovalRow>`
    select * from (
      select distinct on (r.spec_id, r.phase)
        r.id as "requestId", r.spec_id as "specId", s.slug as "specSlug", left(s.title, 200) as "specName", r.phase, d.id as "documentId",
        r.created_at as "requestedAt", left(u.display_name, 200) as "requestedByName", s.approval_policy as "approvalPolicy", s.approval_steps as "approvalSteps", s.workflow
      from spec_review_requests r
      join specs s on s.org_id = r.org_id and s.id = r.spec_id and s.deleted_at is null
      join spec_documents d on d.org_id = r.org_id and d.spec_id = r.spec_id and d.kind = r.phase and d.deleted_at is null
      left join users u on u.id = r.requested_by
      where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.closed_at is null and ${userId}::uuid = any(r.requested_of)
        and not exists (
          select 1 from spec_phase_approvals a
          where a.org_id = r.org_id and a.spec_id = r.spec_id and a.phase = r.phase and a.withdrawn_at is null
            and (a.changed_told_at is null or not ${approvedTextChanged(tx)})
            and (a.user_id in (${userId}::uuid, ${approverId}::uuid) or a.for_user_id in (${userId}::uuid, ${approverId}::uuid)))
      order by r.spec_id, r.phase, r.created_at desc
    ) newest
    order by "requestedAt" desc, "requestId" desc`
  const open = rows.filter((r) => {
    const workflow = parseWorkflowState(r.workflow)
    return workflow !== null && currentPhase(workflow) === r.phase && mayApprove(policyOf(r.approvalPolicy, r.approvalSteps), r.phase)
  })
  return open.map((r) => ({
    requestId: r.requestId,
    specId: r.specId,
    specSlug: r.specSlug,
    specName: r.specName,
    phase: r.phase,
    documentId: r.documentId,
    requestedAt: iso(r.requestedAt),
    requestedByName: r.requestedByName,
  }))
}

type SuggestionsRow = Omit<ProjectHome['needsAttention']['suggestions']['items'][number], 'latestAt'> & Counted & { latestAt: Date }

/**
 * Which pending suggestions (`g`) wait for this person: those of other people, and what an agent or a program wrote in the person's name.
 * Nobody is asked about words that they wrote themselves.
 */
export const suggestedTo = (tx: OrgTx, userId: string): SqlFragment => tx.fragment`(g.author_user_id is distinct from ${userId}::uuid or g.source <> 'person')`

/** Documents with pending suggestions that wait for the person, the newest first. */
export async function suggestionsFor(tx: OrgTx, projectId: string, userId: string): Promise<ProjectHome['needsAttention']['suggestions']> {
  const rows = await tx.named('specs.home.suggestions')<SuggestionsRow>`
    select ${DOCUMENT_COLUMNS(tx)}, count(*)::int as pending, max(g.created_at) as "latestAt", count(*) over ()::int as total
    from spec_suggestions g
    join spec_documents d on d.org_id = g.org_id and d.id = g.document_id and d.deleted_at is null
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where g.org_id = ${tx.orgId} and g.project_id = ${projectId} and g.status = 'pending'
      and ${suggestedTo(tx, userId)} and (d.spec_id is null or s.deleted_at is null)
    group by d.id, s.id
    order by max(g.created_at) desc, d.id
    limit ${ITEMS}`
  const list = listOf(rows)
  return { count: list.count, items: list.items.map((r) => ({ ...r, latestAt: iso(r.latestAt) })) }
}

type CommentsRow = Omit<ProjectHome['needsAttention']['comments']['items'][number], 'latestAt'> & Counted & { latestAt: Date }

/**
 * Documents with open threads that wait for the person (`waitingThreads`): someone else wrote since they last opened it or last wrote
 * in it; the link opens the thread with the newest such comment.
 */
export async function commentsFor(tx: OrgTx, projectId: string, userId: string): Promise<ProjectHome['needsAttention']['comments']> {
  const rows = await tx.named('specs.home.comments')<CommentsRow>`
    with unseen as (${waitingThreads(tx, projectId, userId)})
    select ${DOCUMENT_COLUMNS(tx)}, count(*)::int as threads, (array_agg(u.thread_id order by u.latest desc, u.thread_id))[1] as "threadId",
      max(u.latest) as "latestAt", count(*) over ()::int as total
    from unseen u
    join spec_documents d on d.org_id = ${tx.orgId} and d.id = u.document_id and d.deleted_at is null
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.spec_id is null or s.deleted_at is null
    group by d.id, s.id
    order by max(u.latest) desc, d.id
    limit ${ITEMS}`
  const list = listOf(rows)
  return { count: list.count, items: list.items.map((r) => ({ ...r, latestAt: iso(r.latestAt) })) }
}

type ProposalRow = Omit<ProjectHome['needsAttention']['statusProposals']['items'][number], 'createdAt'> & Counted & { createdAt: Date }

/**
 * The open proposals `p` of a project that a person can still accept or reject. One whose work item changed after the check is out of date
 * and offers neither, and of two checks that found the same item only the newer one asks.
 */
export const proposalsToDecide = (tx: OrgTx, projectId: string) => tx.fragment`
  work_item_status_proposals p
  join agent_jobs j on j.org_id = p.org_id and j.id = p.job_id and j.project_id = ${projectId}
  join work_items w on w.org_id = p.org_id and w.id = p.work_item_id and w.project_id = ${projectId} and w.version = p.item_version
  join spec_projects sp on sp.org_id = w.org_id and sp.id = w.project_id
  where p.org_id = ${tx.orgId} and p.state = 'open' and not exists (
    select 1 from work_item_status_proposals n
    where n.org_id = p.org_id and n.work_item_id = p.work_item_id and n.state = 'open' and n.item_version = p.item_version and (n.created_at, n.id) > (p.created_at, p.id))`

/** Open status proposals of the project's agent jobs, the newest first. */
export async function statusProposalsFor(tx: OrgTx, projectId: string): Promise<ProjectHome['needsAttention']['statusProposals']> {
  const rows = await tx.named('specs.home.status_proposals')<ProposalRow>`
    select p.id as "proposalId", p.job_id as "jobId", w.id as "workItemId", sp.key || '-' || w.number::text as key, w.title, p.verdict,
      p.created_at as "createdAt", count(*) over ()::int as total
    from ${proposalsToDecide(tx, projectId)}
    order by p.created_at desc, p.id
    limit ${ITEMS}`
  const list = listOf(rows)
  return { count: list.count, items: list.items.map((r) => ({ ...r, createdAt: iso(r.createdAt) })) }
}

type BlockedRow = Omit<ProjectHome['needsAttention']['blockedItems']['items'][number], 'updatedAt'> & Counted & { updatedAt: Date }

/** The person's blocked work items, the most recently changed first. */
export async function blockedItemsFor(tx: OrgTx, projectId: string, userId: string): Promise<ProjectHome['needsAttention']['blockedItems']> {
  const rows = await tx.named('specs.home.blocked_items')<BlockedRow>`
    select w.id as "workItemId", sp.key || '-' || w.number::text as key, w.title, coalesce(w.blocked_reason, '') as "blockedReason",
      w.updated_at as "updatedAt", count(*) over ()::int as total
    from work_items w
    join spec_projects sp on sp.org_id = w.org_id and sp.id = w.project_id
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.assignee_user_id = ${userId}::uuid and w.status = 'blocked' and ${ofToday(tx)}
      and (w.spec_id is null or not exists (select 1 from specs s where s.org_id = w.org_id and s.id = w.spec_id and s.deleted_at is not null))
    order by w.updated_at desc, w.number desc
    limit ${ITEMS}`
  const list = listOf(rows)
  return { count: list.count, items: list.items.map((r) => ({ ...r, updatedAt: iso(r.updatedAt) })) }
}

/** IMP-5: the open urgent fixes whose spec was owed before `today`, the longest overdue first. */
export async function urgentFixesFor(tx: OrgTx, projectId: string, today: string): Promise<ProjectHome['needsAttention']['urgentFixes']> {
  const rows = await tx.named('specs.home.urgent_fixes')<ProjectHome['needsAttention']['urgentFixes']['items'][number] & Counted>`
    select f.id as "fixId", f.body as text, case when w.id is null then null else sp.key || '-' || w.number::text end as "workItemKey", left(u.display_name, 200) as "ownerName",
      f.due_on::text as "dueOn", count(*) over ()::int as total
    from urgent_fixes f
    join spec_projects sp on sp.org_id = f.org_id and sp.id = f.project_id
    left join work_items w on w.org_id = f.org_id and w.id = f.work_item_id
    left join users u on u.id = f.owner_user_id
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.state = 'open' and f.due_on < ${today}::date
    order by f.due_on, f.recorded_at, f.id
    limit ${ITEMS}`
  return listOf(rows)
}

/** RUL-3: the rules that wait for the person, as one entry: they are answered one after the other on one page. */
export async function ruleChecksFor(tx: OrgTx, projectId: string, userId: string): Promise<ProjectHome['needsAttention']['ruleChecks']> {
  const queue = await queueOf(tx, projectId, userId)
  return queue ? { count: 1, items: [{ waiting: queue.waiting, sentAt: iso(queue.sentAt), sentByName: queue.sentByName }] } : EMPTY
}

/** RUL-5: the questions that wait for the person, or what was made of their answers, as one entry. */
export async function expertQuestionsFor(tx: OrgTx, projectId: string, userId: string): Promise<ProjectHome['needsAttention']['expertQuestions']> {
  const { from, questions, statements } = await mineJson(tx, projectId, userId)
  if (!from || questions.length + statements.length === 0) return EMPTY
  return { count: 1, items: [{ waiting: questions.length, toRead: statements.length, sentAt: from.at, sentByName: from.person?.name ?? null }] }
}

export async function restrictedTextsFor(tx: OrgTx, projectId: string, userId: string, now: Date): Promise<ProjectHome['needsAttention']['restrictedTexts']> {
  const [row] = await tx.named('specs.home.restricted_texts')<{ waiting: number; latestAt: Date | null }>`
    select count(*)::int as waiting, max(created_at) as "latestAt" from spec_held_texts
    where org_id = ${tx.orgId} and person_id = ${userId} and project_id = ${projectId} and state in ('waiting', 'sending') and expires_at > ${now}`
  return row?.latestAt ? { count: 1, items: [{ waiting: row.waiting, latestAt: iso(row.latestAt) }] } : EMPTY
}

type AutomationCallRow = Omit<ProjectHome['needsAttention']['automationCalls']['items'][number], 'createdAt' | 'expiresAt'> & Counted & { createdAt: Date; expiresAt: Date }

/** The calls `c` of the runs `r` of the project's automations `a` whose decision is this person's: every one for its Admins and Owners, else those of runs that run as them. */
export const callsOf = (tx: OrgTx, projectId: string, who: { userId: string; role: SpecsRole }): SqlFragment => tx.fragment`
  automation_pending_calls c
    join automation_runs r on r.org_id = c.org_id and r.id = c.run_id
    join automations a on a.org_id = r.org_id and a.id = r.automation_id
  where c.org_id = ${tx.orgId} and a.project_id = ${projectId} and (${roleMayUseRiskySettings(who.role)}::boolean or r.effective_permissions->>'runAsUserId' = ${who.userId})`

/** AUTO-3: those of them that wait. */
export const callsToDecide = (tx: OrgTx, projectId: string, who: { userId: string; role: SpecsRole; now: Date }): SqlFragment =>
  tx.fragment`${callsOf(tx, projectId, who)} and c.status = 'pending' and c.expires_at > ${who.now}`

export async function automationCallsFor(tx: OrgTx, projectId: string, userId: string, role: SpecsRole, now: Date): Promise<ProjectHome['needsAttention']['automationCalls']> {
  const rows = await tx.named('specs.home.automation_calls')<AutomationCallRow>`
    select c.id as "callId", c.run_id as "runId", a.id as "automationId", left(a.name, 200) as "automationName", left(c.tool, 64) as tool,
      r.test, c.created_at as "createdAt", c.expires_at as "expiresAt", count(*) over ()::int as total
    from ${callsToDecide(tx, projectId, { userId, role, now })}
    order by c.created_at desc, c.id desc
    limit ${ITEMS}`
  const list = listOf(rows)
  return { count: list.count, items: list.items.map((r) => ({ ...r, createdAt: iso(r.createdAt), expiresAt: iso(r.expiresAt) })) }
}

/** SCP-2: clauses of a contract that `userId` answers for, due soon (or before `today`) and with work still to do. */
export async function clausesToDeliver(tx: OrgTx, projectId: string, userId: string, today: string): Promise<ProjectHomeContractClause[]> {
  const rows = await tx.named('specs.home.contract_clauses')<Omit<ProjectHomeContractClause, 'delivery'>>`
    select d.id as "demandId", l.id as "listId", l.name as "listName", d.number, coalesce(d.deliverable, left(d.body, 300)) as text, a.due_on::text as "dueOn"
    from demand_answers a
    join demands d on d.org_id = a.org_id and d.id = a.demand_id and d.status = 'listed'
    join demand_lists l on l.org_id = d.org_id and l.id = d.list_id and l.kind = 'contract'
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.owner_user_id = ${userId}::uuid and a.accepted_on is null and a.state not in ('refused', 'not_a_demand')
      and a.due_on <= ${today}::date + ${DEMAND_LIMITS.dueSoonDays}::int
    order by a.due_on, l.id, d.position, d.id`
  const work = await deliveriesOf(tx, projectId, rows.map((r) => r.demandId))
  return rows.flatMap((r) => {
    const { state } = work.get(r.demandId) ?? NOT_STARTED
    return state === 'done' ? [] : [{ ...r, delivery: state }]
  })
}

export async function contractClausesFor(tx: OrgTx, projectId: string, userId: string, today: string): Promise<ProjectHome['needsAttention']['contractClauses']> {
  const open = await clausesToDeliver(tx, projectId, userId, today)
  return { count: open.length, items: open.slice(0, ITEMS) }
}

/** SCP-6: open sets of questions of the project that wait for answers of `userId`; none while it can only be read (RPL-9), for nobody answers then. */
export async function questionSetsFor(tx: OrgTx, projectId: string, userId: string): Promise<ProjectHome['needsAttention']['questionSets']> {
  const rows = await tx.named('specs.home.question_sets')<ProjectHomeQuestionSet & Counted>`
    select s.id as "setId", s.title, count(*)::int as waiting, s.due_on::text as "dueOn", count(*) over ()::int as total
    from question_set_people p
    join question_sets s on s.org_id = p.org_id and s.id = p.set_id and s.state = 'open'
    join spec_projects pr on pr.org_id = s.org_id and pr.id = s.project_id and not ${readOnlyRow(tx, tx.fragment`pr`)}
    join question_asks a on a.org_id = p.org_id and a.person_id = p.id and a.state = 'waiting'
    where p.org_id = ${tx.orgId} and p.user_id = ${userId}::uuid and p.ended_at is null and s.project_id = ${projectId}
    group by s.id, s.title, s.due_on
    order by s.due_on, s.id
    limit ${ITEMS}`
  return listOf(rows)
}
