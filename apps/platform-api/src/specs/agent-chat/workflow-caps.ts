/**
 * BRN-1.1 (BRN-1 step 4): the caps of a turn that runs a workflow skill. A guided workflow (GRN-1's Get started,
 * BRN-1's Reverse engineering; so does RPL-1.2's Parity) is many turns, one per step and per feature, and one step reads far more than a question
 * does: such a turn may run `SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS` (15 minutes) and cost
 * `SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD` (5 USD) instead of a turn's 3 minutes and 0.50 USD, set by operators.
 *
 * - **Which turns.** A turn runs a workflow skill when its question chose a project's copy of one with "/" (AGT-3), or,
 *   for a question that chose none (a typed follow-up, or the answers of a Questions card, which cannot choose one), when
 *   the chat's last question that chose a skill chose one, or an answer since then read one: a run goes on in its chat
 *   until a question chooses another skill. And a turn whose agent takes one by itself, because of what the person wrote
 *   ("continue reverse engineering"), has the caps from then on (`longRunRead`, service.ts `raiseTurnCaps`, #1346): it
 *   used to be cut after 3 minutes with nothing written, however often it was asked. A workflow skill is known by the source of the project's copy (`spec_documents.skill_source`, set by the
 *   server; an edit of the copy's text cannot make another skill one): `WORKFLOW_SKILL_SOURCES`. The copy must still be
 *   there and readable by the person, the person one who may follow a workflow (who may suggest in the project:
 *   Commenters and above, as GRN-1.1's workflow tools ask), and the kill switches `specs.agent_chat_skills` and
 *   `specs.agent_workflows` on.
 *   An automation's turn never has them (it follows no guided workflow, GRN-1.1).
 * - **Only within the day's cost.** The raised cap is what the streaming turn reserves in the organisation's daily
 *   agent cost (`dailyCostDecision`): when the day's cost leaves no room for it, the turn runs with the turn's own caps
 *   (and is refused as any turn is when there is no room for those either).
 * - **SCP-1's `demand-list`** is no guided workflow, but as long: it reads a tender section by section. It has the same
 *   caps under the same checks; what it read is kept with the list, so a run that stops goes on at the next section.
 * - **SCP-12's `missing-topics`** neither: it looks for more than twenty topics in all documents of the project. What it
 *   recorded is kept with the project.
 * - **RPO-10's `compare-releases`** neither: it reads what differs between two releases, area by area. Its report says
 *   which areas are left.
 * - **SCP-6's `questions-for-roles`** neither: it reads the open points, the missing topics and the documents they are
 *   about before it proposes one set for each role, at the end.
 * - **The reviews** (GRN-4's `review-requirements` and `review-design`, SYNC-2's `requirements-and-design-in-step`, BRN-3.3's
 *   `link-design-to-code`) neither: each reads a whole document, those around it and the code, and writes its comments or
 *   suggestions at the end. In a turn's own time a review of a real design was stopped before it had left one.
 * - **Plan first** (GRN-7) neither. The answer that carries out a plan (the person picked an option of its card)
 *   changes the requirements, the design and the work items of that option in one turn: in a turn's own time a slower
 *   model was stopped while it still read the writing rules, with nothing written. The answer that makes the plan reads
 *   the same documents and the code before it offers its options at the end: the same model was stopped before the first.
 * - **The tools that go through a whole project** (`LONG_TOOLS`) neither: they have no skill, their request comes from a
 *   button ("Have the agent fill the list"), and the agent reads both systems' documents before it hands in its one
 *   proposal. A turn that calls one has the caps from then on, as one that takes a skill: the agent used to be stopped
 *   after 3 minutes, its list was cut to what it had, and the chat said only that the answer took too long (#1113).
 *   The button's request says which tool it is for (`task` of the send), and has the caps from the start: an agent that
 *   searched the documents before it called the tool was stopped all the same, with nothing proposed (#1123).
 * - **Helpers** (LIV-3) neither. An answer whose agent asked helpers has several readings to do and to put together: it has the
 *   caps from the first helper on, for whoever asked, since helpers only read. All of them count inside the one cost cap.
 * - **A request to write** (TIM-1, only with the switch `specs.full_depth`): its words say so (`asksToWrite`), it goes on with an answer whose work ended
 *   before all was written, or the agent begins to write: its first call of one of the `WRITING_TOOLS`, or its own list plans pages (`plansToWrite`).
 *   Such an answer, and every other long run that writes, goes on over several parts when one is not enough (work.ts).
 * - A turn that passes its cap ends as every turn does, `failed` / `cost_limit` or `timeout`; the workflow's progress
 *   is what its last `set_workflow_state` saved (each save commits at once), so the run resumes from the last finished
 *   step.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentChatTask } from '@nexgile/platform-client/schemas/specs-agent-chat'
import type { SpecAgentWorkflow } from '@nexgile/platform-client/schemas/specs-workflows'
import { asksToGoOn, asksToWrite } from '@nexgile/spec-model/writing-request'
import type { SpecsAgentConfig } from '../../config.ts'
import { dailyCostDecision, type CostDecision } from '../agent-jobs/limits.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import type { TurnAnswerRef } from './skill-rules.ts'
import { readableSkill } from './skills.ts'
import { capOfPart, firstPart, workOf, WORK_PART_MIN_USD, type StoredWork } from './work.ts'

/**
 * The built-in skills that run a guided workflow, by the source of a project's copy (SSK-3's catalogue,
 * `packages/spec-model/src/skills/builtin/<name>.md`). Their files come with their stories: GRN-1.2's `get-started.md`
 * and BRN-1.2's `reverse-engineering.md`; `demand-list.md` is SCP-1's. RPL-1.2's `parity.md` reads two systems folder by
 * folder; SCP-12's `missing-topics.md` looks for each topic in all documents; RPO-10's `compare-releases.md` goes through
 * the code of two releases; SCP-6's `questions-for-roles.md` reads all that is open before it writes to anybody;
 * the reviews read a document and all around it before they write their first comment.
 */
export const WORKFLOW_SKILL_SOURCES: Readonly<Record<string, LongRun>> = Object.freeze({
  'builtin/get-started': 'get_started',
  'builtin/reverse-engineering': 'reverse_engineering',
  // SCP-13: a run of the same workflow about code that nobody works with yet
  'builtin/prototype-to-product': 'reverse_engineering',
  'builtin/demand-list': 'demand_list',
  'builtin/parity': 'parity',
  'builtin/missing-topics': 'missing_topics',
  'builtin/compare-releases': 'compare_releases',
  'builtin/questions-for-roles': 'questions_for_roles',
  'builtin/review-requirements': 'review',
  'builtin/review-design': 'review',
  'builtin/requirements-and-design-in-step': 'review',
  'builtin/link-design-to-code': 'review',
})

/** What a turn with the raised caps runs: a guided workflow, SCP-1's reading of a tender, RPL-1.2's run through a parity plan, SCP-12's check for missing topics, RPO-10's comparison of two releases, SCP-6's questions for each role, a review of a whole document, or the changes of a picked plan, or a tool that goes through a whole project (`LONG_TOOLS`). */
export type LongRun = SpecAgentWorkflow | 'demand_list' | 'parity' | 'missing_topics' | 'compare_releases' | 'questions_for_roles' | 'review' | 'plan' | 'closing' | 'switch_over' | 'platform_upgrade' | 'merge' | 'helpers' | 'writing'

/**
 * The tools whose turn takes long although no skill says so: each is called first to read what it is about, then the agent
 * goes through the documents of the project (of the old and the new system), then it is called again with what was found.
 */
export const LONG_TOOLS = Object.freeze({
  propose_closing: 'closing',
  propose_cutover: 'switch_over',
  propose_difference_reasons: 'parity',
  check_platform_upgrade: 'platform_upgrade',
  propose_merge: 'merge',
} as const satisfies Record<Exclude<AgentChatTask, 'new_change' | 'go_on'>, LongRun>)
export type LongTool = keyof typeof LONG_TOOLS

/** TIM-1: the tools an agent writes pages, requirements and lists of them with: from the first call on the answer has the time of longer work. */
const WRITING_TOOLS: ReadonlySet<string> = new Set([
  'propose_document', 'suggest_spec_change', 'propose_structure', 'propose_work_items', 'propose_test_cases', 'propose_test_data', 'propose_contract', 'propose_drawing', 'propose_summary', 'propose_wireframe',
  'propose_terms', 'propose_demands', 'suggest_quality_targets', 'suggest_from_copy', 'suggest_measured_targets',
])
/** `tool`: as the runner names it in a step, with or without its server. */
export const isWritingTool = (tool: string): boolean => WRITING_TOOLS.has(tool.replace(/^.*__/, ''))

/** How a called long tool stands in the answer's `skill_reads`, beside the ids of the skills it read. */
const longToolKey = (tool: AgentChatTask) => `tool:${tool}`
/** A question's `skill_reads`: what its button asked for, so that a question that waits keeps it. */
export const taskReads = (task: AgentChatTask | null): string | null => (task === null ? null : JSON.stringify({ [longToolKey(task)]: 1 }))
const LONG_TOOL_KEYS = JSON.stringify((Object.keys(LONG_TOOLS) as LongTool[]).map(longToolKey))

/** A turn's cost cap and wall time, and the workflow whose raised caps it has (null: a turn's own caps). */
export interface TurnCaps {
  maxCostUsd: number
  timeoutMs: number
  workflow: LongRun | null
  /** TIM-2: a question that the strong model answers: it has more time than another question, and is one all the same. */
  isSlow?: true
  /** TIM-1: the answer goes on over several parts: how its work begins. */
  work?: StoredWork
}

/** The caps of a turn that runs no workflow skill (`SPECS_AGENT_CHAT_MAX_COST_USD`, `…_TIMEOUT_MS`). */
export const turnCapsOf = (config: Pick<SpecsAgentConfig, 'chatMaxCostUsd' | 'chatTimeoutMs'>): TurnCaps => ({ maxCostUsd: config.chatMaxCostUsd, timeoutMs: config.chatTimeoutMs, workflow: null })

/** TIM-2: how much longer than another one a question to the strong model may take. It thinks before each step: three minutes were over before it had read. */
export const STRONG_TIME = 2

/** The same caps with the time of the strong model, for the same money and never longer than a workflow's. A workflow's own time stays as it is. */
export function withStrongTime(config: Pick<SpecsAgentConfig, 'chatWorkflowTimeoutMs'>, caps: TurnCaps): TurnCaps {
  const timeoutMs = Math.min(caps.timeoutMs * STRONG_TIME, config.chatWorkflowTimeoutMs)
  return caps.workflow === null && timeoutMs > caps.timeoutMs ? { ...caps, timeoutMs, isSlow: true } : caps
}

/** The caps of a turn that runs `workflow`'s skill: never below a turn's own (a lower setting counts as those). */
export function workflowCapsOf(config: Pick<SpecsAgentConfig, 'chatMaxCostUsd' | 'chatTimeoutMs' | 'chatWorkflowMaxCostUsd' | 'chatWorkflowTimeoutMs'>, workflow: LongRun): TurnCaps {
  return { maxCostUsd: Math.max(config.chatMaxCostUsd, config.chatWorkflowMaxCostUsd), timeoutMs: Math.max(config.chatTimeoutMs, config.chatWorkflowTimeoutMs), workflow }
}

/** The workflow of a project's skill, by the source of its copy, or null. */
async function workflowOfSkill(tx: OrgTx, who: { userId: string; projectId: string }, skillId: string): Promise<LongRun | null> {
  if (!(await readableSkill(tx, who, skillId))) return null
  const [row] = await tx.named('specs.agent_chat.skill_source')<{ source: string | null }>`
    select skill_source as source from spec_documents where org_id = ${tx.orgId} and id = ${skillId} and kind = 'skill' and deleted_at is null`
  const source = row?.source ?? null
  return source !== null && Object.hasOwn(WORKFLOW_SKILL_SOURCES, source) ? WORKFLOW_SKILL_SOURCES[source]! : null
}

/** Only people who may follow a workflow (GRN-1.1: those who may suggest in the project) run one. */
async function mayRunWorkflow(tx: OrgTx, who: { userId: string; projectId: string }): Promise<boolean> {
  const project = await findLiveProject(tx, who.projectId)
  return project !== null && (await allowedSpecsActions(tx, { userId: who.userId }, project)).allowed.includes('document.suggest')
}

const LONG_RUNS = JSON.stringify(Object.keys(WORKFLOW_SKILL_SOURCES))

/**
 * The workflow a question's turn runs: the chosen skill's when it chose one, else that of the chat's last question that
 * chose a skill or of an answer after it that read one of a workflow (in the chat's transaction, before the question is
 * stored), or null. `plans`: the question asks for a plan (Plan first), or is the pick of such an answer's card. `task`:
 * the long tool that the button's request is for.
 */
export async function workflowOfTurn(tx: OrgTx, who: { userId: string; projectId: string; chatId: string }, chosenSkillId: string | null, { plans = false, task = null }: { plans?: boolean; task?: AgentChatTask | null } = {}): Promise<LongRun | null> {
  if (!(await mayRunWorkflow(tx, who))) return null
  if (plans) return 'plan'
  // HLP-2: one card, or one first draft: no workflow. In full depth the draft has the time of a request to write (`asksForWriting`)
  if (task === 'new_change' || task === 'go_on') return null
  if (task !== null) return LONG_TOOLS[task]
  if (chosenSkillId !== null) return workflowOfSkill(tx, who, chosenSkillId)
  const [last] = await tx.named('specs.agent_chat.last_skill')<{ skillId: string }>`
    select s.id::text as "skillId" from spec_agent_chat_messages m
    cross join lateral unnest(m.skill_ids) with ordinality s(id, n)
    where m.org_id = ${tx.orgId} and m.chat_id = ${who.chatId}
      and (m.role = 'person' and s.n = 1
        or m.role = 'agent' and exists (
          select 1 from spec_documents d
          where d.org_id = m.org_id and d.id = s.id and d.skill_source in (select jsonb_array_elements_text(${LONG_RUNS}::text::jsonb))))
    order by m.created_at desc, m.id desc, s.n
    limit 1`
  return last ? workflowOfSkill(tx, who, last.skillId) : null
}

/**
 * TIM-1: whether a question asks for something to be written, by its words, or because it goes on with an answer whose work ended before all was
 * written or that asked the person something. The first draft of a new change is one too: it reads the sources and thinks for minutes before its first
 * line, and only the card before it is quick. `text`: null for one that has no words of its own.
 */
export async function asksForWriting(tx: OrgTx, who: { userId: string; projectId: string; chatId: string }, { text, answers = false, task = null }: { text: string | null; answers?: boolean; task?: AgentChatTask | null }): Promise<boolean> {
  if (!(await mayRunWorkflow(tx, who))) return false
  if (task === 'new_change') return hasAgreedCard(tx, who)
  if (!answers && task !== 'go_on' && text !== null && asksToWrite(text)) return true
  if (!answers && task !== 'go_on' && (text === null || !asksToGoOn(text))) return false
  const [last] = await tx.named('specs.agent_chat.last_work')<{ work: unknown }>`
    select work from spec_agent_chat_messages where org_id = ${tx.orgId} and chat_id = ${who.chatId} and role = 'agent' order by created_at desc, id desc limit 1`
  return workOf(last?.work) !== null
}

/** Whether the person agreed to the card of a new change in this chat: what they send for it then is no card, it is the first draft of its page. */
async function hasAgreedCard(tx: OrgTx, who: { chatId: string }): Promise<boolean> {
  const rows = await tx.named('specs.agent_chat.agreed_card')<{ id: string }>`
    select id from spec_agent_chat_messages m
    where org_id = ${tx.orgId} and chat_id = ${who.chatId} and role = 'agent'
      and exists (select 1 from jsonb_array_elements(m.proposals) p where p ->> 'kind' = 'document' and jsonb_typeof(p -> 'change') = 'object' and jsonb_typeof(p -> 'applied') = 'object')
    limit 1`
  return rows.length > 0
}

/** Notes that the turn's answer called a tool that takes long, so that the turn gets its time (`longRunRead`). */
export async function recordLongTool(tx: OrgTx, turn: TurnAnswerRef, tool: LongTool): Promise<void> {
  await tx.named('specs.agent_chat.long_tool')`
    update spec_agent_chat_messages
    set skill_reads = coalesce(skill_reads, '{}'::jsonb) || ${JSON.stringify({ [longToolKey(tool)]: 1 })}::text::jsonb
    where id = ${turn.messageId} and org_id = ${tx.orgId} and chat_id = ${turn.chatId} and role = 'agent' and status = 'streaming'`
}

/** How many skills a streaming answer has read and long tools it has called, and one more once it has helpers, or null when it ended: more of them may give the turn more time. */
export async function readsOfStreaming(tx: OrgTx, messageId: string): Promise<{ reads: number; part: number } | null> {
  const [row] = await tx.named('specs.agent_chat.status')<{ status: string; reads: number; part: number }>`
    select status, coalesce((work ->> 'part')::int, 1) as part, cardinality(skill_ids) + (select count(*)::int from jsonb_array_elements_text(${LONG_TOOL_KEYS}::text::jsonb) k where jsonb_exists(coalesce(skill_reads, '{}'::jsonb), k)) + (helpers_seq is not null)::int as reads
    from spec_agent_chat_messages where id = ${messageId} and org_id = ${tx.orgId}`
  return row?.status === 'streaming' ? { reads: row.reads, part: row.part } : null
}

/** #1346: the workflow whose skill the agent of a streaming answer has read, or that of a long tool it called, `helpers` once it asked any (LIV-3), or null. `workflows`: their kill switches are on. `writes`: it began to write, or plans to (TIM-1). */
export async function longRunRead(tx: OrgTx, who: { userId: string; projectId: string; messageId: string }, { workflows = true, writes = false }: { workflows?: boolean; writes?: boolean } = {}): Promise<LongRun | null> {
  return (workflows ? await workflowRead(tx, who) : null) ?? (writes && (await mayRunWorkflow(tx, who)) ? 'writing' : null) ?? ((await hasHelpers(tx, who.messageId)) ? 'helpers' : null)
}

async function hasHelpers(tx: OrgTx, messageId: string): Promise<boolean> {
  const rows = await tx.named('specs.agent_chat.has_helpers')<{ id: string }>`
    select id from spec_agent_chat_messages where org_id = ${tx.orgId} and id = ${messageId} and status = 'streaming' and helpers_seq is not null`
  return rows.length > 0
}

async function workflowRead(tx: OrgTx, who: { userId: string; projectId: string; messageId: string }): Promise<LongRun | null> {
  if (!(await mayRunWorkflow(tx, who))) return null
  const read = await tx.named('specs.agent_chat.long_skill_read')<{ skillId: string }>`
    select d.id::text as "skillId" from spec_agent_chat_messages m
    join spec_documents d on d.org_id = m.org_id and d.id = any(m.skill_ids)
    where m.org_id = ${tx.orgId} and m.id = ${who.messageId} and m.status = 'streaming'
      and d.skill_source in (select jsonb_array_elements_text(${LONG_RUNS}::text::jsonb))`
  for (const { skillId } of read) {
    const workflow = await workflowOfSkill(tx, who, skillId)
    if (workflow !== null) return workflow
  }
  const [called] = await tx.named('specs.agent_chat.long_tool_called')<{ key: string }>`
    select k as key from spec_agent_chat_messages m
    cross join lateral jsonb_array_elements_text(${LONG_TOOL_KEYS}::text::jsonb) k
    where m.org_id = ${tx.orgId} and m.id = ${who.messageId} and m.status = 'streaming' and jsonb_exists(coalesce(m.skill_reads, '{}'::jsonb), k)
    limit 1`
  const tool = (Object.keys(LONG_TOOLS) as LongTool[]).find((t) => longToolKey(t) === called?.key)
  return tool ? LONG_TOOLS[tool] : null
}

/**
 * What the open Reverse engineering run that a chat follows is about: `prototype` (SCP-13), or `code` that is live. The
 * project's saved run is not done, and a question of the chat chose, or an answer of it read, a skill that goes on with
 * such a run. Null: the chat follows none; another chat of the project is not held by the run.
 */
export async function codeRunOfChat(tx: OrgTx, turn: { projectId: string; chatId: string }): Promise<'prototype' | 'code' | null> {
  const sources = Object.keys(WORKFLOW_SKILL_SOURCES).filter((source) => WORKFLOW_SKILL_SOURCES[source] === 'reverse_engineering')
  const [run] = await tx.named('specs.agent_chat.code_run')<{ about: 'prototype' | 'code' }>`
    select case when r.state ->> 'mode' = 'prototype' then 'prototype' else 'code' end as about from spec_workflow_runs r
    where r.org_id = ${tx.orgId} and r.project_id = ${turn.projectId} and r.workflow = 'reverse_engineering'
      and r.state ->> 'step' <> 'done'
      and exists (
        select 1 from spec_agent_chat_messages m
        join spec_documents d on d.org_id = m.org_id and d.id = any(m.skill_ids) and d.kind = 'skill'
        where m.org_id = r.org_id and m.chat_id = ${turn.chatId} and d.skill_source in (select jsonb_array_elements_text(${JSON.stringify(sources)}::text::jsonb))
      )`
  return run?.about ?? null
}

/**
 * The caps a turn gets, and the day's cost decision for them: a workflow's raised caps when the day's agent cost leaves
 * room for them, else the turn's own (whose decision then says whether the turn may start at all).
 */
export function decideTurnCaps(
  config: Pick<SpecsAgentConfig, 'chatMaxCostUsd' | 'chatTimeoutMs' | 'chatWorkflowMaxCostUsd' | 'chatWorkflowTimeoutMs' | 'orgDailyCostUsd'>,
  workflow: LongRun | null,
  spentUsd: number,
  nowMs: number,
  heldUsd = 0,
): { caps: TurnCaps; spend: CostDecision; fellBack: boolean } {
  if (workflow !== null) {
    const raised = workflowCapsOf(config, workflow)
    const spend = dailyCostDecision(spentUsd, raised.maxCostUsd, config.orgDailyCostUsd, nowMs)
    if (spend.allowed) return { caps: raised, spend, fellBack: false }
  }
  const own = turnCapsOf(config)
  return { caps: own, spend: dailyCostDecision(spentUsd, own.maxCostUsd, config.orgDailyCostUsd, nowMs, heldUsd), fellBack: workflow !== null }
}

/**
 * TIM-1: the caps of the first part of an answer that goes on over several (work.ts), or null when the day has no room even for a small one. Its share
 * of the day is smaller when little is left (`capOfPart`), so an answer never falls back to a turn's own time because others are at work.
 */
export function capsOfWork(
  config: Pick<SpecsAgentConfig, 'chatMaxCostUsd' | 'chatTimeoutMs' | 'chatWorkflowMaxCostUsd' | 'chatWorkflowTimeoutMs' | 'chatRequestTimeoutMs' | 'orgDailyCostUsd'>,
  workflow: LongRun,
  { requestUsd, spentUsd, nowMs }: { requestUsd: number; spentUsd: number; nowMs: number },
): (TurnCaps & { work: StoredWork }) | null {
  const raised = workflowCapsOf(config, workflow)
  const cap = capOfPart({ mostUsd: raised.maxCostUsd, leastUsd: Math.max(WORK_PART_MIN_USD, Math.min(config.chatMaxCostUsd, requestUsd)), roomUsd: config.orgDailyCostUsd - spentUsd, requestLeftUsd: requestUsd })
  if (cap === null) return null
  const work = firstPart(config, workflow, { nowMs, maxCostUsd: requestUsd, partUsd: cap })
  return { maxCostUsd: cap, timeoutMs: work.partMs, workflow, work }
}
