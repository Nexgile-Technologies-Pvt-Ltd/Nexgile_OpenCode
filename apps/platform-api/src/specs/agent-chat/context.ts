/**
 * AGT-1: what Ask the agent reads first. A chat keeps the target it was started on (`spec_agent_chats.context`) and
 * each question the context it was asked in (`spec_agent_chat_messages.context`, migration 0093): a document of the
 * project (with the heading the person is at and the passage they selected), a work item, a feedback item, a theme, a
 * knowledge file, one of the project's list pages, or (TST-7) a bug of its Tests: the person must read the project's
 * tests (`tests.read`) while `specs.tests` is on.
 *
 * - `readableContext`: whether the person may read the target, in the chat's project. A target of another project or
 *   organisation, a deleted one and one the person may not read are alike: `requireReadableContext` answers 404, so a
 *   forged context learns nothing.
 * - `chatContextOf` and `messageContextOf` read what is stored: chats made before AGT-1 hold `{ documentId? }`, read as a
 *   `document` context; a question stored before AGT-1 has no context of its own (`undefined`: the chat's applies).
 * - `promptContextOf`: the target's text for the turn's prompt, read again as the person when the turn starts (null when
 *   they may no longer read it). Who sent a feedback item is never read.
 */
import type { OrgTx } from '@nexgile/db'
import { AgentChatContext, AgentChatMessageContext, testBugKey, testBugTitle, testCaseKey } from '@nexgile/platform-client'
import { AGENT_CHAT_PROMPT_CONTEXT_CHARS, AGENT_CHAT_PROMPT_THEME_ITEMS, type AgentChatPromptContext, type AgentChatPromptSelection } from '@nexgile/shared/specs/agent-chat-prompt'
import { readItem as readFeedbackItem, readTheme } from '../../feedback/store.ts'
import { mayOnKnowledgeFile, type WhenUnchecked } from '../../knowledge/authz.ts'
import { noteDocumentOpened } from '../../knowledge/private/opened.ts'
import { filesInProject } from '../../knowledge/shared/rule.ts'
import { mayOnTests } from '../../testing/authz.ts'
import { bugCases, readBug } from '../../testing/bug-store.ts'
import { knowledgeFileText } from '../../knowledge/text.ts'
import { ApiError } from '../../http/errors.ts'
import { documentAccess } from '../authz.ts'
import { isPlaceOf, privateAmong } from '../private-areas/store.ts'
import { findItem, keyOf, readItem as readWorkItem } from '../work-items/records.ts'

export type ChatContext = AgentChatContext
export type MessageContext = AgentChatMessageContext

/**
 * A context as the turn reads it: the prompt's, except a document, which comes as its id (turns.ts reads the project's
 * documents within one budget, this one first).
 */
export type LoadedContext =
  | Exclude<AgentChatPromptContext, { kind: 'document' }>
  | { kind: 'document'; documentId: string; headingId: string | null; selection: AgentChatPromptSelection | null }

/** Who reads, and where: the chat's owner in the chat's project. */
export interface ContextReader {
  userId: string
  projectId: string
  /** `specs.knowledge` is on for the organisation and the person (a knowledge file context needs it). */
  knowledgeOn: boolean
  /** TST-7: `specs.tests` is on (a bug context needs it). Off when not given. */
  testsOn?: boolean
  /** KNW-3: also what the person keeps for themselves in the project. Only for their own chat, whose answers go to nobody else: a job's result does. */
  ownArea?: true
}

/** A chat's stored context: a typed one, `{ documentId }` from before AGT-1 as a document, anything else none. */
export function chatContextOf(raw: unknown): ChatContext | null {
  if (!raw || typeof raw !== 'object') return null
  const typed = AgentChatContext.safeParse(raw)
  if (typed.success) return typed.data
  const legacy = (raw as { documentId?: unknown }).documentId
  return typeof legacy === 'string' && !('kind' in raw) ? { kind: 'document', documentId: legacy } : null
}

/**
 * A question's stored context: `undefined` for a question stored before AGT-1 (the chat's context applies), null when
 * it was asked without one (`{}`), else the context.
 */
export function messageContextOf(raw: unknown): MessageContext | null | undefined {
  if (raw === null || raw === undefined) return undefined
  if (typeof raw !== 'object') return null
  const typed = AgentChatMessageContext.safeParse(raw)
  return typed.success ? typed.data : null
}

/** What a chat stores for its context (no selection: a chat's row holds 1,000 characters of context at most). */
export function storedChatContext(context: ChatContext | MessageContext | null): Record<string, unknown> {
  if (!context) return {}
  if (context.kind === 'document') return { kind: 'document', documentId: context.documentId, ...(context.headingId ? { headingId: context.headingId } : {}) }
  return { ...context }
}

/** Two contexts name the same target, heading and passage (a follow-up then needs no new context). */
export function sameContext(a: MessageContext | null, b: MessageContext | null): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

async function readableDocument(tx: OrgTx, who: ContextReader, documentId: string): Promise<boolean> {
  const rows = await tx.named('specs.agent_chat.context_document')<{ projectId: string }>`
    select d.project_id as "projectId" from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
    where d.id = ${documentId} and d.org_id = ${tx.orgId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
  const placeId = rows[0]?.projectId
  if (placeId !== who.projectId && !(who.ownArea && placeId && (await isPlaceOf(tx, placeId, who.projectId, who.userId)))) return false
  if ((await documentAccess(tx, { userId: who.userId }, documentId)) === 'none') return false
  // KNW-3: a question about a page opens it
  await noteDocumentOpened(tx, who.userId, documentId)
  return true
}

async function readableKnowledgeFile(tx: OrgTx, who: ContextReader, fileId: string, whenUnchecked: WhenUnchecked): Promise<boolean> {
  if (!who.knowledgeOn) return false
  // a file of this project, of the organisation that counts in it, or of the person's own private area in it (KNW-3)
  const counts = async () => (await filesInProject(tx, who.projectId, [fileId])).has(fileId) || (who.ownArea === true && (await privateAmong(tx, [fileId])).some((f) => f.id === fileId && f.projectId === who.projectId))
  if (!(await tx.readFilesAs({ userId: who.userId }, counts))) return false
  return mayOnKnowledgeFile(tx, who.userId, fileId, 'knowledge.read', whenUnchecked)
}

/**
 * Whether `who` may put `context` in a chat of their project: the target is in that project (or, for a knowledge file,
 * in its organisation), not deleted, and theirs to read. The route checked `specs.project.view` on the project, which
 * reads its work items and feedback (any role on the project, `docs/specs/roles.md`). `whenUnchecked`: SRC-6.3, for a file
 * whose source could not say just now who may open it.
 */
export async function readableContext(tx: OrgTx, who: ContextReader, context: ChatContext | MessageContext, whenUnchecked: WhenUnchecked = 'leave_out'): Promise<boolean> {
  switch (context.kind) {
    case 'document':
      return readableDocument(tx, who, context.documentId)
    case 'workItem': {
      // an item of a deleted spec is not found (work items' own rule, records.ts)
      const item = await findItem(tx, context.itemId)
      return item?.projectId === who.projectId
    }
    case 'feedbackItem': {
      const item = await readFeedbackItem(tx, context.itemId)
      return item?.projectId === who.projectId
    }
    case 'theme': {
      const theme = await readTheme(tx, context.themeId)
      return theme?.projectId === who.projectId
    }
    case 'knowledgeFile':
      return readableKnowledgeFile(tx, who, context.fileId, whenUnchecked)
    case 'page':
      return true
    case 'testBug': {
      if (who.testsOn !== true) return false
      const bug = await readBug(tx, context.bugId)
      return bug?.projectId === who.projectId && (await mayOnTests(tx, who.userId, who.projectId, 'tests.read'))
    }
  }
}

/**
 * `readableContext`, or 404 `not_found` (a target that is not there and one the person may not read are alike), with
 * `details.reason` `context_not_found` so that the web app tells it from a chat that is gone (AGT-1).
 */
export async function requireReadableContext(tx: OrgTx, who: ContextReader, context: ChatContext | MessageContext): Promise<void> {
  if (!(await readableContext(tx, who, context, 'refuse'))) throw new ApiError('not_found', 'What the question is about is not in this project, or you may not read it.', { details: { reason: 'context_not_found' } })
}

/**
 * The context's target for the prompt, read as the person; null when they may no longer read it, or it is gone. A
 * document comes back without its text: the turn reads the project's documents within one budget (turns.ts).
 */
export async function promptContextOf(tx: OrgTx, who: ContextReader, context: MessageContext): Promise<LoadedContext | null> {
  if (!(await readableContext(tx, who, context))) return null
  switch (context.kind) {
    case 'document':
      return { kind: 'document', documentId: context.documentId, headingId: context.headingId ?? null, selection: context.selection ?? null }
    case 'workItem': {
      const item = await readWorkItem(tx, context.itemId)
      if (!item) return null
      const spec = item.specId
        ? (await tx.named('specs.agent_chat.context_spec')<{ title: string }>`select title from specs where id = ${item.specId} and org_id = ${tx.orgId} and deleted_at is null`)[0]
        : undefined
      return {
        kind: 'workItem',
        item: {
          id: item.id,
          key: keyOf(item),
          title: item.title,
          type: item.type,
          status: item.status,
          priority: item.priority,
          specName: spec?.title ?? null,
          purpose: item.purpose,
          acceptance: item.acceptance,
          outOfScope: item.outOfScope,
        },
      }
    }
    case 'feedbackItem': {
      const item = await readFeedbackItem(tx, context.itemId)
      if (!item) return null
      const theme = item.themeId ? await readTheme(tx, item.themeId) : null
      return { kind: 'feedbackItem', item: { id: item.id, number: item.number, title: item.title, status: item.status, themeTitle: theme?.title ?? null, body: item.body } }
    }
    case 'theme': {
      const theme = await readTheme(tx, context.themeId)
      if (!theme) return null
      const items = await tx.named('specs.agent_chat.context_theme_items')<{ number: number; title: string }>`
        select number, title from feedback_items where org_id = ${tx.orgId} and theme_id = ${theme.id} order by number desc limit ${AGENT_CHAT_PROMPT_THEME_ITEMS}`
      const [count] = await tx.named('specs.agent_chat.context_theme_count')<{ n: number }>`
        select count(*)::int as n from feedback_items where org_id = ${tx.orgId} and theme_id = ${theme.id}`
      return { kind: 'theme', theme: { id: theme.id, number: theme.number, title: theme.title, status: theme.status, description: theme.description, itemCount: count?.n ?? items.length, items } }
    }
    case 'knowledgeFile': {
      const file = await tx.readFilesAs({ userId: who.userId }, () => knowledgeFileText(tx, context.fileId))
      if (!file) return null
      return { kind: 'knowledgeFile', file: { id: file.fileId, name: file.name, text: file.markdown ? file.markdown.slice(0, AGENT_CHAT_PROMPT_CONTEXT_CHARS + 1) : null, ...(file.readingNotes.length > 0 ? { readingNotes: file.readingNotes } : {}), ...(file.origin ? { origin: file.origin } : {}), ...(file.state ? { state: file.state } : {}), ...(file.trust ? { trust: file.trust } : {}) } }
    }
    case 'page':
      return { kind: 'page', page: context.page }
    case 'testBug': {
      const bug = await readBug(tx, context.bugId)
      if (!bug) return null
      const cases = await bugCases(tx, bug.id)
      return {
        kind: 'testBug',
        bug: {
          id: bug.id,
          key: testBugKey(bug.number),
          title: testBugTitle(bug),
          status: bug.status,
          caseKey: bug.caseNumber !== null ? testCaseKey(bug.caseNumber) : null,
          runName: bug.runName,
          result: bug.executionResult,
          description: bug.description.slice(0, AGENT_CHAT_PROMPT_CONTEXT_CHARS + 1),
          regressionCases: cases.filter((c) => !c.deleted).map((c) => c.key),
        },
      }
    }
  }
}
