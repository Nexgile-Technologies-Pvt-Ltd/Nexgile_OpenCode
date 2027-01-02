/**
 * What agents do in a project now, and what ended in the last day, for one person (SHL-4; the shape and the rules are said in
 * `specs-agents-at-work.ts` of platform-client).
 *
 * - One named query for each kind, each over the indexes of what is active and of what ended lately, so that the thousands of old
 *   runs of a project cost nothing. It says in which state the work is, so that the first entries are the right ones and their
 *   number is right. A kind that cannot be read is named in `missing`, and the others are there.
 * - The transaction is the person's own. Somebody with a part of the project, and a guest, have no list at all: nothing of this
 *   belongs to a part (`area_limit` hides every one of these rows from them, too).
 * - A chat is its person's: the query names `user_id`, and nothing else counts chats.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import {
  AGENT_JOB_KINDS,
  AGENT_WORK_KINDS,
  AGENT_WORK_LIMITS,
  AGENT_WORK_STATES,
  CLOUD_RUN_AI_WAITS,
  isAgentWorkOver,
  workItemKey,
  type AgentJobKindName,
  type AgentsAtWork,
  type AgentWork,
  type AgentWorkDocument,
  type AgentWorkKind,
  type AgentWorkState,
} from '@nexgile/platform-client'
import { roleMayUseRiskySettings } from '../../automations/authz.ts'
import { watchableSeconds } from '../../handoff/films/store.ts'
import type { Logger } from '../../observability/logger.ts'
import type { SpecsRole } from '../authz.ts'
import { writingOf } from '../recovery/run-writing.ts'
import { pullRequestAddressOf } from '../repo-sync/host-pages.ts'
import { isUuid } from '../work-items/rules.ts'

const HOUR_MS = 3_600_000

export interface WorkReader {
  userId: string
  role: SpecsRole
  now: number
  /** The agent's chats are on for them. */
  chats: boolean
  /** The steps of a cloud run are on. */
  steps: boolean
  /** What they may have done again. */
  mayRun: { items: boolean; automations: boolean; recovery: boolean; jobs(kind: AgentJobKindName): boolean }
}

interface Question {
  tx: OrgTx
  projectId: string
  reader: WorkReader
  /** What ended before it is not told any more. */
  since: Date
  limit: number
  /** Of an entry, by its id: the answer whose step to look up and the document that it is about. */
  more: Map<string, { messageId: string | null; documentId: string | null }>
}

interface Row {
  id: string
  state: AgentWorkState
  inLine: boolean
  since: Date
  errorCode: string | null
  total: number
  active: number
}
interface Found {
  total: number
  active: number
  items: AgentWork[]
}

/** The first rows in the order of the list, each with how many there are and how many have not ended. `rows` has at least `id`, `state` and `since`. */
const first = (q: Question, rows: SqlFragment): SqlFragment => q.tx.fragment`
  select f.*, count(*) over ()::int as total, count(*) filter (where f.state in ('needs_you', 'running', 'waits')) over ()::int as active
  from (${rows}) f order by ${rankSql(q.tx)}, f.since desc, f.id limit ${q.limit}`
const rankSql = (tx: OrgTx): SqlFragment => tx.fragment`case f.state when 'needs_you' then 0 when 'running' then 1 when 'waits' then 2 else 3 end`
const rank = (state: AgentWorkState): number => (isAgentWorkOver(state) ? 3 : AGENT_WORK_STATES.indexOf(state))
/** What waits for a person, what runs, what waits by itself, what ended; the newest of each first, so that what somebody just began is seen. */
export const compareWork = (a: AgentWork, b: AgentWork): number => rank(a.state) - rank(b.state) || (a.since > b.since ? -1 : a.since < b.since ? 1 : a.id < b.id ? -1 : 1)

/** TIM-4: whether the work with this subject waits in line for a free workspace (modules/runners/line/). */
const inLine = (tx: OrgTx, subject: SqlFragment): SqlFragment => tx.fragment`exists (select 1 from workspace_line l where l.org_id = ${tx.orgId} and l.subject = ${subject} and l.state = 'waiting')`

const found = <R extends Row>(rows: readonly R[], entry: (row: R) => AgentWork): Found => ({ total: rows[0]?.total ?? 0, active: rows[0]?.active ?? 0, items: rows.map(entry) })
const common = <K extends AgentWorkKind>(kind: K, r: Row, mayRetry: boolean) => ({
  id: `${kind}:${r.id}`,
  kind,
  state: r.state,
  since: r.since.toISOString(),
  errorCode: r.state === 'failed' || r.state === 'stopped' ? r.errorCode : null,
  mayRetry: r.state === 'failed' && mayRetry,
  ...(r.inLine ? { inLine: true as const } : {}),
})

// ── the five kinds ──────────────────────────────────────────────────────────

type Cloud = Extract<AgentWork, { kind: 'cloud_run' }>
interface CloudRow extends Row {
  status: string
  heldBy: string | null
  waitsFor: string[]
  threadState: string | null
  mode: Cloud['mode']
  prUrl: string | null
  projectKey: string
  number: number | null
  title: string | null
  story: string | null
  moreItems: number
  automationRunId: string | null
  automationName: string | null
  runningStep: Exclude<Cloud['step'], 'starting'>
  failedStep: Cloud['failedStep']
  recordingSeconds: number | null
  workspaceId: string
  mine: boolean
  /** Null for a task without an item. */
  mayAgain: boolean | null
}

/** A run that finished and whose thread goes on is at work again, or asks something (`threadGoesOn` of the web's cloud-run-model.ts). One whose AI model did not answer waits until it asks it again (`cloudRunAiWait`). */
const cloudState = (tx: OrgTx): SqlFragment => tx.fragment`
  case when r.status = 'queued' and (r.waits_for <> '{}' or r.held_by is not null or n.in_line) then 'waits'
    when r.status in ('queued', 'starting') then 'running'
    when r.status = 'running' then case when r.thread_state = 'queued' or r.error_code = any(${Object.keys(CLOUD_RUN_AI_WAITS)}::text[]) then 'waits' else 'running' end
    when r.status = 'needs_you' then 'needs_you'
    when r.status = 'finished' then case when r.thread_state in ('working', 'queued') then 'running' when r.thread_state in ('needs_you', 'blocked') then 'needs_you' else 'done' end
    when r.status = 'stopped' then 'stopped' else 'failed' end`

function cloudWaitsFor(r: CloudRow): Cloud['waitsFor'] {
  if (r.state === 'needs_you') return 'answer'
  if (r.state !== 'waits') return null
  if (r.status !== 'queued') return r.threadState === 'queued' ? 'turn' : 'ai'
  return r.waitsFor.length > 0 ? 'work' : r.heldBy === 'daily_budget' ? 'budget' : 'place'
}

async function cloudRuns(q: Question): Promise<Found> {
  const { tx, projectId, reader, since } = q
  const rows = await tx.named('specs.agents_at_work.cloud_runs')<CloudRow>`
    with f as (${first(
      q,
      tx.fragment`
        select r.id, r.org_id, r.project_id, r.work_item_id, r.workspace_id, r.requested_by, r.automation_run_id, r.round, r.status, r.held_by, r.waits_for, r.thread_state, r.mode, r.pr_url, r.story_title, r.error_code, r.created_at, n.in_line,
          w.number, w.title, w.status as item_status, ${cloudState(tx)} as state,
          case when r.status in ('failed', 'stopped', 'refused') or (r.status = 'finished' and coalesce(r.thread_state, '') not in ('working', 'queued', 'needs_you', 'blocked')) then r.finished_at
            when r.status in ('needs_you', 'finished') then coalesce(r.last_event_at, r.updated_at)
            when r.status = 'queued' then r.created_at
            when r.round > 1 then coalesce((select c.created_at from work_item_run_changes c where c.org_id = r.org_id and c.run_id = r.id and c.round = r.round), r.started_at, r.created_at)
            else coalesce(r.started_at, r.created_at) end as since
        from work_item_runs r
        left join work_items w on w.org_id = r.org_id and w.id = r.work_item_id
        left join specs s on s.org_id = w.org_id and s.id = w.spec_id
        cross join lateral (select r.status = 'queued' and ${inLine(tx, tx.fragment`'cloud:' || r.id`)} as in_line) n
        where r.org_id = ${tx.orgId} and r.project_id = ${projectId}
          and (r.status in ('queued', 'starting', 'running', 'needs_you') or r.finished_at >= ${since}) and s.deleted_at is null`,
    )})
    select f.id, f.state, f.in_line as "inLine", f.since, f.total, f.active, f.error_code as "errorCode", f.status, f.held_by as "heldBy", f.waits_for as "waitsFor", f.thread_state as "threadState", f.mode, f.pr_url as "prUrl",
      p.key as "projectKey", f.number, left(f.title, 300) as title, left(f.story_title, 300) as story,
      (select count(*)::int from work_item_run_items i where i.org_id = f.org_id and i.run_id = f.id) as "moreItems",
      f.automation_run_id as "automationRunId", left(a.name, 200) as "automationName", f.workspace_id as "workspaceId", f.requested_by is not distinct from ${reader.userId}::uuid as mine, s.running as "runningStep", s.failed as "failedStep",
      (select ${watchableSeconds(tx, new Date(reader.now))} from work_item_run_tries t where t.org_id = f.org_id and t.run_id = f.id and t.round = f.round) as "recordingSeconds",
      f.item_status not in ('done', 'canceled') and not exists (
        select 1 from work_item_runs n where n.org_id = f.org_id and n.work_item_id = f.work_item_id and n.created_at > f.created_at) as "mayAgain"
    from f join spec_projects p on p.org_id = f.org_id and p.id = f.project_id
    left join automation_runs ar on ar.org_id = f.org_id and ar.id = f.automation_run_id
    left join automations a on a.org_id = ar.org_id and a.id = ar.automation_id
    left join lateral (
      select max(s.step) filter (where s.state = 'running') as running, (array_agg(s.step order by s.ended_at desc nulls last) filter (where s.state = 'failed'))[1] as failed
      from work_item_run_steps s where s.org_id = f.org_id and s.run_id = f.id and s.round = f.round) s on true
    order by ${rankSql(tx)}, f.since desc, f.id`
  return found(rows, (r) => {
    const waitsFor = cloudWaitsFor(r)
    return {
      ...common('cloud_run', r, reader.mayRun.items && r.mayAgain === true),
      runId: r.id,
      item: r.number === null || r.title === null ? null : { key: workItemKey(r.projectKey, r.number), title: r.title },
      story: r.story,
      moreItems: r.moreItems,
      automation: r.automationRunId !== null && r.automationName !== null ? { runId: r.automationRunId, name: r.automationName } : null,
      mode: r.mode,
      step: r.state !== 'running' ? null : r.status === 'queued' || r.status === 'starting' ? 'starting' : reader.steps ? r.runningStep : null,
      waitsFor,
      waitsForItems: waitsFor === 'work' ? { keys: r.waitsFor.slice(0, AGENT_WORK_LIMITS.waitsForKeys), count: r.waitsFor.length } : null,
      pullRequest: r.prUrl !== null && isWebAddress(r.prUrl) ? { url: r.prUrl, number: pullRequestAddressOf(r.prUrl)?.number ?? null } : null,
      failedStep: r.state === 'done' && reader.steps ? r.failedStep : null,
      recordingSeconds: isAgentWorkOver(r.state) && reader.steps && r.number !== null ? r.recordingSeconds : null,
      // a run of an item has a page that everybody of the project may open; a task without one is only in its workspace
      workspaceId: r.number === null && r.mine ? r.workspaceId : null,
    }
  })
}

function isWebAddress(url: string): boolean {
  try {
    return /^https?:$/.test(new URL(url).protocol)
  } catch {
    return false
  }
}

type Automated = Extract<AgentWork, { kind: 'automation_run' }>
interface AutomationRunRow extends Row {
  automationId: string
  name: string
  action: Automated['action']
  test: boolean
  status: string
  messageId: string | null
  webhookStatus: number | null
  decisions: number
  tool: string | null
  mayDecide: boolean | null
}

async function automationRuns(q: Question): Promise<Found> {
  const { tx, projectId, reader, since } = q
  const rows = await tx.named('specs.agents_at_work.automation_runs')<AutomationRunRow>`
    with f as (${first(
      q,
      tx.fragment`
        select r.id, r.org_id, r.automation_id, r.status, r.error_code, r.test, r.webhook_status, r.thread_ref, r.effective_permissions, a.name, a.action, n.in_line,
          case r.status when 'waiting' then 'needs_you' when 'succeeded' then 'done' when 'failed' then 'failed' when 'canceled' then 'stopped' else case when n.in_line then 'waits' else 'running' end end as state,
          case when r.status = 'waiting' then coalesce((select min(c.created_at) from automation_pending_calls c where c.org_id = r.org_id and c.run_id = r.id and c.status in ('pending', 'approving')), r.started_at, r.created_at)
            else coalesce(r.finished_at, r.started_at, r.created_at) end as since
        from automation_runs r join automations a on a.org_id = r.org_id and a.id = r.automation_id and a.project_id = ${projectId}
        cross join lateral (select r.status = 'running' and (${inLine(tx, tx.fragment`'chat:' || (r.thread_ref ->> 'agentChatMessageId')`)} or ${inLine(tx, tx.fragment`'job:' || r.agent_job_id`)}) as in_line) n
        where r.org_id = ${tx.orgId} and r.status <> 'skipped' and (r.status in ('queued', 'running') or r.status = 'waiting' or r.finished_at >= ${since})
          and not exists (select 1 from work_item_runs c where c.org_id = r.org_id and c.id::text = r.thread_ref ->> 'cloudRunId')`,
    )})
    select f.id, f.state, f.in_line as "inLine", f.since, f.total, f.active, f.error_code as "errorCode", f.automation_id as "automationId", left(f.name, 200) as name, f.action ->> 'type' as action, f.test, f.status, f.webhook_status as "webhookStatus",
      f.thread_ref ->> 'agentChatMessageId' as "messageId",
      coalesce(d.n, 0) as decisions, d.tool, f.effective_permissions ->> 'runAsUserId' = ${reader.userId} as "mayDecide"
    from f left join lateral (
      select count(*)::int as n, (array_agg(left(c.tool, 64) order by c.created_at, c.id))[1] as tool
      from automation_pending_calls c where f.status = 'waiting' and c.org_id = f.org_id and c.run_id = f.id and c.status in ('pending', 'approving')) d on true
    order by ${rankSql(tx)}, f.since desc, f.id`
  // as `callsOf` (home-lists.ts) has it: an Admin or Owner, and whom the run works for
  const decides = roleMayUseRiskySettings(reader.role)
  for (const r of rows) q.more.set(`automation_run:${r.id}`, { messageId: r.messageId, documentId: null })
  return found(rows, (r) => ({
    ...common('automation_run', r, reader.mayRun.automations),
    runId: r.id,
    automation: { id: r.automationId, name: r.name },
    action: r.action,
    test: r.test,
    step: r.status === 'queued' ? 'starting' : null,
    decisions: r.state === 'needs_you' && r.decisions > 0 && r.tool !== null ? { count: r.decisions, tool: r.tool, mayDecide: decides || r.mayDecide === true } : null,
    webhookStatus: r.webhookStatus,
  }))
}

type Answer = Extract<AgentWork, { kind: 'chat_answer' }>
interface AnswerRow extends Row {
  chatId: string
  documentId: string | null
  todoDone: number
  todoTotal: number
  questions: number
  isLast: boolean
}

async function chatAnswers(q: Question): Promise<Found> {
  const { tx, projectId, reader, since } = q
  if (!reader.chats) return { total: 0, active: 0, items: [] }
  // a chat is touched when somebody asks in it: an answer that ended in the last day was asked for in the last two
  const touched = new Date(since.getTime() - 24 * HOUR_MS)
  const rows = await tx.named('specs.agents_at_work.chat_answers')<AnswerRow>`
    with f as (${first(
      q,
      tx.fragment`
        select m.id, m.org_id, m.chat_id, m.error_code, m.todo -> 'lines' as todo, m.questions, m.taken is not null as has_lists, c.context ->> 'documentId' as document_id, l.is_last, coalesce(m.finished_at, m.created_at) as since, l.in_line,
          case m.status when 'streaming' then case when l.in_line then 'waits' else 'running' end when 'failed' then 'failed' when 'canceled' then 'stopped' else case when (m.questions is not null or m.taken is not null) and l.is_last then 'needs_you' else 'done' end end as state
        from spec_agent_chats c join spec_agent_chat_messages m on m.org_id = c.org_id and m.chat_id = c.id and m.role = 'agent'
        cross join lateral (select not exists (select 1 from spec_agent_chat_messages n where n.org_id = m.org_id and n.chat_id = m.chat_id and n.created_at > m.created_at) as is_last,
          m.status = 'streaming' and ${inLine(tx, tx.fragment`'chat:' || m.id`)} as in_line) l
        where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.user_id = ${reader.userId} and c.deleted_at is null and c.automation_run_id is null and c.updated_at >= ${touched}
          and (m.status = 'streaming' or (m.finished_at >= ${since} and m.finished_at - m.created_at >= make_interval(secs => ${AGENT_WORK_LIMITS.longAnswerSeconds})))
          and not exists (select 1 from recovery_jobs j where j.org_id = m.org_id and j.message_id = m.id)`,
    )})
    select f.id, f.state, f.in_line as "inLine", f.since, f.total, f.active, f.error_code as "errorCode", f.chat_id as "chatId", f.document_id as "documentId", greatest(coalesce(jsonb_array_length(f.questions), 0), case when f.has_lists then 1 else 0 end) as questions, t.done as "todoDone", t.total as "todoTotal", f.is_last as "isLast"
    from f cross join lateral (
      select count(*) filter (where l ->> 'state' = 'done')::int as done, count(*) filter (where l ->> 'state' <> 'left_out')::int as total from jsonb_array_elements(coalesce(f.todo, '[]'::jsonb)) l) t
    order by ${rankSql(tx)}, f.since desc, f.id`
  for (const r of rows) q.more.set(`chat_answer:${r.id}`, { messageId: r.id, documentId: r.documentId })
  return found(rows, (r) => ({
    ...common('chat_answer', r, r.isLast),
    chatId: r.chatId,
    messageId: r.id,
    about: null,
    step: null,
    progress: r.state === 'running' && r.todoTotal > 0 ? { done: r.todoDone, total: r.todoTotal } : null,
    questions: r.state === 'needs_you' ? r.questions : 0,
  }))
}

type Recovery = Extract<AgentWork, { kind: 'recovery_run' }>
interface RecoveryRow extends Row {
  of: Recovery['of']
  isWhole: boolean
  runState: string
  pause: Exclude<Recovery['waitsFor'], 'start' | 'next_day'> | 'daily_limit'
  done: number
  areas: number
}

async function recoveryRuns(q: Question): Promise<Found> {
  const { tx, projectId, reader, since } = q
  const rows = await tx.named('specs.agents_at_work.recovery_runs')<RecoveryRow>`
    with f as (${first(
      q,
      tx.fragment`
        select r.id, r.org_id, r.error, r.kind, r.way = 'tree' as is_whole, r.state as run_state, r.pause, n.in_line,
          case r.state when 'planning' then 'running' when 'reading' then 'running' when 'running' then case when n.in_line then 'waits' else 'running' end when 'planned' then 'needs_you' when 'paused' then case r.pause when 'daily_limit' then 'waits' else 'needs_you' end else r.state end as state,
          case r.state when 'planning' then r.created_at when 'reading' then r.created_at when 'planned' then coalesce(r.read_at, r.planned_at, r.created_at) when 'running' then coalesce(r.started_at, r.created_at) when 'paused' then r.updated_at
            else coalesce(r.ended_at, r.updated_at) end as since
        from recovery_runs r
        -- none of its areas is at work, and at least one waits in line
        cross join lateral (
          select r.state = 'running' and coalesce(bool_and(${inLine(tx, tx.fragment`'chat:' || j.message_id`)}), false) as in_line from recovery_jobs j where j.org_id = r.org_id and j.run_id = r.id and j.state = 'running') n
        where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and (r.ended_at is null or r.ended_at >= ${since})`,
    )})
    select f.id, f.state, f.in_line as "inLine", f.since, f.total, f.active, f.error as "errorCode", f.kind as of, f.is_whole as "isWhole", f.run_state as "runState", f.pause, n.done, n.areas
    from f cross join lateral (
      select count(*) filter (where a.state in ('done', 'failed'))::int as done, count(*)::int as areas from (
        select state from recovery_areas a where a.org_id = f.org_id and a.run_id = f.id and a.state <> 'left_out'
        union all select state from recovery_readings a where a.org_id = f.org_id and a.run_id = f.id and a.kind in ('code', 'documents') and f.run_state = 'reading') a) n
    order by ${rankSql(tx)}, f.since desc, f.id`
  const writing = await writingOf(tx, rows.flatMap((r) => (r.of === 'write' && (r.runState === 'running' || r.runState === 'paused') ? [r.id] : [])))
  return found(rows, (r) => ({
    ...common('recovery_run', r, reader.mayRun.recovery),
    runId: r.id,
    of: r.of,
    ...(r.isWhole && r.of === 'write' ? { isWhole: true as const } : {}),
    step: r.state !== 'running' ? null : r.runState === 'planning' || r.runState === 'reading' ? r.runState : 'working',
    waitsFor: r.runState === 'planned' ? 'start' : r.runState !== 'paused' ? null : r.pause === 'daily_limit' ? 'next_day' : (r.pause ?? 'person'),
    progress: r.areas > 0 && r.runState !== 'planning' ? { done: r.done, total: r.areas } : null,
    ...(writing.has(r.id) ? { writing: writing.get(r.id)! } : {}),
  }))
}

type Job = Extract<AgentWork, { kind: 'document_job' }>
interface JobRow extends Row {
  job: Job['job']
  status: string
  suggestions: number
  documentId: string | null
  documentKind: AgentWorkDocument['kind'] | null
  documentName: string | null
  documentTitle: string | null
  specId: string | null
  specSlug: string | null
  specName: string | null
}

/**
 * What a person asked for on a document. A job of an automation is its run's. One that left nothing behind is told as long as somebody
 * could try it again: not once the page is approved, nor when it was begun anew (QAL-1).
 */
async function documentJobs(q: Question): Promise<Found> {
  const { tx, projectId, reader, since } = q
  const rows = await tx.named('specs.agents_at_work.document_jobs')<JobRow>`
    with f as (${first(
      q,
      tx.fragment`
        select j.id, j.error_code, j.kind, j.status, j.suggestion_count, d.id as document_id, d.kind as document_kind, d.name as document_name, d.title as document_title, s.id as spec_id, s.slug, s.title as spec_title, n.in_line,
          case when n.in_line then 'waits' when j.status in ('queued', 'dispatched', 'running') then 'running' when j.status = 'succeeded' then 'done' when j.status = 'canceled' then 'stopped' else 'failed' end as state,
          coalesce(j.finished_at, j.started_at, j.created_at) as since
        from agent_jobs j
        left join spec_documents d on d.org_id = j.org_id and d.id = j.document_id
        left join specs s on s.org_id = j.org_id and s.id = case when j.spec_id is null then d.spec_id else j.spec_id end
        cross join lateral (select j.status = 'queued' and ${inLine(tx, tx.fragment`'job:' || j.id`)} as in_line) n
        where j.org_id = ${tx.orgId} and j.project_id = ${projectId} and j.source = 'person' and j.kind = any(${`{${AGENT_JOB_KINDS.join(',')}}`}::text[])
          and (j.status in ('queued', 'dispatched', 'running') or j.finished_at >= ${since}) and d.deleted_at is null and s.deleted_at is null
          and (j.status in ('queued', 'dispatched', 'running', 'succeeded') or not (
            s.workflow -> 'approvals' -> d.kind is not null
            or exists (select 1 from agent_jobs n where n.org_id = j.org_id and n.project_id = j.project_id and n.document_id = j.document_id and n.kind = j.kind and n.source = 'person' and n.created_at > j.created_at)))`,
    )})
    select f.id, f.state, f.in_line as "inLine", f.since, f.total, f.active, f.error_code as "errorCode", f.kind as job, f.status, f.suggestion_count as suggestions,
      f.document_id as "documentId", f.document_kind as "documentKind", f.document_name as "documentName", left(f.document_title, 200) as "documentTitle", f.spec_id as "specId", f.slug as "specSlug", left(f.spec_title, 200) as "specName"
    from f
    order by ${rankSql(tx)}, f.since desc, f.id`
  return found(rows, (r) => ({
    ...common('document_job', r, reader.mayRun.jobs(r.job)),
    jobId: r.id,
    job: r.job,
    document:
      r.documentId === null || r.documentKind === null
        ? null
        : { documentId: r.documentId, specId: r.specId, specSlug: r.specSlug, specName: r.specName, kind: r.documentKind, name: r.documentName, title: r.documentTitle ?? '' },
    spec: r.specSlug === null ? null : { slug: r.specSlug, name: r.specName ?? '' },
    step: r.state !== 'running' ? null : r.status === 'queued' ? 'starting' : 'working',
    suggestions: r.state === 'done' ? r.suggestions : null,
  }))
}

const READ: Record<AgentWorkKind, (q: Question) => Promise<Found>> = {
  cloud_run: cloudRuns,
  automation_run: automationRuns,
  chat_answer: chatAnswers,
  recovery_run: recoveryRuns,
  document_job: documentJobs,
}

/**
 * The step that an answer of the agent is at, and the document that a chat is about: in a query of their own over the few entries that
 * are shown, because the rights of these tables take longer to work out than all the rest of an answer's row, and a project where
 * nothing answers needs neither.
 */
async function withMore(q: Question, items: AgentWork[]): Promise<AgentWork[]> {
  const { tx, projectId } = q
  const of = (item: AgentWork) => q.more.get(item.id)
  const messages = items.flatMap((i) => (i.state === 'running' && i.step === null ? (of(i)?.messageId ?? []) : [])).filter(isUuid)
  const documents = items.flatMap((i) => of(i)?.documentId ?? []).filter(isUuid)
  // the step that runs or ran last, of the agent itself and not of one of its helpers
  const steps = messages.length === 0 ? [] : await tx.named('specs.agents_at_work.steps')<{ id: string; step: Answer['step'] }>`
    select m.id, (select s.kind from spec_agent_chat_steps s where s.org_id = ${tx.orgId} and s.message_id = m.id and s.helper is null order by s.position desc limit 1) as step
    from unnest(${`{${messages.join(',')}}`}::uuid[]) m (id)`
  const about = documents.length === 0 ? [] : await tx.named('specs.agents_at_work.documents')<{ id: string; title: string; specName: string | null }>`
    select d.id, left(d.title, 200) as title, left(s.title, 200) as "specName" from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = any(${`{${documents.join(',')}}`}::uuid[]) and d.deleted_at is null`
  return items.map((item) => {
    if (item.kind !== 'chat_answer' && item.kind !== 'automation_run') return item
    const step = steps.find((s) => s.id === of(item)?.messageId)?.step ?? null
    if (item.kind === 'automation_run') return { ...item, step: item.step ?? step }
    const document = about.find((d) => d.id === of(item)?.documentId)
    return { ...item, step, about: document ? { title: document.title, specName: document.specName } : null }
  })
}

// ── the list ────────────────────────────────────────────────────────────────

/** The automations that run by themselves, and the soonest time that one of them has. Those of an organisation that paused all of them do not. */
async function automationsOn({ tx, projectId, reader }: Question): Promise<AgentsAtWork['automations']> {
  const [row] = await tx.named('specs.agents_at_work.automations_on')<{ on: number; nextAt: Date | null }>`
    select count(*)::int as "on", min(a.next_run_at) filter (where a.next_run_at > ${new Date(reader.now)}) as "nextAt"
    from automations a join organizations o on o.id = a.org_id
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.enabled and a.paused_reason is null and o.automations_paused_at is null`
  return { on: row?.on ?? 0, nextAt: row?.nextAt?.toISOString() ?? null }
}

export interface WorkEnv {
  logger: Pick<Logger, 'warn'>
  /** Tests only: throws for the kind that should fail. */
  beforeKind?(kind: AgentWorkKind): void
}

export async function readAgentsAtWork(env: WorkEnv, tx: OrgTx, projectId: string, reader: WorkReader, limit: number): Promise<AgentsAtWork> {
  const q: Question = { tx, projectId, reader, limit, more: new Map(), since: new Date(reader.now - AGENT_WORK_LIMITS.endedHours * HOUR_MS) }
  const all: Found[] = []
  const missing: AgentWorkKind[] = []
  // one savepoint for all of them: they only read, so going back to it undoes nothing but the failure
  await tx.named('specs.agents_at_work.begin')`savepoint agents_at_work`
  const failed = async (kind: AgentWorkKind | null, err: unknown) => {
    await tx.named('specs.agents_at_work.undo')`rollback to savepoint agents_at_work`
    env.logger.warn('A part of what agents do in a project could not be read', { event: 'specs.agents_at_work.failed', kind, project_id: projectId, err })
  }
  for (const kind of AGENT_WORK_KINDS) {
    try {
      env.beforeKind?.(kind)
      all.push(await READ[kind](q))
    } catch (err) {
      await failed(kind, err)
      missing.push(kind)
    }
  }
  let items = all.flatMap((f) => f.items).sort(compareWork).slice(0, limit)
  try {
    items = await withMore(q, items)
  } catch (err) {
    // the entries are right without their step
    await failed(null, err)
  }
  const sum = (of: 'total' | 'active') => all.reduce((n, f) => n + f[of], 0)
  return { total: sum('total'), active: sum('active'), items, automations: await automationsOn(q), missing }
}
