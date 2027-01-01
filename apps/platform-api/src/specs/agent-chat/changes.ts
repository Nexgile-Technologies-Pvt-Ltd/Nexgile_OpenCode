/**
 * EDT-1: what an Ask the agent chat changed across the project's documents, and one decision on all of it.
 *
 * A chat's changes are the suggestions with `source: 'agent'` and `sourceRef.agentChatId` = the chat (those its agent
 * made through the Specs tools, AGT-2, and those the person applied from its answers, SAG-09) and the comments its
 * agent wrote (the same reference). Both are found through partial indexes on the reference (migration
 * `0092_spec_agent_chat_changes_indexes.sql`).
 *
 * - `readChatChanges` (`specs.agentChats.changes`): per document, the chat's suggestions by status and its comments,
 *   the first changed first, at most `AGENT_CHAT_LIMITS.changedDocuments`. Deleted documents and specs are left out. The
 *   pending ones are also counted by what they do to the text (LIV-5: `adds` and `takes`, the box's "+3 −1").
 * - `decideChatChanges` (`specs.agentChats.decideChanges`): for each document with pending suggestions of the chat (or
 *   each one named), in that order: the person's own `specs.suggestion.decide` there (else `refused`, `forbidden`), then
 *   SPC-04's bulk decision of the chat's pending suggestions in it (`decideSuggestions` with `agentChatId`): one server
 *   change, all or nothing in that document; an accept leaves out a suggestion someone typed in since
 *   (`changed_after_proposal`). An approved document answers `document_locked` unless SPC-07's check reopens it; a
 *   change that cannot be stored leaves the document's suggestions pending (`failed`, `unavailable`). One document's
 *   refusal or failure never stops the others.
 *
 * Both are the chat owner's only (`ownChat`: 404 for anyone else, as every chat route).
 *
 * AGT-2.4: `turnChanges` is the same count per answer (`sourceRef.agentChatMessageId`, set by the turn's tools and by
 * Create of a `document` proposal), every message route and the answer stream's `done` add it to an answer
 * (`AgentChatMessage.changes`): the list under the answer of what it changed, per document.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  AGENT_CHAT_LIMITS,
  type AgentChatChangedDocument,
  type AgentChatChanges,
  type AgentChatDecideCode,
  type AgentChatDocumentDecision,
  type AgentChatTurnChange,
  type DecideAgentChatChangesResult,
} from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { allowedSpecsActions, findLiveProject, SpecsForbidden, SpecsNotFound, type SpecsCheck } from '../authz.ts'
import { decideSuggestions, type SuggestionActor, type SuggestionsEnv } from '../suggestions.ts'
import { ownChat, type AgentChatRow } from './store.ts'

interface ChangedRow {
  documentId: string
  specId: string | null
  specSlug: string | null
  specName: string | null
  kind: SpecDocumentKind
  name: string | null
  title: string
  lock: string
  pending: number
  accepted: number
  rejected: number
  withdrawn: number
  outdated: number
  adds: number
  comments: number
  firstChangeAt: Date
  lastChangeAt: Date
}

type Count = 'pending' | 'accepted' | 'rejected' | 'withdrawn' | 'outdated' | 'adds' | 'comments'

/** The documents `chat` changed, the first changed first (one more than the limit, to tell that there are more). */
async function changedDocuments(tx: OrgTx, chat: Pick<AgentChatRow, 'id' | 'projectId'>): Promise<ChangedRow[]> {
  const rows = await tx.named('specs.agent_chat.changes')<Omit<ChangedRow, Count> & Record<Count, string | number>>`
    with sug as (
      select s.document_id,
             count(*) filter (where s.status = 'pending') as pending,
             count(*) filter (where s.status = 'accepted') as accepted,
             count(*) filter (where s.status = 'rejected') as rejected,
             count(*) filter (where s.status = 'withdrawn') as withdrawn,
             count(*) filter (where s.status = 'outdated') as outdated,
             count(*) filter (where s.status = 'pending' and s.kind = 'insert') as adds,
             min(s.created_at) as first_at, max(greatest(s.created_at, s.updated_at)) as last_at
      from spec_suggestions s
      where s.org_id = ${tx.orgId} and s.source = 'agent' and s.id in (select suggestions_of_agent_chat(${chat.id}))
      group by s.document_id
    ), com as (
      select t.document_id, count(*) as comments, min(c.created_at) as first_at, max(c.created_at) as last_at
      from spec_comments c join spec_comment_threads t on t.id = c.thread_id and t.org_id = c.org_id
      where c.org_id = ${tx.orgId} and c.source = 'agent' and c.id in (select comments_of_agent_chat(${chat.id})) and c.deleted_at is null
      group by t.document_id
    )
    select d.id as "documentId", d.spec_id as "specId", sp.slug as "specSlug", sp.title as "specName", d.kind, d.name, d.title, d.lock,
           coalesce(sug.pending, 0) as pending, coalesce(sug.accepted, 0) as accepted, coalesce(sug.rejected, 0) as rejected,
           coalesce(sug.withdrawn, 0) as withdrawn, coalesce(sug.outdated, 0) as outdated, coalesce(sug.adds, 0) as adds, coalesce(com.comments, 0) as comments,
           least(sug.first_at, com.first_at) as "firstChangeAt", greatest(sug.last_at, com.last_at) as "lastChangeAt"
    from (select document_id from sug union select document_id from com) changed
    join spec_documents d on d.id = changed.document_id and d.org_id = ${tx.orgId}
    left join specs sp on sp.id = d.spec_id and sp.org_id = d.org_id
    left join sug on sug.document_id = d.id
    left join com on com.document_id = d.id
    where d.project_id = ${chat.projectId} and d.deleted_at is null and (d.spec_id is null or (sp.id is not null and sp.deleted_at is null))
    order by "firstChangeAt", d.id
    limit ${AGENT_CHAT_LIMITS.changedDocuments + 1}`
  return rows.map((r) => ({
    ...r,
    pending: Number(r.pending),
    accepted: Number(r.accepted),
    rejected: Number(r.rejected),
    withdrawn: Number(r.withdrawn),
    outdated: Number(r.outdated),
    adds: Number(r.adds),
    comments: Number(r.comments),
  }))
}

interface TurnChangeRow {
  messageId: string
  documentId: string
  specSlug: string | null
  specName: string | null
  kind: SpecDocumentKind
  name: string | null
  title: string
  suggestions: string | number
  comments: string | number
  threadId: string | null
}

/**
 * AGT-2.4: per answer of the chat (or of the answers named), the documents its turn suggested or commented in, the
 * first changed first, at most `AGENT_CHAT_LIMITS.changedDocuments` each. Deleted documents and specs, and documents of
 * another project, are left out; an answer that changed nothing has no entry. Comments deleted since do not count.
 */
export async function turnChanges(tx: OrgTx, chatId: string, messageIds?: readonly string[]): Promise<Map<string, AgentChatTurnChange[]>> {
  const out = new Map<string, AgentChatTurnChange[]>()
  if (messageIds && messageIds.length === 0) return out
  const rows = await tx.named('specs.agent_chat.turn_changes')<TurnChangeRow>`
    with sug as (
      select s.source_ref->>'agentChatMessageId' as message_id, s.document_id, count(*) as n, min(s.created_at) as first_at
      from spec_suggestions s
      where s.org_id = ${tx.orgId} and s.source = 'agent' and s.id in (select suggestions_of_agent_chat(${chatId})) and s.source_ref ? 'agentChatMessageId'
      group by 1, 2
    ), com as (
      select c.source_ref->>'agentChatMessageId' as message_id, t.document_id, count(*) as n, min(c.created_at) as first_at,
             (array_agg(t.id order by c.created_at, c.id))[1] as thread_id
      from spec_comments c join spec_comment_threads t on t.id = c.thread_id and t.org_id = c.org_id
      where c.org_id = ${tx.orgId} and c.source = 'agent' and c.id in (select comments_of_agent_chat(${chatId})) and c.source_ref ? 'agentChatMessageId'
        and c.deleted_at is null
      group by 1, 2
    ), changed as (
      select message_id, document_id from sug union select message_id, document_id from com
    )
    select changed.message_id as "messageId", d.id as "documentId", sp.slug as "specSlug", sp.title as "specName", d.kind, d.name, d.title,
           coalesce(sug.n, 0) as suggestions, coalesce(com.n, 0) as comments, com.thread_id as "threadId"
    from changed
    join spec_agent_chats ch on ch.id = ${chatId} and ch.org_id = ${tx.orgId}
    join spec_documents d on d.id = changed.document_id and d.org_id = ${tx.orgId}
    left join specs sp on sp.id = d.spec_id and sp.org_id = d.org_id
    left join sug on sug.message_id = changed.message_id and sug.document_id = changed.document_id
    left join com on com.message_id = changed.message_id and com.document_id = changed.document_id
    where d.project_id = ch.project_id and d.deleted_at is null and (d.spec_id is null or (sp.id is not null and sp.deleted_at is null))
    order by changed.message_id, least(sug.first_at, com.first_at), d.id`
  const wanted = messageIds ? new Set(messageIds) : null
  for (const r of rows) {
    if (wanted && !wanted.has(r.messageId)) continue
    const list = out.get(r.messageId) ?? []
    if (list.length >= AGENT_CHAT_LIMITS.changedDocuments) continue
    list.push({
      documentId: r.documentId,
      specSlug: r.specSlug,
      specName: r.specName,
      kind: r.kind,
      name: r.name,
      title: r.title,
      suggestions: Number(r.suggestions),
      comments: Number(r.comments),
      threadId: r.threadId,
    })
    out.set(r.messageId, list)
  }
  return out
}

function documentJson(r: ChangedRow): AgentChatChangedDocument {
  return {
    documentId: r.documentId,
    specId: r.specId,
    specSlug: r.specSlug,
    specName: r.specName,
    kind: r.kind,
    name: r.name,
    title: r.title,
    locked: r.lock === 'approved',
    suggestions: { pending: r.pending, accepted: r.accepted, rejected: r.rejected, withdrawn: r.withdrawn, outdated: r.outdated },
    adds: r.adds,
    takes: r.pending - r.adds,
    comments: r.comments,
    firstChangeAt: r.firstChangeAt.toISOString(),
    lastChangeAt: r.lastChangeAt.toISOString(),
  }
}

/** The chat's changes for its owner (404 for anyone else). */
export async function readChatChanges(tx: OrgTx, chatId: string, userId: string): Promise<AgentChatChanges & { projectId: string }> {
  const chat = await ownChat(tx, chatId, userId)
  const rows = await changedDocuments(tx, chat)
  const project = await findLiveProject(tx, chat.projectId)
  const allowed = project ? (await allowedSpecsActions(tx, { userId }, project)).allowed : []
  return {
    projectId: chat.projectId,
    chatId: chat.id,
    documents: rows.slice(0, AGENT_CHAT_LIMITS.changedDocuments).map(documentJson),
    truncated: rows.length > AGENT_CHAT_LIMITS.changedDocuments,
    canDecide: allowed.includes('suggestion.decide'),
  }
}

export interface ChatChangesEnv {
  db: Db
  suggestions: SuggestionsEnv
  /** The specs check of the app's authorizer (`specsCheckOf`). */
  check: SpecsCheck
  logger: Logger
}

export interface DecideChatChangesInput {
  orgId: string
  chatId: string
  actor: SuggestionActor
  decision: 'accept' | 'reject'
  documentIds?: readonly string[] | undefined
  /** When the person was asked: what the agent suggested after it waits on. */
  until?: Date | undefined
}

const refused = (documentId: string, code: AgentChatDecideCode, outcome: 'refused' | 'failed' = 'refused'): AgentChatDocumentDecision => ({ documentId, outcome, code, decided: [], skipped: [] })

/**
 * Accepts or rejects the chat's pending suggestions document by document (see the file's comment). Returns one entry
 * per document it went through; 404 when the chat is not the caller's.
 */
export async function decideChatChanges(env: ChatChangesEnv, input: DecideChatChangesInput): Promise<DecideAgentChatChangesResult & { projectId: string }> {
  const { orgId, actor } = input
  const listed = await env.db.withOrg(
    orgId,
    async (tx) => {
      const chat = await ownChat(tx, input.chatId, actor.userId)
      return { chat, rows: (await changedDocuments(tx, chat)).slice(0, AGENT_CHAT_LIMITS.changedDocuments) }
    },
    { userId: actor.userId, name: 'specs.agent_chat.changes_plan' },
  )
  const { chat, rows } = listed
  const known = new Map(rows.map((r) => [r.documentId, r]))
  // named documents in the list's order, then the ones the chat did not change (refused as not found); else every
  // document with something pending
  const targets: string[] = input.documentIds
    ? [...rows.filter((r) => input.documentIds!.includes(r.documentId)).map((r) => r.documentId), ...[...new Set(input.documentIds)].filter((id) => !known.has(id))]
    : rows.filter((r) => r.pending > 0).map((r) => r.documentId)
  const documents: AgentChatDocumentDecision[] = []
  for (const documentId of targets) {
    if (!known.has(documentId)) {
      documents.push(refused(documentId, 'not_found'))
      continue
    }
    try {
      await env.db.withOrg(orgId, (tx) => env.check(tx, { userId: actor.userId, source: 'person' }, 'suggestion.decide', { projectId: chat.projectId, documentId }), {
        userId: actor.userId,
        name: 'specs.agent_chat.changes_check',
      })
    } catch (err) {
      if (err instanceof SpecsForbidden) documents.push(refused(documentId, 'forbidden'))
      else if (err instanceof SpecsNotFound) documents.push(refused(documentId, 'not_found'))
      else throw err
      continue
    }
    try {
      const result = await decideSuggestions(env.suggestions, actor, orgId, documentId, { decision: input.decision, agentChatId: chat.id, until: input.until }, { canUndo: true })
      documents.push({ documentId, outcome: 'decided', code: null, decided: result.decided.map((r) => r.id), skipped: result.skipped })
    } catch (err) {
      const code = err instanceof ApiError ? err.code : null
      // SPC-07's check on an approved document answers 403 to a person who may not reopen its phase: the person's
      // own right to decide passed above, so here it is the lock that refuses, as the list's `locked` said; after a
      // frozen version it is the change request that is missing (SCP-3), which the document's own page says
      if (code === 'document_locked' || code === 'change_request_required' || code === 'forbidden') documents.push(refused(documentId, 'document_locked'))
      else if (code === 'not_found') documents.push(refused(documentId, 'not_found'))
      else {
        // the document's change was not stored (all or nothing): its suggestions stay pending; the others go on
        env.logger.warn('Chat changes not decided in a document', { event: 'specs.agent_chat.changes_failed', chat_id: chat.id, document_id: documentId, error_name: err instanceof Error ? err.name : typeof err, ...(code ? { error_code: code } : {}) })
        documents.push(refused(documentId, 'unavailable', 'failed'))
      }
    }
  }
  return { projectId: chat.projectId, decision: input.decision, documents }
}
