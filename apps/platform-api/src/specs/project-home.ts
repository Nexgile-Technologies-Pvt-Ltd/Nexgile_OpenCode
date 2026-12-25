/**
 * The project home (ACC-3 step 1 and 2): `GET /api/v1/orgs/:orgId/spec-projects/:projectId/home`
 * (`specs.projects.home`, `specs.project.view`, session only). One answer with
 * - `needsAttention`: lists, each one query on the existing tables with the person's rights on the project
 *   applied (their effective role and organisation role, as `allowedSpecsActions` gives them), each its count and its
 *   first `PROJECT_HOME_LIMITS.items` entries, newest first:
 *   - `approvals`: open review requests (SPC-07) that name the person, one per spec and phase, while the phase is the
 *     spec's current one, the person may still approve it (the spec's policy with their role now) and has no open
 *     approval of it: it leaves the list when they approve, and when the phase is approved or reopened;
 *   - `suggestions` (people with `suggestion.decide`): documents with pending suggestions of other people (SPC-04);
 *   - `comments`: documents with open comment threads the person started, wrote in or was mentioned in, where someone
 *     else wrote since they last opened the thread (SPC-05's unread mark) or last wrote in it (a reply through the API
 *     or the agent opens nothing, and a deleted reply of theirs was still written after what they read);
 *   - `statusProposals` (people with `workItem.write`): open proposals of **Check against code** (SAG-08);
 *   - `blockedItems`: the person's work items with the status Blocked (SPC-10);
 *   - `automationCalls` (AUTO-3): calls of the project's automations that wait for a person (a Confirm tool, AUTO-1.2)
 *     and have not expired, for the people who may decide them (`mayDecide`): the run's run-as person, and the
 *     project's Admins and Owners. A call leaves the list once it is approved, rejected, expired or closed with its run;
 *   - `urgentFixes` (IMP-5, people with `workItem.write`, while `specs.urgent_fixes` is on): open urgent fixes whose
 *     spec was owed before today (UTC), the longest overdue first;
 *   - `ruleChecks` (RUL-3, people with `document.suggest`, while `specs.rule_checks` is on): one entry for the rules
 *     that wait for the person's word, with how many;
 *   - `contractClauses` (SCP-2, while `specs.contract_scope` is on): clauses of the project's contracts that the person
 *     answers for, due within `DEMAND_LIMITS.dueSoonDays` days or overdue, whose work is not done; the earliest first;
 *   - `questionSets` (SCP-6, while `specs.question_sets` is on): open sets of questions of this project that ask the
 *     person, with how many wait for them, the first last day first;
 *   - `restrictedTexts` (TRC-9): one entry for the texts from restricted sources that wait for the person's answer.
 * - `prompts`: the prompt chips that apply (`PROJECT_HOME_PROMPTS`, in that order), each only for people with the
 *   right to act on it: `write_product_overview` (`document.edit`: no product or steering document holds text of its
 *   own, `hasOwnText` against the starter set), `first_spec` (`spec.create`: no live spec), `connect_repository`
 *   (`repositories.manage`: none connected), `items_without_phase` (`workItem.write`: the project has phases and an
 *   open item is in none), `requirements_without_design` (`document.edit`: of the 20 newest specs whose requirements or
 *   bug report are approved and whose design is not, one has a design with no text of its own) and
 *   `uncovered_criteria` (`document.edit`: of the 5 newest specs with tasks, one has criteria no task names, from
 *   SPC-08's cached checks run; a run that cannot be had leaves the chip out).
 * - `checklist` (ACC-4, people with `spec.create`; empty for others): the five getting-started steps, each from the
 *   project's state now, in one query of `exists` tests: `knowledge` (a project knowledge file or note processing or
 *   ready, or a new version uploading over one), `repository` (one connected), `work_items` (one exists), `coding_agent`
 *   (a successful `mcp.tool_called` audit event of another client than the product's own agent, whose project is this one, from 0349's partial index) and
 *   `first_feature` (a live spec's requirements or bug report approved, or GRN-1's Get started run at `done`); when
 *   neither holds, of the 20 newest live specs one whose requirements or bug report hold no template placeholder and a
 *   line of their own beyond the starter text (built-in, with the project's writing standard, or the project's
 *   template). A run of a product that is partly built and partly new ends once its areas are answered, with no feature
 *   written, so it does not count.
 * - `areas` (RPL-4, people with `document.suggest`, while `specs.agent_workflows` is on): the next step of each area of
 *   such a product (area-steps.ts); null when Get started asked about none.
 *
 * - `rules` (RUL-2, while `specs.rule_certainty` is on): how many rules the project's features have, and how many of
 *   them were read in the code, concluded or confirmed; null while nobody said any of this.
 * - `sources` (TRC-7, while `specs.source_coverage` is on): how many requirements the project's specs have, and how many
 *   of them have a source (source-coverage.ts); null while there is no requirement.
 *
 * But for the rows of a feature's rules, which are read up to its text when they are behind it, nothing is written, stored or logged beyond the request line: the answer holds ids, keys, titles and counts the
 * person may already read on the project's pages (a work item's block reason too). No new table: what the person
 * opened last is kept by their browser (step 3).
 */
import type { OrgTx } from '@nexgile/db'
import { DEMAND_LIMITS, PROJECT_HOME_LIMITS, type ApprovalPolicy, type ProjectHome, type ProjectHomeApproval, type ProjectHomeContractClause, type ProjectHomePrompt, type ProjectHomeQuestionSet, type SPECS_HOME_ROUTES } from '@nexgile/platform-client'
import { buildBugfixDesignTemplate } from '@nexgile/spec-model/bugfix'
import { buildDesignTemplate, currentPhase, parseWorkflowState } from '@nexgile/spec-model/flows'
import { findTemplatePlaceholders } from '@nexgile/spec-model/placeholders'
import { STARTER_PROJECT_DOCS } from '@nexgile/spec-model/project-docs'
import { SPEC_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { buildStarterDocument, SPEC_STARTERS } from '@nexgile/spec-model/starter-documents'
import { specTemplateType } from '@nexgile/spec-model/templates'
import { hasOwnText, starterLines } from '@nexgile/spec-model/starter-text'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { codingAgentWorkedOn } from '../audit/recorded.ts'
import { roleMayUseRiskySettings } from '../automations/authz.ts'
import { policyOf } from './approval-policy.ts'
import { approvedTextChanged, deputyMayApprovePhase, roleMayApprovePhase } from './approvals.ts'
import { allowedSpecsActions, effectiveRole, findLiveProject, type SpecsAction, type SpecsProjectRef, type SpecsRole } from './authz.ts'
import { databaseCopySql } from './code-imports/kinds.ts'
import { deputiesNow, standsInFor, type DeputiesAt } from './deputies/store.ts'
import { readSpecTraceability } from './checks/handlers.ts'
import { deliveriesOf, NOT_STARTED } from './demands/delivery.ts'
import { contractScopeOn } from './demands/handlers.ts'
import { areaStepHandlers, areaStepsFor, AREAS_FLAG } from './area-steps.ts'
import { markedRules } from './feature-rules.ts'
import { actorOf, projectResource, READS } from './http.ts'
import { RULE_CERTAINTY_FLAG } from './rule-certainty.ts'
import { expertInterviewsOn } from './expert-interviews/env.ts'
import { mineJson } from './expert-interviews/read.ts'
import { questionSetsOn } from './question-sets/flag.ts'
import { ruleChecksOn } from './rule-checks/service.ts'
import { queueOf } from './rule-checks/store.ts'
import { coverageOn, sourceCounts } from './source-coverage.ts'
import { projectTemplateTexts, projectWritingStandard } from './templates.ts'
import { dayOf, URGENT_FIXES_FLAG } from './urgent-fixes/store.ts'

const ITEMS = PROJECT_HOME_LIMITS.items

/** The lines of the starter product and steering documents: none of them is a team's own text. */
const PRODUCT_STARTER_LINES = starterLines(STARTER_PROJECT_DOCS.map((d) => d.markdown))

/** What a document of an entry carries for its link (the same as an Ask the agent change's document). */
const DOCUMENT_COLUMNS = (tx: OrgTx) => tx.fragment`
  d.id as "documentId", d.spec_id as "specId", s.slug as "specSlug", left(s.title, 200) as "specName", d.kind, d.name, left(d.title, 200) as title`

interface Counted {
  total: number
}

function listOf<T extends Counted>(rows: T[]): { count: number; items: Array<Omit<T, 'total'>> } {
  return { count: rows[0]?.total ?? 0, items: rows.slice(0, ITEMS).map(({ total: _total, ...rest }) => rest) }
}

const iso = (d: Date | string) => new Date(d).toISOString()

// ---- needs attention ----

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
export async function approvalsFor(tx: OrgTx, project: SpecsProjectRef, userId: string, role: SpecsRole, deputies: DeputiesAt = null): Promise<ProjectHome['needsAttention']['approvals']> {
  const open = await requestsTo(tx, project.id, userId, userId, (policy, phase) => roleMayApprovePhase(policy, phase, userId, role))
  for (const p of await standsInFor(tx, userId, project.id, deputies)) {
    const person = { userId: p.userId, role: await effectiveRole(tx, p, project) }
    const theirs = await requestsTo(tx, project.id, p.userId, userId, (policy, phase) => deputyMayApprovePhase(policy, phase, person, role))
    open.push(...theirs.filter((r) => !open.some((o) => o.specId === r.specId && o.phase === r.phase)).map((r) => ({ ...r, standsInFor: { userId: p.userId, displayName: p.displayName } })))
  }
  open.sort((a, b) => (a.requestedAt === b.requestedAt ? 0 : a.requestedAt < b.requestedAt ? 1 : -1))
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

/** Documents with pending suggestions of other people, the newest first. */
export async function suggestionsFor(tx: OrgTx, projectId: string, userId: string): Promise<ProjectHome['needsAttention']['suggestions']> {
  const rows = await tx.named('specs.home.suggestions')<SuggestionsRow>`
    select ${DOCUMENT_COLUMNS(tx)}, count(*)::int as pending, max(g.created_at) as "latestAt", count(*) over ()::int as total
    from spec_suggestions g
    join spec_documents d on d.org_id = g.org_id and d.id = g.document_id and d.deleted_at is null
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where g.org_id = ${tx.orgId} and g.project_id = ${projectId} and g.status = 'pending'
      and g.author_user_id is distinct from ${userId}::uuid and (d.spec_id is null or s.deleted_at is null)
    group by d.id, s.id
    order by max(g.created_at) desc, d.id
    limit ${ITEMS}`
  const list = listOf(rows)
  return { count: list.count, items: list.items.map((r) => ({ ...r, latestAt: iso(r.latestAt) })) }
}

type CommentsRow = Omit<ProjectHome['needsAttention']['comments']['items'][number], 'latestAt'> & Counted & { latestAt: Date }

/**
 * Documents with open threads of the person's (they started it, wrote in it or were mentioned in it) where someone
 * else wrote since they last opened it or last wrote in it; the link opens the thread with the newest such comment.
 */
export async function commentsFor(tx: OrgTx, projectId: string, userId: string): Promise<ProjectHome['needsAttention']['comments']> {
  const rows = await tx.named('specs.home.comments')<CommentsRow>`
    with unseen as (
      select t.id as thread_id, t.document_id, max(c.created_at) as latest
      from spec_comment_threads t
      join spec_comments c on c.org_id = t.org_id and c.thread_id = t.id and c.deleted_at is null and c.author_user_id is distinct from ${userId}::uuid
      left join spec_comment_reads r on r.org_id = t.org_id and r.thread_id = t.id and r.user_id = ${userId}::uuid
      left join lateral (
        select max(m.created_at) as at from spec_comments m
        where m.org_id = t.org_id and m.thread_id = t.id and m.author_user_id = ${userId}::uuid
      ) wrote on true
      where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.status = 'open'
        and c.created_at > greatest(r.last_read_at, wrote.at, '-infinity'::timestamptz)
        and (t.created_by = ${userId}::uuid or exists (
          select 1 from spec_comments mine
          where mine.org_id = t.org_id and mine.thread_id = t.id and (mine.author_user_id = ${userId}::uuid or ${userId}::uuid = any(mine.mentions))))
      group by t.id, t.document_id
    )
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

/** Open status proposals of the project's agent jobs, the newest first. */
export async function statusProposalsFor(tx: OrgTx, projectId: string): Promise<ProjectHome['needsAttention']['statusProposals']> {
  const rows = await tx.named('specs.home.status_proposals')<ProposalRow>`
    select p.id as "proposalId", p.job_id as "jobId", w.id as "workItemId", sp.key || '-' || w.number::text as key, w.title, p.verdict,
      p.created_at as "createdAt", count(*) over ()::int as total
    from work_item_status_proposals p
    join agent_jobs j on j.org_id = p.org_id and j.id = p.job_id
    join work_items w on w.org_id = p.org_id and w.id = p.work_item_id
    join spec_projects sp on sp.org_id = w.org_id and sp.id = w.project_id
    where p.org_id = ${tx.orgId} and j.project_id = ${projectId} and w.project_id = ${projectId} and p.state = 'open'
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
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.assignee_user_id = ${userId}::uuid and w.status = 'blocked'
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

/**
 * AUTO-3: the calls of the project's automations that wait for a decision this person may make (an Admin or Owner of
 * the project: every one; anyone else: those of runs that run as them), the newest first.
 */
export async function automationCallsFor(tx: OrgTx, projectId: string, userId: string, role: SpecsRole, now: Date): Promise<ProjectHome['needsAttention']['automationCalls']> {
  const everyRun = roleMayUseRiskySettings(role)
  const rows = await tx.named('specs.home.automation_calls')<AutomationCallRow>`
    select c.id as "callId", c.run_id as "runId", a.id as "automationId", left(a.name, 200) as "automationName", left(c.tool, 64) as tool,
      r.test, c.created_at as "createdAt", c.expires_at as "expiresAt", count(*) over ()::int as total
    from automation_pending_calls c
    join automation_runs r on r.org_id = c.org_id and r.id = c.run_id
    join automations a on a.org_id = r.org_id and a.id = r.automation_id
    where c.org_id = ${tx.orgId} and a.project_id = ${projectId} and c.status = 'pending' and c.expires_at > ${now}
      and (${everyRun}::boolean or r.effective_permissions->>'runAsUserId' = ${userId})
    order by c.created_at desc, c.id desc
    limit ${ITEMS}`
  const list = listOf(rows)
  return { count: list.count, items: list.items.map((r) => ({ ...r, createdAt: iso(r.createdAt), expiresAt: iso(r.expiresAt) })) }
}

/** SCP-2: clauses of a contract that `userId` answers for, due soon (or before `today`) and with work still to do. */
export async function contractClausesFor(tx: OrgTx, projectId: string, userId: string, today: string): Promise<ProjectHome['needsAttention']['contractClauses']> {
  const rows = await tx.named('specs.home.contract_clauses')<Omit<ProjectHomeContractClause, 'delivery'>>`
    select d.id as "demandId", l.id as "listId", l.name as "listName", d.number, coalesce(d.deliverable, left(d.body, 300)) as text, a.due_on::text as "dueOn"
    from demand_answers a
    join demands d on d.org_id = a.org_id and d.id = a.demand_id and d.status = 'listed'
    join demand_lists l on l.org_id = d.org_id and l.id = d.list_id and l.kind = 'contract'
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.owner_user_id = ${userId}::uuid and a.accepted_on is null and a.state not in ('refused', 'not_a_demand')
      and a.due_on <= ${today}::date + ${DEMAND_LIMITS.dueSoonDays}::int
    order by a.due_on, l.id, d.position, d.id`
  const work = await deliveriesOf(tx, projectId, rows.map((r) => r.demandId))
  const open = rows.flatMap((r) => {
    const { state } = work.get(r.demandId) ?? NOT_STARTED
    return state === 'done' ? [] : [{ ...r, delivery: state }]
  })
  return { count: open.length, items: open.slice(0, ITEMS) }
}

/** SCP-6: open sets of questions of the project that wait for answers of `userId`. */
export async function questionSetsFor(tx: OrgTx, projectId: string, userId: string): Promise<ProjectHome['needsAttention']['questionSets']> {
  const rows = await tx.named('specs.home.question_sets')<ProjectHomeQuestionSet & Counted>`
    select s.id as "setId", s.title, count(*)::int as waiting, s.due_on::text as "dueOn", count(*) over ()::int as total
    from question_set_people p
    join question_sets s on s.org_id = p.org_id and s.id = p.set_id and s.state = 'open'
    join question_asks a on a.org_id = p.org_id and a.person_id = p.id and a.state = 'waiting'
    where p.org_id = ${tx.orgId} and p.user_id = ${userId}::uuid and p.ended_at is null and s.project_id = ${projectId}
    group by s.id, s.title, s.due_on
    order by s.due_on, s.id
    limit ${ITEMS}`
  return listOf(rows)
}

// ---- prompts ----

/** Whether none of the project's product and steering documents holds text of its own (none at all counts). */
export async function needsProductOverview(tx: OrgTx, projectId: string): Promise<boolean> {
  const docs = await tx.named('specs.home.product_documents')<{ markdown: string }>`
    select left(markdown, 65536) as markdown from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind in ('product', 'steering') and deleted_at is null`
  return !docs.some((d) => hasOwnText(d.markdown, PRODUCT_STARTER_LINES))
}

export async function hasLiveSpec(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.home.any_spec')<{ one: number }>`
    select 1 as one from specs where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null limit 1`
  return rows.length > 0
}

async function hasRepository(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.home.any_repository')<{ one: number }>`
    select 1 as one from spec_project_repositories c join repositories r on r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and not ${databaseCopySql(tx)} limit 1`
  return rows.length > 0
}

/** The project has phases, and an open work item (not Done, not Canceled) is in none of them. */
async function hasItemsWithoutPhase(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.home.items_without_phase')<{ one: number }>`
    select 1 as one
    where exists (select 1 from spec_project_phases where org_id = ${tx.orgId} and project_id = ${projectId})
      and exists (select 1 from work_items where org_id = ${tx.orgId} and project_id = ${projectId} and phase_id is null and status not in ('done', 'canceled'))`
  return rows.length > 0
}

/**
 * The starter text a spec's design may have begun with: headings alone, the two levels, a bug fix design; in every
 * language, since the project's may have been another one when the spec was made (LNG-3).
 */
function designStarters(title: string): Set<string> {
  return starterLines(
    SPEC_LANGUAGES.flatMap((language) => [
      buildStarterDocument('design', title, undefined, 'feature', undefined, undefined, { language }),
      buildDesignTemplate(title, 'high-level', language),
      buildDesignTemplate(title, 'low-level', language),
      buildBugfixDesignTemplate(title, language),
    ]),
  )
}

/** Of the newest specs whose requirements (or bug report) are approved and whose design is not, one has an empty design. */
async function hasRequirementsWithoutDesign(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.home.requirements_without_design')<{ title: string; markdown: string }>`
    select s.title, left(d.markdown, 65536) as markdown
    from specs s
    join spec_documents d on d.org_id = s.org_id and d.spec_id = s.id and d.kind = 'design' and d.deleted_at is null
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null
      and (s.workflow -> 'approvals' -> 'requirements' is not null or s.workflow -> 'approvals' -> 'bugfix' is not null)
      and s.workflow -> 'approvals' -> 'design' is null
    order by s.updated_at desc, s.id
    limit ${PROJECT_HOME_LIMITS.designSpecs}`
  return rows.some((r) => !hasOwnText(r.markdown, designStarters(r.title)))
}

/** Of the newest specs whose tasks document lists tasks, one has acceptance criteria no task names. The answer is worked out when the transaction is closed: it may wait for a thread. */
async function readUncoveredCriteria(ctx: RequestContext, deps: AppDeps, tx: OrgTx, projectId: string): Promise<() => Promise<boolean>> {
  const specs = await tx.named('specs.home.specs_with_tasks')<{ id: string; slug: string; type: 'feature' | 'bugfix' }>`
    select s.id, s.slug, s.type
    from specs s
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null
      and exists (
        select 1 from spec_documents t
        where t.org_id = s.org_id and t.spec_id = s.id and t.kind = 'tasks' and t.deleted_at is null and strpos(t.markdown, '- [') > 0)
    order by s.updated_at desc, s.id
    limit ${PROJECT_HOME_LIMITS.traceSpecs}`
  const traces: Array<Awaited<ReturnType<typeof readSpecTraceability>>> = []
  for (const spec of specs) traces.push(await readSpecTraceability(ctx, deps, tx, { ...spec, projectId }))
  return async () => {
    for (const traceability of traces) {
      const trace = await traceability()
      if (trace && trace.tasks > 0 && trace.criteria.some((c) => c.tasks.length === 0 && !c.notNow)) return true
    }
    return false
  }
}

/** The prompt chips that apply now and that `allowed` lets the person act on, in `PROJECT_HOME_PROMPTS` order: read in `tx`, and answered when it is closed. */
export async function promptsFor(ctx: RequestContext, deps: AppDeps, tx: OrgTx, projectId: string, allowed: ReadonlySet<SpecsAction>, part = false): Promise<() => Promise<ProjectHomePrompt[]>> {
  const out: ProjectHomePrompt[] = []
  // SGN-7: the product document and the phases are the whole project's, so somebody with a role on a part has neither to do
  if (!part && allowed.has('document.edit') && (await needsProductOverview(tx, projectId))) out.push('write_product_overview')
  if (allowed.has('spec.create') && !(await hasLiveSpec(tx, projectId))) out.push('first_spec')
  if (allowed.has('repositories.manage') && !(await hasRepository(tx, projectId))) out.push('connect_repository')
  if (!part && allowed.has('workItem.write') && (await hasItemsWithoutPhase(tx, projectId))) out.push('items_without_phase')
  if (allowed.has('document.edit') && (await hasRequirementsWithoutDesign(tx, projectId))) out.push('requirements_without_design')
  const hasUncovered = allowed.has('document.edit') ? await readUncoveredCriteria(ctx, deps, tx, projectId) : null
  return async () => {
    if (await hasUncovered?.()) out.push('uncovered_criteria')
    return out.slice(0, PROJECT_HOME_LIMITS.prompts)
  }
}

// ---- the getting-started checklist (ACC-4) ----

interface ChecklistRow {
  knowledge: boolean
  repository: boolean
  workItems: boolean
  /** A spec's requirements or bug report approved, or Get started finished. */
  featureSettled: boolean
}

interface FeatureDocumentRow {
  title: string
  type: 'feature' | 'bugfix'
  kind: 'requirements' | 'bugfix'
  markdown: string
}

/**
 * Of the newest live specs, one whose requirements (or bug report) hold no template placeholder and a line of their
 * own: not one of the starter text's (built-in, with the project's writing standard, or the project's own template).
 */
async function hasWrittenRequirements(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.home.feature_documents')<FeatureDocumentRow>`
    select s.title, s.type, d.kind, left(d.markdown, 65536) as markdown
    from specs s
    join spec_documents d on d.org_id = s.org_id and d.spec_id = s.id and d.kind in ('requirements', 'bugfix') and d.deleted_at is null
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null
    order by s.updated_at desc, s.id
    limit ${PROJECT_HOME_LIMITS.featureSpecs}`
  const unfilled = rows.filter((r) => findTemplatePlaceholders(r.markdown).length === 0)
  if (unfilled.length === 0) return false
  const templates = await projectTemplateTexts(tx, projectId, ['spec-requirements', 'spec-bugfix', 'spec-migration-requirements', 'spec-ai-requirements'])
  const standard = await projectWritingStandard(tx, projectId)
  return unfilled.some((r) => {
    const template = templates.get(r.kind === 'requirements' ? 'spec-requirements' : 'spec-bugfix')
    // LNG-3: in every language, since the project's may have been another one when the spec was made
    const starters = SPEC_LANGUAGES.flatMap((language) => [
      buildStarterDocument(r.kind, r.title, undefined, r.type, undefined, undefined, { language }),
      ...(r.kind === 'requirements' ? [buildStarterDocument('requirements', r.title, undefined, r.type, undefined, undefined, { standard, language })] : []),
    ])
    if (template !== undefined) for (const language of SPEC_LANGUAGES) starters.push(buildStarterDocument(r.kind, r.title, undefined, r.type, undefined, template, { language }))
    if (r.kind === 'requirements') {
      // RPL-2, DSI-7: a spec that moves data, or uses AI, starts with a text of its own
      for (const starter of SPEC_STARTERS) {
        const own = templates.get(specTemplateType('requirements', r.type, undefined, starter))
        for (const language of SPEC_LANGUAGES) {
          if (own !== undefined) starters.push(buildStarterDocument('requirements', r.title, undefined, r.type, undefined, own, { standard, language, starter }))
          starters.push(buildStarterDocument('requirements', r.title, undefined, r.type, undefined, undefined, { standard, language, starter }))
        }
      }
    }
    return hasOwnText(r.markdown, starters)
  })
}

/** The five steps, done or not, in `PROJECT_CHECKLIST_STEPS` order. */
export async function checklistFor(tx: OrgTx, projectId: string): Promise<ProjectHome['checklist']> {
  const rows = await tx.named('specs.home.checklist')<ChecklistRow>`
    select
      exists (
        select 1 from knowledge_files f
        where f.org_id = ${tx.orgId} and (f.project_id = ${projectId} or f.source_id in (select g.source_id from knowledge_source_projects g where g.org_id = ${tx.orgId} and g.project_id = ${projectId}))
          and (f.status in ('processing', 'ready') or (f.status = 'uploading' and f.current_version > 1))) as knowledge,
      exists (select 1 from spec_project_repositories c join repositories r on r.id = c.git_repository_id
              where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and not ${databaseCopySql(tx)}) as repository,
      exists (select 1 from work_items where org_id = ${tx.orgId} and project_id = ${projectId}) as "workItems",
      (
        exists (
          select 1 from specs
          where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null
            and (workflow -> 'approvals' -> 'requirements' is not null or workflow -> 'approvals' -> 'bugfix' is not null))
        or exists (
          select 1 from spec_workflow_runs
          where org_id = ${tx.orgId} and project_id = ${projectId} and workflow = 'get_started' and state ->> 'step' = 'done'
            and state ->> 'product' is distinct from 'mixed')
      ) as "featureSettled"`
  const row = rows[0]!
  // the audit log is read through src/audit/ only (the module-boundary test)
  const codingAgent = await codingAgentWorkedOn(tx, projectId)
  const firstFeature = row.featureSettled || (await hasWrittenRequirements(tx, projectId))
  return [
    { step: 'knowledge', done: row.knowledge },
    { step: 'repository', done: row.repository },
    { step: 'first_feature', done: firstFeature },
    { step: 'work_items', done: row.workItems },
    { step: 'coding_agent', done: codingAgent },
  ]
}

// ---- the route ----

const EMPTY = { count: 0, items: [] }

export function projectHomeHandlers(deps: AppDeps): Handlers<typeof SPECS_HOME_ROUTES> {
  return {
    'specs.projects.home': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const actor = actorOf(ctx)
        const read = async (tx: OrgTx) => {
          const project = await findLiveProject(tx, params.projectId)
          if (!project) throw new ApiError('not_found')
          const { role, allowed: actions, areas } = await allowedSpecsActions(tx, actor, project)
          if (!role) throw new ApiError('not_found')
          const allowed = new Set(actions)
          return {
            needsAttention: {
              approvals: await approvalsFor(tx, project, actor.userId, role, deputiesNow(deps, tx.orgId)),
              suggestions: allowed.has('suggestion.decide') ? await suggestionsFor(tx, project.id, actor.userId) : EMPTY,
              comments: await commentsFor(tx, project.id, actor.userId),
              statusProposals: allowed.has('workItem.write') ? await statusProposalsFor(tx, project.id) : EMPTY,
              blockedItems: await blockedItemsFor(tx, project.id, actor.userId),
              automationCalls: await automationCallsFor(tx, project.id, actor.userId, role, new Date(deps.now())),
              urgentFixes: allowed.has('workItem.write') && deps.flags.isEnabled(URGENT_FIXES_FLAG, { orgId: tx.orgId }) ? await urgentFixesFor(tx, project.id, dayOf(deps.now())) : EMPTY,
              ruleChecks: allowed.has('document.suggest') && ruleChecksOn(deps, { orgId: tx.orgId, userId: actor.userId }) ? await ruleChecksFor(tx, project.id, actor.userId) : EMPTY,
              expertQuestions: allowed.has('document.suggest') && expertInterviewsOn(deps, { orgId: tx.orgId, userId: actor.userId }) ? await expertQuestionsFor(tx, project.id, actor.userId) : EMPTY,
              contractClauses: contractScopeOn(deps.flags, tx.orgId, actor.userId) ? await contractClausesFor(tx, project.id, actor.userId, dayOf(deps.now())) : EMPTY,
              questionSets: questionSetsOn(deps.flags, tx.orgId, actor.userId) ? await questionSetsFor(tx, project.id, actor.userId) : EMPTY,
              restrictedTexts: await restrictedTextsFor(tx, project.id, actor.userId, new Date(deps.now())),
            },
            prompts: await promptsFor(ctx, deps, tx, project.id, allowed, areas === true),
            checklist: allowed.has('spec.create') ? await checklistFor(tx, project.id) : [],
            areas: allowed.has('document.suggest') && deps.flags.isEnabled(AREAS_FLAG, { orgId: tx.orgId, userId: actor.userId }) ? await areaStepsFor(tx, project.id) : null,
            rules: deps.flags.isEnabled(RULE_CERTAINTY_FLAG, { orgId: tx.orgId, userId: actor.userId }) ? await markedRules(tx, project.id, new Date(deps.now())) : null,
            sources: coverageOn(deps.flags, tx.orgId, actor.userId) ? await sourceCounts(tx, project.id) : null,
          }
        }
        const home = await deps.db.withOrg(params.orgId, read, { userId: actor.userId, name: 'specs.projects.home.read' })
        return { ...home, prompts: await home.prompts() }
      },
    },
    ...areaStepHandlers(deps),
  }
}
