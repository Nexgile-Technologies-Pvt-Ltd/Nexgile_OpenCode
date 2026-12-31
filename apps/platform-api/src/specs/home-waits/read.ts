/**
 * What waits for a person in a project, kind by kind (SHL-3): the same things as the twelve lists of the home (home-lists.ts) and the
 * differences that wait for them (DFT-1), each as one entry, in the order of order.ts; and what the agents learned and propose (LRN-5).
 *
 * - Each kind is one query with the person's rights, in a savepoint of its own: one that fails is named as missing, and the others are
 *   there. Row-level security leaves out what somebody with a part of the project, or a guest, does not see.
 * - A kind answers its count and the first `limit` of its entries. Its own order is the order of the whole list, so the first five of
 *   everything are among the first five of each.
 * - An old system that does not go on by itself (OLD-1) is an entry too: whoever opens the project another day finds the way back to it.
 * - Nothing waits in a project whose system was switched off (RPL-9): nobody can answer or change anything there. What is open stays in its
 *   own place, and is here again when the system is opened again.
 * - `hidden` are the entries that the person put off until tomorrow (put-off.ts): they are not counted, or only they are (`show`).
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { dateInTimeZone, DEMAND_LIMITS, HOME_PAGE_ALERTS, isDevelopmentAddress, LATE_ITEM_STATUSES, PROJECT_HOME_LIMITS, PROJECT_WAIT_KINDS, SKILL_PROPOSAL_KINDS, testBugTitle, type WorkItemPriority, type DifferencePlaceKind, type FindingKind, type FlagKey, type HomePageAlert, type LongRunNeed, type PastWorkNeed, type OpenPointKind, type PageAlertKind, type ProjectWait, type ProjectWaitKind, type ProjectWaitShow, type SkillProposalKind } from '@nexgile/platform-client'
import { automationActionsOf } from '../../automations/authz.ts'
import { waitsForSql, waitsSql, placesOf } from '../../drift/differences/store.ts'
import { DIFFERENCES_FLAG } from '../../drift/differences/env.ts'
import { feedbackActionsOf } from '../../feedback/authz.ts'
import { APPLICATION_FEEDBACK_FLAG } from '../../feedback/send.ts'
import { refusedOf } from '../../feedback/senders.ts'
import type { AppDeps } from '../../http/deps.ts'
import { orgGitSettings } from '../../modules/git/git-settings.ts'
import type { Logger } from '../../observability/logger.ts'
import { isReadOnly, type SpecsAction, type SpecsProjectRef, type SpecsRole } from '../authz.ts'
import { contractScopeOn } from '../demands/handlers.ts'
import { deputiesNow, standsInFor, type DeputiesAt, type StandIn } from '../deputies/store.ts'
import { expertInterviewsOn } from '../expert-interviews/env.ts'
import { callsToDecide, clausesToDeliver, DOCUMENT_COLUMNS, expertQuestionsFor, iso, openApprovals, proposalsToDecide, suggestedTo } from '../home-lists.ts'
import { OPEN_POINTS_FLAG } from '../open-points/service.ts'
import { onListOfAll, pointDocuments } from '../open-points/store.ts'
import { answersOf, notHidden } from '../page-alerts/answers.ts'
import { alertsReader, findAlerts, type AlertsReader, type FoundAlert } from '../page-alerts/read.ts'
import { questionSetsOn } from '../question-sets/flag.ts'
import { MEETING_POINTS_FLAG } from '../meetings/store.ts'
import { waitingSystems } from '../old-system/waiting.ts'
import { fullDepthOn } from '../full-depth.ts'
import { waitingSends } from '../page-sends/store.ts'
import { countLines, hasReport, reportLines } from '../recovery/report.ts'
import { readRun } from '../recovery/store.ts'
import { ruleChecksOn } from '../rule-checks/service.ts'
import { queueOf } from '../rule-checks/store.ts'
import { ruleSamplesOn } from '../rule-samples/routes.ts'
import { samplesToGrade } from '../rule-samples/store.ts'
import { mayAccept, seenJson } from '../skill-learning/proposals.ts'
import type { Counted as SeenCounts } from '../skill-learning/rules.ts'
import { dayOf, URGENT_FIXES_FLAG } from '../urgent-fixes/store.ts'
import { waitingThreads } from '../waiting-threads.ts'
import { wrongCode } from './wrong-code.ts'
import { ownerOf } from '../source-changes/rows.ts'
import { rewordedIds, wordsAreSettled } from '../work-items/begun-with.ts'
import { uuidArray } from '../work-items/rules.ts'
import { inOrder, weighed, weighedAlert, weighedPast, weighedRun } from './order.ts'
import { cut, firstLine } from './words.ts'
import { ofToday } from '../past-work/today.ts'

const DAY_MS = 86_400_000

/** Pages of one person that are looked at for alerts, the last written first. */
const PAGES_MOST = 2_000
const isHomeAlert = (kind: PageAlertKind): kind is HomePageAlert => (HOME_PAGE_ALERTS as readonly PageAlertKind[]).includes(kind)
/** One id for an alert of a page, as `ProjectWaitId` and `spec_put_offs` want it: a UUID that is made of these two (version 8, RFC 9562). */
export function alertIdOf(documentId: string, kind: PageAlertKind): string {
  const hex = new Bun.CryptoHasher('sha256').update(`${documentId}:${kind}`).digest('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), `8${hex.slice(13, 16)}`, `a${hex.slice(17, 20)}`, hex.slice(20, 32)].join('-')
}

/** Who asks, and what is offered to them. */
export interface WaitReader {
  userId: string
  role: SpecsRole
  allowed: ReadonlySet<SpecsAction>
  /** Somebody with a part of the project (SGN-7) or a guest (SGN-10): no code is theirs, and no proposal of what the agents learned. */
  seesNoCode: boolean
  deputies: DeputiesAt
  now: Date
  /** The day where the person is (`YYYY-MM-DD`): a work item is late once its last day is before it. Every other date is meant in UTC. */
  workDay: string
  /** The kinds that are switched on for them. */
  offers: ReadonlySet<ProjectWaitKind>
  /** The same for the alerts of their pages. */
  alerts: AlertsReader
  /** The switches as they are for this person. */
  isOn(flag: FlagKey): boolean
  logger: Pick<Logger, 'warn'>
}

export function waitReader(deps: Pick<AppDeps, 'flags' | 'now' | 'logger'>, orgId: string, who: { userId: string; role: SpecsRole; allowed: ReadonlySet<SpecsAction>; seesNoCode: boolean }, timeZone = 'UTC'): WaitReader {
  const at = { orgId, userId: who.userId }
  const may = (action: SpecsAction) => who.allowed.has(action)
  const offered: Record<ProjectWaitKind, boolean> = {
    urgent_fix: may('workItem.write') && deps.flags.isEnabled(URGENT_FIXES_FLAG, { orgId }),
    late_items: may('workItem.write'),
    approval: true,
    comment: true,
    blocked_item: true,
    automation_call: true,
    question_set: questionSetsOn(deps.flags, orgId, who.userId),
    sent_page: may('spec.create') && fullDepthOn(deps.flags, at.orgId, at.userId),
    rule_check: may('document.suggest') && ruleChecksOn(deps, at),
    // graded on the page of the old system, which who has a part of the project does not see
    rule_sample: may('document.suggest') && !who.seesNoCode && ruleSamplesOn(deps, at),
    expert_question: may('document.suggest') && expertInterviewsOn(deps, at),
    restricted_text: true,
    contract_clause: contractScopeOn(deps.flags, orgId, who.userId),
    // who may only comment says there what they know
    open_point: may('document.comment') && deps.flags.isEnabled(OPEN_POINTS_FLAG, at),
    refused_feedback: feedbackActionsOf(who.role)?.has('feedback.triage') === true && may('document.edit') && !who.seesNoCode && deps.flags.isEnabled(APPLICATION_FEEDBACK_FLAG, { orgId }),
    difference: deps.flags.isEnabled(DIFFERENCES_FLAG, { orgId }),
    wrong_code: may('workItem.write'),
    // who may not change it (any more) says to nobody that it still fits
    reworded_item: may('workItem.write'),
    meeting: deps.flags.isEnabled(MEETING_POINTS_FLAG, at),
    chat_question: deps.flags.isEnabled('specs.agent_chat', at),
    // who may write it; the others tell who looks after the page, and that is this person
    page_alert: may('document.edit') && !who.seesNoCode,
    old_system: may('document.edit') && !who.seesNoCode,
    long_run: may('document.edit') && !who.seesNoCode && deps.flags.isEnabled('specs.recovery_runs', at) && fullDepthOn(deps.flags, at.orgId, at.userId),
    // a repository may be closed to them (`past-work/reads.ts`); then the page says so, and here is no number of it
    past_work: (may('document.edit') || may('workItem.write')) && !who.seesNoCode && fullDepthOn(deps.flags, at.orgId, at.userId),
    written_page: may('spec.create') && fullDepthOn(deps.flags, at.orgId, at.userId),
    suggestion: may('suggestion.decide'),
    proposed_point: may('document.edit') && deps.flags.isEnabled(OPEN_POINTS_FLAG, at),
    status_proposal: may('workItem.write'),
    // what people said in chats and comments of the whole project, as its page: nothing for a guest, or for somebody with a part of it
    skill_proposal: may('document.edit') && !who.seesNoCode,
  }
  return {
    ...who,
    deputies: deputiesNow(deps, orgId),
    now: new Date(deps.now()),
    workDay: dateInTimeZone(deps.now(), timeZone),
    offers: new Set(PROJECT_WAIT_KINDS.filter((kind) => offered[kind])),
    alerts: alertsReader(deps, orgId, { userId: who.userId, seesPart: who.seesNoCode }),
    isOn: (flag) => deps.flags.isEnabled(flag, at),
    logger: deps.logger,
  }
}

interface Question {
  tx: OrgTx
  project: SpecsProjectRef
  reader: WaitReader
  limit: number
  show: ProjectWaitShow
  /** The ids of this kind that the person put off. */
  hidden: readonly string[]
  /** This one alone, put off or not. */
  only: string | undefined
  /** For whom the person stands in now (SGN-8), asked once for all kinds. */
  others(): Promise<StandIn[]>
}

interface Found {
  count: number
  items: ProjectWait[]
}
const NOTHING: Found = { count: 0, items: [] }

/** Whether the row whose id is `column` is asked for. */
const asked = ({ tx, show, hidden, only }: Question, column: SqlFragment): SqlFragment =>
  only === undefined ? tx.fragment`((${column} = any(${uuidArray(hidden)}::uuid[])) = ${show === 'put_off'}::boolean)` : tx.fragment`${column} = ${only}::uuid`
/** The record of this type that started the run `r` of an automation. */
const startedBy = (tx: OrgTx, type: 'feedback_item' | 'spec_document'): SqlFragment =>
  tx.fragment`coalesce(case when r.trigger_summary->>'objectType' = ${type} then r.trigger_summary->>'objectId' end, ${type === 'spec_document' ? tx.fragment`r.trigger_summary->>'documentId'` : tx.fragment`null`})::uuid`
/** The work item `w` is of no spec, or of one that was not deleted: the others are on no page. */
const ofLiveSpec = (tx: OrgTx): SqlFragment => tx.fragment`(w.spec_id is null or not exists (select 1 from specs s where s.org_id = w.org_id and s.id = w.spec_id and s.deleted_at is not null))`
const isAsked = ({ show, hidden, only }: Question, id: string): boolean => (only === undefined ? hidden.includes(id) === (show === 'put_off') : id === only)

/**
 * Of the pages with work that was begun with other words, those that are settled and whose work is not the reader's own alone: what they build
 * themselves is a line of its own (`reworded_item`), and nobody is called to look at work because of words that are still being written.
 */
async function begunByOthers(tx: OrgTx, alerts: readonly FoundAlert[], reader: WaitReader): Promise<Set<string>> {
  const items = alerts.flatMap((a) => (a.kind === 'work_behind' ? a.causes.map((cause) => ({ page: a.documentId, item: cause.slice(0, cause.indexOf(':')) })) : []))
  if (items.length === 0) return new Set()
  const rows = await tx.named('specs.home.waits.begun_by_others')<{ page: string }>`
    select distinct a.page from jsonb_to_recordset((${{ v: items }}::jsonb) -> 'v') as a(page text, item uuid)
    join work_items w on w.org_id = ${tx.orgId} and w.id = a.item
    where ${wordsAreSettled(tx, reader.now)} and not (w.assignee_user_id is not distinct from ${reader.userId}::uuid and w.status in ('in_progress', 'in_review'))`
  return new Set(rows.map((r) => r.page))
}

interface Counted {
  total: number
}

/** What the report of a run asks this person to decide: no line that somebody else was asked about. */
async function openInReport(tx: OrgTx, projectId: string, runId: string, userId: string): Promise<number> {
  const run = await readRun(tx, runId, { projectId })
  if (!run || !hasReport(run)) return 0
  const { differs, nobody } = countLines((await reportLines(tx, run, userId)).lines)
  return differs.open + nobody.open
}

const found = <T extends Counted>(rows: readonly T[], entry: (row: T) => ProjectWait): Found => ({ count: rows[0]?.total ?? 0, items: rows.map(entry) })
/** A kind that is worked out in the program and not in a query: all of it is there. */
const foundAll = (q: Question, all: ProjectWait[]): Found => ({ count: all.length, items: inOrder(all).slice(0, q.limit) })

interface DocumentRow {
  documentId: string
  specId: string | null
  specSlug: string | null
  specName: string | null
  kind: Extract<ProjectWait, { kind: 'comment' }>['document']['kind']
  name: string | null
  title: string
}
const documentOf = (r: DocumentRow) => ({ documentId: r.documentId, specId: r.specId, specSlug: r.specSlug, specName: r.specName, kind: r.kind, name: r.name, title: r.title })
/** The sides without a passage that the person may read, as the page of the difference has them. */
function sidesLeft(sides: readonly DifferencePlaceKind[], own: ReadonlyArray<{ kind: DifferencePlaceKind }>): DifferencePlaceKind[] {
  const seen = own.map((p) => p.kind)
  return sides.filter((kind) => {
    const i = seen.indexOf(kind)
    if (i >= 0) seen.splice(i, 1)
    return i < 0
  })
}
const person = (name: string | null | undefined) => (name === undefined ? null : { name })

// ── the kinds ───────────────────────────────────────────────────────────────

const READ: Record<ProjectWaitKind, (q: Question) => Promise<Found>> = {
  async approval(q) {
    const { tx, project, reader } = q
    const open = (await openApprovals(tx, project, reader.userId, reader.role, reader.deputies)).filter((r) => isAsked(q, r.requestId))
    const first = [...open].sort((a, b) => (a.requestedAt < b.requestedAt ? -1 : a.requestedAt > b.requestedAt ? 1 : a.requestId < b.requestId ? -1 : 1)).slice(0, q.limit)
    if (first.length === 0) return NOTHING
    const ids = first.map((r) => r.documentId)
    const documents = await pointDocuments(tx, ids)
    const threads = await tx.named('specs.home.waits.approval_comments')<{ documentId: string; open: number; settled: number }>`
      select t.document_id as "documentId", count(*) filter (where t.status = 'open')::int as open, count(*) filter (where t.status <> 'open')::int as settled
      from spec_comment_threads t where t.org_id = ${tx.orgId} and t.document_id = any(${uuidArray(ids)}::uuid[]) group by t.document_id`
    const comments = new Map(threads.map(({ documentId, ...n }) => [documentId, n]))
    return {
      count: open.length,
      items: first.map((r) => ({
        id: `approval:${r.requestId}`,
        kind: 'approval',
        ...weighed('approval'),
        title: r.specName,
        person: person(r.requestedByName),
        byAgent: false,
        since: r.requestedAt,
        dueOn: null,
        phase: r.phase,
        document: { documentId: r.documentId, specId: r.specId, specSlug: r.specSlug, specName: r.specName, kind: r.phase, name: null, title: cut(documents.get(r.documentId)?.title ?? r.specName, 200) },
        standsInFor: r.standsInFor ? { name: r.standsInFor.displayName } : null,
        comments: comments.get(r.documentId) ?? { open: 0, settled: 0 },
      })),
    }
  },

  /** A thread each. A finding of the agent is a flag: it stops nobody. */
  async comment(q) {
    const { tx, project, reader } = q
    const rows = await tx.named('specs.home.waits.comments')<DocumentRow & Counted & { threadId: string; finding: FindingKind | null; quote: string | null; since: Date; body: string; byAgent: boolean; by: string | null; isFlag: boolean }>`
      with unseen as (${waitingThreads(tx, project.id, reader.userId)})
      select ${DOCUMENT_COLUMNS(tx)}, u.thread_id as "threadId", t.kind as finding, left(t.anchor -> 'quote' ->> 'exact', 200) as quote, u.first as since,
        left(l.body, 2000) as body, l.by_agent as "byAgent", (select left(p.display_name, 200) from users p where p.id = l.author_user_id) as by,
        (t.kind is not null and l.by_agent) as "isFlag", count(*) over ()::int as total
      from unseen u
      join spec_comment_threads t on t.org_id = ${tx.orgId} and t.id = u.thread_id
      join spec_documents d on d.org_id = ${tx.orgId} and d.id = u.document_id and d.deleted_at is null
      left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      cross join lateral (
        select c.body, c.author_user_id, c.source <> 'person' as by_agent from spec_comments c
        where c.org_id = ${tx.orgId} and c.thread_id = u.thread_id and c.deleted_at is null and c.author_user_id is distinct from ${reader.userId}::uuid
        order by c.created_at desc, c.id desc limit 1) l
      where (d.spec_id is null or s.deleted_at is null) and ${asked(q, tx.fragment`u.thread_id`)}
      order by (t.kind is not null and l.by_agent), u.first, u.thread_id
      limit ${q.limit}`
    return found(rows, (r) => ({
      id: `comment:${r.threadId}`,
      kind: 'comment',
      ...weighed('comment', { isFlag: r.isFlag }),
      title: firstLine(r.body, 160) || null,
      person: person(r.by),
      byAgent: r.byAgent,
      since: iso(r.since),
      dueOn: null,
      threadId: r.threadId,
      finding: r.finding,
      document: documentOf(r),
      quote: r.quote ? cut(r.quote.replace(/\s+/g, ' ').trim(), 120) : null,
    }))
  },

  /** The person's own, of a spec that is not deleted. Urgent: its priority, or its last day is over. Who may not change it (any more) reads why. */
  async blocked_item(q) {
    const { tx, project, reader } = q
    const rows = await tx.named('specs.home.waits.blocked_items')<Counted & { id: string; key: string; title: string; reason: string | null; by: string | null; byAgent: boolean; hasBy: boolean; since: Date; dueOn: string | null; isUrgent: boolean }>`
      select w.id, sp.key || '-' || w.number::text as key, left(w.title, 300) as title, left(w.blocked_reason, 2000) as reason, w.updated_at as since, w.due_date::text as "dueOn",
        w.blocked_by is not null and w.blocked_by <> ${reader.userId}::uuid as "hasBy", (select left(p.display_name, 200) from users p where p.id = w.blocked_by) as by,
        coalesce(w.blocked_source, 'person') <> 'person' as "byAgent", (w.priority = 'urgent' or coalesce(w.due_date < ${reader.workDay}::date, false)) as "isUrgent", count(*) over ()::int as total
      from work_items w join spec_projects sp on sp.org_id = w.org_id and sp.id = w.project_id
      where w.org_id = ${tx.orgId} and w.project_id = ${project.id} and w.assignee_user_id = ${reader.userId}::uuid and w.status = 'blocked' and ${ofToday(tx)} and ${ofLiveSpec(tx)} and ${asked(q, tx.fragment`w.id`)}
      order by "isUrgent" desc, w.updated_at, w.id
      limit ${q.limit}`
    return found(rows, (r) => ({
      id: `blocked_item:${r.id}`,
      kind: 'blocked_item',
      ...weighed('blocked_item', { isUrgent: r.isUrgent, isOnlyToRead: !reader.allowed.has('workItem.write') }),
      title: r.title,
      person: r.hasBy ? person(r.by) : null,
      byAgent: r.byAgent,
      since: iso(r.since),
      dueOn: r.dueOn,
      key: r.key,
      reason: firstLine(r.reason ?? '', 200),
    }))
  },

  /**
   * What the person builds now, and what its requirements say is something else than when they began (work-items/begun-with.ts), once the new
   * text is agreed. What is blocked has a line of its own, and what is done is a matter of whoever looks after the requirements.
   */
  async reworded_item(q) {
    const { tx, project, reader } = q
    const rows = await tx.named('specs.home.waits.reworded_items')<Counted & { id: string; key: string; title: string; dueOn: string | null; since: Date; criteria: string[]; of: number }>`
      select w.id, sp.key || '-' || w.number::text as key, left(w.title, 300) as title, w.due_date::text as "dueOn", k.since, k.of, array(${rewordedIds(tx)}) as criteria, count(*) over ()::int as total
      from work_items w join spec_projects sp on sp.org_id = w.org_id and sp.id = w.project_id
      cross join lateral (select min(x.changed_at) as since, count(*)::int as of from work_item_requirement_words x where x.org_id = w.org_id and x.work_item_id = w.id and x.is_begun and x.changed_at is not null) k
      where w.org_id = ${tx.orgId} and w.project_id = ${project.id} and w.assignee_user_id = ${reader.userId}::uuid and w.status in ('in_progress', 'in_review') and ${ofToday(tx)}
        and w.id in (select y.work_item_id from work_item_requirement_words y where y.org_id = ${tx.orgId} and y.is_begun and y.changed_at is not null)
        and ${wordsAreSettled(tx, reader.now)} and ${ofLiveSpec(tx)} and ${asked(q, tx.fragment`w.id`)}
      order by k.since, w.id
      limit ${q.limit}`
    return found(rows, (r) => ({
      id: `reworded_item:${r.id}`,
      kind: 'reworded_item',
      ...weighed('reworded_item'),
      title: r.title,
      person: null,
      byAgent: false,
      since: iso(r.since),
      dueOn: r.dueOn,
      key: r.key,
      criteria: r.criteria,
      count: r.of,
    }))
  },

  /**
   * One entry for all the work of the person whose last day is over, as many as the list of the work shows behind it. What is blocked has
   * a line of its own, which is urgent once its day is over.
   */
  async late_items(q) {
    const { tx, project, reader } = q
    if (!isAsked(q, project.id)) return NOTHING
    const [row] = await tx.named('specs.home.waits.late_items')<{ waiting: number; first: string | null; key: string; title: string }>`
      select count(*)::int as waiting, min(w.due_date)::text as first, min(sp.key) || '-' || min(w.number)::text as key, left(min(w.title), 300) as title
      from work_items w join spec_projects sp on sp.org_id = w.org_id and sp.id = w.project_id
      where w.org_id = ${tx.orgId} and w.project_id = ${project.id} and w.assignee_user_id = ${reader.userId}::uuid and w.due_date < ${reader.workDay}::date and w.status = any(${`{${LATE_ITEM_STATUSES.join(',')}}`}::text[])
        and ${ofToday(tx)} and ${ofLiveSpec(tx)}`
    if (!row?.first) return NOTHING
    const isOne = row.waiting === 1
    return foundAll(q, [
      { id: `late_items:${project.id}`, kind: 'late_items', ...weighed('late_items'), title: isOne ? row.title : null, person: null, byAgent: false, since: startOf(row.first, 1), dueOn: row.first, waiting: row.waiting, key: isOne ? row.key : null },
    ])
  },

  /** An agent stands still until the person decides; urgent on the last day before the call is dropped. */
  async automation_call(q) {
    const { tx, project, reader } = q
    const rows = await tx.named('specs.home.waits.automation_calls')<Counted & { id: string; runId: string; automation: string; tool: string; test: boolean; since: Date; expiresAt: Date; isUrgent: boolean; feedback: number | null; about: string | null }>`
      select c.id, c.run_id as "runId", left(a.name, 200) as automation, left(c.tool, 64) as tool, r.test, c.created_at as since, c.expires_at as "expiresAt",
        c.expires_at < ${new Date(reader.now.getTime() + DAY_MS)} as "isUrgent", count(*) over ()::int as total,
        (select f.number from feedback_items f where f.org_id = r.org_id and f.project_id = a.project_id and f.id = ${startedBy(tx, 'feedback_item')}) as feedback,
        coalesce(
          (select left(f.title, 200) from feedback_items f where f.org_id = r.org_id and f.project_id = a.project_id and f.id = ${startedBy(tx, 'feedback_item')}),
          (select left(d.title, 200) from spec_documents d where d.org_id = r.org_id and d.project_id = a.project_id and d.deleted_at is null and d.id = ${startedBy(tx, 'spec_document')})
        ) as about
      from ${callsToDecide(tx, project.id, reader)} and ${asked(q, tx.fragment`c.id`)}
      order by "isUrgent" desc, c.created_at, c.id
      limit ${q.limit}`
    return found(rows, (r) => ({
      id: `automation_call:${r.id}`,
      kind: 'automation_call',
      ...weighed('automation_call', { isUrgent: r.isUrgent }),
      title: r.automation,
      person: null,
      byAgent: true,
      since: iso(r.since),
      dueOn: null,
      runId: r.runId,
      tool: r.tool,
      test: r.test,
      expiresAt: iso(r.expiresAt),
      about: r.about === null ? null : { key: r.feedback === null ? null : `FB-${r.feedback}`, title: r.about },
    }))
  },

  async urgent_fix(q) {
    const { tx, project, reader } = q
    const rows = await tx.named('specs.home.waits.urgent_fixes')<Counted & { id: string; text: string; key: string | null; owner: string | null; dueOn: string }>`
      select f.id, f.body as text, case when w.id is null then null else sp.key || '-' || w.number::text end as key, left(u.display_name, 200) as owner, f.due_on::text as "dueOn", count(*) over ()::int as total
      from urgent_fixes f join spec_projects sp on sp.org_id = f.org_id and sp.id = f.project_id
      left join work_items w on w.org_id = f.org_id and w.id = f.work_item_id left join users u on u.id = f.owner_user_id
      where f.org_id = ${tx.orgId} and f.project_id = ${project.id} and f.state = 'open' and f.due_on < ${dayOf(reader.now.getTime())}::date and ${asked(q, tx.fragment`f.id`)}
      order by f.due_on, f.id
      limit ${q.limit}`
    return found(rows, (r) => ({
      id: `urgent_fix:${r.id}`,
      kind: 'urgent_fix',
      ...weighed('urgent_fix'),
      title: cut(r.text, 300),
      person: person(r.owner),
      byAgent: false,
      since: startOf(r.dueOn, 1),
      dueOn: r.dueOn,
      fixId: r.id,
      key: r.key,
    }))
  },

  /** BIG-3: one entry for the pages that were sent to them: they stand on one page. */
  async sent_page(q) {
    const { tx, project, reader } = q
    if (!isAsked(q, project.id)) return NOTHING
    const sent = await waitingSends(tx, project.id, reader.userId)
    if (!sent) return NOTHING
    return foundAll(q, [{ id: `sent_page:${project.id}`, kind: 'sent_page', ...weighed('sent_page'), title: null, person: person(sent.sentByName), byAgent: false, since: iso(sent.since), dueOn: null, waiting: sent.waiting }])
  },

  /** One entry for the queue: its rules are answered one after the other on one page. */
  async rule_check(q) {
    const { tx, project, reader } = q
    if (!isAsked(q, project.id)) return NOTHING
    const queue = await queueOf(tx, project.id, reader.userId)
    if (!queue) return NOTHING
    return foundAll(q, [
      { id: `rule_check:${project.id}`, kind: 'rule_check', ...weighed('rule_check'), title: null, person: person(queue.sentByName), byAgent: false, since: iso(queue.firstSentAt), dueOn: null, waiting: queue.waiting },
    ])
  },

  /** OLD-5: a sample that the person was asked to grade, as long as a rule of it waits for them. */
  async rule_sample(q) {
    const { tx, project, reader } = q
    const samples = (await samplesToGrade(tx, project.id, reader.userId, reader.now)).filter((s) => isAsked(q, s.id))
    return foundAll(
      q,
      samples.map((s) => ({
        id: `rule_sample:${s.id}`,
        kind: 'rule_sample',
        ...weighed('rule_sample'),
        title: s.systemName,
        person: s.askedById === null ? null : person(s.askedByName),
        byAgent: false,
        since: iso(s.askedAt),
        dueOn: null,
        systemId: s.systemId,
        waiting: s.waiting,
        size: s.size,
      })),
    )
  },

  async expert_question(q) {
    const { tx, project, reader } = q
    if (!isAsked(q, project.id)) return NOTHING
    const [questions] = (await expertQuestionsFor(tx, project.id, reader.userId)).items
    if (!questions) return NOTHING
    const { waiting, toRead, sentAt, sentByName } = questions
    return foundAll(q, [
      { id: `expert_question:${project.id}`, kind: 'expert_question', ...weighed('expert_question', { isOnlyToRead: waiting === 0 }), title: null, person: person(sentByName), byAgent: false, since: sentAt, dueOn: null, waiting, toRead },
    ])
  },

  /** One entry for all of them, as their page has them; urgent on the last day of the first. */
  async restricted_text(q) {
    const { tx, project, reader } = q
    if (!isAsked(q, project.id)) return NOTHING
    const [row] = await tx.named('specs.home.waits.restricted_texts')<{ waiting: number; first: Date | null; expiresAt: Date | null }>`
      select count(*)::int as waiting, min(created_at) as first, min(expires_at) as "expiresAt" from spec_held_texts
      where org_id = ${tx.orgId} and person_id = ${reader.userId} and project_id = ${project.id} and state in ('waiting', 'sending') and expires_at > ${reader.now}`
    if (!row?.first || !row.expiresAt) return NOTHING
    const isUrgent = new Date(row.expiresAt).getTime() < reader.now.getTime() + DAY_MS
    return foundAll(q, [
      { id: `restricted_text:${project.id}`, kind: 'restricted_text', ...weighed('restricted_text', { isUrgent }), title: null, person: null, byAgent: true, since: iso(row.first), dueOn: null, waiting: row.waiting },
    ])
  },

  /** It waits from `dueSoonDays` before its last day on; overdue the day after. */
  async contract_clause(q) {
    const { tx, project, reader } = q
    const today = dayOf(reader.now.getTime())
    const open = (await clausesToDeliver(tx, project.id, reader.userId, today)).filter((c) => isAsked(q, c.demandId))
    return foundAll(
      q,
      open.map((c) => ({
        id: `contract_clause:${c.demandId}`,
        kind: 'contract_clause',
        ...weighed('contract_clause', { isUrgent: c.dueOn < today }),
        title: firstLine(c.text, 300) || null,
        person: null,
        byAgent: false,
        since: startOf(c.dueOn, -DEMAND_LIMITS.dueSoonDays),
        dueOn: c.dueOn,
        demandId: c.demandId,
        listId: c.listId,
        listName: c.listName,
        number: c.number,
        delivery: c.delivery,
      })),
    )
  },

  async question_set(q) {
    const { tx, project, reader } = q
    const rows = await tx.named('specs.home.waits.question_sets')<Counted & { id: string; title: string; waiting: number; dueOn: string; since: Date; by: string | null; isOverdue: boolean }>`
      select s.id, left(s.title, 200) as title, count(*)::int as waiting, s.due_on::text as "dueOn", min(p.created_at) as since, (select left(u.display_name, 200) from users u where u.id = s.sent_by) as by,
        s.due_on < ${dayOf(reader.now.getTime())}::date as "isOverdue", count(*) over ()::int as total
      from question_set_people p
      join question_sets s on s.org_id = p.org_id and s.id = p.set_id and s.state = 'open'
      join question_asks a on a.org_id = p.org_id and a.person_id = p.id and a.state = 'waiting'
      where p.org_id = ${tx.orgId} and p.user_id = ${reader.userId}::uuid and p.ended_at is null and s.project_id = ${project.id} and ${asked(q, tx.fragment`s.id`)}
      group by s.id, s.title, s.due_on, s.sent_by
      order by "isOverdue" desc, min(p.created_at), s.id
      limit ${q.limit}`
    return found(rows, (r) => ({
      id: `question_set:${r.id}`,
      kind: 'question_set',
      ...weighed('question_set', { isUrgent: r.isOverdue }),
      title: r.title,
      person: person(r.by),
      byAgent: false,
      since: iso(r.since),
      dueOn: r.dueOn,
      setId: r.id,
      waiting: r.waiting,
    }))
  },

  /**
   * Those that this person is to decide, or somebody they stand in for; urgent once its day is over. Who may not edit the documents
   * writes what they know as a comment, and an editor settles it: after that it does not wait for them any more.
   */
  async open_point(q) {
    const { tx, project, reader } = q
    const others = await q.others()
    const today = dayOf(reader.now.getTime())
    const isToAnswer = !reader.allowed.has('document.edit')
    const rows = await tx.named('specs.home.waits.open_points')<Counted & { id: string; number: number; pointKind: OpenPointKind; isQuestion: boolean; title: string; dueOn: string | null; ownerId: string; since: Date; givenBy: string | null; by: string | null; isOverdue: boolean }>`
      select p.id, p.number, p.kind as "pointKind", p.kind = 'assumption' and p.assumed is null as "isQuestion", p.title, p.due_on::text as "dueOn", p.owner_user_id::text as "ownerId", coalesce(e.created_at, p.created_at) as since,
        e.created_by::text as "givenBy", (select left(u.display_name, 200) from users u where u.id = e.created_by) as by, coalesce(p.due_on < ${today}::date, false) as "isOverdue", count(*) over ()::int as total
      from open_points p
      left join lateral (
        select x.created_at, x.created_by from open_point_events x
        where x.org_id = p.org_id and x.point_id = p.id and x.event = 'assigned' and x.person_id = p.owner_user_id order by x.created_at desc, x.id desc limit 1) e on true
      where p.org_id = ${tx.orgId} and p.project_id = ${project.id} and p.state = 'open' and p.owner_user_id = any(${uuidArray([reader.userId, ...others.map((o) => o.userId)])}::uuid[])
        and (not ${isToAnswer}::boolean or not exists (
          select 1 from open_point_events a where a.org_id = p.org_id and a.point_id = p.id and a.event = 'comment' and a.created_by = ${reader.userId} and a.created_at >= coalesce(e.created_at, p.created_at)))
        and ${asked(q, tx.fragment`p.id`)}
      order by "isOverdue" desc, since, p.id
      limit ${q.limit}`
    return found(rows, (r) => {
      const forOther = r.ownerId === reader.userId ? undefined : others.find((o) => o.userId === r.ownerId)
      return {
        id: `open_point:${r.id}`,
        kind: 'open_point',
        ...weighed('open_point', { isUrgent: r.isOverdue, isToAnswer }),
        title: r.title,
        // who took it themselves was asked by nobody
        person: r.givenBy === r.ownerId || r.givenBy === reader.userId ? null : person(r.by),
        byAgent: false,
        since: iso(r.since),
        dueOn: r.dueOn,
        number: r.number,
        pointKind: r.pointKind,
        ...(r.isQuestion ? { isQuestion: true as const } : {}),
        standsInFor: forOther ? { name: forOther.displayName } : null,
      }
    })
  },

  /** One entry for all that agents proposed for this person and that the list of the open points shows: somebody accepts or dismisses each there. */
  async proposed_point(q) {
    const { tx, project, reader } = q
    if (!isAsked(q, project.id)) return NOTHING
    const [row] = await tx.named('specs.home.waits.proposed_points')<{ waiting: number; first: Date | null; number: number; title: string }>`
      select count(*)::int as waiting, min(p.created_at) as first, min(p.number) as number, min(p.title) as title from open_points p
      where p.org_id = ${tx.orgId} and p.project_id = ${project.id} and p.state = 'proposed' and p.created_by = ${reader.userId} and ${onListOfAll(tx, reader.now)}`
    if (!row?.first) return NOTHING
    const isOne = row.waiting === 1
    return foundAll(q, [
      { id: `proposed_point:${project.id}`, kind: 'proposed_point', ...weighed('proposed_point'), title: isOne ? row.title : null, person: null, byAgent: true, since: iso(row.first), dueOn: null, waiting: row.waiting, number: isOne ? row.number : null },
    ])
  },

  /**
   * An application whose people cannot send, because its address is not on the list (BTN-3): one entry for each, until somebody allows the
   * address. A try from somebody's own machine is told on the page Connect only.
   */
  async refused_feedback(q) {
    const { tx, project, reader } = q
    const rows = await tx.named('specs.home.waits.refused_feedback')<{ id: string; name: string; addresses: string[]; refusedFrom: string; refusedAt: Date }>`
      select s.id, s.name, s.addresses, s.refused_from as "refusedFrom", s.refused_at as "refusedAt" from feedback_senders s
      where s.org_id = ${tx.orgId} and s.project_id = ${project.id} and s.enabled and s.refused_from is not null and ${asked(q, tx.fragment`s.id`)}`
    return foundAll(q, rows.flatMap((r): ProjectWait[] => {
      const refused = isDevelopmentAddress(r.refusedFrom) ? null : refusedOf(r, reader.now.getTime())
      return refused ? [{ id: `refused_feedback:${r.id}`, kind: 'refused_feedback', ...weighed('refused_feedback'), title: r.name, person: null, byAgent: false, since: refused.at, dueOn: null, senderId: r.id, from: refused.from }] : []
    }))
  },

  /**
   * Those that wait for this person, or for somebody they stand in for. What the code says is there for who may read the code of the
   * project; where the Git host has to be asked for each person (BRN-4) the page of the difference asks it, and this line does not.
   */
  async difference(q) {
    const { tx, project, reader } = q
    const people = [reader.userId, ...(await q.others()).map((p) => p.userId)]
    const rows = await tx.named('specs.home.waits.differences')<Counted & { id: string; number: number; question: string; since: Date; sides: DifferencePlaceKind[]; pullRequest: number | null; hasAsked: boolean; askedBy: string | null }>`
      select d.id, d.number, d.question, d.since, d.sides, d.pr_number as "pullRequest", d.state = 'asked' and d.asked_by is not null as "hasAsked",
        (select left(u.display_name, 200) from users u where u.id = d.asked_by) as "askedBy", count(*) over ()::int as total
      from drift_differences d
      where d.org_id = ${tx.orgId} and d.project_id = ${project.id} and d.state in ('open', 'asked') and ${asked(q, tx.fragment`d.id`)} and ${waitsForSql(tx, people)} and ${waitsSql(tx, project.id)}
      order by not 'code' = any(d.sides), d.since, d.id
      limit ${q.limit}`
    if (rows.length === 0) return NOTHING
    const places = await placesOf(tx, rows.map((r) => r.id))
    const documents = await pointDocuments(tx, [...places.values()].flat().flatMap((p) => p.documentId ?? []))
    const marks = await tx.named('specs.home.waits.difference_marks')<{ id: string; position: number; threadId: string }>`
      select x.difference_id as id, x.position, x.thread_id as "threadId"
      from drift_difference_places x join spec_comment_threads t on t.org_id = x.org_id and t.id = x.thread_id and t.status = 'open'
      where x.org_id = ${tx.orgId} and x.difference_id = any(${uuidArray(rows.map((r) => r.id))}::uuid[])`
    const readsCode = !reader.seesNoCode && !(await orgGitSettings(tx)).agentReadsPersonAccess
    return found(rows, (r) => {
      const own = places.get(r.id) ?? []
      const markOf = (p: { position: number }) => marks.find((m) => m.id === r.id && m.position === p.position)?.threadId ?? null
      const passages = own.filter((p) => p.documentId && !p.goneAt && documents.has(p.documentId))
      const passage = passages.find(markOf) ?? passages[0]
      const d = passage?.documentId ? documents.get(passage.documentId) : undefined
      return {
        id: `difference:${r.id}`,
        kind: 'difference',
        ...weighed('difference', { isBetweenDocuments: !r.sides.includes('code') }),
        title: r.question,
        person: r.hasAsked ? person(r.askedBy) : null,
        byAgent: false,
        since: iso(r.since),
        dueOn: null,
        number: r.number,
        sides: [...own.map((p) => ({ kind: p.kind, value: p.kind === 'code' && !readsCode ? null : p.value })), ...sidesLeft(r.sides, own).map((kind) => ({ kind, value: null }))].slice(0, 5),
        document: d ? { documentId: d.id, specId: d.specId, specSlug: d.specSlug, specName: d.specTitle === null ? null : cut(d.specTitle, 200), kind: d.kind as DocumentRow['kind'], name: d.name, title: cut(d.title, 200) } : null,
        anchor: d ? (passage?.anchor ?? null) : null,
        threadId: passage ? markOf(passage) : null,
        pullRequest: r.pullRequest,
      }
    })
  },

  /**
   * A bug each, about code of which a person decided that it is wrong: the reader's own, or nobody's, which waits for whoever runs the
   * project and for the person who decided. A bug that somebody has, or has begun, waits for nobody here.
   */
  async wrong_code(q) {
    const { tx, project, reader } = q
    const rows = await tx.named('specs.home.waits.wrong_code')<Counted & { id: string; place: 'item' | 'bug'; key: string; title: string; description: string; isMine: boolean; by: string | null; hasBy: boolean; isUrgent: boolean; priority: WorkItemPriority; since: Date; dueOn: string | null }>`
      with wrong as (${wrongCode(tx, project.id, reader)})
      select x.id, x.place, x.key, x.title, x.description, x."isMine", x.by is not null as "hasBy", (select left(u.display_name, 200) from users u where u.id = x.by) as by,
        x."isUrgent", x.priority, x.since, x."dueOn", count(*) over ()::int as total
      from wrong x
      where ${asked(q, tx.fragment`x.id`)}
      order by x."isUrgent" desc, x.priority = 'high' desc, x.since, x.id
      limit ${q.limit}`
    return found(rows, (r) => ({
      id: `wrong_code:${r.id}`,
      kind: 'wrong_code',
      ...weighed('wrong_code', { isUrgent: r.isUrgent, isNobodys: !r.isMine }),
      title: cut(testBugTitle(r), 300),
      person: r.hasBy ? person(r.by) : null,
      byAgent: false,
      since: iso(r.since),
      dueOn: r.dueOn,
      key: r.key,
      place: r.place,
      isMine: r.isMine,
      ...(r.priority === 'none' ? {} : { priority: r.priority }),
    }))
  },

  /**
   * A file each: what the person was asked to take over, and the decisions of a meeting that they had read and that are still ticked. A decision is
   * one thing with all its criteria (SOU-4); a criterion that is left once its decision went, such as a late answer, keeps it here.
   */
  async meeting(q) {
    const { tx, project, reader } = q
    const rows = await tx.named('specs.home.waits.meetings')<Counted & { id: string; fileId: string; name: string; waiting: number; isAsked: boolean; by: string | null; since: Date }>`
      select r.id, r.file_id as "fileId", left(f.name, 300) as name, count(distinct coalesce(p.decision_id, p.id))::int as waiting, bool_or(p.state = 'asked') as "isAsked",
        coalesce(min(p.asked_at), r.updated_at) as since, (array_agg((select left(u.display_name, 200) from users u where u.id = p.asked_by) order by p.asked_at) filter (where p.state = 'asked'))[1] as by, count(*) over ()::int as total
      from spec_meeting_points p join spec_meeting_readings r on r.org_id = p.org_id and r.id = p.reading_id join knowledge_files f on f.org_id = p.org_id and f.id = p.file_id and f.status <> 'deleted'
      where p.org_id = ${tx.orgId} and p.project_id = ${project.id} and ${asked(q, tx.fragment`r.id`)}
        and ((p.state = 'asked' and p.asked_user_id = ${reader.userId}::uuid)
          or (p.state = 'open' and p.ticked and p.problem is null and p.kind in ('change', 'add', 'remove', 'page', 'against') and r.started_by = ${reader.userId}::uuid
            and (p.decision_id is null or exists (select 1 from spec_meeting_points d where d.org_id = p.org_id and d.id = p.decision_id and d.state = 'done'))))
      group by r.id, r.file_id, r.updated_at, f.name
      order by bool_or(p.state = 'asked') desc, since, r.id
      limit ${q.limit}`
    return found(rows, (r) => ({
      id: `meeting:${r.id}`,
      kind: 'meeting',
      ...weighed('meeting', { isAsked: r.isAsked }),
      title: r.name,
      person: r.isAsked ? person(r.by) : null,
      byAgent: !r.isAsked,
      since: iso(r.since),
      dueOn: null,
      fileId: r.fileId,
      waiting: r.waiting,
    }))
  },

  /**
   * A chat of the person's own whose last answer ended with questions to them, or with what it took from a picture (DPH-8), as `needsInput` of the chat says it (agent-chat/store.ts).
   * An answer that goes through this very list with them asks too (`read_what_waits`): what it asks about is here already.
   */
  async chat_question(q) {
    const { tx, project, reader } = q
    const from = new Date(reader.now.getTime() - PROJECT_HOME_LIMITS.chatQuestionDays * DAY_MS)
    const rows = await tx.named('specs.home.waits.chat_questions')<Counted & { id: string; title: string; waiting: number; since: Date }>`
      select c.id, c.title, greatest(coalesce(jsonb_array_length(m.questions), 0), 1) as waiting, coalesce(m.finished_at, m.created_at) as since, count(*) over ()::int as total
      from spec_agent_chats c
      cross join lateral (
        select l.* from spec_agent_chat_messages l
        where l.org_id = c.org_id and l.chat_id = c.id and l.status not in ('queued', 'steering') order by l.created_at desc, l.id desc limit 1) m
      where c.org_id = ${tx.orgId} and c.project_id = ${project.id} and c.user_id = ${reader.userId} and c.deleted_at is null and c.archived_at is null and c.updated_at >= ${from}
        and m.role = 'agent' and m.status = 'done' and (jsonb_array_length(m.questions) > 0 or m.taken is not null)
        and not exists (select 1 from recovery_jobs j where j.org_id = c.org_id and j.chat_id = c.id)
        and not exists (select 1 from spec_agent_chat_steps t where t.org_id = c.org_id and t.message_id = m.id and t.tool = 'read_what_waits')
        and ${asked(q, tx.fragment`c.id`)}
      order by since, c.id
      limit ${q.limit}`
    return found(rows, (r) => ({
      id: `chat_question:${r.id}`,
      kind: 'chat_question',
      ...weighed('chat_question'),
      title: r.title || null,
      person: null,
      byAgent: true,
      since: iso(r.since),
      dueOn: null,
      chatId: r.id,
      waiting: r.waiting,
    }))
  },

  /**
   * BIG: a chat of the person's own with pages that the agent wrote and nobody took over yet, as **Take over** lists them (agent-chat/pages-to-take.ts,
   * `isWrittenPage`): not the ones that are with somebody else, who has them as a `sent_page`. Those of a long run are a line of their own (`long_run`).
   */
  async written_page(q) {
    const { tx, project, reader } = q
    const from = new Date(reader.now.getTime() - PROJECT_HOME_LIMITS.writtenPageDays * DAY_MS)
    const rows = await tx.named('specs.home.waits.written_pages')<Counted & { id: string; title: string; waiting: number; since: Date }>`
      select c.id, c.title, w.waiting, w.since, count(*) over ()::int as total
      from spec_agent_chats c
      cross join lateral (
        select count(*)::int as waiting, min(coalesce(m.finished_at, m.created_at)) as since
        from spec_agent_chat_messages m cross join lateral jsonb_array_elements(m.proposals) p(card)
        where m.org_id = c.org_id and m.chat_id = c.id and m.role = 'agent' and m.status not in ('queued', 'steering', 'streaming') and jsonb_array_length(m.proposals) > 0
          and p.card ->> 'kind' = 'document' and p.card ->> 'documentType' <> 'note' and coalesce(p.card -> 'applied', 'null') = 'null'
          and coalesce(p.card -> 'change', 'null') = 'null' and coalesce(p.card -> 'onePage', 'null') in ('null', 'false')
          and not exists (select 1 from page_sends s where s.org_id = m.org_id and s.message_id = m.id and s.proposal_id = p.card ->> 'id' and s.sent_to <> c.user_id)) w
      where c.org_id = ${tx.orgId} and c.project_id = ${project.id} and c.user_id = ${reader.userId} and c.deleted_at is null and c.archived_at is null and c.updated_at >= ${from}
        and w.waiting > 0
        and not exists (select 1 from recovery_jobs j where j.org_id = c.org_id and j.chat_id = c.id)
        and ${asked(q, tx.fragment`c.id`)}
      order by w.since, c.id
      limit ${q.limit}`
    return found(rows, (r) => ({
      id: `written_page:${r.id}`,
      kind: 'written_page',
      ...weighed('written_page'),
      title: r.title || null,
      person: null,
      byAgent: true,
      since: iso(r.since),
      dueOn: null,
      chatId: r.id,
      waiting: r.waiting,
    }))
  },

  /**
   * What is not finished on the pages that the person looks after (PGE-6), read as the cards beside each page are, and without those that
   * somebody hid there. The id is made of the page and the kind: it is the same alert each time it is read.
   */
  async page_alert(q) {
    const { tx, project, reader } = q
    const own = await tx.named('specs.home.waits.pages')<{ id: string }>`
      select d.id from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where d.org_id = ${tx.orgId} and d.project_id = ${project.id} and d.deleted_at is null and d.retired_at is null and d.code_release_id is null and (d.spec_id is null or s.deleted_at is null)
        and d.kind in ('requirements', 'bugfix', 'design', 'tasks', 'feature', 'system_design', 'product') and ${ownerOf(tx)} = ${reader.userId}::uuid
      order by d.updated_at desc, d.id limit ${PAGES_MOST}`
    const ids = own.map((r) => r.id)
    const { items, missing } = await findAlerts({ logger: reader.logger }, tx, project.id, ids, reader.alerts, new Set(HOME_PAGE_ALERTS))
    if (missing.length > 0) throw new Error(`page alerts: ${missing.join()} could not be read`)
    const forOthers = await begunByOthers(tx, items, reader)
    const open = notHidden(items, await answersOf(tx, [...new Set(items.map((a) => a.documentId))], reader.userId), reader.now).filter((a) => a.kind !== 'work_behind' || forOthers.has(a.documentId))
    const asks = open.flatMap((alert) => (isHomeAlert(alert.kind) ? [{ ...alert, alert: alert.kind, id: alertIdOf(alert.documentId, alert.kind) }] : [])).filter((a) => isAsked(q, a.id))
    if (asks.length === 0) return NOTHING
    const documents = await pointDocuments(tx, asks.map((a) => a.documentId))
    return foundAll(
      q,
      asks.flatMap((a) => {
        const d = documents.get(a.documentId)
        if (!d) return []
        return [
          {
            id: `page_alert:${a.id}`,
            kind: 'page_alert' as const,
            ...weighedAlert(a.alert),
            title: null,
            person: null,
            byAgent: false,
            since: iso(new Date(a.since)),
            dueOn: null,
            alert: a.alert,
            document: { documentId: d.id, specId: d.specId, specSlug: d.specSlug, specName: d.specTitle === null ? null : cut(d.specTitle, 200), kind: d.kind as DocumentRow['kind'], name: d.name, title: cut(d.title, 200) },
            count: a.causes.length,
          },
        ]
      }),
    )
  },

  /** A document each, as the page goes through its suggestions one after the other. */
  async suggestion(q) {
    const { tx, project, reader } = q
    const rows = await tx.named('specs.home.waits.suggestions')<DocumentRow & Counted & { suggestionId: string; pending: number; since: Date; byAgent: boolean; authors: number; by: string | null }>`
      select ${DOCUMENT_COLUMNS(tx)}, g.pending, g.since, g."suggestionId", g."byAgent", g.authors, (select left(u.display_name, 200) from users u where u.id = g.author) as by, count(*) over ()::int as total
      from (
        select g.document_id, count(*)::int as pending, min(g.created_at) as since, (array_agg(g.id order by g.created_at, g.id))[1] as "suggestionId",
          bool_and(g.source <> 'person') as "byAgent", count(distinct g.author_user_id)::int as authors, (array_agg(g.author_user_id order by g.created_at, g.id))[1] as author
        from spec_suggestions g
        where g.org_id = ${tx.orgId} and g.project_id = ${project.id} and g.status = 'pending' and ${suggestedTo(tx, reader.userId)}
        group by g.document_id
      ) g
      join spec_documents d on d.org_id = ${tx.orgId} and d.id = g.document_id and d.deleted_at is null
      left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where (d.spec_id is null or s.deleted_at is null) and ${asked(q, tx.fragment`d.id`)}
      order by g.since, d.id
      limit ${q.limit}`
    return found(rows, (r) => ({
      id: `suggestion:${r.documentId}`,
      kind: 'suggestion',
      ...weighed('suggestion'),
      title: r.specName ?? r.title,
      person: r.authors === 1 ? person(r.by) : null,
      byAgent: r.byAgent,
      since: iso(r.since),
      dueOn: null,
      document: documentOf(r),
      suggestionId: r.suggestionId,
      pending: r.pending,
    }))
  },

  async status_proposal(q) {
    const { tx, project } = q
    const rows = await tx.named('specs.home.waits.status_proposals')<Counted & { id: string; key: string; title: string; verdict: 'done' | 'partial'; jobId: string; since: Date }>`
      select p.id, sp.key || '-' || w.number::text as key, left(w.title, 300) as title, p.verdict, p.job_id as "jobId", p.created_at as since, count(*) over ()::int as total
      from ${proposalsToDecide(tx, project.id)} and ${asked(q, tx.fragment`p.id`)}
      order by p.created_at, p.id
      limit ${q.limit}`
    return found(rows, (r) => ({
      id: `status_proposal:${r.id}`,
      kind: 'status_proposal',
      ...weighed('status_proposal'),
      title: r.title,
      person: null,
      byAgent: true,
      since: iso(r.since),
      dueOn: null,
      proposalId: r.id,
      key: r.key,
      verdict: r.verdict,
      jobId: r.jobId,
    }))
  },

  /**
   * WLK-1: a long run that writes the product, for the person whose run it is: its tree waits for their yes, it is paused until somebody lets it go on, or it
   * is over and nobody took its pages over. Once all of them are in the project, what stands open in them is the next thing to do: an open comment that says what is
   * wrong, and an open point of the project that a page rests on. The report of the run has them in the order of what they cost, with what only the run knows (what
   * the documents contradict each other about in a feature): the report of the last run is read for that when no flag is open. Pages that are with somebody else are theirs (`sent_page`). The run of an old
   * system has the line of that system.
   */
  async long_run(q) {
    const { tx, project, reader } = q
    const from = new Date(reader.now.getTime() - PROJECT_HOME_LIMITS.writtenPageDays * DAY_MS)
    const rows = await tx.named('specs.home.waits.long_runs')<Counted & { id: string; needs: LongRunNeed; waiting: number; inReport: boolean; since: Date }>`
      with r as (
        select r.id, r.org_id, r.project_id, row_number() over (order by r.created_at desc, r.id desc) = 1 as is_last, case when r.state = 'planned' then 'tree' when r.state = 'paused' then 'go_on' else 'pages' end as needs,
          case when r.state = 'planned' then coalesce(r.read_at, r.planned_at, r.created_at) when r.state = 'paused' then r.updated_at else r.ended_at end as since
        from recovery_runs r
        where r.org_id = ${tx.orgId} and r.project_id = ${project.id} and r.kind = 'write' and coalesce(r.started_by, r.created_by) = ${reader.userId}::uuid
          and ((r.state = 'planned' and r.way = 'tree') or (r.state = 'paused' and r.pause <> 'daily_limit') or r.ended_at >= ${from})
          and not exists (select 1 from old_system_repositories o where o.org_id = r.org_id and o.project_id = r.project_id and o.repository_id = any(r.repository_ids))
          and ${asked(q, tx.fragment`r.id`)})
      select r.id, case when r.needs = 'pages' and w.waiting = 0 then 'decisions' else r.needs end as needs, r.since, case when w.waiting = 0 then f.open else w.waiting end as waiting, r.needs = 'pages' and w.waiting = 0 and f.open = 0 as "inReport", count(*) over ()::int as total
      from r cross join lateral (
        select count(*)::int as waiting from recovery_documents d join spec_agent_chat_messages m on m.org_id = d.org_id and m.id = d.message_id
          cross join lateral jsonb_array_elements(m.proposals) p(card)
        where r.needs = 'pages' and d.org_id = r.org_id and d.run_id = r.id and p.card ->> 'id' = d.proposal_id and coalesce(p.card -> 'applied', 'null') = 'null'
          and not exists (select 1 from page_sends s where s.org_id = m.org_id and s.message_id = m.id and s.proposal_id = d.proposal_id and s.sent_to <> ${reader.userId}::uuid)) w
      cross join lateral (
        select count(distinct o.id)::int as open, count(distinct d.document_id)::int as pages from recovery_documents d join spec_documents x on x.org_id = d.org_id and x.id = d.document_id and x.deleted_at is null
          left join lateral (
            select t.id from spec_comment_threads t where t.org_id = d.org_id and t.document_id = d.document_id and t.status = 'open' and t.kind is not null and not t.members_only
            union all
            select o.id from requirement_sources s join open_points o on o.org_id = s.org_id and o.id = s.ref_id
            where s.org_id = d.org_id and s.document_id = d.document_id and s.kind in ('open_point', 'statement') and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null
              and o.project_id = r.project_id and o.kind in ('contradiction', 'assumption') and o.decided_at is null) o on true
        where r.needs = 'pages' and w.waiting = 0 and d.org_id = r.org_id and d.run_id = r.id) f
      where r.needs <> 'pages' or w.waiting > 0 or f.open > 0 or (r.is_last and f.pages between 1 and ${PROJECT_HOME_LIMITS.reportPages})
      order by r.since, r.id
      limit ${q.limit}`
    const open: typeof rows = []
    for (const r of rows) {
      const waiting = r.inReport ? await openInReport(tx, project.id, r.id, reader.userId) : r.waiting
      if (!r.inReport || waiting > 0) open.push({ ...r, waiting })
    }
    const count = (rows[0]?.total ?? 0) - (rows.length - open.length)
    return found(open.map((r) => ({ ...r, total: count })), (r) => ({
      id: `long_run:${r.id}`,
      kind: 'long_run',
      ...weighedRun(r.needs),
      title: null,
      person: null,
      byAgent: true,
      since: iso(r.since),
      dueOn: null,
      runId: r.id,
      needs: r.needs,
      waiting: r.waiting,
    }))
  },

  /**
   * PAS-2: the reading of the work already done, for the person who started it: it is paused until somebody lets it go on, or it is over and finished
   * items of it are neither work items nor taken out. Of a reading that somebody stopped, what was found until then waits the same way.
   */
  async past_work(q) {
    const { tx, project, reader } = q
    const from = new Date(reader.now.getTime() - PROJECT_HOME_LIMITS.writtenPageDays * DAY_MS)
    const rows = await tx.named('specs.home.waits.past_work')<Counted & { id: string; needs: PastWorkNeed; since: Date }>`
      select p.id, case when p.state = 'paused' then 'go_on' else 'items' end as needs, coalesce(p.ended_at, p.updated_at) as since, count(*) over ()::int as total
      from past_work p
      where p.org_id = ${tx.orgId} and p.project_id = ${project.id} and p.started_by = ${reader.userId}::uuid and ${asked(q, tx.fragment`p.id`)}
        and case when p.state = 'paused' then p.pause <> 'daily_limit' and ${reader.allowed.has('document.edit')}
          else p.state in ('done', 'stopped') and coalesce(p.ended_at, p.updated_at) >= ${from} and ${reader.allowed.has('workItem.write')}
            and exists (select 1 from past_work_items i where i.org_id = p.org_id and i.past_work_id = p.id and i.work_item_id is null and i.taken_out_at is null and i.taken_over_at is null) end
      limit ${q.limit}`
    return found(rows, (r) => ({ id: `past_work:${r.id}`, kind: 'past_work', ...weighedPast(r.needs), title: null, person: null, byAgent: true, since: iso(r.since), dueOn: null, needs: r.needs }))
  },

  /** One entry for each that waits for a person, with the step that is next. */
  async old_system(q) {
    const { tx, project, reader } = q
    const env = { now: () => reader.now.getTime(), logger: reader.logger, flagEnabled: reader.isOn }
    const systems = await waitingSystems(env, tx, project.id, reader.userId, (id) => isAsked(q, id))
    return foundAll(q, systems.map(({ id, name, step, since, differences }): ProjectWait => ({ id: `old_system:${id}`, kind: 'old_system', ...weighed('old_system'), title: name, person: null, byAgent: false, since: iso(since), dueOn: null, systemId: id, step, ...(differences > 0 ? { differences } : {}) })))
  },

  /** Those that this person may accept: a new automation runs as the person it is for, so for the others it does not wait. */
  async skill_proposal(q) {
    const { tx, project, reader } = q
    const rights = { mayEdit: reader.allowed.has('document.edit'), mayCreate: reader.allowed.has('spec.create'), mayManageAutomations: automationActionsOf(reader.role)?.has('automations.manage') === true }
    const kinds = SKILL_PROPOSAL_KINDS.filter((kind) => mayAccept(kind, rights))
    const rows = await tx.named('specs.home.waits.skill_proposals')<Counted & { id: string; change: SkillProposalKind; name: string; saw: string; seen: SeenCounts['seen']; since: Date }>`
      select p.id, p.kind as change, p.name, p.saw, p.seen, p.created_at as since, count(*) over ()::int as total
      from skill_proposals p
      where p.org_id = ${tx.orgId} and p.project_id = ${project.id} and p.state = 'waits' and p.kind = any(${`{${kinds.join(',')}}`}::text[])
        and (p.kind <> 'new_automation' or p.for_user_id is null or p.for_user_id = ${reader.userId}::uuid) and ${asked(q, tx.fragment`p.id`)}
      order by p.created_at, p.id
      limit ${q.limit}`
    return found(rows, (r) => ({
      id: `skill_proposal:${r.id}`,
      kind: 'skill_proposal',
      ...weighed('skill_proposal'),
      title: r.name,
      person: null,
      byAgent: true,
      since: iso(r.since),
      dueOn: null,
      proposalId: r.id,
      change: r.change,
      saw: r.saw,
      seen: seenJson(r.seen),
    }))
  },
}

/** The first moment of `day` plus `days` in UTC. */
const startOf = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString()

// ── the list ────────────────────────────────────────────────────────────────

export interface WaitsEnv {
  logger: Pick<Logger, 'warn'>
}

export interface Waits {
  total: number
  counts: Array<{ kind: ProjectWaitKind; count: number }>
  /** The first `limit` of each kind, all in the order of the list. */
  items: ProjectWait[]
  missing: ProjectWaitKind[]
}

interface Ask {
  limit: number | ((kind: ProjectWaitKind) => number)
  show: ProjectWaitShow
  /** What the person put off (put-off.ts). */
  hidden: ReadonlyMap<ProjectWaitKind, readonly string[]>
}

/** What waits for the reader, or (`show: 'put_off'`) what of it they put off. */
export async function readWaits(env: WaitsEnv, tx: OrgTx, project: SpecsProjectRef, reader: WaitReader, { limit, show, hidden }: Ask): Promise<Waits> {
  const out: Waits = { total: 0, counts: [], items: [], missing: [] }
  if (await isReadOnly(tx, project.id)) return out
  const others = standInsOf(tx, project, reader)
  for (const kind of PROJECT_WAIT_KINDS) {
    if (!reader.offers.has(kind)) continue
    const away = hidden.get(kind) ?? []
    if (show === 'put_off' && away.length === 0) continue
    await tx.named('specs.home.waits.begin')`savepoint home_wait`
    try {
      const { count, items } = await READ[kind]({ tx, project, reader, limit: typeof limit === 'number' ? limit : limit(kind), show, hidden: away, only: undefined, others })
      out.total += count
      if (count > 0) out.counts.push({ kind, count })
      out.items.push(...items)
    } catch (err) {
      await tx.named('specs.home.waits.undo')`rollback to savepoint home_wait`
      env.logger.warn('A part of what waits for a person could not be read', { event: 'specs.home.waits_failed', kind, project_id: project.id, err })
      out.missing.push(kind)
    }
  }
  return { ...out, items: inOrder(out.items) }
}

/** Asked when a kind needs it, and what failed is asked anew: its savepoint is gone with it. */
function standInsOf(tx: OrgTx, project: SpecsProjectRef, reader: WaitReader): () => Promise<StandIn[]> {
  let known: StandIn[] | null = null
  return async () => (known ??= await standsInFor(tx, reader.userId, project.id, reader.deputies))
}

/** One entry, put off or not; null when it does not wait for the reader. */
export async function readWait(tx: OrgTx, project: SpecsProjectRef, reader: WaitReader, entry: { kind: ProjectWaitKind; id: string }): Promise<ProjectWait | null> {
  if (!reader.offers.has(entry.kind) || (await isReadOnly(tx, project.id))) return null
  const { items } = await READ[entry.kind]({ tx, project, reader, limit: 1, show: 'waiting', hidden: [], only: entry.id, others: standInsOf(tx, project, reader) })
  return items[0] ?? null
}
