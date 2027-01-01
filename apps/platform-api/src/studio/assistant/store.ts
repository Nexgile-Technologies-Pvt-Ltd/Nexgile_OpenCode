/**
 * The chats of Studio's assistant in the database (STU-3; migrations 0363_studio_assistant.sql and 0364_studio_assistant_documents.sql say what the
 * tables hold). Rules are in
 * service.ts and draft.ts. Every function runs in the caller's organisation transaction.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_ASSISTANT_LIMITS as L, type AgentChatAnswers, type AgentChatQuestion,  type StudioAnswerError, type StudioAssistant, type StudioAssistantNote, type StudioChatDocument, type StudioChatMessage, type StudioChatSummary, type StudioDocumentReading, type StudioNeed } from '@nexgile/platform-client'
import { standingIn } from '../../authz/own-roles.ts'
import { allowsInProject, studioProjectGrant } from '../../authz/studio-project.ts'
import type { Changes } from './propose.ts'

/** `pg_notify` of each change of an answer: `<chatId>:<messageId>:<seq>`. */
export const STUDIO_CHAT_CHANNEL = 'studio_chat'

/** Whether the person may change the project still, for what goes on after the request that asked for it: their role and their right on it can be taken away. */
export async function mayStillChange(tx: OrgTx, userId: string, projectId: string): Promise<boolean> {
  const who = await standingIn(tx, userId)
  return who !== null && allowsInProject({ ...who, studioProject: await studioProjectGrant(tx, projectId, userId, who) }, 'studio.package.edit')
}

// ── chats ────────────────────────────────────────────────────────────────────

/** An answer that is work and no conversation: other texts for the tools out of a service (../tool-texts). */
export type ChatPurpose = 'texts'

export interface ChatRow {
  id: string
  projectId: string
  userId: string
  title: string
  purpose: ChatPurpose | null
  createdAt: Date
  updatedAt: Date
  busy: boolean
  draftFiles: number
}

export const chatJson = (chat: ChatRow): StudioChatSummary => ({
  id: chat.id, title: chat.title, createdAt: chat.createdAt.toISOString(), updatedAt: chat.updatedAt.toISOString(), busy: chat.busy, draftFiles: chat.draftFiles,
})

const chatsWith = (tx: OrgTx) => tx.fragment`
  c.id, c.project_id as "projectId", c.user_id as "userId", c.title, c.purpose, c.created_at as "createdAt", c.updated_at as "updatedAt",
  exists (select 1 from studio_chat_messages m where m.org_id = c.org_id and m.chat_id = c.id and m.status = 'streaming') as busy,
  coalesce((select jsonb_array_length(d.files) from studio_drafts d where d.org_id = c.org_id and d.chat_id = c.id), 0) as "draftFiles"
  from studio_chats c`

/** The person's chats about a project, the last used first. */
export function listChats(tx: OrgTx, projectId: string, userId: string): Promise<ChatRow[]> {
  return tx.named('studio.assistant.chats')<ChatRow>`
    select ${chatsWith(tx)} where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.user_id = ${userId} and c.deleted_at is null and c.purpose is null
    order by c.updated_at desc, c.id desc limit ${L.chats}`
}

/** A chat that is not deleted. */
export async function findChat(tx: OrgTx, chatId: string): Promise<ChatRow | null> {
  const [row] = await tx.named('studio.assistant.chat')<ChatRow>`
    select ${chatsWith(tx)} where c.org_id = ${tx.orgId} and c.id = ${chatId} and c.deleted_at is null`
  return row ?? null
}

/** Held until the end of the transaction, before the chats of a person about a project are counted for a new one. */
export async function lockChats(tx: OrgTx, projectId: string, userId: string): Promise<void> {
  await tx.named('studio.assistant.chats_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-chats:${tx.orgId}:${projectId}:${userId}`}, 0))`
}

/** The chat's row, held until the end of the transaction: what is sent, taken, refused or finished in it comes one after the other. */
export async function lockChat(tx: OrgTx, chatId: string): Promise<void> {
  await tx.named('studio.assistant.chat_lock')`select 1 from studio_chats where org_id = ${tx.orgId} and id = ${chatId} for update`
}

export async function insertChat(tx: OrgTx, chat: Pick<ChatRow, 'id' | 'projectId' | 'userId' | 'title'> & { at: Date; purpose?: ChatPurpose }): Promise<void> {
  await tx.named('studio.assistant.chat_insert')`
    insert into studio_chats (id, org_id, project_id, user_id, title, purpose, created_at, updated_at)
    values (${chat.id}, ${tx.orgId}, ${chat.projectId}, ${chat.userId}, ${chat.title}, ${chat.purpose ?? null}, ${chat.at}, ${chat.at})`
}

export async function touchChat(tx: OrgTx, chatId: string, at: Date): Promise<void> {
  await tx.named('studio.assistant.chat_touch')`update studio_chats set updated_at = ${at} where org_id = ${tx.orgId} and id = ${chatId}`
}

export async function markChatDeleted(tx: OrgTx, chatId: string, at: Date): Promise<void> {
  await tx.named('studio.assistant.chat_delete')`update studio_chats set deleted_at = ${at} where org_id = ${tx.orgId} and id = ${chatId}`
}

/** Deletes chats for good, with their messages and drafts. */
export async function purgeChats(tx: OrgTx, { deletedBefore, unusedBefore }: { deletedBefore: Date; unusedBefore: Date }, limit: number): Promise<number> {
  const rows = await tx.named('studio.assistant.purge')`
    delete from studio_chats where org_id = ${tx.orgId} and id = any(array(
      select id from studio_chats where org_id = ${tx.orgId} and (deleted_at < ${deletedBefore} or updated_at < ${unusedBefore}) order by id limit ${limit} for update))
    returning 1`
  return rows.length
}

// ── messages ─────────────────────────────────────────────────────────────────

export interface MessageRow {
  id: string
  chatId: string
  role: StudioChatMessage['role']
  status: StudioChatMessage['status']
  text: string
  seq: number
  errorCode: StudioAnswerError | null
  questions: AgentChatQuestion[] | null
  proposals: StudioNeed[] | null
  answers: AgentChatAnswers | null
  note: StudioAssistantNote | null
  documents: StudioChatDocument[]
  reading: StudioDocumentReading | null
  rounds: number
  workspaceId: string | null
  model: string | null
  costUsd: number | null
  maxCostUsd: number | null
  createdAt: Date
  finishedAt: Date | null
}

export const messageJson = (m: MessageRow): StudioChatMessage => ({
  id: m.id, role: m.role, status: m.status, text: m.text, seq: m.seq, error: m.errorCode, questions: m.questions, proposals: m.proposals, answers: m.answers, note: m.note, documents: m.documents, reading: m.reading, rounds: m.rounds, model: m.model, costUsd: m.costUsd,
  createdAt: m.createdAt.toISOString(), finishedAt: m.finishedAt?.toISOString() ?? null,
})

const messagesWith = (tx: OrgTx) => tx.fragment`
  m.id, m.chat_id as "chatId", m.role, m.status, m.text, m.seq, m.error_code as "errorCode", m.questions, m.proposals, m.answers, m.note, m.reading, m.rounds, m.workspace_id as "workspaceId", m.model,
  m.cost_usd::float8 as "costUsd", m.max_cost_usd::float8 as "maxCostUsd", m.created_at as "createdAt", m.finished_at as "finishedAt",
  coalesce((
    select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'pages', d.pages, 'scanned', d.scanned, 'chars', d.chars) order by d.place)
    from studio_chat_documents d where d.org_id = m.org_id and d.message_id = m.id), '[]'::jsonb) as documents
  from studio_chat_messages m`

export function listMessages(tx: OrgTx, chatId: string): Promise<MessageRow[]> {
  return tx.named('studio.assistant.messages')<MessageRow>`
    select ${messagesWith(tx)} where org_id = ${tx.orgId} and chat_id = ${chatId} order by created_at, id limit ${2 * L.messages}`
}

export async function findMessage(tx: OrgTx, id: string): Promise<MessageRow | null> {
  const [row] = await tx.named('studio.assistant.message')<MessageRow>`select ${messagesWith(tx)} where org_id = ${tx.orgId} and id = ${id}`
  return row ?? null
}

export async function lastAnswer(tx: OrgTx, chatId: string): Promise<MessageRow | null> {
  const [row] = await tx.named('studio.assistant.last_answer')<MessageRow>`
    select ${messagesWith(tx)} where org_id = ${tx.orgId} and chat_id = ${chatId} and role = 'assistant' order by created_at desc, id desc limit 1`
  return row ?? null
}

const json = (value: unknown): string | null => (value === null || value === undefined ? null : JSON.stringify(value))

/** What the person wrote or did. The caller holds the chat, so that its messages have the order in which they were stored. */
export async function insertMessage(tx: OrgTx, m: { id: string; chatId: string; role: 'person' | 'note'; text?: string; answers?: AgentChatAnswers | null; note?: StudioAssistantNote; at: Date }): Promise<void> {
  await tx.named('studio.assistant.message_insert')`
    insert into studio_chat_messages (id, org_id, chat_id, role, text, answers, note, created_at, finished_at)
    values (${m.id}, ${tx.orgId}, ${m.chatId}, ${m.role}, ${m.text ?? ''}, ${json(m.answers)}::text::jsonb, ${json(m.note)}::text::jsonb, ${m.at}, ${m.at})`
}

/** An answer that begins. A second one of the same chat breaks `studio_chat_messages_streaming`. */
export async function insertAnswer(tx: OrgTx, m: { id: string; chatId: string; maxCostUsd: number; at: Date }): Promise<void> {
  await tx.named('studio.assistant.answer_insert')`
    insert into studio_chat_messages (id, org_id, chat_id, role, status, max_cost_usd, created_at) values (${m.id}, ${tx.orgId}, ${m.chatId}, 'assistant', 'streaming', ${m.maxCostUsd}, ${m.at})`
}

/** Tells every instance that an answer changed, when the transaction ends. */
async function notify(tx: OrgTx, chatId: string, messageId: string, seq: number): Promise<void> {
  await tx.named('studio.assistant.notify')`select pg_notify(${STUDIO_CHAT_CHANNEL}, ${`${chatId}:${messageId}:${seq}`})`
}

/**
 * Adds text to the answer, after `from` when a request to the model was cut off and began again there. False when the answer is over.
 */
export async function appendText(tx: OrgTx, chatId: string, id: string, text: string, from: string | null): Promise<boolean> {
  const [row] = await tx.named('studio.assistant.append')<{ seq: number }>`
    update studio_chat_messages set text = left(coalesce(${from}, text) || ${text}, ${L.answerChars}), seq = seq + 1
    where org_id = ${tx.orgId} and id = ${id} and status = 'streaming' returning seq`
  if (row) await notify(tx, chatId, id, row.seq)
  return row !== undefined
}

export async function isStreaming(tx: OrgTx, id: string): Promise<boolean> {
  const [row] = await tx.named('studio.assistant.streams')`select 1 from studio_chat_messages where org_id = ${tx.orgId} and id = ${id} and status = 'streaming'`
  return row !== undefined
}

/** What the session cost so far, for the case that nobody can say it at the end. What the documents cost stands beside it. */
export async function keepCost(tx: OrgTx, id: string, costUsd: number): Promise<void> {
  await tx.named('studio.assistant.cost')`update studio_chat_messages set cost_usd = reading_cost_usd + ${costUsd}::numeric where org_id = ${tx.orgId} and id = ${id} and status = 'streaming'`
}

/** The same for an answer that ended before the runner said it. */
export async function keepFinalCost(tx: OrgTx, id: string, costUsd: number): Promise<void> {
  await tx.named('studio.assistant.final_cost')`update studio_chat_messages set cost_usd = greatest(cost_usd, reading_cost_usd + ${costUsd}::numeric) where org_id = ${tx.orgId} and id = ${id} and status <> 'streaming'`
}

export async function setWorkspace(tx: OrgTx, id: string, workspaceId: string): Promise<void> {
  await tx.named('studio.assistant.workspace')`update studio_chat_messages set workspace_id = ${workspaceId} where org_id = ${tx.orgId} and id = ${id}`
}

export async function storeQuestions(tx: OrgTx, id: string, questions: readonly AgentChatQuestion[]): Promise<void> {
  await tx.named('studio.assistant.questions')`update studio_chat_messages set questions = ${JSON.stringify(questions)}::text::jsonb where org_id = ${tx.orgId} and id = ${id}`
}

export async function storeProposals(tx: OrgTx, id: string, proposals: readonly StudioNeed[]): Promise<void> {
  await tx.named('studio.assistant.proposals')`update studio_chat_messages set proposals = ${JSON.stringify(proposals)}::text::jsonb where org_id = ${tx.orgId} and id = ${id}`
}

/** What was proposed last in the person's chats about a project. */
export async function lastProposals(tx: OrgTx, projectId: string, userId: string): Promise<StudioAssistant['proposed']> {
  const [row] = await tx.named('studio.assistant.proposed')<NonNullable<StudioAssistant['proposed']>>`
    select m.chat_id as "chatId", m.proposals as needs from studio_chat_messages m join studio_chats c on c.org_id = m.org_id and c.id = m.chat_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.user_id = ${userId} and c.deleted_at is null and m.proposals is not null and m.status = 'done'
    order by m.created_at desc, m.id desc limit 1`
  return row ?? null
}

/** How far the answer is with the documents. False when the answer is over. */
export async function setReading(tx: OrgTx, chatId: string, id: string, reading: StudioDocumentReading): Promise<boolean> {
  const [row] = await tx.named('studio.assistant.reading')<{ seq: number }>`
    update studio_chat_messages set reading = ${JSON.stringify(reading)}::text::jsonb, seq = seq + 1 where org_id = ${tx.orgId} and id = ${id} and status = 'streaming' returning seq`
  if (row) await notify(tx, chatId, id, row.seq)
  return row !== undefined
}

/** What the documents cost this answer until now, also when it has ended meanwhile. */
export async function keepReadingCost(tx: OrgTx, id: string, costUsd: number): Promise<void> {
  await tx.named('studio.assistant.reading_cost')`
    update studio_chat_messages set reading_cost_usd = greatest(reading_cost_usd, ${costUsd}::numeric), cost_usd = greatest(coalesce(cost_usd, 0), ${costUsd}::numeric)
    where org_id = ${tx.orgId} and id = ${id}`
}

/** Counts one more proposal of an answer. Null: the answer is over, or it proposed as often as it may. */
export async function takeRound(tx: OrgTx, chatId: string, id: string): Promise<number | null> {
  const [row] = await tx.named('studio.assistant.round')<{ rounds: number; seq: number }>`
    update studio_chat_messages set rounds = rounds + 1, seq = seq + 1
    where org_id = ${tx.orgId} and id = ${id} and chat_id = ${chatId} and status = 'streaming' and rounds < ${L.rounds} returning rounds, seq`
  if (!row) return null
  await notify(tx, chatId, id, row.seq)
  return row.rounds
}

export interface AnswerEnd {
  status: 'done' | 'failed' | 'canceled'
  errorCode: StudioAnswerError | null
  text: string
  model: string | null
  /** What the session cost, without the documents. Null: nobody knows, and what was kept stays. */
  costUsd: number | null
  at: Date
}

/** Ends an answer. Its cards stay only on one that is whole: nobody can answer those of an answer that was cut off. */
export async function endAnswer(tx: OrgTx, chatId: string, id: string, end: AnswerEnd): Promise<MessageRow | null> {
  const [row] = await tx.named('studio.assistant.end')<{ seq: number }>`
    update studio_chat_messages set status = ${end.status}, error_code = ${end.errorCode}, text = left(${end.text}, ${L.answerChars}), model = coalesce(${end.model}, model),
      cost_usd = coalesce(reading_cost_usd + ${end.costUsd}::numeric, cost_usd), questions = case when ${end.status}::text = 'done' then questions end,
      proposals = case when ${end.status}::text = 'done' then proposals end, finished_at = ${end.at}, seq = seq + 1
    where org_id = ${tx.orgId} and id = ${id} and status = 'streaming' returning seq`
  if (!row) return null
  await notify(tx, chatId, id, row.seq)
  await touchChat(tx, chatId, end.at)
  return findMessage(tx, id)
}

/** The answers that this person asked for in the organisation since `from`, those of deleted chats too. */
export async function answersSince(tx: OrgTx, userId: string, from: Date): Promise<number> {
  const [row] = await tx.named('studio.assistant.answers_since')<{ n: number }>`
    select count(*)::int as n from studio_chat_messages m join studio_chats c on c.org_id = m.org_id and c.id = m.chat_id
    where m.org_id = ${tx.orgId} and c.user_id = ${userId} and m.role = 'assistant' and m.created_at >= ${from}`
  return row?.n ?? 0
}

export async function countMessages(tx: OrgTx, chatId: string): Promise<number> {
  const [row] = await tx.named('studio.assistant.message_count')<{ n: number }>`select count(*)::int as n from studio_chat_messages where org_id = ${tx.orgId} and chat_id = ${chatId} and role <> 'note'`
  return row?.n ?? 0
}

// ── the draft ────────────────────────────────────────────────────────────────

export interface DraftRow {
  /** The version of the project that the files are laid over, and that the assistant saw. */
  baseVersion: number
  revision: number
  summary: string
  files: Changes
  /** Why the draft changes tests of the project. Empty when it leaves them as they are. */
  testsBecause: string
}

export async function readDraft(tx: OrgTx, chatId: string): Promise<DraftRow | null> {
  const [row] = await tx.named('studio.assistant.draft')<DraftRow>`
    select base_version as "baseVersion", revision, summary, files, tests_because as "testsBecause" from studio_drafts where org_id = ${tx.orgId} and chat_id = ${chatId}`
  return row ?? null
}

/**
 * Writes the draft over the one with `revision` (null: there is none yet). False when another request was faster, and nothing is written.
 */
export async function writeDraft(tx: OrgTx, chatId: string, revision: number | null, draft: Omit<DraftRow, 'revision'>, at: Date): Promise<boolean> {
  const files = JSON.stringify(draft.files)
  const rows =
    revision === null
      ? await tx.named('studio.assistant.draft_insert')`
          insert into studio_drafts (org_id, chat_id, base_version, revision, summary, files, tests_because, updated_at)
          values (${tx.orgId}, ${chatId}, ${draft.baseVersion}, 1, ${draft.summary}, ${files}::text::jsonb, ${draft.testsBecause}, ${at})
          on conflict do nothing returning 1`
      : await tx.named('studio.assistant.draft_update')`
          update studio_drafts set base_version = ${draft.baseVersion}, revision = revision + 1, summary = ${draft.summary}, files = ${files}::text::jsonb, tests_because = ${draft.testsBecause}, updated_at = ${at}
          where org_id = ${tx.orgId} and chat_id = ${chatId} and revision = ${revision} returning 1`
  return rows.length > 0
}
