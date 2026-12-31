/**
 * What agents do in a made-up project (SHL-4), written straight into the tables as the code that runs them leaves them: for the
 * integration tests, for the tests in a browser, and for a demo project to look at. Every text that a person asked with or that an agent
 * wrote is {@link SECRET}: an answer that has the word tells too much.
 */
import type { AgentWork, AutomationEffectivePermissions, CloudRunTryLine } from '@nexgile/platform-client'
import { aSpec, type Admin } from '../../../handover/__tests__/world.ts'

const id = () => Bun.randomUUIDv7()
const MINUTE = 60_000

export const SECRET = 'xylophone'
const MAY = {
  projectRole: 'editor', mayRunAgentJob: true, mayStartCloudTask: false, maySendWebhook: false, mayChangeWorkItemStatus: true, mayOpenPullRequests: false, cloudTaskPermissionMode: 'safe',
  maxCostUsd: 5, webhookAllowedHosts: [], allowedSourceSlugs: [], mayRunAgentPrompt: true,
} satisfies Omit<AutomationEffectivePermissions, 'runAsUserId'>
const TRIED = [{ line: 1, text: SECRET, result: 'holds', sentence: `It showed ${SECRET}.` }] satisfies CloudRunTryLine[]

export interface WorkFor {
  orgId: string
  projectId: string
  /** Who asked for it. */
  person: string
  now: number
}
/** A row's own times and columns, beside the ones that every row needs. */
type Of = { at?: number; endedAt?: number | null }
const when = (o: WorkFor, of: Of) => new Date(of.at ?? o.now - MINUTE)
const ended = (of: Of) => (of.endedAt == null ? null : new Date(of.endedAt))

/** A repository and the workspace of a person that holds it, which a cloud run needs. */
export async function aWorkspace(sql: Admin, o: WorkFor): Promise<{ workspaceId: string; repositoryId: string }> {
  const [installation, repositoryId, workspaceId] = [id(), id(), id()]
  const name = repositoryId.slice(-8)
  await sql`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, created_at, updated_at)
    values (${installation}, ${o.orgId}, 'github', ${installation}, ${`shop-${name}`}, 'organization', 'selected', '{}'::jsonb, now(), now())`
  await sql`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repositoryId}, ${o.orgId}, ${installation}, 'github', ${repositoryId}, ${`shop-${name}/shop`}, 'main', true, ${`https://github.com/shop-${name}/shop`}, ${`https://github.com/shop-${name}/shop.git`}, now())`
  await sql`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${workspaceId}, ${o.orgId}, ${`shop-${name}`}, ${o.person}, 'interactive', 'stopped', 'stopped', now(), 'fake', now())`
  return { workspaceId, repositoryId }
}

export async function anItem(sql: Admin, o: WorkFor, title: string): Promise<{ id: string; number: number }> {
  const item = id()
  const [row] = await sql<Array<{ number: number }>>`insert into work_items (id, org_id, project_id, number, title) values (${item}, ${o.orgId}, ${o.projectId},
    (select greatest(max(number), 200000) + 1 from work_items where org_id = ${o.orgId} and project_id = ${o.projectId}), ${title}) returning number`
  return { id: item, number: row!.number }
}

export interface CloudOf extends Of {
  title?: string
  /** The item it builds; null: a task without one; absent: a new one. */
  item?: string | null
  status?: string
  heldBy?: 'active_runs' | 'daily_budget'
  waitsFor?: string[]
  threadState?: string
  mode?: 'code' | 'chat'
  prUrl?: string
  errorCode?: string
  automationRunId?: string
  story?: string
  /** The steps of its round, as `<step>:<state>`. */
  steps?: string[]
  /** It was tried out in the running application, with a video this long that can be watched, or that is `gone` after its days. */
  recorded?: number
  isVideoGone?: boolean
}
export async function aCloudRun(sql: Admin, o: WorkFor, at: { workspaceId: string; repositoryId: string }, of: CloudOf = {}): Promise<string> {
  const run = id()
  const item = of.item === undefined ? (await anItem(sql, o, of.title ?? 'Merge the older basket')).id : of.item
  const status = of.status ?? 'running'
  const over = ['finished', 'failed', 'stopped', 'refused'].includes(status)
  const began = when(o, of)
  await sql`insert into work_item_runs (id, org_id, project_id, work_item_id, task_title, workspace_id, repository_id, requested_by, source, automation_run_id, budget_usd, mode, status, held_by, waits_for, thread_state, pr_url,
      error_code, error_message, story_id, story_title, created_at, started_at, updated_at, last_event_at, finished_at)
    values (${run}, ${o.orgId}, ${o.projectId}, ${item}, ${item === null ? `Task ${SECRET}` : null}, ${at.workspaceId}, ${at.repositoryId}, ${o.person}, ${of.automationRunId ? 'automation' : 'person'}, ${of.automationRunId ?? null}, 5,
      ${of.mode ?? 'code'}, ${status}, ${of.heldBy ?? null}, ${of.waitsFor ?? []}, ${of.threadState ?? null}, ${of.prUrl ?? null}, ${of.errorCode ?? null}, ${over ? `The agent said ${SECRET}` : null},
      ${of.story ? 'story-1' : null}, ${of.story ?? null}, ${began}, ${status === 'queued' ? null : began}, ${began}, ${began}, ${over ? (ended(of) ?? began) : null})`
  for (const step of of.steps ?? []) {
    const [name, state] = step.split(':') as [string, string]
    await sql`insert into work_item_run_steps (org_id, run_id, round, step, state, summary, active_since) values (${o.orgId}, ${run}, 1, ${name}, ${state}, ${`Did ${SECRET}`}, ${state === 'running' ? began : null})`
  }
  if (of.recorded !== undefined) {
    await sql`insert into work_item_run_tries (org_id, run_id, round, time, state, kind, lines, recording_seconds, tried_at)
      values (${o.orgId}, ${run}, 1, 1, 'tried', 'web', ${TRIED}::jsonb, ${of.recorded}, ${began})`
    const [film, video] = [id(), id()]
    await sql`insert into objects (id, org_id, class, bucket, key, file_name, content_type, size_bytes, state, created_at, ready_at)
      values (${video}, ${o.orgId}, 'run_film', 'objects', ${`orgs/${o.orgId}/run_film/${video}`}, 'video.webm', 'video/webm', 10, 'ready', ${began}, ${began})`
    await sql`insert into work_item_run_films (id, org_id, run_id, round, time, tried_at, width, height, seconds, video_bytes, video_sha256, video_id, picture_token, created_at, arrived_at)
      values (${film}, ${o.orgId}, ${run}, 1, 1, ${began}, 1280, 720, ${of.recorded}, 10, ${'0'.repeat(64)}, ${video}, ${`a-token-of-the-film-${film}`}, ${began}, ${of.isVideoGone ? new Date(began.getTime() - 90 * 86_400_000) : began})`
  }
  return run
}

export interface AutomationOf {
  name?: string
  /** Whom it works for; the person who made it without one. */
  runAs?: string
  action?: Record<string, unknown>
  enabled?: boolean
  nextRunAt?: number | null
}
export async function anAutomation(sql: Admin, o: WorkFor, of: AutomationOf = {}): Promise<string> {
  const automation = id()
  await sql`insert into automations (id, org_id, project_id, name, enabled, run_as_user_id, run_as_accepted_at, trigger, action, restrictions, accepted_restrictions, next_run_at, created_by)
    values (${automation}, ${o.orgId}, ${o.projectId}, ${of.name ?? 'Sort new feedback'}, ${of.enabled ?? true}, ${of.runAs ?? o.person}, now(), '{"type": "schedule", "cron": "0 6 * * *", "timezone": "UTC"}'::jsonb,
      ${of.action ?? { type: 'agent_prompt', instructions: `Sort what came in, ${SECRET}.` }}::jsonb, '{}'::jsonb, '{}'::jsonb, ${of.nextRunAt == null ? null : new Date(of.nextRunAt)}, ${o.person})`
  return automation
}

export interface AutomationRunOf extends Of {
  status?: string
  errorCode?: string
  test?: boolean
  threadRef?: Record<string, string>
  agentJobId?: string
  webhookStatus?: number
  /** The tools of the calls that wait for a decision. */
  calls?: string[]
  runAs?: string
}
export async function anAutomationRun(sql: Admin, o: WorkFor, automationId: string, of: AutomationRunOf = {}): Promise<string> {
  const run = id()
  const status = of.status ?? 'running'
  const at = when(o, of)
  const over = ['succeeded', 'failed', 'canceled', 'skipped'].includes(status)
  await sql`insert into automation_runs (id, org_id, automation_id, trigger_summary, effective_permissions, status, skipped_reason, error_code, test, thread_ref, agent_job_id, webhook_status, created_at, started_at, finished_at)
    values (${run}, ${o.orgId}, ${automationId}, ${{ type: 'schedule', word: SECRET }}::jsonb, ${{ ...MAY, runAsUserId: of.runAs ?? o.person }}::jsonb, ${status}, ${status === 'skipped' ? 'quota_exceeded' : null}, ${of.errorCode ?? null},
      ${of.test ?? false}, ${of.threadRef ?? null}::jsonb, ${of.agentJobId ?? null}, ${of.webhookStatus ?? null}, ${at}, ${status === 'queued' ? null : at}, ${over ? (ended(of) ?? at) : null})`
  for (const [n, tool] of (of.calls ?? []).entries()) {
    await sql`insert into automation_pending_calls (id, org_id, run_id, chat_id, message_id, tool, arguments, reason, status, created_at, expires_at)
      values (${id()}, ${o.orgId}, ${run}, ${id()}, ${id()}, ${tool}, ${{ text: SECRET }}::jsonb, ${`Because ${SECRET}`}, 'pending', ${new Date(at.getTime() + n)}, ${new Date(o.now + 6 * 86_400_000)})`
  }
  return run
}

export interface AnswerOf extends Of {
  status?: 'streaming' | 'done' | 'failed' | 'canceled'
  errorCode?: string
  documentId?: string
  steps?: Array<{ kind: string; helper?: number }>
  todo?: Array<'done' | 'open' | 'doing' | 'left_out'>
  /** It ended with this many questions. */
  asks?: number
  automationRunId?: string
}
/** A chat of the person with one question and the agent's answer to it. */
export async function anAnswer(sql: Admin, o: WorkFor, of: AnswerOf = {}): Promise<{ chatId: string; messageId: string }> {
  const [chatId, messageId] = [id(), id()]
  const status = of.status ?? 'streaming'
  const at = when(o, of)
  const until = status === 'streaming' ? null : (ended(of) ?? new Date(o.now))
  await sql`insert into spec_agent_chats (id, org_id, project_id, user_id, title, context, automation_run_id, automation_message_id, created_at, updated_at)
    values (${chatId}, ${o.orgId}, ${o.projectId}, ${o.person}, ${`What about ${SECRET}?`}, ${of.documentId ? { kind: 'document', documentId: of.documentId } : { kind: 'project' }}::jsonb, ${of.automationRunId ?? null}, ${of.automationRunId ? messageId : null}, ${at}, ${at})`
  await sql`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, created_at, finished_at) values (${id()}, ${o.orgId}, ${chatId}, 'person', ${`What about ${SECRET}?`}, 'done', ${new Date(at.getTime() - 1)}, ${new Date(at.getTime() - 1)})`
  await sql`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, error_code, todo, questions, max_cost_usd, created_at, finished_at)
    values (${messageId}, ${o.orgId}, ${chatId}, 'agent', ${`About ${SECRET}`}, ${status}, ${of.errorCode ?? null}, ${of.todo ? { lines: of.todo.map((state, n) => ({ id: `t${n + 1}`, words: `Look at ${SECRET}`, state })), more: 0 } : null}::jsonb,
      ${of.asks ? Array.from({ length: of.asks }, () => ({ text: `Is it ${SECRET}?`, options: [] })) : null}::jsonb, 5, ${at}, ${until})`
  for (const [n, step] of (of.steps ?? []).entries()) await aStep(sql, o, messageId, n + 1, step)
  return { chatId, messageId }
}
export async function aStep(sql: Admin, o: WorkFor, messageId: string, position: number, step: { kind: string; helper?: number }): Promise<void> {
  await sql`insert into spec_agent_chat_steps (org_id, message_id, position, kind, tool, state, started_seq, started_at, helper) values (${o.orgId}, ${messageId}, ${position}, ${step.kind}, ${`${SECRET}_tool`}, 'running', ${position}, now(), ${step.helper ?? null})`
  await sql`update spec_agent_chat_messages set steps_seq = ${position}, step_count = ${position} where id = ${messageId}`
}

export interface RecoveryOf extends Of {
  state?: string
  pause?: string
  error?: string
  kind?: 'write' | 'check'
  /** The state of each of its areas. */
  areas?: string[]
}
export async function aRecoveryRun(sql: Admin, o: WorkFor, of: RecoveryOf = {}): Promise<string> {
  const run = id()
  const state = of.state ?? 'running'
  const at = when(o, of)
  await sql`insert into recovery_runs (id, org_id, project_id, kind, state, pause, error, files_per_area, created_by, started_by, created_at, planned_at, read_at, started_at, ended_at, updated_at)
    values (${run}, ${o.orgId}, ${o.projectId}, ${of.kind ?? 'write'}, ${state}, ${of.pause ?? null}, ${of.error ?? null}, 20, ${o.person}, ${o.person}, ${state === 'planned' ? new Date(at.getTime() - 1_800_000) : at}, ${state === 'planning' ? null : state === 'planned' ? new Date(at.getTime() - 1_800_000) : at}, ${state === 'planned' ? at : null}, ${['planning', 'planned'].includes(state) ? null : at},
      ${['done', 'stopped', 'failed'].includes(state) ? (ended(of) ?? at) : null}, ${at})`
  for (const [n, area] of (of.areas ?? []).entries()) {
    await sql`insert into recovery_areas (id, org_id, project_id, run_id, position, repository_name, name, paths, files, state, reason) values (${id()}, ${o.orgId}, ${o.projectId}, ${run}, ${n + 1}, 'shop/shop', ${`src/${SECRET}`}, ${[{ path: `src/${SECRET}/index.ts`, files: 3 }]}::jsonb, 3, ${area}, ${area === 'left_out' ? SECRET : null})`
  }
  return run
}

export interface JobOf extends Of {
  kind?: string
  status?: string
  errorCode?: string
  source?: 'person' | 'automation'
  suggestions?: number
  spec?: { id: string; documentId: string }
}
export async function aJob(sql: Admin, o: WorkFor, of: JobOf = {}): Promise<string> {
  const job = id()
  const status = of.status ?? 'running'
  const at = when(o, of)
  const over = !['queued', 'dispatched', 'running'].includes(status)
  const spec = of.spec ?? (await aSpec(sql, { orgId: o.orgId, projectId: o.projectId, title: 'Pay by card' }))
  await sql`insert into agent_jobs (id, org_id, project_id, spec_id, document_id, kind, source, requested_by, status, instruction, base_versions, max_cost_usd, suggestion_count, error_code, error_detail, created_at, started_at, finished_at)
    values (${job}, ${o.orgId}, ${o.projectId}, ${spec.id}, ${spec.documentId}, ${of.kind ?? 'refine'}, ${of.source ?? 'person'}, ${o.person}, ${status}, ${over ? null : `Write about ${SECRET}`}, '[]'::jsonb, 1, ${of.suggestions ?? 0}, ${of.errorCode ?? null},
      ${of.errorCode ? SECRET : null}, ${at}, ${status === 'queued' ? null : at}, ${over ? (ended(of) ?? at) : null})`
  return job
}

/** One of each kind at work, the first a minute old and each a minute older than the one before; their ids as the list has them. */
export async function oneOfEach(sql: Admin, o: WorkFor): Promise<Record<AgentWork['kind'], string>> {
  const at = (n: number) => o.now - n * MINUTE
  const cloud = await aCloudRun(sql, o, await aWorkspace(sql, o), { at: at(1), steps: ['plan:done', 'build:running', 'tests:waits'] })
  const automation = await anAutomationRun(sql, o, await anAutomation(sql, o), { at: at(2) })
  const answer = await anAnswer(sql, o, { at: at(3), steps: [{ kind: 'code' }], todo: ['done', 'doing', 'open', 'left_out'] })
  const recovery = await aRecoveryRun(sql, o, { at: at(4), areas: ['done', 'running', 'waiting', 'left_out'] })
  const job = await aJob(sql, o, { at: at(5) })
  return { cloud_run: `cloud_run:${cloud}`, automation_run: `automation_run:${automation}`, chat_answer: `chat_answer:${answer.messageId}`, recovery_run: `recovery_run:${recovery}`, document_job: `document_job:${job}` }
}
