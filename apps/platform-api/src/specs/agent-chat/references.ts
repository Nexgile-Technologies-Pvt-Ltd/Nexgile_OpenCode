/**
 * AGT-4: what a question points the agent at besides its context (context.ts): the items a person picked with @ in the
 * box or added with Add to chat, at most `AGENT_CHAT_LIMITS.referencesPerMessage` (30). A document (the whole of it, the
 * section under one of its headings, or a passage of it: text the person selected, 64 KB in all), a work item, a
 * feedback item, a theme, a knowledge file, or a member of the project.
 *
 * - `checkedReferences` (send): each one resolved with the person's rights in the chat's project, as AGT-1's context
 *   is (`readableContext`), and a member by their role on the project. One of another project or organisation, deleted,
 *   made up, or that the person may not read answers 404 `not_found` with `details.reason` `reference_not_found` and the
 *   reference's `index`, and nothing is stored. The same item twice is kept once. What is stored
 *   (`spec_agent_chat_messages.refs`, migration 0100) is what each chip shows, as it was when the question was sent, and
 *   a passage's text.
 * - `promptReferencesOf` (the turn): each one read again as the person when the turn starts, for the prompt's
 *   `<untrusted_reference>` tags (`agentChatReferenceLines`); one they may no longer read, or that is gone, is left out
 *   and counted. Who sent a feedback item is never read.
 * - `referenceSummaryOf`: an earlier question's references by name, for a new session's conversation so far.
 *
 * The kill switch `specs.agent_chat_references` is checked by the callers (service.ts, turns.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_CHAT_LIMITS, AgentChatMessageReference, type AgentChatReference } from '@nexgile/platform-client'
import {
  AGENT_CHAT_PROMPT_SOURCE_CHARS,
  agentChatHeadings,
  agentChatReferenceSummary,
  type AgentChatPromptReference,
  type AgentChatReferenceLabel,
} from '@nexgile/shared/specs/agent-chat-prompt'
import { knowledgeFileText } from '../../knowledge/text.ts'
import { ApiError } from '../../http/errors.ts'
import { effectiveRole, findLiveProject } from '../authz.ts'
import { readItem as readFeedbackItem, readTheme } from '../../feedback/store.ts'
import { keyOf, readItem as readWorkItem } from '../work-items/records.ts'
import { fitText } from './citations.ts'
import { ticketExportField } from '../../trackers/exports.ts'
import { promptContextOf, readableContext, type ContextReader, type MessageContext } from './context.ts'

/** A reference as stored: what its chip shows, and a passage's text (never in the API's answer). */
export type StoredReference = AgentChatMessageReference & { passageText?: string }

const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()

/** The reference's target as AGT-1's context names it (a member has none: it is checked by role). */
function contextOfReference(ref: Pick<AgentChatReference, 'kind' | 'id'>): MessageContext | null {
  switch (ref.kind) {
    case 'document':
      return { kind: 'document', documentId: ref.id }
    case 'workItem':
      return { kind: 'workItem', itemId: ref.id }
    case 'feedbackItem':
      return { kind: 'feedbackItem', itemId: ref.id }
    case 'theme':
      return { kind: 'theme', themeId: ref.id }
    case 'knowledgeFile':
      return { kind: 'knowledgeFile', fileId: ref.id }
    case 'member':
      return null
  }
}

interface DocumentFacts {
  kind: string
  title: string
  markdown: string
  specId: string | null
  specName: string | null
  specSlug: string | null
  documentName: string | null
}

async function documentFacts(tx: OrgTx, documentId: string): Promise<DocumentFacts | null> {
  const rows = await tx.named('specs.agent_chat.reference_document')<DocumentFacts>`
    select d.kind, d.title, d.markdown, d.spec_id as "specId", s.title as "specName", s.slug as "specSlug", d.name as "documentName"
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.id = ${documentId} and d.org_id = ${tx.orgId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
  const row = rows[0]
  return row ? { ...row, markdown: row.markdown ?? '' } : null
}

/** A member of the project: a person with a role on it now (their organisation role, membership and its visibility). */
async function projectMember(tx: OrgTx, who: ContextReader, userId: string): Promise<{ name: string; role: string } | null> {
  const project = await findLiveProject(tx, who.projectId)
  if (!project) return null
  const role = await effectiveRole(tx, { userId }, project)
  if (!role) return null
  const rows = await tx.named('specs.agent_chat.reference_member')<{ name: string | null }>`select display_name as name from users where id = ${userId}`
  if (!rows[0]) return null
  return { name: rows[0].name ?? '', role }
}

/** The start of a passage on one line, for its chip. */
function passageQuote(passage: string): string {
  return fitText(oneLine(passage), AGENT_CHAT_LIMITS.passageQuoteChars)
}

/** What a reference's chip shows, read as the person now; null when they may not read it (or it is not there). */
async function referenceView(tx: OrgTx, who: ContextReader, ref: AgentChatReference): Promise<StoredReference | null> {
  const context = contextOfReference(ref)
  if (context && !(await readableContext(tx, who, context, 'refuse'))) return null
  switch (ref.kind) {
    case 'document': {
      const doc = await documentFacts(tx, ref.id)
      if (!doc) return null
      // a heading the document does not have is dropped (the whole document, as AGT-1's context does)
      const heading = ref.headingId ? agentChatHeadings(doc.markdown).find((h) => h.slug === ref.headingId) : undefined
      return {
        kind: 'document',
        id: ref.id,
        headingId: heading?.slug ?? null,
        heading: heading ? fitText(heading.text, 300) : null,
        title: fitText(doc.title, 300),
        documentKind: fitText(doc.kind, 40),
        specId: doc.specId,
        specSlug: doc.specSlug,
        documentName: doc.documentName,
        passage: ref.passage ? { quote: passageQuote(ref.passage), chars: [...ref.passage].length } : null,
        ...(ref.passage ? { passageText: ref.passage } : {}),
      }
    }
    case 'workItem': {
      const item = await readWorkItem(tx, ref.id)
      return item ? { kind: 'workItem', id: item.id, key: keyOf(item), title: fitText(item.title, 300) } : null
    }
    case 'feedbackItem': {
      const item = await readFeedbackItem(tx, ref.id)
      return item ? { kind: 'feedbackItem', id: item.id, number: item.number, title: fitText(item.title, 300) } : null
    }
    case 'theme': {
      const theme = await readTheme(tx, ref.id)
      return theme ? { kind: 'theme', id: theme.id, number: theme.number, title: fitText(theme.title, 300) } : null
    }
    case 'knowledgeFile': {
      const rows = await tx.readFilesAs({ userId: who.userId }, () => tx.named('specs.agent_chat.reference_knowledge')<{ name: string }>`
        select name from knowledge_files where id = ${ref.id} and org_id = ${tx.orgId} and status <> 'deleted'`)
      return rows[0] ? { kind: 'knowledgeFile', id: ref.id, name: rows[0].name } : null
    }
    case 'member': {
      const member = await projectMember(tx, who, ref.id)
      return member ? { kind: 'member', id: ref.id, name: fitText(member.name, 200) } : null
    }
  }
}

/** The same item, heading and passage twice is one reference (as resolved: a heading the document lacks is none). */
function referenceKey(ref: StoredReference): string {
  return JSON.stringify([ref.kind, ref.id, ref.kind === 'document' ? ref.headingId : null, ref.kind === 'document' ? (ref.passageText ?? null) : null])
}

/**
 * The question's references as stored, each resolved with the person's rights (the first of each duplicate kept); 404
 * `not_found` (`details`: `reason` `reference_not_found`, the `index` of the first one refused) when the person may not
 * read one, or it is not there.
 */
export async function checkedReferences(tx: OrgTx, who: ContextReader, refs: readonly AgentChatReference[]): Promise<StoredReference[]> {
  const seen = new Set<string>()
  const out: StoredReference[] = []
  for (const [index, ref] of refs.entries()) {
    const view = await referenceView(tx, who, ref)
    if (!view) throw new ApiError('not_found', 'Something the question points at is not in this project, or you may not read it.', { details: { reason: 'reference_not_found', index } })
    const key = referenceKey(view)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(view)
  }
  return out
}

/** A question's stored references (entries that are not one are left out). */
export function storedReferencesOf(raw: unknown): StoredReference[] {
  if (!Array.isArray(raw)) return []
  const out: StoredReference[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const { passageText, ...view } = entry as Record<string, unknown>
    const parsed = AgentChatMessageReference.safeParse(view)
    if (!parsed.success) continue
    out.push(parsed.data.kind === 'document' && parsed.data.passage && typeof passageText === 'string' ? { ...parsed.data, passageText } : parsed.data)
  }
  return out
}

/** A stored reference as the API answers it (without a passage's text). */
export function referenceJson(ref: StoredReference): AgentChatMessageReference {
  const { passageText: _text, ...view } = ref
  return view
}

/**
 * The question's references for the turn's prompt, read again as the person: those they may no longer read, or that
 * are gone, are left out and counted. Texts are read up to what the prompt can carry (`AGENT_CHAT_PROMPT_SOURCE_CHARS`);
 * a document's whole text, so that the section under a heading can be found in it.
 */
export async function promptReferencesOf(tx: OrgTx, who: ContextReader, refs: readonly StoredReference[]): Promise<{ references: AgentChatPromptReference[]; unavailable: number }> {
  const references: AgentChatPromptReference[] = []
  let unavailable = 0
  for (const ref of refs) {
    const loaded = await promptReference(tx, who, ref)
    if (loaded) references.push(loaded)
    else unavailable++
  }
  return { references, unavailable }
}

async function promptReference(tx: OrgTx, who: ContextReader, ref: StoredReference): Promise<AgentChatPromptReference | null> {
  switch (ref.kind) {
    case 'document': {
      if (!(await readableContext(tx, who, { kind: 'document', documentId: ref.id }))) return null
      const doc = await documentFacts(tx, ref.id)
      if (!doc) return null
      // a passage whose text is missing (a stored entry without it) has nothing to give
      if (ref.passage && !ref.passageText) return null
      return {
        kind: 'document',
        document: { id: ref.id, kind: doc.kind, title: doc.title, specName: doc.specName, markdown: doc.markdown },
        heading: ref.headingId,
        passage: ref.passage ? (ref.passageText ?? null) : null,
      }
    }
    case 'workItem':
    case 'feedbackItem':
    case 'theme': {
      const loaded = await promptContextOf(tx, who, contextOfReference(ref)!)
      if (!loaded) return null
      if (loaded.kind === 'workItem') return { kind: 'workItem', item: loaded.item }
      if (loaded.kind === 'feedbackItem') return { kind: 'feedbackItem', item: loaded.item }
      if (loaded.kind === 'theme') return { kind: 'theme', theme: loaded.theme }
      return null
    }
    case 'knowledgeFile': {
      if (!(await readableContext(tx, who, { kind: 'knowledgeFile', fileId: ref.id }))) return null
      const file = await tx.readFilesAs({ userId: who.userId }, () => knowledgeFileText(tx, ref.id))
      if (!file) return null
      return { kind: 'knowledgeFile', file: { id: file.fileId, name: file.name, text: file.markdown ? file.markdown.slice(0, AGENT_CHAT_PROMPT_SOURCE_CHARS + 1) : null, ...(file.readingNotes.length > 0 ? { readingNotes: file.readingNotes } : {}), ...(file.origin ? { origin: file.origin } : {}), ...(file.state ? { state: file.state } : {}), ...(file.trust ? { trust: file.trust } : {}), ...ticketExportField(file.markdown) } }
    }
    case 'member': {
      const member = await projectMember(tx, who, ref.id)
      return member ? { kind: 'member', member: { id: ref.id, name: member.name || '(no name)', role: member.role } } : null
    }
  }
}

/** The kind a reference's tag names (the prompt's words). */
function tagKind(ref: StoredReference): string {
  switch (ref.kind) {
    case 'document':
      return ref.passage ? 'passage' : 'document'
    case 'workItem':
      return 'work_item'
    case 'feedbackItem':
      return 'feedback_item'
    case 'theme':
      return 'feedback_theme'
    case 'knowledgeFile':
      return 'knowledge_file'
    case 'member':
      return 'member'
  }
}

/** A reference's name as its chip shows it. */
export function referenceLabel(ref: StoredReference): string {
  switch (ref.kind) {
    case 'document':
      return ref.heading ? `${ref.title} › ${ref.heading}` : ref.title
    case 'workItem':
      return `${ref.key} ${ref.title}`
    case 'feedbackItem':
    case 'theme':
      return `#${ref.number} ${ref.title}`
    case 'knowledgeFile':
      return ref.name
    case 'member':
      return ref.name || '(no name)'
  }
}

/** An earlier question's references by name, for the conversation a new session gets ('' for none). */
export function referenceSummaryOf(refs: readonly StoredReference[]): string {
  return agentChatReferenceSummary(referenceLabelsOf(refs))
}

/** The labels of a question's references, as `agentChatReferenceSummary` names them (AGT-4.2 adds its files to them). */
export function referenceLabelsOf(refs: readonly StoredReference[]): AgentChatReferenceLabel[] {
  return refs.map((r) => ({ kind: tagKind(r), id: r.id, label: referenceLabel(r) }))
}
