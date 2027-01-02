/**
 * The records of Ask the agent (SAG-09): `spec_agent_chats` and `spec_agent_chat_messages` (migration 0073), read in a
 * transaction of their organisation, and their JSON as the API answers it.
 *
 * Chats are personal: `ownChat` answers 404 for a chat of someone else, a deleted chat and a chat that is not there
 * alike, so nobody learns that another person's chat exists. Every read the routes make goes through it.
 */
import type { OrgTx } from '@nexgile/db'
import type {
  AgentChat,
  AgentChatArchivedFilter,
  AgentChatCitation,
  AgentChatErrorCode,
  AgentChatMessage,
  AgentChatMessageAttachment,
  AgentChatMessageRole,
  AgentChatMessageSkill,
  AgentChatMessageStatus,
  AgentChatProposal,
  AgentChatAnswers,
  AgentChatDelivery,
  AgentChatQuestions,
  AgentChatTurnChange,
  ModelWord,
} from '@nexgile/platform-client'
import { AGENT_CHAT_TASKS, AgentChatCodeRead, AgentChatTodo, RepositoryNotRead, type AgentChatTask, type DepthCheck, type KnowledgeRead, type SeveralAnswersLine } from '@nexgile/platform-client'
import type { SeveralResult } from '@nexgile/spec-model/several-answers'
import { ApiError } from '../../http/errors.ts'
import { isMoment, momentOf } from '../../http/moments.ts'
import { parseReadingReport } from '../../knowledge/reading-report.ts'
import { answerModelJson } from '../agent-jobs/answer-model.ts'
import type { KeptSource } from '../several-answers/store.ts'
import { chatContextOf, messageContextOf, type ChatContext, type MessageContext } from './context.ts'
import { countFlags, isOpenFlag, type WithFlags } from '../flags/stored.ts'
import { shownLists, type StoredList } from '../taken/lists.ts'
import type { DraftedFrom } from './drafted-from.ts'
import type { WithUndo } from './take-back.ts'
import { helperJson, helpersColumn, type HelperRow } from './helpers.ts'
import { referenceJson, storedReferencesOf, type StoredReference } from './references.ts'
import { workJson, workOf, type StoredWork } from './work.ts'
import { pagesOf, type StoredPage } from './written-pages.ts'

export interface AgentChatRow {
  id: string
  orgId: string
  projectId: string
  userId: string
  title: string
  /** AGT-1: the target the chat was started on (context.ts). */
  context: ChatContext | null
  createdAt: Date
  updatedAt: Date
  deletedAt: Date | null
  messageCount: number
  streaming: boolean
  /** AUTO-1: the automation whose run started the chat (null once it is deleted), its name, the run and its turn. */
  automationId: string | null
  automationName: string | null
  automationRunId: string | null
  automationMessageId: string | null
  /** GRN-2: the chat's last message is a Questions card nobody answered or skipped yet. */
  needsInput: boolean
  /** AGT-5: the person's own state of the chat (migration 0130). */
  pinnedAt: Date | null
  archivedAt: Date | null
  lastReadAt: Date
  /** AGT-5: an answer finished (done or failed) after `lastReadAt`. */
  unread: boolean
  /** AGT-7: the chat's model (migration 0131): a shared connection's slug and one of its models; both null: the default. */
  modelConnection: string | null
  modelId: string | null
  /** TIM-2: Recommended, Strong or Quick; null: nobody chose. A named model beside it counts. */
  modelWord: ModelWord | null
  /** LIV-6: the chat this one goes on from, and when its person answered the offer to go on in a new one (summary.ts). */
  continuedFrom: string | null
  goOnAnsweredAt: Date | null
}

/** AGT-9: a person's message is `steering` for a moment, while the runner is asked to take it into the answer (queue.ts). */
export type StoredMessageStatus = AgentChatMessageStatus | 'steering'

export interface AgentChatMessageRow {
  id: string
  orgId: string
  chatId: string
  role: AgentChatMessageRole
  text: string
  status: StoredMessageStatus
  errorCode: AgentChatErrorCode | null
  seq: number
  citations: AgentChatCitation[]
  proposals: AgentChatProposal[]
  toolsUnreachable: boolean
  toolCalls: number | null
  maxCostUsd: number | null
  costUsd: number | null
  model: string | null
  /** AGT-7: the chat's model was no longer offered when the turn started; the default answered. */
  modelFallback: boolean
  /** TIM-2: how the answer came to its model (models.ts `StoredAnswerModel`). */
  answerModel: unknown
  /** BRN-4: the project's repositories the answer did not read for the person (empty: it read every one). */
  repositoriesNotRead: RepositoryNotRead[]
  /** RPO-5.1: what the answer read of the code (null: the project opens no repository on demand; code-read.ts). */
  codeRead: AgentChatCodeRead | null
  /** TRC-8: the files of which the answer read some chapters and not others (knowledge/outline/reads.ts); empty while it streams. */
  knowledgeRead: KnowledgeRead[]
  /** SRC-15: the files that the answer did not get because of their labels: only their number is shown. */
  keptFiles: string[]
  /** SRC-15: the files whose words the answer got, and the AI connection it got them on (null: from before SRC-15). */
  givenFiles: string[]
  /** KNW-3: those of them that are in the private area of the person whose transaction read the message. */
  privateFiles: Array<{ id: string; documentId: string | null }>
  agentModel: string | null
  /** AGT-1: a question's context (null: none; undefined: asked before AGT-1, the chat's applies). */
  context: MessageContext | null | undefined
  /** AGT-4: what a question pointed the agent at, as stored (references.ts); empty for answers and questions without any. */
  references: StoredReference[]
  /** GRN-2: an answer's Questions card (null: it asked nothing). */
  questions: AgentChatQuestions | null
  /** DPH-8: what the answer took from pictures and notes, before it writes (null: it showed no lists). */
  taken: StoredList[] | null
  /** GRN-2: on a person's message that answered or skipped a card, the answers as given (null on any other). */
  answers: AgentChatAnswers | null
  /** AGT-4.2: the files a question carries, as its chips show them (attachments.ts); empty for answers and questions without any. */
  attachments: AgentChatMessageAttachment[]
  /** AGT-3: the skill a question chose; on an answer, that one and each the agent read (skills.ts), in order. */
  skillIds: string[]
  /** AGT-3: those skills as they are named now (a purged one left out). */
  skills: AgentChatMessageSkill[]
  /** AGT-9: a person's message sent while an answer streamed: after it, or into it (queue.ts); null otherwise. */
  delivery: AgentChatDelivery | null
  /** AGT-9: the answer whose turn read this steer. */
  steeredInto: string | null
  /** AGT-9: when such a message was sent (`createdAt` is when its turn started). */
  queuedAt: Date | null
  /** GRN-7: a question sent with Plan first, and the answer to it (that turn read only). */
  planOnly: boolean
  /** LIV-1: the agent's to-do list for the answer as it is now (null: it wrote none), and the `seq` of its last change (steps.ts). */
  todo: AgentChatTodo | null
  todoSeq: number | null
  /** LIV-1: how many steps the answer took, and the `seq` of the last one that started or ended. */
  stepCount: number
  stepsSeq: number | null
  /** QAL-1: how many of the steps that are kept did not work. */
  failedSteps: number
  /** TIM-1: how many of them wrote something. */
  writes: number
  /** QAL-1: how many steps of a finished answer were to write something, when not one of them worked; 0 for any other answer. */
  nothingWritten: number
  /** QAL-1: how many of them failed after the last one that worked, when one did: the end of what it was to write may be missing. */
  lastWritesFailed: number
  /** LIV-3: the answer's helpers in their order (helpers.ts), and the `seq` of the last one that changed. */
  helpers: HelperRow[]
  helpersSeq: number | null
  /** TIM-1: how the work of an answer stands that goes on over several parts (work.ts; null: it has one turn), and the pages that it writes (written-pages.ts). */
  work: StoredWork | null
  /** DPH-5: how the check of the requirements that it wrote stands (specs/depth/check-store.ts); null: none began. */
  depth: DepthCheck | null
  /** NXT-2: how the question stands that several models answer (specs/several-answers/store.ts), and what came of it beside its recommendation, for the next question; null: one agent answers. */
  several: SeveralAnswersLine | null
  severalResult: { said: SeveralResult; sources: KeptSource[] } | null
  pages: StoredPage[]
  /** The long tool that a question's button asked for (workflow-caps.ts); null for an answer. */
  task: AgentChatTask | null
  /** LIV-6: the question and the answer with which a chat begins that goes on from another one (summary.ts); when the person corrected it. */
  isSummary: boolean
  editedAt: Date | null
  createdAt: Date
  finishedAt: Date | null
}

type RawChat = Omit<AgentChatRow, 'context'> & { context: unknown }
type RawMessage = Omit<AgentChatMessageRow, 'maxCostUsd' | 'costUsd' | 'citations' | 'proposals' | 'context' | 'references' | 'questions' | 'taken' | 'answers' | 'attachments' | 'skills' | 'repositoriesNotRead' | 'codeRead' | 'knowledgeRead' | 'todo' | 'helpers' | 'work' | 'pages'> & {
  work: unknown
  pages: unknown
  todo: unknown
  helpers: unknown
  repositoriesNotRead: unknown
  codeRead: unknown
  knowledgeRead: unknown
  skills: unknown
  context: unknown
  refs: unknown
  questions: unknown
  taken: unknown
  answers: unknown
  attachments: unknown
  maxCostUsd: string | null
  costUsd: string | null
  citations: unknown
  proposals: unknown
}

const chatOf = (r: RawChat): AgentChatRow => ({ ...r, context: chatContextOf(r.context) })

const num = (v: string | null): number | null => (v === null ? null : Number(v))

const messageOf = ({ refs, attachments, repositoriesNotRead, codeRead, knowledgeRead, todo, helpers, work, pages, ...r }: RawMessage): AgentChatMessageRow => ({
  ...r,
  work: workOf(work),
  pages: pagesOf(pages),
  todo: todoOf(todo),
  helpers: Array.isArray(helpers) ? (helpers as HelperRow[]) : [],
  repositoriesNotRead: storedNotRead(repositoriesNotRead),
  codeRead: codeReadOf(codeRead),
  knowledgeRead: Array.isArray(knowledgeRead) ? (knowledgeRead as KnowledgeRead[]) : [],
  citations: Array.isArray(r.citations) ? (r.citations as AgentChatCitation[]) : [],
  proposals: Array.isArray(r.proposals) ? (r.proposals as AgentChatProposal[]) : [],
  maxCostUsd: num(r.maxCostUsd),
  costUsd: num(r.costUsd),
  context: r.role === 'person' ? messageContextOf(r.context) : undefined,
  references: r.role === 'person' ? storedReferencesOf(refs) : [],
  questions: Array.isArray(r.questions) && r.questions.length > 0 ? (r.questions as AgentChatQuestions) : null,
  taken: Array.isArray(r.taken) && r.taken.length > 0 ? (r.taken as StoredList[]) : null,
  answers: r.answers !== null && typeof r.answers === 'object' && !Array.isArray(r.answers) ? (r.answers as AgentChatAnswers) : null,
  attachments: r.role === 'person' ? storedMessageAttachments(attachments) : [],
  skillIds: Array.isArray(r.skillIds) ? r.skillIds : [],
  keptFiles: Array.isArray(r.keptFiles) ? r.keptFiles : [],
  givenFiles: Array.isArray(r.givenFiles) ? r.givenFiles : [],
  privateFiles: Array.isArray(r.privateFiles) ? r.privateFiles : [],
  skills: Array.isArray(r.skills) ? (r.skills as AgentChatMessageSkill[]) : [],
})

/** The long tool that a question's button asked for: how its `skill_reads` holds it (workflow-caps.ts `taskReads`). */
export const taskColumn = (tx: OrgTx) =>
  tx.fragment`case when role = 'person' then (select t from unnest(${`{${AGENT_CHAT_TASKS.join(',')}}`}::text[]) t where jsonb_exists(coalesce(skill_reads, '{}'::jsonb), 'tool:' || t) limit 1) end as task`

/**
 * A message's columns (of `spec_agent_chat_messages` without an alias), as `RawMessage`; AGT-3's skills named as they
 * are now, in the order the message recorded them (skills.ts).
 */
const messageColumns = (tx: OrgTx) =>
  tx.fragment`id, org_id as "orgId", chat_id as "chatId", role, text, status, error_code as "errorCode", seq, citations, proposals,
    tools_unreachable as "toolsUnreachable", tool_calls as "toolCalls", max_cost_usd::text as "maxCostUsd", cost_usd::text as "costUsd", model, model_fallback as "modelFallback", answer_model as "answerModel", context, refs,
    questions, taken, answers, attachments, skill_ids as "skillIds", repositories_not_read as "repositoriesNotRead", code_read as "codeRead", knowledge_read as "knowledgeRead",
    kept_files as "keptFiles", given_files as "givenFiles", agent_model as "agentModel",
    case when cardinality(given_files) > 0 then coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'documentId', f.document_id)) from knowledge_files f
        join spec_projects a on a.org_id = f.org_id and a.id = f.project_id and a.kind = 'private'
      where f.org_id = spec_agent_chat_messages.org_id and f.id = any(spec_agent_chat_messages.given_files) and f.status <> 'deleted'), '[]'::jsonb) else '[]'::jsonb end as "privateFiles",
    coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', coalesce(d.name, ''), 'title', d.title, 'deleted', d.deleted_at is not null)
                               order by array_position(spec_agent_chat_messages.skill_ids, d.id))
              from spec_documents d
              where d.org_id = spec_agent_chat_messages.org_id and d.kind = 'skill' and d.id = any(spec_agent_chat_messages.skill_ids)), '[]'::jsonb) as skills,
    delivery, steered_into as "steeredInto", queued_at as "queuedAt", plan_only as "planOnly", ${taskColumn(tx)},
    work, depth_check as "depth", several_answers as "several",
    case when several_answers is not null then (select jsonb_build_object('said', a.course #> '{result,said}', 'sources', coalesce(a.sources -> 'list', '[]'::jsonb)) from several_answers a
      where a.org_id = spec_agent_chat_messages.org_id and a.message_id = spec_agent_chat_messages.id and jsonb_typeof(a.course #> '{result,said}') = 'object') end as "severalResult", written_pages as "pages", todo, todo_seq as "todoSeq", step_count as "stepCount", steps_seq as "stepsSeq",
    case when step_count > 0 then (select count(*)::int from spec_agent_chat_steps s
      where s.org_id = spec_agent_chat_messages.org_id and s.message_id = spec_agent_chat_messages.id and s.state = 'failed') else 0 end as "failedSteps",
    case when work is not null and step_count > 0 then (select count(*)::int from spec_agent_chat_steps s
      where s.org_id = spec_agent_chat_messages.org_id and s.message_id = spec_agent_chat_messages.id and s.kind = 'write' and s.state = 'done') else 0 end as "writes",
    case when step_count > 0 and status = 'done' then (select case when bool_and(s.state = 'failed') filter (where s.kind = 'write') and count(*) >= step_count
        then (count(*) filter (where s.kind = 'write'))::int else 0 end from spec_agent_chat_steps s
      where s.org_id = spec_agent_chat_messages.org_id and s.message_id = spec_agent_chat_messages.id) else 0 end as "nothingWritten",
    case when step_count > 0 and status = 'done' then (select count(*)::int from spec_agent_chat_steps s
      where s.org_id = spec_agent_chat_messages.org_id and s.message_id = spec_agent_chat_messages.id and s.kind = 'write' and s.state = 'failed'
        and s.position > (select max(w.position) from spec_agent_chat_steps w
          where w.org_id = s.org_id and w.message_id = s.message_id and w.kind = 'write' and w.state = 'done')) else 0 end as "lastWritesFailed",
    ${helpersColumn(tx)}, helpers_seq as "helpersSeq", is_summary as "isSummary", edited_at as "editedAt",
    created_at as "createdAt", finished_at as "finishedAt"`

/**
 * A chat's columns (of `spec_agent_chats c`), as `RawChat`: its message count, whether an answer streams, AUTO-1's
 * automation, its name, its run and the run's turn, GRN-2's `needsInput` (the last message is an answer that ended
 * with a Questions card; the person's answers or skip come after it), and AGT-5's pin, archive and `unread` (an answer
 * that finished, done or failed, after the person last read the chat; a canceled one they ended themselves), and AGT-7's
 * model.
 */
const chatColumns = (tx: OrgTx) =>
  tx.fragment`c.id, c.org_id as "orgId", c.project_id as "projectId", c.user_id as "userId", c.title, c.context,
    c.created_at as "createdAt", c.updated_at as "updatedAt", c.deleted_at as "deletedAt",
    (select count(*)::int from spec_agent_chat_messages m where m.org_id = c.org_id and m.chat_id = c.id) as "messageCount",
    exists (select 1 from spec_agent_chat_messages m where m.org_id = c.org_id and m.chat_id = c.id and m.status = 'streaming') as streaming,
    c.automation_id as "automationId", c.automation_run_id as "automationRunId", c.automation_message_id as "automationMessageId",
    (select a.name from automations a where a.org_id = c.org_id and a.id = c.automation_id) as "automationName",
    coalesce((select m.role = 'agent' and m.status = 'done' and (m.questions is not null or m.taken is not null) from spec_agent_chat_messages m
              where m.org_id = c.org_id and m.chat_id = c.id and m.status not in ('queued', 'steering')
              order by m.created_at desc, m.id desc limit 1), false) as "needsInput",
    c.pinned_at as "pinnedAt", c.archived_at as "archivedAt", c.last_read_at as "lastReadAt",
    c.model_connection as "modelConnection", c.model_id as "modelId", c.model_word as "modelWord", c.continued_from as "continuedFrom", c.continue_offered_at as "goOnAnsweredAt",
    exists (select 1 from spec_agent_chat_messages m where m.org_id = c.org_id and m.chat_id = c.id and m.role = 'agent'
              and m.status in ('done', 'failed') and m.finished_at > c.last_read_at) as unread`

/** RPO-5.1: what `code_read` holds, or null when it holds none (a project without repositories to open, an answer from before). */
export function codeReadOf(raw: unknown): AgentChatCodeRead | null {
  const parsed = AgentChatCodeRead.safeParse(raw)
  return parsed.success ? parsed.data : null
}

/** LIV-1: what `todo` holds, or null when it holds none. */
export function todoOf(raw: unknown): AgentChatTodo | null {
  const parsed = AgentChatTodo.safeParse(raw)
  return parsed.success ? parsed.data : null
}

/** BRN-4: what `repositories_not_read` holds, the entries that are well formed (empty for none). */
export function storedNotRead(raw: unknown): RepositoryNotRead[] {
  if (!Array.isArray(raw)) return []
  const out: RepositoryNotRead[] = []
  for (const v of raw) {
    const parsed = RepositoryNotRead.safeParse(v)
    if (parsed.success) out.push(parsed.data)
  }
  return out
}

/** The chips a question's `attachments` column holds (empty for none, or for a value that is not a list of chips). */
export function storedMessageAttachments(raw: unknown): AgentChatMessageAttachment[] {
  if (!Array.isArray(raw)) return []
  const out: AgentChatMessageAttachment[] = []
  for (const v of raw) {
    if (!v || typeof v !== 'object') continue
    const a = v as Record<string, unknown>
    if (typeof a.id !== 'string' || typeof a.name !== 'string' || typeof a.contentType !== 'string' || typeof a.sizeBytes !== 'number') continue
    const readingReport = parseReadingReport(a.readingReport)
    out.push({
      id: a.id,
      name: a.name,
      contentType: a.contentType,
      sizeBytes: a.sizeBytes,
      width: typeof a.width === 'number' ? a.width : null,
      height: typeof a.height === 'number' ? a.height : null,
      ...(readingReport.length > 0 ? { readingReport } : {}),
    })
  }
  return out
}

/**
 * A chat of the transaction's organisation (deleted ones too; `lock` takes its row lock), or null. The lock is `no key
 * update`: whoever writes an answer, or a row that names the chat, meanwhile takes a key share of the chat only, which goes
 * together with it. With `for update` that writer, who holds the answer's row, and whoever holds the chat and waits for that
 * row (`lockMessageAndChat`) wait for each other: an agent that read two skills in one moment got one of them.
 */
export async function readChat(tx: OrgTx, chatId: string, opts: { lock?: boolean } = {}): Promise<AgentChatRow | null> {
  const rows = opts.lock
    ? await tx.named('specs.agent_chat.read_lock')<RawChat>`
        select ${chatColumns(tx)}
        from spec_agent_chats c where c.id = ${chatId} and c.org_id = ${tx.orgId}
        for no key update of c`
    : await tx.named('specs.agent_chat.read')<RawChat>`
        select ${chatColumns(tx)}
        from spec_agent_chats c where c.id = ${chatId} and c.org_id = ${tx.orgId}`
  return rows[0] ? chatOf(rows[0]) : null
}

/** The caller's own live chat; 404 `not_found` for a chat of someone else, a deleted one, or none. */
export async function ownChat(tx: OrgTx, chatId: string, userId: string, opts: { lock?: boolean } = {}): Promise<AgentChatRow> {
  const chat = await readChat(tx, chatId, opts)
  if (!chat || chat.deletedAt || chat.userId !== userId) throw new ApiError('not_found')
  return chat
}

export interface ListChatsInput {
  projectId: string
  userId: string
  documentId?: string | undefined
  /** AGT-5: archived chats left out (the default), with the others, or alone. */
  archived?: AgentChatArchivedFilter | undefined
  limit: number
  cursor?: string | undefined
}

/** The list's cursor: the last chat's group (AGT-5: pinned first), `updated_at` and id (newest first). */
export function encodeChatCursor(row: Pick<AgentChatRow, 'id' | 'pinnedAt'> & { moment: string }): string {
  return Buffer.from(`${row.pinnedAt ? 1 : 0}|${row.moment}|${row.id}`, 'utf8').toString('base64url')
}

/**
 * The cursor's position; RangeError for anything that is not a cursor of this list. A cursor made before AGT-5
 * (`<updated_at>|<id>`) continues among the chats that are not pinned.
 */
export function decodeChatCursor(cursor: string): { pinned: boolean; updatedAt: string; id: string } {
  const text = Buffer.from(cursor, 'base64url').toString('utf8')
  const parts = text.split('|')
  const [group, at, id] = parts.length === 2 ? ['0', ...parts] : parts
  if (parts.length > 3 || (group !== '0' && group !== '1') || !id || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) || !isMoment(at)) throw new RangeError('not a chat cursor')
  return { pinned: group === '1', updatedAt: at, id }
}

/**
 * The person's live chats in a project: AGT-5's pinned ones first, then the others, each newest first (by the last
 * question or answer); archived ones as `archived` says (left out by default); only those started on `documentId` when
 * given.
 */
export async function listChats(tx: OrgTx, input: ListChatsInput): Promise<{ items: AgentChatRow[]; nextCursor: string | null }> {
  const after = input.cursor ? decodeChatCursor(input.cursor) : null
  const archived = input.archived ?? 'exclude'
  const rows = await tx.named('specs.agent_chat.list')<RawChat & { moment: string }>`
    select ${chatColumns(tx)}, ${momentOf(tx, tx.fragment`c.updated_at`)} as moment
    from spec_agent_chats c
    where c.org_id = ${tx.orgId} and c.project_id = ${input.projectId} and c.user_id = ${input.userId} and c.deleted_at is null
      -- RPO-7.2: an area of a long recovery run has its chat on the run's page, not among the hundreds here
      and not exists (select 1 from recovery_jobs j where j.org_id = c.org_id and j.chat_id = c.id)
      and (${input.documentId ?? null}::text is null or c.context->>'documentId' = ${input.documentId ?? null}::text)
      and (${archived}::text = 'include' or (c.archived_at is null) = (${archived}::text = 'exclude'))
      and (${after?.updatedAt ?? null}::timestamptz is null
           or ((c.pinned_at is not null)::int, c.updated_at, c.id) < (${after ? (after.pinned ? 1 : 0) : null}::int, ${after?.updatedAt ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    order by (c.pinned_at is not null)::int desc, c.updated_at desc, c.id desc
    limit ${input.limit + 1}`
  const shown = rows.slice(0, input.limit)
  const last = shown[shown.length - 1]
  return { items: shown.map(chatOf), nextCursor: rows.length > input.limit && last ? encodeChatCursor({ ...chatOf(last), moment: last.moment }) : null }
}

/** The chat's messages, oldest first. */
export async function readMessages(tx: OrgTx, chatId: string): Promise<AgentChatMessageRow[]> {
  const rows = await tx.named('specs.agent_chat.messages')<RawMessage>`
    select ${messageColumns(tx)} from spec_agent_chat_messages
    where org_id = ${tx.orgId} and chat_id = ${chatId}
    order by created_at, id`
  return rows.map(messageOf)
}

/** One message of the organisation (`lock` takes its row lock), or null. */
export async function readMessage(tx: OrgTx, messageId: string, opts: { lock?: boolean } = {}): Promise<AgentChatMessageRow | null> {
  const rows = opts.lock
    ? await tx.named('specs.agent_chat.message_lock')<RawMessage>`
        select ${messageColumns(tx)} from spec_agent_chat_messages where id = ${messageId} and org_id = ${tx.orgId} for no key update`
    : await tx.named('specs.agent_chat.message')<RawMessage>`
        select ${messageColumns(tx)} from spec_agent_chat_messages where id = ${messageId} and org_id = ${tx.orgId}`
  return rows[0] ? messageOf(rows[0]) : null
}

/**
 * One message of the organisation with its row lock, its chat's row locked first (null when gone). A transaction that
 * ends an answer and then touches its chat takes the two in this order, the order a question's send takes them in:
 * the other way round, it deadlocks with a send that holds the chat and waits for the answer's row (SEC-025, a burst
 * of questions on one chat). The chat's lock is the one of `readChat`.
 */
export async function lockMessageAndChat(tx: OrgTx, messageId: string): Promise<AgentChatMessageRow | null> {
  const chats = await tx.named('specs.agent_chat.message_chat_lock')<{ id: string }>`
    select c.id from spec_agent_chats c
    where c.org_id = ${tx.orgId}
      and c.id = (select m.chat_id from spec_agent_chat_messages m where m.id = ${messageId} and m.org_id = ${tx.orgId})
    for no key update of c`
  if (chats.length === 0) return null
  return readMessage(tx, messageId, { lock: true })
}

/** GRN-2: the chat's last message (the one a Questions card must be to take answers), or null. AGT-9: one that waits is not yet. */
export async function lastMessage(tx: OrgTx, chatId: string): Promise<AgentChatMessageRow | null> {
  const rows = await tx.named('specs.agent_chat.last_message')<RawMessage>`
    select ${messageColumns(tx)} from spec_agent_chat_messages
    where org_id = ${tx.orgId} and chat_id = ${chatId} and status not in ('queued', 'steering')
    order by created_at desc, id desc
    limit 1`
  return rows[0] ? messageOf(rows[0]) : null
}

/** The chat's answer that streams now, or null. */
export async function streamingMessage(tx: OrgTx, chatId: string, opts: { lock?: boolean } = {}): Promise<AgentChatMessageRow | null> {
  const rows = opts.lock
    ? await tx.named('specs.agent_chat.streaming_lock')<RawMessage>`
        select ${messageColumns(tx)} from spec_agent_chat_messages where org_id = ${tx.orgId} and chat_id = ${chatId} and status = 'streaming' for no key update`
    : await tx.named('specs.agent_chat.streaming')<RawMessage>`
        select ${messageColumns(tx)} from spec_agent_chat_messages where org_id = ${tx.orgId} and chat_id = ${chatId} and status = 'streaming'`
  return rows[0] ? messageOf(rows[0]) : null
}

/** The LISTEN/NOTIFY channel of answers (payload `<chatId>:<messageId>:<seq>`; the answer streams of events.ts listen). */
export const AGENT_CHAT_CHANNEL = 'agent_chat'

/** `pg_notify('agent_chat', '<chatId>:<messageId>:<seq>')`, sent when `tx` commits (every change of an answer's text or status). */
export async function notifyAnswer(tx: OrgTx, chatId: string, messageId: string, seq: number): Promise<void> {
  await tx.named('specs.agent_chat.notify')`select pg_notify(${AGENT_CHAT_CHANNEL}, ${`${chatId}:${messageId}:${seq}`})`
}

/**
 * AGT-9: the conversation in order, with each steer right before the answer that read it (it was sent while that
 * answer was written, so it is stored after the answer began); one whose answer is left out stays where it is.
 */
export function steersBeforeTheirAnswers<T extends { id: string; steeredInto: string | null }>(messages: readonly T[]): T[] {
  const present = new Set(messages.map((m) => m.id))
  const steers = new Map<string, T[]>()
  for (const m of messages) if (m.steeredInto && present.has(m.steeredInto)) steers.set(m.steeredInto, [...(steers.get(m.steeredInto) ?? []), m])
  const out: T[] = []
  for (const m of messages) {
    if (m.steeredInto && present.has(m.steeredInto)) continue
    out.push(...(steers.get(m.id) ?? []), m)
  }
  return out
}

const iso = (d: Date) => d.toISOString()

export function chatJson(c: AgentChatRow): AgentChat {
  return {
    id: c.id,
    projectId: c.projectId,
    title: c.title,
    context: c.context,
    automation: c.automationId && c.automationName !== null ? { id: c.automationId, name: c.automationName, runId: c.automationRunId } : null,
    messageCount: c.messageCount,
    streaming: c.streaming,
    needsInput: c.needsInput,
    unread: c.unread,
    pinnedAt: c.pinnedAt ? iso(c.pinnedAt) : null,
    archivedAt: c.archivedAt ? iso(c.archivedAt) : null,
    model: c.modelConnection !== null && c.modelId !== null ? { connection: c.modelConnection, model: c.modelId } : null,
    ...(c.modelWord !== null ? { modelWord: c.modelWord } : {}),
    createdAt: iso(c.createdAt),
    updatedAt: iso(c.updatedAt),
  }
}

/**
 * An answer's proposals as the API and a person's export show them: a proposed document says how many sources it has
 * (`sourceCount`), without their quotes (TRC-1: proposals.ts `ProposalSource`), and a one-page summary what it is about.
 * The keys of the words that a card was drafted from (drafted-from.ts), and what Take back needs (take-back.ts), are for the server.
 */
export function shownProposals(proposals: readonly AgentChatProposal[]): AgentChatProposal[] {
  return proposals.map((p) => {
    if (p.kind === 'work_items' || p.kind === 'work_item_changes' || p.kind === 'test_cases' || p.kind === 'contract') {
      const { criteriaKeys: _keys, undo: _undo, ...shown } = p as typeof p & DraftedFrom & WithUndo
      return shown
    }
    if (p.kind !== 'document') return p
    // SOU-2: what a flag says of another place is for who may open that place (`specs.flags.proposed`): here is how many there are
    const { sources: _sources, flags, ...rest } = p as typeof p & { sources?: unknown } & WithFlags
    const open = (flags ?? []).filter(isOpenFlag)
    const shown = open.length > 0 ? { ...rest, flagCounts: countFlags(open) } : rest
    // PGE-7: what a summary was made from is kept for Create
    return shown.onePage ? { ...shown, onePage: { of: shown.onePage.of, words: shown.onePage.words, sources: shown.onePage.sources } } : shown
  })
}

/** KNW-3: the links with a sign on those that lead to a page only its person sees now; one that was published since has none. */
function withPrivate(citations: AgentChatCitation[], files: AgentChatMessageRow['privateFiles']): AgentChatCitation[] {
  if (files.length === 0) return citations
  const own = new Set(files.flatMap((f) => (f.documentId ? [f.id, f.documentId] : [f.id])))
  return citations.map((c) => ((c.kind === 'kb' && own.has(c.fileId)) || (c.kind === 'doc' && own.has(c.documentId)) ? { ...c, private: true as const } : c))
}

/** A message for the API; `changes` is what an answer changed (AGT-2.4, `turnChanges`), left out when it is empty. */
export function messageJson(m: AgentChatMessageRow, changes?: readonly AgentChatTurnChange[]): AgentChatMessage {
  const answerModel = m.role === 'agent' ? answerModelJson(m.answerModel) : null
  return {
    id: m.id,
    chatId: m.chatId,
    role: m.role,
    text: m.text,
    // AGT-9: a steer the runner is asked to take shows as waiting until it answers
    status: m.status === 'steering' ? 'queued' : m.status,
    errorCode: m.errorCode,
    seq: m.seq,
    citations: withPrivate(m.citations, m.privateFiles),
    proposals: shownProposals(m.proposals),
    toolsUnreachable: m.toolsUnreachable,
    ...(m.context !== undefined ? { context: m.context } : {}),
    ...(m.references.length > 0 ? { references: m.references.map(referenceJson) } : {}),
    ...(m.questions ? { questions: m.questions } : {}),
    ...(m.taken ? { taken: shownLists(m.taken) } : {}),
    ...(m.answers ? { answers: m.answers } : {}),
    ...(m.attachments.length > 0 ? { attachments: m.attachments } : {}),
    ...(m.skills.length > 0 ? { skills: m.skills } : {}),
    ...(m.role === 'agent' && changes && changes.length > 0 ? { changes: [...changes] } : {}),
    costUsd: m.costUsd,
    model: m.model,
    ...(m.role === 'agent' && m.modelFallback ? { modelFallback: true as const } : {}),
    ...(answerModel ? { answerModel } : {}),
    ...(m.role === 'agent' && m.repositoriesNotRead.length > 0 ? { repositoriesNotRead: m.repositoriesNotRead } : {}),
    ...(m.role === 'agent' && m.codeRead ? { codeRead: m.codeRead } : {}),
    ...(m.role === 'agent' && m.knowledgeRead.length > 0 ? { knowledgeRead: m.knowledgeRead } : {}),
    ...(m.role === 'agent' && m.keptFiles.length > 0 ? { keptFiles: m.keptFiles.length } : {}),
    ...(m.role === 'agent' && m.privateFiles.length > 0 ? { privateFiles: m.privateFiles.length } : {}),
    ...(m.role === 'agent' && m.todo ? { todo: m.todo } : {}),
    ...(m.role === 'agent' && m.stepCount > 0 ? { stepCount: m.stepCount } : {}),
    ...(m.role === 'agent' && m.failedSteps > 0 ? { failedSteps: m.failedSteps } : {}),
    ...(m.role === 'agent' && m.nothingWritten > 0 && m.proposals.length === 0 && !changes?.length ? { nothingWritten: m.nothingWritten } : {}),
    ...(m.role === 'agent' && m.lastWritesFailed > 0 ? { lastWritesFailed: m.lastWritesFailed } : {}),
    ...(m.role === 'agent' && m.helpers.length > 0 ? { helpers: m.helpers.map(helperJson) } : {}),
    ...(m.role === 'agent' && m.work ? { work: workJson(m.work, m) } : {}),
    ...(m.role === 'agent' && m.depth ? { depth: m.depth } : {}),
    ...(m.role === 'agent' && m.several ? { several: m.several } : {}),
    ...(m.role === 'person' && m.delivery ? { delivery: m.delivery } : {}),
    ...(m.role === 'person' && m.task ? { task: m.task } : {}),
    ...(m.role === 'person' && m.steeredInto ? { steeredInto: m.steeredInto } : {}),
    ...(m.role === 'person' && m.queuedAt ? { queuedAt: iso(m.queuedAt) } : {}),
    ...(m.planOnly ? { planOnly: true as const } : {}),
    ...(m.isSummary ? { summary: true as const } : {}),
    ...(m.isSummary && m.editedAt ? { editedAt: iso(m.editedAt) } : {}),
    createdAt: iso(m.createdAt),
    finishedAt: m.finishedAt ? iso(m.finishedAt) : null,
  }
}
